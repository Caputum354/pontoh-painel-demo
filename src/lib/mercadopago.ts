import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import { audit } from "./audit";
import { pgCode, q } from "./db";
import { fmtMoney, todayLocal } from "./time";
import { cancelCob, createCob, getCob, getSicredi, refundPix, SicrediError, statusOf, type SicrediConfig } from "./sicredi";
import { openSecret, sealSecret } from "./totp";

// Pix com QR dinâmico (site e balcão), confirmação automática e devoluções.
// Dois intermediadores possíveis, escolhidos em Ajustes: Mercado Pago ou Sicredi (API Pix do Banco Central).
// As credenciais são enviadas pelo dono em Ajustes e guardadas criptografadas no banco.
// Todo aviso (webhook) é só uma "campainha": a situação real é sempre consultada na API.
// Cada cobrança guarda o intermediador que a criou (mp_payments.provider), então trocar em Ajustes não quebra as antigas.

const API =
  process.env.NODE_ENV !== "production" && process.env.MP_API_BASE ? process.env.MP_API_BASE : "https://api.mercadopago.com";

export type PixProvider = "mercadopago" | "sicredi";
export const PROVIDER_LABEL: Record<PixProvider, string> = { mercadopago: "Mercado Pago", sicredi: "Sicredi" };

export type PixPolicy = "never" | "quimicas" | "always";
export type PixMode = "full" | "deposit";

type Stored = {
  provider?: PixProvider;
  token?: string; // selado
  secret?: string; // selado
  publicKey?: string | null;
  policy?: PixPolicy;
  mode?: PixMode;
  depositPct?: number;
  minutes?: number;
  payerEmail?: string;
  account?: string | null;
};

export type MpSettings = {
  /** Intermediador escolhido para os Pix novos. */
  provider: PixProvider;
  label: string;
  /** O escolhido está configurado (pode cobrar Pix online). */
  ready: boolean;
  sicredi: SicrediConfig | null;
  token: string | null;
  secret: string | null;
  publicKey: string | null;
  policy: PixPolicy;
  mode: PixMode;
  depositPct: number;
  minutes: number;
  payerEmail: string;
  account: string | null;
};

export const MP_DEFAULTS = { policy: "never" as PixPolicy, mode: "full" as PixMode, depositPct: 30, minutes: 15, payerEmail: "clientes@pontoh.com.br" };

async function readStored(): Promise<Stored> {
  const [row] = await q<{ value: Stored }>("select value from settings where key = 'mercadopago'");
  return row?.value ?? {};
}

