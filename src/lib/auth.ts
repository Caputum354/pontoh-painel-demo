import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { q } from "./db";
import { DEMO } from "./demo";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

const PROD = process.env.NODE_ENV === "production";
// "__Host-": o navegador só aceita esse cookie em HTTPS, no domínio exato do painel.
export const SESSION_COOKIE = PROD ? "__Host-ph_session" : "ph_session";
const PENDING_COOKIE = PROD ? "__Host-ph_2fa" : "ph_2fa";

const SESSION_DAYS = 14; // validade máxima de um login
const IDLE_HOURS = 72; // sem usar por 3 dias, precisa entrar de novo
export const MIN_PASSWORD = 10;

/** Nome como a pessoa escreveu, sem espaços sobrando. */
export function cleanName(raw: unknown): string {
  return String(raw ?? "").normalize("NFC").trim().replace(/\s+/g, " ").slice(0, 60);
}

/** Chave usada no login pelo nome: "  Eduardo   GUEDES " e "eduardo guedes" entram na mesma conta. */
export function nameKey(raw: unknown): string {
  return cleanName(raw).toLowerCase();
}

/** E-mail em minúsculas e sem espaços; null se não parecer um e-mail. */
export function normEmail(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
}

export type Role = "dev" | "owner" | "barber";
export const ROLE_LABEL: Record<Role, string> = { dev: "Dev", owner: "Dono", barber: "Barbeiro" };

/** Dev e Dono têm acesso total (ganhos, clientes, ajustes, todas as agendas). */
export const isAdmin = (u: { role: Role }) => u.role === "dev" || u.role === "owner";

