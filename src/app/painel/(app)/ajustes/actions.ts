"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { cleanName, hashPassword, MIN_PASSWORD, nameKey, normEmail, requireOwner, ROLE_LABEL, type Role, type User } from "@/lib/auth";
import { pgCode, pgConstraint, q } from "@/lib/db";
import { DEMO, DEMO_BLOCKED } from "@/lib/demo";
import { notifySite } from "@/lib/integration";
import { expandShopToBarbers } from "@/lib/shop";
import { normalizePixKey, type PixKeyType } from "@/lib/caixa";
import { headers } from "next/headers";
import { checkToken, getMp, MpError, PROVIDER_LABEL, removeMpCredentials, saveMpCredentials, saveMpPolicy, saveProvider, type PixMode, type PixPolicy, type PixProvider } from "@/lib/mercadopago";
import {
  checkSicredi,
  getSicredi,
  keyMatchesCert,
  mergeSicredi,
  noteSicrediWebhook,
  readCa,
  readCertificate,
  readPrivateKey,
  registerWebhook,
  removeSicredi,
  saveSicrediStored,
  sicrediStatus,
  SicrediError,
  type SicrediInput,
} from "@/lib/sicredi";
import { parseHHMM } from "@/lib/time";
import type { FormState } from "../../actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** "40" · "40,50" · "R$ 40" → centavos */
function parsePrice(raw: string): number | null {
  const clean = raw.replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const v = Number(clean);
  return clean && Number.isFinite(v) && v >= 0 && v < 100000 ? Math.round(v * 100) : null;
}

/** Atualiza o painel e avisa o site (serviços e equipe aparecem lá em segundos). */
async function refresh() {
  revalidatePath("/painel", "layout");
  await notifySite();
}

// ---------- serviços ----------

export async function saveService(_: FormState, f: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const id = Number(f.get("id")) || null;
  const name = str(f, "name").slice(0, 60);
  const category = str(f, "category") === "quimica" ? "quimica" : "servico";
  const duration = Number(f.get("duration"));
  const price = parsePrice(str(f, "price"));
  const showDuration = f.get("show_duration") === "on";
  const active = f.get("active") === "on";
  if (!name) return { error: "Informe o nome." };
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) return { error: "Duração entre 5 e 480 minutos." };
  if (price === null) return { error: "Preço inválido. Ex.: 40 ou 40,50" };

  if (id) {
    await q(
      `update services set name = $2, category = $3, duration_min = $4, price_cents = $5, show_duration = $6, active = $7 where id = $1`,
      [id, name, category, duration, price, showDuration, active],
    );
  } else {
    await q(
      `insert into services (name, category, duration_min, price_cents, show_duration, active, sort)
       values ($1, $2, $3, $4, $5, true, coalesce((select max(sort) from services), 0) + 1)`,
      [name, category, duration, price, showDuration],
    );
  }
  await audit(owner, id ? "Alterou serviço" : "Criou serviço", `${name} · ${duration} min · R$ ${(price / 100).toFixed(2)}${active ? "" : " · fora do site"}`);
  await refresh();
  return { ok: id ? "Salvo." : "Serviço criado." };
}

// ---------- barbeiros ----------

export async function saveBarber(_: FormState, f: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const id = Number(f.get("id")) || null;
  const name = str(f, "name").slice(0, 60);
  if (!name) return { error: "Informe o nome." };

  if (id) {
    const pct = Number(String(f.get("commission") ?? "").replace(",", ".").replace("%", "").trim() || "0");
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return { error: "Comissão entre 0 e 100%." };
    await q("update barbers set name = $2, active = $3, commission_pct = $4 where id = $1", [id, name, f.get("active") === "on", pct]);
  } else {
    const [b] = await q<{ id: number }>(
      `insert into barbers (name, sort) values ($1, coalesce((select max(sort) from barbers), 0) + 1) returning id`,
      [name],
    );
    // Começa com o horário da loja; depois é só ajustar em Disponibilidade.
    await q(
      `insert into weekly_hours (barber_id, weekday, works, start_min, end_min)
       select $1, d.weekday, true, 540, d.end_min
       from (values (0, 900), (1, 1200), (2, 1200), (3, 1200), (4, 1200), (5, 1200), (6, 1080)) as d(weekday, end_min)`,
      [b.id],
    );
  }
  await audit(owner, id ? "Alterou barbeiro" : "Adicionou barbeiro", name);
  await refresh();
  return { ok: id ? "Salvo." : "Barbeiro adicionado." };
}