async function writeStored(v: Stored) {
  await q(
    `insert into settings (key, value, updated_at) values ('mercadopago', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(v)],
  );
}

export async function getMp(): Promise<MpSettings> {
  const [s, sicredi] = await Promise.all([readStored(), getSicredi()]);
  const provider = s.provider ?? "mercadopago";
  const token = s.token ? openSecret(s.token) : null;
  return {
    provider,
    label: PROVIDER_LABEL[provider],
    ready: provider === "sicredi" ? Boolean(sicredi) : Boolean(token),
    sicredi,
    token,
    secret: s.secret ? openSecret(s.secret) : null,
    publicKey: s.publicKey ?? null,
    policy: s.policy ?? MP_DEFAULTS.policy,
    mode: s.mode ?? MP_DEFAULTS.mode,
    depositPct: s.depositPct ?? MP_DEFAULTS.depositPct,
    minutes: s.minutes ?? MP_DEFAULTS.minutes,
    payerEmail: s.payerEmail || MP_DEFAULTS.payerEmail,
    account: s.account ?? null,
  };
}

/** Salva credenciais (campo vazio = mantém a atual). */
export async function saveMpCredentials(c: { token?: string; secret?: string; publicKey?: string; account?: string | null }) {
  const s = await readStored();
  if (c.token) s.token = sealSecret(c.token);
  if (c.secret) s.secret = sealSecret(c.secret);
  if (c.publicKey !== undefined) s.publicKey = c.publicKey || null;
  if (c.account !== undefined) s.account = c.account;
  await writeStored(s);
}

export async function removeMpCredentials() {
  const s = await readStored();
  delete s.token;
  delete s.secret;
  s.publicKey = null;
  s.account = null;
  await writeStored(s);
}

export async function saveProvider(provider: PixProvider) {
  const s = await readStored();
  await writeStored({ ...s, provider });
}

export async function saveMpPolicy(p: { policy: PixPolicy; mode: PixMode; depositPct: number; minutes: number; payerEmail: string }) {
  const s = await readStored();
  await writeStored({ ...s, ...p });
}

/** O que o site precisa saber (nada secreto). null = sem cobrança online. */
export async function publicPaymentInfo() {
  const mp = await getMp();
  if (!mp.ready || mp.policy === "never") return null;
  return { policy: mp.policy, mode: mp.mode, depositPct: mp.depositPct, minutes: mp.minutes };
}

export function needsPix(mp: MpSettings, categories: string[]) {
  if (!mp.ready) return false;
  if (mp.policy === "always") return true;
  if (mp.policy === "quimicas") return categories.includes("quimica");
  return false;
}

/** Valor cobrado no agendamento: inteiro ou sinal (mínimo R$ 1). */
export function chargeFor(mp: MpSettings, priceCents: number) {
  if (mp.mode !== "deposit") return priceCents;
  return Math.min(priceCents, Math.max(100, Math.round((priceCents * mp.depositPct) / 100)));
}

// ---------- API ----------

export class MpError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function mpFetch<T>(token: string, path: string, init: { method?: string; body?: unknown; idempotency?: string } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.idempotency ? { "x-idempotency-key": init.idempotency } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as T & { message?: string };
  if (!res.ok) {
    const msg = res.status === 401 || res.status === 403 ? "O Mercado Pago recusou o Access Token. Confira as credenciais em Ajustes." : (data?.message ?? `erro ${res.status}`);
    throw new MpError(msg, res.status);
  }
  return data;
}

/** Confere o token e devolve o nome da conta (para mostrar em Ajustes). */
export async function checkToken(token: string): Promise<string> {
  const me = await mpFetch<{ id: number; nickname?: string; email?: string }>(token, "/users/me");
  return me.nickname || me.email || String(me.id);
}

type MpPayment = {
  id: number;
  status: string; // pending, approved, authorized, in_process, rejected, cancelled, refunded, charged_back
  status_detail?: string;
  external_reference?: string;
  transaction_amount?: number;
  transaction_amount_refunded?: number;
  date_of_expiration?: string;
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string; ticket_url?: string } };
};

/** "2026-12-02T15:30:00.000-03:00" (formato que o Mercado Pago aceita). */
function mpDate(ms: number) {
  return new Date(ms - 3 * 3600_000).toISOString().replace("Z", "-03:00");
}

/** Erros do Sicredi viram MpError (as telas já sabem mostrar). */
async function sx<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SicrediError) throw new MpError(err.message, err.status);
    throw err;
  }
}

type Created = {
  id: number;
  provider: PixProvider;
  status: string;
  statusDetail: string | null;
  qrCode: string;
  qrBase64: string;
  ticketUrl: string | null;
  expiresAt: string | null;
};

async function createPix(
  mp: MpSettings,
  p: { cents: number; description: string; ref: string; payerName: string; expiresAt: number },
): Promise<Created> {
  if (!mp.ready) throw new MpError(`${mp.label} não configurado.`, 400);
  if (mp.provider === "sicredi" && mp.sicredi) {
    const cfg = mp.sicredi;
    const [{ id }] = await q<{ id: string }>("select nextval('pix_charge_seq')::text as id");
    const n = Number(id);
    // No Sicredi o QR vence exatamente no prazo do painel (mínimo 1 minuto).
    const seconds = Math.max(60, Math.round((p.expiresAt - Date.now()) / 1000));
    const cob = await sx(() => createCob(cfg, n, { cents: p.cents, seconds, description: p.description }));
    const qrCode = cob.pixCopiaECola ?? "";
    if (!qrCode) throw new MpError("O Sicredi não devolveu o código Pix.", 502);
    const qrBase64 = (await QRCode.toDataURL(qrCode, { margin: 1, width: 440 })).split(",")[1] ?? "";
    return { id: n, provider: "sicredi", status: "pending", statusDetail: cob.status, qrCode, qrBase64, ticketUrl: null, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() };
  }
  if (!mp.token) throw new MpError("Mercado Pago não configurado.", 400);
  const [first, ...rest] = p.payerName.trim().split(/\s+/);
  const pay = await mpFetch<MpPayment>(mp.token, "/v1/payments", {
    method: "POST",
    idempotency: randomUUID(),
    body: {
      transaction_amount: Number((p.cents / 100).toFixed(2)),
      description: p.description.slice(0, 120),
      payment_method_id: "pix",
      external_reference: p.ref,
      // O Pix do Mercado Pago aceita vencimento entre 30 min e 30 dias; o prazo curto (ex.: 15 min) é controlado pelo painel.
      date_of_expiration: mpDate(Math.max(p.expiresAt, Date.now() + 31 * 60_000)),
      payer: { email: mp.payerEmail, first_name: first || "Cliente", last_name: rest.join(" ") || undefined },
      statement_descriptor: "PONTOH",
    },
  });
  const qr = pay.point_of_interaction?.transaction_data ?? {};
  return {
    id: pay.id,
    provider: "mercadopago",
    status: pay.status,
    statusDetail: pay.status_detail ?? null,
    qrCode: qr.qr_code ?? "",
    qrBase64: qr.qr_code_base64 ?? "",
    ticketUrl: qr.ticket_url ?? null,
    expiresAt: pay.date_of_expiration ?? null,
  };
}

// ---------- cobranças ----------

type Row = {
  id: string;
  provider: PixProvider;
  e2eid: string | null;
  appointment_id: number | null;
  kind: "site" | "balcao";
  amount_cents: number;
  tip_cents: number;
  discount_cents: number | null;
  status: string;
  refunded_cents: number;
  user_id: number | null;
};

/** Pix do agendamento pelo site. Guarda a cobrança ligada ao horário. */
export async function createSitePix(
  mp: MpSettings,
  a: { id: number; cents: number; serviceName: string; clientName: string; deadlineMs: number },
) {
  const pay = await createPix(mp, {
    cents: a.cents,
    description: `Ponto.H · ${a.serviceName}`,
    ref: `ph-site-${a.id}`,
    payerName: a.clientName,
    expiresAt: a.deadlineMs,
  });
  await q(
    `insert into mp_payments (id, provider, appointment_id, kind, amount_cents, status, status_detail, qr_code, qr_base64, ticket_url, expires_at, checked_at)
     values ($1, $2, $3, 'site', $4, $5, $6, $7, $8, $9, $10, now())`,
    [pay.id, pay.provider, a.id, a.cents, pay.status, pay.statusDetail, pay.qrCode || null, pay.qrBase64 || null, pay.ticketUrl, pay.expiresAt],
  );
  return { mpId: pay.id, qrCode: pay.qrCode, qrBase64: pay.qrBase64, ticketUrl: pay.ticketUrl };
}

/** Pix dinâmico no balcão: confirma sozinho quando o cliente paga. */
export async function createCounterPix(
  mp: MpSettings,
  a: { id: number; amount: number; tip: number; discount: number; serviceName: string; clientName: string; userId: number },
) {
  const pay = await createPix(mp, {
    cents: a.amount + a.tip,
    description: `Ponto.H · ${a.serviceName}`,
    ref: `ph-balcao-${a.id}`,
    payerName: a.clientName,
    expiresAt: Date.now() + 31 * 60_000,
  });
  await q(
    `insert into mp_payments (id, provider, appointment_id, kind, amount_cents, tip_cents, discount_cents, status, status_detail, qr_code, qr_base64, ticket_url, expires_at, user_id, checked_at)
     values ($1, $2, $3, 'balcao', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())`,
    [pay.id, pay.provider, a.id, a.amount, a.tip, a.discount, pay.status, pay.statusDetail, pay.qrCode || null, pay.qrBase64 || null, pay.ticketUrl, pay.expiresAt, a.userId],
  );
  return { mpId: pay.id, qrCode: pay.qrCode, qrBase64: pay.qrBase64 };
}

/** Consulta o pagamento no intermediador que o criou e aplica o resultado. Só mexe em cobranças criadas por este painel. */
export async function syncPayment(mpId: number, mpIn?: MpSettings): Promise<string | null> {
  if (!Number.isSafeInteger(mpId) || mpId <= 0) return null;
  const [row] = await q<Row>("select * from mp_payments where id = $1", [mpId]);
  if (!row) return null;
  const mp = mpIn ?? (await getMp());
  let status: string;
  let detail: string | null;
  let e2eid: string | null = null;
  if (row.provider === "sicredi") {
    if (!mp.sicredi) return row.status;
    const cob = await sx(() => getCob(mp.sicredi!, mpId));
    status = statusOf(cob);
    detail = cob.status;
    e2eid = cob.pix?.[0]?.endToEndId ?? null;
  } else {
    if (!mp.token) return row.status;
    const pay = await mpFetch<MpPayment>(mp.token, `/v1/payments/${mpId}`);
    status = pay.status;
    detail = pay.status_detail ?? null;
  }
  // Uma devolução feita pelo painel já marcou "refunded"; não volta para "approved".
  await q(
    `update mp_payments set status = case when status = 'refunded' then status else $2 end, status_detail = $3, updated_at = now(), checked_at = now(),
       paid_at = case when $2 = 'approved' then coalesce(paid_at, now()) else paid_at end,
       e2eid = coalesce($4, e2eid)
     where id = $1`,
    [mpId, status, detail, e2eid],
  );
  if (status === "approved") await onApproved({ ...row, e2eid: e2eid ?? row.e2eid }, mp);
  return status;
}

async function insertPayment(v: {
  kind: "entrada" | "saida";
  category: string;
  method: string;
  cents: number;
  appointmentId: number | null;
  barberId: number | null;
  userId: number | null;
  description: string;
  ref: string;
}) {
  const r = await q<{ id: number }>(
    `insert into payments (day, kind, category, method, amount_cents, appointment_id, barber_id, user_id, description, mp_ref)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     on conflict (mp_ref) where mp_ref is not null do nothing returning id`,
    [todayLocal(), v.kind, v.category, v.method, v.cents, v.appointmentId, v.barberId, v.userId, v.description.slice(0, 200), v.ref],
  );
  return r.length > 0;
}

async function apptInfo(id: number) {
  const [a] = await q<{ id: number; barber_id: number; status: string; pay_status: string | null; service_name: string; client_name: string; at: string }>(
    `select a.id, a.barber_id, a.status, a.pay_status, a.service_name, c.name client_name,
            to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') at
     from appointments a join clients c on c.id = a.client_id where a.id = $1`,
    [id],
  );
  return a;
}

/** Pix aprovado: lança no Caixa (uma vez só) e marca o horário como pago. */
async function onApproved(row: Row, mp: MpSettings) {
  if (!row.appointment_id) return;
  const a = await apptInfo(row.appointment_id);
  if (!a) return;
  const mpId = Number(row.id);

  if (row.kind === "balcao") {
    const first = await insertPayment({
      kind: "entrada",
      category: "atendimento",
      method: "pix",
      cents: row.amount_cents,
      appointmentId: a.id,
      barberId: a.barber_id,
      userId: row.user_id,
      description: `${a.service_name} · ${a.client_name} (Pix ${PROVIDER_LABEL[row.provider]})`,
      ref: `pay:${mpId}`,
    });
    if (!first) return;
    if (row.tip_cents > 0) {
      await insertPayment({
        kind: "entrada",
        category: "gorjeta",
        method: "pix",
        cents: row.tip_cents,
        appointmentId: a.id,
        barberId: a.barber_id,
        userId: row.user_id,
        description: `Gorjeta · ${a.client_name} (Pix ${PROVIDER_LABEL[row.provider]})`,
        ref: `pay:${mpId}:tip`,
      });
    }
    if (row.discount_cents !== null) await q("update appointments set discount_cents = $2 where id = $1", [a.id, row.discount_cents]);
    await audit(null, `Pix do balcão confirmado pelo ${PROVIDER_LABEL[row.provider]}`, `${a.at} · ${a.client_name} · ${fmtMoney(row.amount_cents + row.tip_cents)}`);
    return;
  }

  // Pix do site
  const first = await insertPayment({
    kind: "entrada",
    category: "atendimento",
    method: "online",
    cents: row.amount_cents,
    appointmentId: a.id,
    barberId: a.barber_id,
    userId: null,
    description: `${a.service_name} · ${a.client_name} (Pix no agendamento)`,
    ref: `pay:${mpId}`,
  });
  if (!first) return;
  const wasExpired = a.pay_status === "expired";
  await q("update appointments set pay_status = 'paid' where id = $1 and pay_status in ('pending', 'expired')", [a.id]);
  if (wasExpired && a.status === "cancelado") {
    // Pagou depois do prazo: devolve o horário se ainda estiver livre; se não, devolve o dinheiro.
    try {
      await q("update appointments set status = 'marcado' where id = $1", [a.id]);
      await audit(null, "Pix do site pago depois do prazo: horário reativado", `${a.at} · ${a.client_name} · ${fmtMoney(row.amount_cents)}`);
    } catch (err) {
      if (pgCode(err) !== "23P01") throw err;
      await refundAppointment(a.id, null, mp).catch((e) => console.error("devolução automática falhou", e));
      await audit(null, "Pix do site pago depois do prazo: horário já ocupado, valor devolvido", `${a.at} · ${a.client_name}`);
    }
    return;
  }
  await audit(null, `Pix do site confirmado pelo ${PROVIDER_LABEL[row.provider]}`, `${a.at} · ${a.client_name} · ${fmtMoney(row.amount_cents)}`);
}

/** Cancela no intermediador um Pix que ainda não foi pago (para o QR parar de funcionar). Nunca derruba a ação. */
async function cancelPix(mp: MpSettings, mpId: number, provider: PixProvider) {
  try {
    if (provider === "sicredi") {
      if (!mp.sicredi) return;
      await cancelCob(mp.sicredi, mpId);
    } else {
      if (!mp.token) return;
      await mpFetch(mp.token, `/v1/payments/${mpId}`, { method: "PUT", body: { status: "cancelled" } });
    }
    await q("update mp_payments set status = 'cancelled', updated_at = now() where id = $1 and status in ('pending', 'in_process')", [mpId]);
  } catch (err) {
    console.error("não consegui cancelar o Pix", mpId, err);
  }
}

/** Cancela os Pix pendentes de um horário (horário cancelado à mão). */
export async function cancelPendingPix(appointmentId: number) {
  const rows = await q<{ id: string; provider: PixProvider }>(
    "select id, provider from mp_payments where appointment_id = $1 and status in ('pending', 'in_process')",
    [appointmentId],
  );
  if (!rows.length) return;
  const mp = await getMp();
  for (const r of rows) await cancelPix(mp, Number(r.id), r.provider);
}

/**
 * Horários do site que não foram pagos no prazo: confere no Mercado Pago (pode ter acabado de pagar),
 * depois cancela e libera os que continuam sem pagamento. Roda sempre que alguém olha a agenda ou os horários.
 */
export async function expireOverdue() {
  const overdue = await q<{ id: number; mp_id: string | null; provider: PixProvider | null }>(
    `select a.id, m.id as mp_id, m.provider from appointments a
     left join mp_payments m on m.appointment_id = a.id and m.kind = 'site' and m.status in ('pending', 'in_process')
     where a.pay_status = 'pending' and a.pay_deadline < now() limit 20`,
  );
  if (!overdue.length) return;
  const mp = await getMp();
  for (const o of overdue) {
    if (o.mp_id) await syncPayment(Number(o.mp_id), mp).catch((err) => console.error("consulta do Pix falhou", err));
  }
  const expired = await q<{ id: number }>(
    `update appointments set status = 'cancelado', pay_status = 'expired'
     where pay_status = 'pending' and pay_deadline < now() and id = any($1::int[]) returning id`,
    [overdue.map((o) => o.id)],
  );
  for (const e of expired) {
    const a = await apptInfo(e.id);
    for (const o of overdue.filter((x) => x.id === e.id && x.mp_id)) await cancelPix(mp, Number(o.mp_id), o.provider ?? "mercadopago");
    await audit(null, "Horário liberado: Pix não pago no prazo", a ? `${a.at} · ${a.client_name} · ${a.service_name}` : `#${e.id}`);
  }
}