export type User = {
  id: number;
  login: string;
  name: string;
  role: Role;
  barber_id: number | null;
  totp_enabled: boolean;
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// ---------- senhas ----------

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(pw, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const got = await scrypt(pw, Buffer.from(salt, "base64url"), expected.length);
  return timingSafeEqual(got, expected);
}

// Gasta o mesmo tempo quando o usuário não existe, para não revelar quais logins existem.
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
export async function verifyPasswordOrDummy(pw: string, stored: string | undefined) {
  const ok = await verifyPassword(pw, stored ?? DUMMY_HASH);
  return Boolean(stored) && ok;
}

// ---------- quem está acessando ----------

export async function requestMeta() {
  const h = await headers();
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  return { ip, userAgent: h.get("user-agent")?.slice(0, 200) ?? null };
}

// ---------- sessões (guardadas no banco; o cookie só leva um código aleatório) ----------

// Demonstração: o banco é em memória e cada servidor da Vercel tem o seu, então o login
// vai num cookie assinado (usuário + validade) em vez de uma linha na tabela de sessões.
const demoToken = (userId: number) => {
  const data = `${userId}.${Date.now() + SESSION_DAYS * 86_400_000}.${randomBytes(8).toString("base64url")}`;
  return `${data}.${sign(data)}`;
};
function readDemoToken(token: string): number | null {
  const i = token.lastIndexOf(".");
  const data = token.slice(0, i);
  const a = Buffer.from(sign(data));
  const b = Buffer.from(token.slice(i + 1));
  if (i < 0 || a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const [uid, exp] = data.split(".").map(Number);
  return exp > Date.now() && Number.isInteger(uid) ? uid : null;
}

export async function startSession(userId: number) {
  const token = DEMO ? demoToken(userId) : randomBytes(32).toString("base64url");
  const { ip, userAgent } = await requestMeta();
  await q(
    `insert into sessions (id, user_id, expires_at, ip, user_agent)
     values ($1, $2, now() + make_interval(days => $3), $4, $5)`,
    [sha256(token), userId, SESSION_DAYS, ip, userAgent],
  );
  await q(`delete from sessions where expires_at < now() or last_seen < now() - make_interval(hours => $1)`, [IDLE_HOURS]);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function currentSessionId(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? sha256(token) : null;
}

export async function endSession() {
  const id = await currentSessionId();
  if (id) await q("delete from sessions where id = $1", [id]);
  // Cookies "__Host-" só são apagados se o aviso vier com os mesmos atributos (Secure, Path=/).
  (await cookies()).set(SESSION_COOKIE, "", { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 0 });
}

/** Derruba os outros aparelhos do usuário (mantém o atual). */
export async function endOtherSessions(userId: number) {
  const id = await currentSessionId();
  await q("delete from sessions where user_id = $1 and id <> coalesce($2, '')", [userId, id]);
}

export const getUser = cache(async (): Promise<User | null> => {
  if (DEMO) {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const uid = token ? readDemoToken(token) : null;
    if (!uid) return null;
    const [u] = await q<User>("select id, login, name, role, barber_id, totp_enabled from users where id = $1", [uid]);
    return u ?? null;
  }
  const id = await currentSessionId();
  if (!id) return null;
  const [row] = await q<User & { stale: boolean }>(
    `select u.id, u.login, u.name, u.role, u.barber_id, u.totp_enabled,
            s.last_seen < now() - interval '5 minutes' as stale
     from sessions s join users u on u.id = s.user_id
     where s.id = $1 and s.expires_at > now() and s.last_seen > now() - make_interval(hours => $2)`,
    [id, IDLE_HOURS],
  );
  if (!row) return null;
  if (row.stale) await q("update sessions set last_seen = now() where id = $1", [id]);
  return { id: row.id, login: row.login, name: row.name, role: row.role, barber_id: row.barber_id, totp_enabled: row.totp_enabled };
});

/**
 * Para páginas e ações do painel. Sem login → tela de entrada.
 * Dev e Dono sem verificação em duas etapas só acessam a tela de Segurança até ativar.
 */
export async function requireUser(opts: { allowNo2fa?: boolean } = {}): Promise<User> {
  const user = await getUser();
  if (!user) redirect("/painel/login");
  if (isAdmin(user) && !user.totp_enabled && !opts.allowNo2fa && !DEMO) redirect("/painel/seguranca");
  return user;
}

/** Só Dev e Dono. */
export async function requireOwner(): Promise<User> {
  const user = await requireUser();
  if (!isAdmin(user)) redirect("/painel");
  return user;
}

export function canManageBarber(user: User, barberId: number) {
  return isAdmin(user) || user.barber_id === barberId;
}

export async function hasAnyUser(): Promise<boolean> {
  const [row] = await q<{ n: number }>("select count(*)::int n from users");
  return row.n > 0;
}

// ---------- etapa do código (entre a senha e o código de 6 dígitos) ----------

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET ausente ou curta (veja .env.example).");
  return s;
}
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");

export async function setPending2fa(userId: number) {
  const data = Buffer.from(JSON.stringify({ u: userId, e: Date.now() + 5 * 60_000 })).toString("base64url");
  (await cookies()).set(PENDING_COOKIE, `${data}.${sign(data)}`, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 300 });
}

export async function readPending2fa(): Promise<number | null> {
  const raw = (await cookies()).get(PENDING_COOKIE)?.value;
  const [data, sig] = raw?.split(".") ?? [];
  if (!data || !sig) return null;
  const a = Buffer.from(sign(data));
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString()) as { u: number; e: number };
    return p.e > Date.now() ? p.u : null;
  } catch {
    return null;
  }
}

export async function clearPending2fa() {
  (await cookies()).set(PENDING_COOKIE, "", { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 0 });
}

// ---------- limite de tentativas ----------

/** 5 erros no mesmo usuário ou 20 do mesmo endereço em 15 min bloqueiam por 15 min. */
export async function isLockedOut(login: string, ip: string | null): Promise<boolean> {
  const [r] = await q<{ by_login: number; by_ip: number }>(
    `select count(*) filter (where login = $1)::int by_login,
            count(*) filter (where ip is not distinct from $2)::int by_ip
     from login_attempts
     where not ok and at > now() - interval '15 minutes' and (login = $1 or ip is not distinct from $2)`,
    [login, ip],
  );
  // Na demonstração o acesso é público: errar a senha não pode trancar o login de todo mundo.
  return (!DEMO && r.by_login >= 5) || r.by_ip >= 20;
}

export async function recordAttempt(login: string, ip: string | null, ok: boolean) {
  await q("insert into login_attempts (login, ip, ok) values ($1, $2, $3)", [login.slice(0, 60), ip, ok]);
  if (ok) await q("delete from login_attempts where at < now() - interval '30 days'");
}