// ---------- acessos ----------

/**
 * Quem pode mexer em qual conta: ninguém mexe na própria por aqui (usa Segurança);
 * Dev e Dono cuidam de Donos e Barbeiros; só um Dev mexe em outro Dev.
 */
function canManageAccount(actor: User, target: { id: number; role: Role }) {
  if (target.id === actor.id) return false;
  if (target.role === "dev") return actor.role === "dev";
  return true;
}

async function targetUser(userId: number) {
  const [u] = await q<{ id: number; login: string; role: Role }>("select id, login, role from users where id = $1", [userId]);
  return u;
}

export async function createUser(_: FormState, f: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const actor = await requireOwner();
  const role: Role = str(f, "role") === "owner" ? "owner" : "barber";
  const name = cleanName(f.get("name"));
  const login = nameKey(name);
  const email = normEmail(f.get("email"));
  const password = String(f.get("password") ?? "");
  const barberId = role === "barber" ? Number(f.get("barber")) || null : null;
  if (name.length < 2) return { error: "Informe o nome." };
  if (!email) return { error: "Informe um e-mail válido." };
  if (password.length < MIN_PASSWORD) return { error: `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.` };
  if (role === "barber" && !barberId) return { error: "Escolha o barbeiro desse acesso." };
  try {
    await q(`insert into users (login, name, password_hash, role, barber_id, email) values ($1, $2, $3, $4, $5, $6)`, [
      login,
      name,
      await hashPassword(password),
      role,
      barberId,
      email,
    ]);
  } catch (err) {
    if (pgCode(err) === "23505") {
      return { error: pgConstraint(err) === "users_email_key" ? "Esse e-mail já está em outra conta." : "Já existe uma conta com esse nome. Use o nome completo (ex.: Eduardo Guedes)." };
    }
    throw err;
  }
  await audit(actor, `Criou acesso ${ROLE_LABEL[role]}`, login);
  revalidatePath("/painel/ajustes");
  return {
    ok: `Acesso criado. ${name} entra com o nome ou com ${email} e a senha que você definiu.${role === "owner" ? " No primeiro login será pedida a verificação em duas etapas." : ""}`,
  };
}

export async function resetPassword(_: FormState, f: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const actor = await requireOwner();
  const target = await targetUser(Number(f.get("user")));
  const password = String(f.get("password") ?? "");
  if (!target) return { error: "Conta não encontrada." };
  if (target.id === actor.id) return { error: "Para a sua senha, use Segurança → Minha senha." };
  if (!canManageAccount(actor, target)) return { error: "Só um Dev pode alterar outra conta Dev." };
  if (password.length < MIN_PASSWORD) return { error: `Mínimo de ${MIN_PASSWORD} caracteres.` };
  await q("update users set password_hash = $2 where id = $1", [target.id, await hashPassword(password)]);
  await q("delete from sessions where user_id = $1", [target.id]);
  await audit(actor, `Trocou a senha de ${ROLE_LABEL[target.role]}`, target.login);
  return { ok: "Senha trocada. A pessoa precisa entrar de novo." };
}

export async function removeUser(userId: number) {
  if (DEMO) return;
  const actor = await requireOwner();
  const target = await targetUser(userId);
  if (!target || !canManageAccount(actor, target)) return;
  await q("delete from users where id = $1", [target.id]);
  await audit(actor, `Removeu acesso ${ROLE_LABEL[target.role]}`, target.login);
  revalidatePath("/painel/ajustes");
}