/** Confere no intermediador os Pix ainda pendentes que não foram consultados há algum tempo (caso o aviso não chegue). */
export async function syncStale(appointmentIds?: number[]) {
  const rows = await q<{ id: string }>(
    `select id from mp_payments
     where status in ('pending', 'in_process') and created_at > now() - interval '2 days'
       and coalesce(checked_at, created_at) < now() - interval '20 seconds'
       ${appointmentIds ? "and appointment_id = any($1::int[])" : ""}
     order by created_at desc limit 5`,
    appointmentIds ? [appointmentIds] : [],
  );
  if (!rows.length) return;
  const mp = await getMp();
  for (const r of rows) await syncPayment(Number(r.id), mp).catch((err) => console.error("consulta do Pix falhou", err));
}

/** Mantém a agenda em dia: libera os vencidos e confere os pendentes. Nunca derruba a página. */
export async function housekeeping(appointmentIds?: number[]) {
  try {
    await expireOverdue();
    await syncStale(appointmentIds);
  } catch (err) {
    console.error("rotina do Pix online falhou", err);
  }
}

// ---------- situação para o site e para o balcão ----------

export async function statusByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [a] = await q<{ id: number; pay_status: string | null; deadline: string | null; status: string }>(
    "select id, pay_status, pay_deadline as deadline, status from appointments where pay_token = $1",
    [token],
  );
  if (!a) return null;
  if (a.pay_status === "pending") {
    const [m] = await q<{ id: string; fresh: boolean }>(
      `select id, coalesce(checked_at, created_at) > now() - interval '5 seconds' as fresh from mp_payments
       where appointment_id = $1 and kind = 'site' order by created_at desc limit 1`,
      [a.id],
    );
    if (m && !m.fresh) await syncPayment(Number(m.id)).catch((err) => console.error("consulta do Pix falhou", err));
    await expireOverdue().catch(() => {});
    const [now] = await q<{ pay_status: string | null; status: string }>("select pay_status, status from appointments where id = $1", [a.id]);
    return { payStatus: now.pay_status, status: now.status, deadline: a.deadline };
  }
  return { payStatus: a.pay_status, status: a.status, deadline: a.deadline };
}

