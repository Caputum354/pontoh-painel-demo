// A barbearia funciona no horário de Brasília (sem horário de verão desde 2019).
export const TZ = "America/Sao_Paulo";
const OFFSET = "-03:00";

/** Intervalo entre horários oferecidos na agenda, em minutos. */
export const SLOT_STEP = 15;
/** Até quantos dias à frente o cliente pode marcar. */
export const BOOKING_DAYS = 30;

const pad = (n: number) => String(n).padStart(2, "0");

/** Data de hoje no fuso da loja, "AAAA-MM-DD". */
export function todayLocal(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Minutos desde meia-noite agora, no fuso da loja. */
export function nowMinutes(now = new Date()): number {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(now)
    .split(":")
    .map(Number);
  return h * 60 + m;
}

export function isDay(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado. */
export function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

/** Timestamp com fuso para o Postgres. */
export function toTimestamp(day: string, min: number): string {
  return `${day}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00${OFFSET}`;
}

/** 570 → "09:30" */
export function fmtMin(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

/** "09:30" → 570. Retorna null se inválido. */
export function parseHHMM(s: unknown): number | null {
  if (typeof s !== "string" || !/^\d{1,2}:\d{2}$/.test(s)) return null;
  const [h, m] = s.split(":").map(Number);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const WEEKDAYS_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "terça, 2 de dezembro" */
export function fmtDayLong(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${WEEKDAYS[weekdayOf(day)].toLowerCase()}, ${d} de ${MONTHS_LONG[m - 1]}`;
}

/** { wd: "ter", d: 2, m: "dez" } */
export function dayParts(day: string) {
  const [, m, d] = day.split("-").map(Number);
  return { wd: WEEKDAYS_SHORT[weekdayOf(day)], d, m: MONTHS[m - 1] };
}

/** 4000 → "R$ 40" · 4050 → "R$ 40,50" */
export function fmtMoney(cents: number): string {
  const v = cents / 100;
  return `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** Só dígitos, com 55 na frente. Retorna null se não parecer celular/fixo brasileiro. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let d = raw.replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^55\d{10,11}$/.test(d) ? d : null;
}

/** "5584999998888" → "(84) 99999-8888" */
export function fmtPhone(p: string): string {
  const d = p.startsWith("55") ? p.slice(2) : p;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return p;
}
