"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { endOtherSessions, hashPassword, isAdmin, MIN_PASSWORD, normEmail, requireUser, verifyPassword } from "@/lib/auth";
import { pgCode, q } from "@/lib/db";
import { DEMO, DEMO_BLOCKED } from "@/lib/demo";
import { newRecoveryCodes, newTotpSecret, openSecret, sealSecret, verifyTotp } from "@/lib/totp";
import type { FormState } from "../../actions";

export type CodesState = (FormState & { codes?: string[] }) | undefined;

const PATH = "/painel/seguranca";

async function totpRow(userId: number) {
  const [r] = await q<{ totp_secret: string | null; totp_enabled: boolean; last_totp_step: string | null }>(
    "select totp_secret, totp_enabled, last_totp_step from users where id = $1",
    [userId],
  );
  return r;
}

/** Gera um segredo novo (ainda não ativo) para escanear no celular. */
export async function startTotp() {
  if (DEMO) return;
  const user = await requireUser({ allowNo2fa: true });
  const row = await totpRow(user.id);
  if (row.totp_enabled) return;
  await q("update users set totp_secret = $2 where id = $1", [user.id, sealSecret(newTotpSecret())]);
  revalidatePath(PATH);
}

/** Confere o primeiro código e ativa. Devolve os códigos de recuperação (mostrados uma única vez). */
export async function confirmTotp(_: CodesState, form: FormData): Promise<CodesState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireUser({ allowNo2fa: true });
  const row = await totpRow(user.id);
  if (row.totp_enabled) return { error: "Já está ativada." };
  const secret = row.totp_secret ? openSecret(row.totp_secret) : null;
  if (!secret) return { error: "Comece de novo: toque em “Ativar”." };
  const step = verifyTotp(secret, String(form.get("code") ?? ""), null);
  if (step === null) return { error: "Código incorreto. Confira se o relógio do celular está certo e tente o código novo." };
  const codes = newRecoveryCodes();
  await q("update users set totp_enabled = true, last_totp_step = $2, recovery_codes = $3 where id = $1", [user.id, step, codes.hashed]);
  await endOtherSessions(user.id);
  await audit(user, "Ativou a verificação em duas etapas");
  return { ok: "Verificação em duas etapas ativada.", codes: codes.plain };
}

async function checkCurrentCode(userId: number, code: string) {
  const row = await totpRow(userId);
  const secret = row.totp_secret ? openSecret(row.totp_secret) : null;
  if (!row.totp_enabled || !secret) return false;
  const step = verifyTotp(secret, code, row.last_totp_step === null ? null : Number(row.last_totp_step));
  if (step === null) return false;
  await q("update users set last_totp_step = $2 where id = $1", [userId, step]);
  return true;
}

export async function regenerateCodes(_: CodesState, form: FormData): Promise<CodesState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireUser();
  if (!(await checkCurrentCode(user.id, String(form.get("code") ?? "")))) return { error: "Código incorreto." };
  const codes = newRecoveryCodes();
  await q("update users set recovery_codes = $2 where id = $1", [user.id, codes.hashed]);
  await audit(user, "Gerou novos códigos de recuperação");
  return { ok: "Novos códigos gerados. Os antigos não valem mais.", codes: codes.plain };
}

/** Só barbeiros podem desligar (para Dev e Dono é obrigatório). */
export async function disableTotp(_: FormState, form: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireUser();
  if (isAdmin(user)) return { error: "Para Dev e Dono a verificação é obrigatória." };
  if (!(await checkCurrentCode(user.id, String(form.get("code") ?? "")))) return { error: "Código incorreto." };
  await q("update users set totp_enabled = false, totp_secret = null, recovery_codes = '{}', last_totp_step = null where id = $1", [user.id]);
  await audit(user, "Desativou a verificação em duas etapas");
  revalidatePath(PATH);
  return { ok: "Desativada." };
}

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireUser({ allowNo2fa: true });
  const current = String(form.get("current") ?? "");
  const next = String(form.get("password") ?? "");
  const [row] = await q<{ password_hash: string }>("select password_hash from users where id = $1", [user.id]);
  if (!(await verifyPassword(current, row.password_hash))) return { error: "Senha atual incorreta." };
  if (next.length < MIN_PASSWORD) return { error: `A nova senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.` };
  if (next !== String(form.get("password2") ?? "")) return { error: "As senhas não conferem." };
  if (next === current) return { error: "A nova senha precisa ser diferente da atual." };
  await q("update users set password_hash = $2 where id = $1", [user.id, await hashPassword(next)]);
  await endOtherSessions(user.id);
  await audit(user, "Trocou a própria senha");
  return { ok: "Senha alterada. Os outros aparelhos foram desconectados." };
}

/** O e-mail também serve para entrar, então trocar pede a senha atual. */
export async function changeEmail(_: FormState, form: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireUser({ allowNo2fa: true });
  const email = normEmail(form.get("email"));
  if (!email) return { error: "Informe um e-mail válido." };
  const [row] = await q<{ password_hash: string }>("select password_hash from users where id = $1", [user.id]);
  if (!(await verifyPassword(String(form.get("current") ?? ""), row.password_hash))) return { error: "Senha atual incorreta." };
  try {
    await q("update users set email = $2 where id = $1", [user.id, email]);
  } catch (err) {
    if (pgCode(err) === "23505") return { error: "Esse e-mail já está em outra conta." };
    throw err;
  }
  await audit(user, "Trocou o próprio e-mail", email);
  revalidatePath(PATH);
  return { ok: "E-mail salvo. Você pode entrar com ele." };
}

export async function endSessionById(sessionId: string) {
  const user = await requireUser({ allowNo2fa: true });
  await q("delete from sessions where id = $1 and user_id = $2", [sessionId, user.id]);
  await audit(user, "Desconectou um aparelho");
  revalidatePath(PATH);
}

export async function endOthers() {
  const user = await requireUser({ allowNo2fa: true });
  await endOtherSessions(user.id);
  await audit(user, "Desconectou todos os outros aparelhos");
  revalidatePath(PATH);
}