/** Situação de um Pix do balcão (consulta o intermediador se preciso). */
export async function counterStatus(mpId: number) {
  const [row] = await q<{ status: string; fresh: boolean }>(
    "select status, coalesce(checked_at, created_at) > now() - interval '3 seconds' as fresh from mp_payments where id = $1 and kind = 'balcao'",
    [mpId],
  );
  if (!row) return null;
  if (row.status === "approved" || row.fresh) return row.status;
  return (await syncPayment(mpId)) ?? row.status;
}

/** Quanto ainda dá para devolver pelo intermediador (Mercado Pago ou Sicredi), por horário. */
export async function refundableByAppointment(ids: number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const rows = await q<{ appointment_id: number; cents: number }>(
    `select appointment_id, sum(amount_cents + tip_cents - refunded_cents)::int as cents from mp_payments
     where appointment_id = any($1::int[]) and status = 'approved' group by appointment_id`,
    [ids],
  );
  return new Map(rows.filter((r) => r.cents > 0).map((r) => [r.appointment_id, r.cents]));
}

/** Devolve ao cliente tudo o que foi pago online neste horário (valor inteiro ou sinal), pelo intermediador de cada Pix. */
export async function refundAppointment(appointmentId: number, user: { id: number; name: string } | null, mpIn?: MpSettings) {
  const mp = mpIn ?? (await getMp());
  const a = await apptInfo(appointmentId);
  if (!a) throw new MpError("Horário não encontrado.", 404);
  const rows = await q<Row>(
    "select * from mp_payments where appointment_id = $1 and status = 'approved' and amount_cents + tip_cents > refunded_cents order by created_at",
    [appointmentId],
  );
  if (!rows.length) throw new MpError("Não há pagamento online para devolver neste horário.", 400);
  let total = 0;
  const labels = new Set<string>();
  for (const r of rows) {
    const cents = r.amount_cents + r.tip_cents - r.refunded_cents;
    let refundRef: string;
    if (r.provider === "sicredi") {
      if (!mp.sicredi) throw new MpError("Envie as credenciais do Sicredi em Ajustes para devolver pelo painel.", 400);
      let e2eid = r.e2eid;
      if (!e2eid) {
        await syncPayment(Number(r.id), mp);
        [{ e2eid }] = await q<{ e2eid: string | null }>("select e2eid from mp_payments where id = $1", [r.id]);
      }
      if (!e2eid) throw new MpError("O Sicredi ainda não informou o Pix recebido. Tente de novo em instantes.", 409);
      // Mesmo id se tentar de novo: o Sicredi não devolve duas vezes.
      const id = `D${r.id}R${r.refunded_cents}`;
      await sx(() => refundPix(mp.sicredi!, e2eid!, id, cents));
      refundRef = `sicredi:${id}`;
    } else {
      if (!mp.token) throw new MpError("Cole as credenciais do Mercado Pago em Ajustes para devolver pelo painel.", 400);
      const refund = await mpFetch<{ id: number; status?: string }>(mp.token, `/v1/payments/${r.id}/refunds`, {
        method: "POST",
        // Mesma chave se tentar de novo: o Mercado Pago não devolve duas vezes.
        idempotency: `ph-ref-${r.id}-${r.refunded_cents}`,
        body: { amount: Number((cents / 100).toFixed(2)) },
      });
      refundRef = String(refund.id ?? `${r.id}-${r.refunded_cents}`);
    }
    labels.add(PROVIDER_LABEL[r.provider]);
    await q(
      `update mp_payments set refunded_cents = refunded_cents + $2, updated_at = now(),
         status = case when refunded_cents + $2 >= amount_cents + tip_cents then 'refunded' else status end
       where id = $1`,
      [r.id, cents],
    );
    await insertPayment({
      kind: "saida",
      category: "devolucao",
      method: r.kind === "site" ? "online" : "pix",
      cents,
      appointmentId,
      barberId: a.barber_id,
      userId: user?.id ?? null,
      description: `Devolução · ${a.client_name} (${PROVIDER_LABEL[r.provider]})`,
      ref: `ref:${refundRef}`,
    });
    total += cents;
  }
  await q("update appointments set pay_status = 'refunded' where id = $1 and pay_status is not null", [appointmentId]);
  await audit(user, `Devolveu pagamento pelo ${[...labels].join(" e ")}`, `${a.at} · ${a.client_name} · ${fmtMoney(total)}`);
  return total;
}

// ---------- aviso (webhook) ----------

/**
 * Confere a assinatura x-signature do aviso: HMAC-SHA256 (hex) do texto
 * "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" com a assinatura secreta (partes ausentes ficam de fora).
 */
export function validSignature(secret: string, header: string | null, requestId: string | null, dataId: string | null): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const [k, ...v] = p.split("=");
      return [k.trim(), v.join("=").trim()];
    }),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  let manifest = "";
  if (dataId) manifest += `id:${/^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;
  const expected = Buffer.from(createHmac("sha256", secret).update(manifest).digest("hex"));
  const got = Buffer.from(v1);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export async function noteWebhook(ok: boolean, detail: string) {
  try {
    await q(
      `insert into settings (key, value, updated_at) values ('mp_webhook_last', $1::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [JSON.stringify({ ok, detail: detail.slice(0, 120), at: new Date().toISOString() })],
    );
  } catch {}
}

export async function lastWebhook() {
  const [row] = await q<{ value: { ok: boolean; detail: string; at: string } }>("select value from settings where key = 'mp_webhook_last'");
  return row?.value ?? null;
}
