import { createPrivateKey, X509Certificate } from "node:crypto";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import { q } from "./db";
import { openSecret, sealSecret } from "./totp";

// Sicredi: API Pix padrão do Banco Central (cobrança imediata, consulta, cancelamento, devolução e webhook).
// Toda chamada usa mTLS (certificado + chave privada da barbearia) e token OAuth2 (client_credentials).
// O dono envia as credenciais em Ajustes; Client Secret e chave privada ficam criptografados no banco.
// Documentação: https://developers.sicredi.com.br/public/docs/getting-started-pix

export const SICREDI_PROD = "https://api-pix.sicredi.com.br";
const API_PREFIX = "/api/v2";
const SCOPES_FULL = "cob.write cob.read pix.read pix.write webhook.read webhook.write";
const SCOPES_NO_REFUND = "cob.write cob.read pix.read webhook.read webhook.write";

export type SicrediEnv = "producao" | "homologacao";

type Stored = {
  env?: SicrediEnv;
  baseUrl?: string | null; // só homologação (o Sicredi informa o endereço)
  clientId?: string;
  clientSecret?: string; // selado
  cert?: string; // PEM
  key?: string; // PEM selado
  ca?: string | null; // PEM opcional (cadeia extra)
  pixKey?: string;
  certExpires?: string | null;
  /** O teste de conexão passou com os dados atuais (só então o painel usa o Sicredi). */
  verified?: boolean;
  refunds?: boolean;
  webhook?: { ok: boolean; detail: string; at: string } | null;
};

export type SicrediConfig = {
  env: SicrediEnv;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  cert: string;
  key: string;
  ca: string | null;
  pixKey: string;
};

export class SicrediError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function readStored(): Promise<Stored> {
  const [row] = await q<{ value: Stored }>("select value from settings where key = 'sicredi'");
  return row?.value ?? {};
}