// ---------- horário de funcionamento ----------

const WEEKDAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export async function saveShopHours(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireOwner();
  const rows: { wd: number; open: boolean; start: number; end: number }[] = [];
  for (let wd = 0; wd < 7; wd++) {
    const open = f.get(`s${wd}open`) === "on";
    const start = parseHHMM(f.get(`s${wd}start`));
    const rawEnd = parseHHMM(f.get(`s${wd}end`));
    const end = rawEnd === 0 ? 24 * 60 : rawEnd; // "00:00" no fechamento = meia-noite
    if (open && (start === null || end === null || end <= start)) {
      return { error: `${WEEKDAY_NAMES[wd]}: o fechamento precisa ser depois da abertura.` };
    }
    rows.push({ wd, open, start: start ?? 540, end: end && end > (start ?? 540) ? end : 1080 });
  }
  for (const r of rows) {
    await q(
      `insert into shop_hours (weekday, open, open_min, close_min) values ($1, $2, $3, $4)
       on conflict (weekday) do update set open = excluded.open, open_min = excluded.open_min, close_min = excluded.close_min`,
      [r.wd, r.open, r.start, r.end],
    );
  }

  // Opcional: encaixar os barbeiros no novo horário (corta o que ficar para fora; dia fechado vira folga).
  if (f.get("apply") === "on") {
    for (const r of rows) {
      if (!r.open) {
        await q("update weekly_hours set works = false where weekday = $1", [r.wd]);
        continue;
      }
      await q(
        `update weekly_hours set
           works = works and greatest(start_min, $2) < least(end_min, $3),
           start_min = case when greatest(start_min, $2) < least(end_min, $3) then greatest(start_min, $2) else start_min end,
           end_min = case when greatest(start_min, $2) < least(end_min, $3) then least(end_min, $3) else end_min end,
           break_start_min = case when break_start_min >= $2 and break_end_min <= $3 then break_start_min end,
           break_end_min = case when break_start_min >= $2 and break_end_min <= $3 then break_end_min end
         where weekday = $1`,
        [r.wd, r.start, r.end],
      );
    }
  }

  const stretched = await expandShopToBarbers();
  await audit(actor, "Alterou o horário de funcionamento", f.get("apply") === "on" ? "e encaixou os barbeiros" : undefined);
  await refresh();
  return stretched.length
    ? {
        ok: `Salvo. Em ${stretched.map((d) => WEEKDAY_NAMES[d].toLowerCase()).join(", ")} a barbearia ficou com um horário maior, porque há barbeiro atendendo fora do que você colocou. Para cortar, marque "Encaixar os barbeiros" e salve de novo.`,
      }
    : { ok: "Horário de funcionamento salvo. O site já mostra o novo horário." };
}

// ---------- Pix da barbearia ----------

