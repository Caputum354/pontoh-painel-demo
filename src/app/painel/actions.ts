"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import {
  clearPending2fa,
  endSession,
  getUser,
  hashPassword,
  cleanName,
  hasAnyUser,
  nameKey,
  normEmail,
  isLockedOut,
  MIN_PASSWORD,
  readPending2fa,
  recordAttempt,
  requestMeta,
  setPending2fa,
  startSession,
  verifyPasswordOrDummy,
} from "@/lib/auth";
import { q } from "@/lib/db";
import { DEMO, DEMO_BLOCKED } from "@/lib/demo";
import { consumeRecoveryCode, openSecret, verifyTotp } from "@/lib/totp";

export type FormState = { error?: string; ok?: string; need2fa?: boolean; restart?: boolean } | undefined;

/** O campo de login aceita o nome ou o e-mail. */
const cleanLogin = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s.includes("@") ? s.toLowerCase().slice(0, 120) : nameKey(s);
};
const LOCKED = "Muitas tentativas erradas. Por segurança, aguarde 15 minutos e tente de novo.";

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const loginName = cleanLogin(form.get("login"));
  const password = String(form.get("password") ?? "");
  const { ip } = await requestMeta();
  if (await isLockedOut(loginName, ip)) return { error: LOCKED };

  const [user] = await q<{ id: number; name: string; password_hash: string; totp_enabled: boolean }>(
    // Com "@" procura pelo e-mail; sem, pelo nome.
    `select id, name, password_hash, totp_enabled from users where ${loginName.includes("@") ? "lower(email)" : "login"} = $1`,
    [loginName],
  );
  // Mesma resposta (e mesmo tempo) para usuário inexistente e senha errada.
  if (!(await verifyPasswordOrDummy(password, user?.password_hash))) {
    await recordAttempt(loginName, ip, false);
    return { error: "Nome/e-mail ou senha incorretos." };
  }
  if (user.totp_enabled) {
    await setPending2fa(user.id);
    return { need2fa: true };
  }
  if (DEMO) {
    // Demonstração: cada login recomeça com os dados fictícios originais.
    const { prepareSpare, resetDemo } = await import("@/lib/demo-db");
    await resetDemo();
    after(prepareSpare); // a próxima cópia original vai sendo montada depois da resposta
  }
  await recordAttempt(loginName, ip, true);
  await startSession(user.id);
  await audit(user, "Entrou no painel");
  redirect("/painel");
}

/** Segunda etapa: código do aplicativo autenticador (ou um código de recuperação). */
export async function verify2fa(_: FormState, form: FormData): Promise<FormState> {
  const uid = await readPending2fa();
  if (!uid) return { error: "O tempo para digitar o código acabou. Entre de novo.", restart: true };
  const [user] = await q<{ id: number; login: string; name: string; totp_secret: string | null; recovery_codes: string[]; last_totp_step: string | null }>(
    "select id, login, name, totp_secret, recovery_codes, last_totp_step from users where id = $1 and totp_enabled",
    [uid],
  );
  if (!user?.totp_secret) return { error: "Entre de novo.", restart: true };
  const { ip } = await requestMeta();
  if (await isLockedOut(user.login, ip)) return { error: LOCKED, need2fa: true };

  const code = String(form.get("code") ?? "").trim();
  const secret = openSecret(user.totp_secret);
  let ok = false;
  if (/^\d[\d\s]{5,7}$/.test(code) && secret) {
    const step = verifyTotp(secret, code, user.last_totp_step === null ? null : Number(user.last_totp_step));
    if (step !== null) {
      await q("update users set last_totp_step = $2 where id = $1", [user.id, step]);
      ok = true;
    }
  } else {
    const rest = consumeRecoveryCode(code, user.recovery_codes);
    if (rest) {
      await q("update users set recovery_codes = $2 where id = $1", [user.id, rest]);
      await audit(user, "Usou um código de recuperação", `${rest.length} restantes`);
      ok = true;
    }
  }
  if (!ok) {
    await recordAttempt(user.login, ip, false);
    return { error: "Código incorreto ou já usado.", need2fa: true };
  }
  await recordAttempt(user.login, ip, true);
  await clearPending2fa();
  await startSession(user.id);
  await audit(user, "Entrou no painel", "com verificação em duas etapas");
  redirect("/painel");
}

/** Primeiro acesso: cria a conta Dev (acesso total). Só funciona enquanto não existe nenhum usuário. */
export async function setupOwner(_: FormState, form: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  if (await hasAnyUser()) return { error: "A conta Dev já foi criada. Faça login." };
  const { ip } = await requestMeta();
  if (await isLockedOut("setup", ip)) return { error: LOCKED };
  const required = process.env.SETUP_CODE;
  if (required && String(form.get("setup") ?? "").trim() !== required) {
    await recordAttempt("setup", ip, false);
    return { error: "Código de configuração incorreto." };
  }
  const name = cleanName(form.get("name"));
  const loginName = nameKey(name);
  const email = normEmail(form.get("email"));
  const password = String(form.get("password") ?? "");
  if (name.length < 2) return { error: "Informe seu nome." };
  if (!email) return { error: "Informe um e-mail válido." };
  if (password.length < MIN_PASSWORD) return { error: `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.` };
  if (password !== String(form.get("password2") ?? "")) return { error: "As senhas não conferem." };
  const [user] = await q<{ id: number }>(
    `insert into users (login, name, password_hash, role, email)
     select $1, $2, $3, 'dev', $4 where not exists (select 1 from users) returning id`,
    [loginName, name, await hashPassword(password), email],
  );
  if (!user) return { error: "A conta Dev já foi criada. Faça login." };
  await startSession(user.id);
  await audit({ id: user.id, name }, "Criou a conta Dev");
  redirect("/painel/seguranca");
}

export async function logout() {
  const user = await getUser();
  if (user) await audit(user, "Saiu do painel");
  await endSession();
  redirect("/painel/login");
}