async function writeStored(v: Stored) {
  await q(
    `insert into settings (key, value, updated_at) values ('sicredi', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(v)],
  );
}

function baseOf(s: Stored): string | null {
  if ((s.env ?? "producao") === "producao") return SICREDI_PROD;
  return s.baseUrl || null;
}

function configOf(s: Stored): SicrediConfig | null {
  const baseUrl = baseOf(s);
  const clientSecret = s.clientSecret ? openSecret(s.clientSecret) : null;
  const key = s.key ? openSecret(s.key) : null;
  if (!baseUrl || !s.clientId || !clientSecret || !s.cert || !key || !s.pixKey) return null;
  return { env: s.env ?? "producao", baseUrl, clientId: s.clientId, clientSecret, cert: s.cert, key, ca: s.ca ?? null, pixKey: s.pixKey };
}

/** Configuração para cobrar (null = falta algo ou o teste de conexão ainda não passou). */
export async function getSicredi(): Promise<SicrediConfig | null> {
  const s = await readStored();
  if (!s.verified) return null;
  // Certificado vencido: o Sicredi recusaria tudo. Melhor parar o Pix automático (cliente paga na barbearia).
  if (s.certExpires && new Date(s.certExpires).getTime() < Date.now()) return null;
  return configOf(s);
}

/** O que Ajustes mostra (nada secreto). */
export async function sicrediStatus() {
  const s = await readStored();
  return {
    env: s.env ?? ("producao" as SicrediEnv),
    homologUrl: s.baseUrl ?? null,
    clientId: s.clientId ?? null,
    hasSecret: Boolean(s.clientSecret),
    hasCert: Boolean(s.cert),
    hasKey: Boolean(s.key),
    hasCa: Boolean(s.ca),
    pixKey: s.pixKey ?? null,
    certExpires: s.certExpires ?? null,
    webhook: s.webhook ?? null,
    complete: Boolean(configOf(s)),
    verified: Boolean(s.verified && configOf(s)),
    refunds: s.refunds ?? null,
  };
}

export type SicrediInput = {
  env?: SicrediEnv;
  baseUrl?: string | null;
  clientId?: string;
  clientSecret?: string;
  cert?: string;
  certExpires?: string | null;
  key?: string;
  ca?: string | null;
  pixKey?: string;
};

/** Junta o que foi enviado com o que já estava salvo (campo ausente = mantém). Não grava. Qualquer mudança exige novo teste. */
export async function mergeSicredi(c: SicrediInput): Promise<{ stored: Stored; config: SicrediConfig | null }> {
  const s = await readStored();
  s.verified = false;
  if (c.env) s.env = c.env;
  if (c.baseUrl !== undefined) s.baseUrl = c.baseUrl;
  if (c.clientId) s.clientId = c.clientId;
  if (c.clientSecret) s.clientSecret = sealSecret(c.clientSecret);
  if (c.cert) s.cert = c.cert;
  if (c.certExpires !== undefined) s.certExpires = c.certExpires;
  if (c.key) s.key = sealSecret(c.key);
  if (c.ca !== undefined) s.ca = c.ca;
  if (c.pixKey) s.pixKey = c.pixKey;
  return { stored: s, config: configOf(s) };
}

export async function saveSicrediStored(s: Stored) {
  tokens.clear();
  await writeStored(s);
}

export async function removeSicredi() {
  tokens.clear();
  await writeStored({});
}

export async function noteSicrediWebhook(ok: boolean, detail: string) {
  try {
    const s = await readStored();
    s.webhook = { ok, detail: detail.slice(0, 160), at: new Date().toISOString() };
    await writeStored(s);
  } catch {}
}

// ---------- arquivos do certificado ----------

const isPem = (b: Buffer) => b.toString("utf8").includes("-----BEGIN");
const derToPem = (b: Buffer, label: string) =>
  `-----BEGIN ${label}-----\n${b.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;

/** Certificado (.cer/.crt/.pem, em PEM ou DER) → PEM, com a data de validade. Lança se não for certificado. */
export function readCertificate(file: Buffer): { pem: string; validTo: string; subject: string } {
  const pem = isPem(file) ? file.toString("utf8") : derToPem(file, "CERTIFICATE");
  const x = new X509Certificate(pem);
  return { pem, validTo: new Date(x.validTo).toISOString(), subject: x.subject.replace(/\n/g, ", ") };
}

/** Chave privada (.key/.pem) → PEM. Aceita DER PKCS#8 também. Lança se não for chave privada sem senha. */
export function readPrivateKey(file: Buffer): string {
  const k = isPem(file) ? createPrivateKey(file.toString("utf8")) : createPrivateKey({ key: file, format: "der", type: "pkcs8" });
  return k.export({ format: "pem", type: "pkcs8" }).toString();
}

export function keyMatchesCert(certPem: string, keyPem: string): boolean {
  try {
    return new X509Certificate(certPem).checkPrivateKey(createPrivateKey(keyPem));
  } catch {
    return false;
  }
}

/** Cadeia extra (opcional): certificado PEM/DER de autoridade. */
export function readCa(file: Buffer): string {
  const pem = isPem(file) ? file.toString("utf8") : derToPem(file, "CERTIFICATE");
  new X509Certificate(pem);
  return pem;
}

// ---------- HTTP com mTLS ----------

type Res = { status: number; data: unknown };

function call(cfg: SicrediConfig, method: string, path: string, opts: { bearer?: string; basic?: string; body?: unknown } = {}): Promise<Res> {
  const url = new URL(cfg.baseUrl.replace(/\/+$/, "") + path);
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        cert: cfg.cert,
        key: cfg.key,
        // Mantém as autoridades públicas e soma a cadeia enviada pelo dono, se houver.
        ca: cfg.ca ? [...rootCertificates, cfg.ca] : undefined,
        headers: {
          accept: "application/json",
          ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}),
          ...(opts.basic ? { authorization: `Basic ${opts.basic}` } : {}),
          ...(payload !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : { "content-length": 0 }),
        },
        timeout: 15_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let data: unknown = text;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {}
          resolve({ status: res.statusCode ?? 0, data });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("tempo esgotado falando com o Sicredi")));
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** Mensagem legível de um erro no padrão do Banco Central (title/detail/violacoes). */
function problem(data: unknown, status: number): string {
  const d = (data ?? {}) as { title?: string; detail?: string; error_description?: string; message?: string; violacoes?: { razao?: string; propriedade?: string }[] };
  const v = d.violacoes?.map((x) => [x.propriedade, x.razao].filter(Boolean).join(": ")).join("; ");
  return [d.title, d.detail, d.error_description, d.message, v].filter(Boolean).join(" · ") || `erro ${status}`;
}

const tokens = new Map<string, { token: string; exp: number; refunds: boolean }>();