export async function savePix(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireOwner();
  const keyType = String(f.get("keyType")) as PixKeyType;
  if (!["cpf_cnpj", "celular", "email", "aleatoria"].includes(keyType)) return { error: "Escolha o tipo da chave." };
  const key = normalizePixKey(keyType, String(f.get("key") ?? ""));
  if (!key) return { error: "Chave Pix inválida para o tipo escolhido." };
  const name = String(f.get("name") ?? "").trim().slice(0, 60);
  const city = String(f.get("city") ?? "").trim().slice(0, 40);
  if (name.length < 2 || city.length < 2) return { error: "Informe o nome do recebedor e a cidade (aparecem no app do banco do cliente)." };
  await q(
    `insert into settings (key, value, updated_at) values ('pix', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify({ keyType, key, name, city })],
  );
  await audit(actor, "Alterou a chave Pix da barbearia", `${keyType}: ${key}`);
  revalidatePath("/painel", "layout");
  return { ok: "Chave Pix salva. Os QR Codes do caixa já usam esta chave." };
}

// ---------- Mercado Pago ----------

/** Credenciais coladas pelo dono. Campo vazio mantém a atual. O token é conferido no Mercado Pago antes de salvar. */
export async function saveMercadoPago(_: FormState, f: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const actor = await requireOwner();
  if (f.get("remove") === "1") {
    await removeMpCredentials();
    await audit(actor, "Removeu as credenciais do Mercado Pago");
    await refresh();
    return { ok: "Credenciais removidas. O site volta a mostrar “pagamento na barbearia”." };
  }
  const token = str(f, "token");
  const secret = str(f, "secret");
  const publicKey = str(f, "publicKey");
  if (token && !/^(APP_USR|TEST)-[\w-]{20,}$/.test(token)) return { error: "O Access Token começa com APP_USR- (ou TEST-). Copie de novo do Mercado Pago." };
  if (publicKey && !/^(APP_USR|TEST)-[\w-]{10,}$/.test(publicKey)) return { error: "A chave pública começa com APP_USR- (ou TEST-)." };
  if (secret && (secret.length < 16 || /\s/.test(secret))) return { error: "A assinatura secreta não parece válida. Copie de novo em Webhooks." };
  if (!token && !secret && !publicKey) return { error: "Cole pelo menos uma credencial." };
  let account: string | undefined;
  if (token) {
    try {
      account = await checkToken(token);
    } catch (err) {
      return { error: err instanceof MpError && (err.status === 401 || err.status === 403) ? "O Mercado Pago recusou esse Access Token. Confira se copiou inteiro." : "Não consegui falar com o Mercado Pago para conferir o token. Tente de novo." };
    }
  }
  await saveMpCredentials({ token: token || undefined, secret: secret || undefined, publicKey: publicKey || undefined, account });
  await audit(actor, "Alterou as credenciais do Mercado Pago", [token && "Access Token", publicKey && "chave pública", secret && "assinatura secreta"].filter(Boolean).join(", "));
  await refresh();
  return { ok: `Salvo (guardado criptografado).${account ? ` Conta: ${account}.` : ""}` };
}

export async function saveMercadoPagoPolicy(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireOwner();
  const policy = str(f, "policy") as PixPolicy;
  const mode = str(f, "mode") as PixMode;
  if (!["never", "quimicas", "always"].includes(policy)) return { error: "Escolha quando cobrar o Pix." };
  if (!["full", "deposit"].includes(mode)) return { error: "Escolha valor inteiro ou sinal." };
  const depositPct = Number(str(f, "depositPct").replace(",", ".").replace("%", "") || "0");
  if (mode === "deposit" && (!Number.isFinite(depositPct) || depositPct < 5 || depositPct > 100)) return { error: "O sinal precisa ficar entre 5% e 100%." };
  const minutes = Number(str(f, "minutes"));
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 120) return { error: "O prazo para pagar precisa ficar entre 5 e 120 minutos." };
  const payerEmail = normEmail(f.get("payerEmail")) ?? "";
  await saveMpPolicy({ policy, mode, depositPct: Math.round(depositPct), minutes, payerEmail });
  const label = { never: "nunca", quimicas: "só químicas", always: "sempre" }[policy];
  await audit(actor, "Alterou a regra do Pix no agendamento", `${label} · ${mode === "deposit" ? `sinal ${Math.round(depositPct)}%` : "valor inteiro"} · ${minutes} min`);
  await refresh();
  return { ok: "Regra salva. O site já usa a nova regra." };
}

// ---------- Pix automático: qual intermediador ----------

export async function savePixProvider(_: FormState, f: FormData): Promise<FormState> {
  const actor = await requireOwner();
  const provider = str(f, "provider") as PixProvider;
  if (provider !== "mercadopago" && provider !== "sicredi") return { error: "Escolha Mercado Pago ou Sicredi." };
  if (provider === "sicredi" && !(await sicrediStatus()).verified) return { error: "Antes, envie as credenciais do Sicredi abaixo e espere o “✓ Conexão testada”." };
  if (provider === "mercadopago" && !(await getMp()).token) return { error: "Antes, cole o Access Token do Mercado Pago abaixo." };
  await saveProvider(provider);
  await audit(actor, "Trocou o intermediador do Pix automático", PROVIDER_LABEL[provider]);
  await refresh();
  return { ok: `Pix novos agora saem pelo ${PROVIDER_LABEL[provider]}. Os já pagos continuam podendo ser devolvidos por onde foram pagos.` };
}

// ---------- Sicredi (API Pix) ----------

async function fileOf(f: FormData, k: string): Promise<Buffer | null> {
  const v = f.get(k);
  if (!v || typeof v === "string" || v.size === 0) return null;
  if (v.size > 64 * 1024) throw new Error(`O arquivo ${v.name} é grande demais para ser um certificado.`);
  return Buffer.from(await v.arrayBuffer());
}

/** Credenciais do Sicredi: salva o que veio (vazio = mantém) e, com tudo preenchido, testa a conexão. */
export async function saveSicrediCreds(_: FormState, f: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const actor = await requireOwner();
  if (f.get("remove") === "1") {
    const mp = await getMp();
    if (mp.provider === "sicredi") await saveProvider("mercadopago");
    await removeSicredi();
    await audit(actor, "Removeu as credenciais do Sicredi");
    await refresh();
    return { ok: "Credenciais do Sicredi removidas." };
  }
  const input: SicrediInput = {};
  const env = str(f, "env");
  if (env !== "producao" && env !== "homologacao") return { error: "Escolha o ambiente." };
  input.env = env;
  const baseUrl = str(f, "baseUrl").replace(/\/+$/, "");
  if (env === "homologacao") {
    if (baseUrl && !/^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(baseUrl) && !(process.env.NODE_ENV !== "production" && /^https:\/\/localhost(:\d+)?$/.test(baseUrl)))
      return { error: "O endereço de homologação precisa começar com https://" };
    if (baseUrl) input.baseUrl = baseUrl;
  }
  const clientId = str(f, "clientId");
  const clientSecret = str(f, "clientSecret");
  if (clientId) {
    if (clientId.length > 200 || /\s/.test(clientId)) return { error: "O Client ID não parece válido. Copie de novo do Sicredi." };
    input.clientId = clientId;
  }
  if (clientSecret) {
    if (clientSecret.length > 400 || /\s/.test(clientSecret)) return { error: "O Client Secret não parece válido. Copie de novo do Sicredi." };
    input.clientSecret = clientSecret;
  }
  let pixKey = str(f, "pixKey");
  if (pixKey) {
    // CPF/CNPJ com pontuação → só números; e-mail, celular (+55…) e chave aleatória ficam como estão.
    if (/^[\d.\-/ ]+$/.test(pixKey)) pixKey = pixKey.replace(/\D/g, "");
    if (pixKey.length > 77) return { error: "Chave Pix inválida." };
    input.pixKey = pixKey;
  }
  try {
    const cert = await fileOf(f, "cert");
    if (cert) {
      try {
        const c = readCertificate(cert);
        if (new Date(c.validTo) < new Date()) return { error: `Esse certificado venceu em ${new Date(c.validTo).toLocaleDateString("pt-BR")}. Gere um novo no Sicredi.` };
        input.cert = c.pem;
        input.certExpires = c.validTo;
      } catch {
        return { error: "O arquivo do certificado não foi reconhecido. Envie o .cer/.crt/.pem que o Sicredi gerou." };
      }
    }
    const key = await fileOf(f, "key");
    if (key) {
      try {
        input.key = readPrivateKey(key);
      } catch {
        return { error: "A chave privada não foi reconhecida (ou tem senha). Envie o arquivo .key/.pem da chave, sem senha." };
      }
    }
    const ca = await fileOf(f, "ca");
    if (ca) {
      try {
        input.ca = readCa(ca);
      } catch {
        return { error: "A cadeia de certificados não foi reconhecida." };
      }
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Não consegui ler os arquivos." };
  }

  const { stored, config } = await mergeSicredi(input);
  const changed = [input.clientId && "Client ID", input.clientSecret && "Client Secret", input.pixKey && "chave Pix", input.cert && "certificado", input.key && "chave privada", input.ca && "cadeia", `ambiente ${env}`]
    .filter(Boolean)
    .join(", ");
  if (stored.cert && config && !keyMatchesCert(config.cert, config.key)) {
    await saveSicrediStored(stored);
    return { error: "A chave privada não é a do certificado enviado. Envie o par certo (os dois arquivos gerados juntos)." };
  }
  if (!config) {
    await saveSicrediStored(stored);
    await audit(actor, "Alterou as credenciais do Sicredi", changed);
    await refresh();
    const missing = [
      !stored.clientId && "Client ID",
      !stored.clientSecret && "Client Secret",
      !stored.pixKey && "chave Pix",
      !stored.cert && "certificado",
      !stored.key && "chave privada",
      stored.env === "homologacao" && !stored.baseUrl && "endereço de homologação",
    ].filter(Boolean);
    return { ok: `Salvo. Falta: ${missing.join(", ")}.` };
  }
  try {
    const r = await checkSicredi(config);
    stored.verified = true;
    stored.refunds = r.refunds;
    await saveSicrediStored(stored);
    await audit(actor, "Alterou as credenciais do Sicredi (conexão testada)", changed);
    await refresh();
    return { ok: `Conexão testada com o Sicredi.${r.refunds ? "" : " Atenção: o Sicredi não liberou devoluções (escopo pix.write) para essa aplicação; peça a liberação para devolver pelo painel."}` };
  } catch (err) {
    await saveSicrediStored(stored);
    await audit(actor, "Alterou as credenciais do Sicredi (teste falhou)", changed);
    await refresh();
    const msg =
      err instanceof SicrediError
        ? err.message
        : /certificate|ssl|tls|handshake|EPROTO|ECONNRESET/i.test(String(err))
          ? "O Sicredi recusou o certificado (mTLS). Confira se enviou o certificado e a chave desta aplicação e do ambiente certo."
          : "Não consegui falar com o Sicredi. Tente de novo.";
    console.error("teste do Sicredi falhou", err);
    return { error: `Salvo, mas o teste falhou: ${msg}` };
  }
}

/** Cadastra no Sicredi o endereço que recebe o aviso de Pix pago. */
export async function registerSicrediWebhook(_: FormState): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const actor = await requireOwner();
  const cfg = await getSicredi();
  if (!cfg) return { error: "Envie e teste as credenciais do Sicredi primeiro." };
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  if (!host || host.startsWith("localhost") || host.startsWith("127.")) return { error: "O aviso só pode ser cadastrado no painel publicado (endereço público)." };
  const url = `https://${host}/api/sicredi/webhook`;
  try {
    await registerWebhook(cfg, url);
    await noteSicrediWebhook(true, `Cadastrado: ${url}`);
    await audit(actor, "Cadastrou o aviso (webhook) no Sicredi", url);
    revalidatePath("/painel/ajustes");
    return { ok: "Aviso cadastrado. Quando um Pix cair, o Sicredi avisa o painel na hora." };
  } catch (err) {
    console.error("cadastro do webhook do Sicredi falhou", err);
    const msg = err instanceof SicrediError ? err.message : "sem resposta";
    await noteSicrediWebhook(false, `Cadastro recusado: ${msg}`);
    revalidatePath("/painel/ajustes");
    return {
      error: `O Sicredi não aceitou o aviso (${msg}). Sem problema: o painel confere o Pix sozinho enquanto o cliente ou o barbeiro estão na tela do QR.`,
    };
  }
}