async function token(cfg: SicrediConfig, force = false): Promise<{ token: string; refunds: boolean }> {
  const k = `${cfg.baseUrl}|${cfg.clientId}`;
  const cached = tokens.get(k);
  if (!force && cached && cached.exp > Date.now() + 30_000) return cached;
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  let last: Res | null = null;
  // Pede também pix.write (devoluções); se o Sicredi não liberou esse escopo, tenta sem ele.
  for (const [scope, refunds] of [
    [SCOPES_FULL, true],
    [SCOPES_NO_REFUND, false],
  ] as const) {
    const qs = new URLSearchParams({ grant_type: "client_credentials", scope });
    const r = await call(cfg, "POST", `/oauth/token?${qs}`, { basic });
    const d = r.data as { access_token?: string; expires_in?: number } | null;
    if (r.status === 200 && d?.access_token) {
      const t = { token: d.access_token, exp: Date.now() + (d.expires_in ?? 300) * 1000, refunds };
      tokens.set(k, t);
      return t;
    }
    last = r;
    if (r.status === 401) break;
  }
  const st = last?.status ?? 0;
  throw new SicrediError(
    st === 401 || st === 403 ? "O Sicredi recusou o Client ID / Client Secret. Confira em Ajustes." : `O Sicredi não liberou o acesso: ${problem(last?.data, st)}`,
    st || 500,
  );
}

async function api<T>(cfg: SicrediConfig, method: string, path: string, body?: unknown): Promise<T> {
  let t = await token(cfg);
  let r = await call(cfg, method, `${API_PREFIX}${path}`, { bearer: t.token, body });
  if (r.status === 401) {
    t = await token(cfg, true);
    r = await call(cfg, method, `${API_PREFIX}${path}`, { bearer: t.token, body });
  }
  if (r.status < 200 || r.status >= 300) throw new SicrediError(problem(r.data, r.status), r.status);
  return r.data as T;
}

/** Testa certificado + credenciais (pede um token). Diz se devoluções estão liberadas. */
export async function checkSicredi(cfg: SicrediConfig): Promise<{ refunds: boolean }> {
  const t = await token(cfg, true);
  return { refunds: t.refunds };
}

// ---------- cobranças ----------

export type Cob = {
  txid: string;
  status: "ATIVA" | "CONCLUIDA" | "REMOVIDA_PELO_USUARIO_RECEBEDOR" | "REMOVIDA_PELO_PSP";
  pixCopiaECola?: string;
  calendario?: { criacao?: string; expiracao?: number };
  valor?: { original?: string };
  pix?: { endToEndId: string; valor: string; horario?: string; devolucoes?: { id: string; status: string; valor: string }[] }[];
};

/** txid (26 a 35 letras/números) a partir do número interno da cobrança. */
export const txidOf = (id: number) => `PH${String(id).padStart(30, "0")}`;
export function idOfTxid(txid: string): number | null {
  const m = /^PH(\d{30})$/.exec(txid);
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const money = (cents: number) => (cents / 100).toFixed(2);

export async function createCob(cfg: SicrediConfig, id: number, p: { cents: number; seconds: number; description: string }): Promise<Cob> {
  return api<Cob>(cfg, "PUT", `/cob/${txidOf(id)}`, {
    calendario: { expiracao: Math.max(60, Math.round(p.seconds)) },
    valor: { original: money(p.cents) },
    chave: cfg.pixKey,
    solicitacaoPagador: p.description.slice(0, 140),
  });
}

export const getCob = (cfg: SicrediConfig, id: number) => api<Cob>(cfg, "GET", `/cob/${txidOf(id)}`);

export const cancelCob = (cfg: SicrediConfig, id: number) => api<Cob>(cfg, "PATCH", `/cob/${txidOf(id)}`, { status: "REMOVIDA_PELO_USUARIO_RECEBEDOR" });

/** Situação no formato que o painel já usa (o mesmo do Mercado Pago). */
export function statusOf(cob: Cob): "pending" | "approved" | "cancelled" {
  if (cob.status === "CONCLUIDA" || (cob.pix?.length ?? 0) > 0) return "approved";
  if (cob.status === "ATIVA") return "pending";
  return "cancelled";
}

/** Devolução (até 90 dias). O mesmo id não devolve duas vezes. */
export async function refundPix(cfg: SicrediConfig, e2eid: string, refundId: string, cents: number) {
  return api<{ id: string; rtrId?: string; status?: string }>(cfg, "PUT", `/pix/${encodeURIComponent(e2eid)}/devolucao/${refundId}`, {
    valor: money(cents),
  });
}

/** Cadastra no Sicredi a URL que recebe o aviso de Pix pago (o Sicredi chama <url>/pix). */
export async function registerWebhook(cfg: SicrediConfig, url: string) {
  await api(cfg, "PUT", `/webhook/${encodeURIComponent(cfg.pixKey)}`, { webhookUrl: url });
}
