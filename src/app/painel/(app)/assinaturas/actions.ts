"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { canManageBarber, requireOwner, requireUser } from "@/lib/auth";
import { METHOD_LABEL, METHODS, parseMoney, type Method } from "@/lib/caixa";
import { q } from "@/lib/db";
import { notifySite } from "@/lib/integration";
import { activeSubsFor, coveredServices } from "@/lib/subscriptions";
import { fmtMoney, isDay, normalizePhone, TZ, todayLocal } from "@/lib/time";
import type { FormState } from "../../actions";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const refresh = () => revalidatePath("/painel", "layout");

// ---------- planos ----------

export async function savePlan(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("id")) || null;
  const name = str(f, "name", 60);
  const price = parseMoney(f.get("price"));
  const description = String(f.get("description") ?? "").trim().slice(0, 300) || null;
  if (!name) return { error: "Informe o nome do plano." };
  if (!price) return { error: "Informe o valor da mensalidade. Ex.: 130 ou 249,90" };
  const services = await q<{ id: number; name: string }>("select id, name from services");
  const items = services
    .map((s) => ({ id: s.id, name: s.name, qty: Number(f.get(`qty_${s.id}`) || 0) }))
    .filter((s) => Number.isInteger(s.qty) && s.qty > 0 && s.qty < 100);
  const active = id ? f.get("active") === "on" : true;
  const site = f.get("show_on_site") === "on";

  let planId = id;
  if (id) {
    await q("update plans set name = $2, price_cents = $3, description = $4, active = $5, show_on_site = $6 where id = $1", [id, name, price, description, active, site]);
    await q("delete from plan_items where plan_id = $1", [id]);
  } else {
    const [row] = await q<{ id: number }>(
      "insert into plans (name, price_cents, description, show_on_site, sort) values ($1, $2, $3, $4, coalesce((select max(sort) from plans), 0) + 1) returning id",
      [name, price, description, site],
    );
    planId = row.id;
  }
  for (const it of items) await q("insert into plan_items (plan_id, service_id, qty) values ($1, $2, $3)", [planId, it.id, it.qty]);
  await audit(user, id ? "Alterou plano de assinatura" : "Criou plano de assinatura", `${name} · ${fmtMoney(price)} · ${items.map((i) => `${i.qty}× ${i.name}`).join(", ") || "sem serviços"}`);
  refresh();
  await notifySite();
  return { ok: id ? "Plano salvo." : "Plano criado." };
}

// ---------- assinantes ----------

/** Pega o cliente pelo telefone (ou cria). Não troca o nome de quem já existe. */
async function clientByPhone(name: string, phone: string): Promise<number> {
  const [c] = await q<{ id: number }>(
    `insert into clients (name, phone) values ($1, $2) on conflict (phone) do update set phone = excluded.phone returning id`,
    [name, phone],
  );
  return c.id;
}

export async function createSubscription(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const name = str(f, "name", 80);
  const phone = normalizePhone(String(f.get("phone") ?? ""));
  const planId = Number(f.get("plan_id"));
  const dueDay = Number(f.get("due_day"));
  const started = String(f.get("started_on") ?? "") || todayLocal();
  const priceRaw = String(f.get("price") ?? "").trim();
  if (!name) return { error: "Informe o nome do cliente." };
  if (!phone) return { error: "WhatsApp inválido. Ex.: (11) 99999-8888" };
  if (!isDay(started)) return { error: "Data de início inválida." };
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) return { error: "Dia de vencimento entre 1 e 31." };
  const [plan] = await q<{ id: number; name: string; price_cents: number }>("select id, name, price_cents from plans where id = $1", [planId]);
  if (!plan) return { error: "Escolha o plano." };
  const price = priceRaw ? parseMoney(priceRaw) : plan.price_cents;
  if (!price) return { error: "Valor da mensalidade inválido." };

  const clientId = await clientByPhone(name, phone);
  const [dup] = await q("select 1 from subscriptions where client_id = $1 and status = 'ativa'", [clientId]);
  if (dup) return { error: "Este cliente já tem uma assinatura ativa. Edite a que existe." };
  await q(
    "insert into subscriptions (client_id, plan_id, price_cents, due_day, started_on) values ($1, $2, $3, $4, $5)",
    [clientId, plan.id, price, dueDay, started],
  );
  await audit(user, "Cadastrou assinante", `${name} · ${plan.name} · ${fmtMoney(price)} · vence dia ${dueDay}`);
  refresh();
  return { ok: "Assinante cadastrado. A mensalidade do mês já aparece na lista." };
}

export async function updateSubscription(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("id"));
  const planId = Number(f.get("plan_id"));
  const dueDay = Number(f.get("due_day"));
  const price = parseMoney(f.get("price"));
  const status = String(f.get("status"));
  const notes = String(f.get("notes") ?? "").trim().slice(0, 300) || null;
  if (!["ativa", "pausada", "cancelada"].includes(status)) return { error: "Situação inválida." };
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) return { error: "Dia de vencimento entre 1 e 31." };
  if (!price) return { error: "Valor da mensalidade inválido." };
  const [row] = await q<{ client: string; old_status: string }>(
    `update subscriptions s set plan_id = $2, due_day = $3, price_cents = $4, notes = $5, status = $6,
            ended_on = case when $6 = 'cancelada' then coalesce(s.ended_on, (now() at time zone '${TZ}')::date) end, updated_at = now()
      from clients c, (select status as old_status from subscriptions where id = $1) o
      where s.id = $1 and c.id = s.client_id
      returning c.name as client, o.old_status`,
    [id, planId, dueDay, price, notes, status],
  );
  if (!row) return { error: "Assinatura não encontrada." };
  // Mensalidades ainda não pagas acompanham o valor novo; se saiu do plano, as futuras em aberto somem.
  await q("update subscription_charges set amount_cents = $2 where subscription_id = $1 and paid_at is null", [id, price]);
  if (status !== "ativa") await q("delete from subscription_charges where subscription_id = $1 and paid_at is null and due_on > $2", [id, todayLocal()]);
  await audit(user, "Alterou assinante", `${row.client} · ${status}${row.old_status !== status ? ` (era ${row.old_status})` : ""} · ${fmtMoney(price)} · dia ${dueDay}`);
  refresh();
  return { ok: "Salvo." };
}

// ---------- mensalidades ----------

export async function receiveCharge(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("charge_id"));
  const method = String(f.get("method")) as Method;
  if (!(METHODS as readonly string[]).includes(method)) return { error: "Escolha a forma de pagamento." };
  const [c] = await q<{ amount_cents: number; paid_at: string | null; client: string; plan: string; due: string }>(
    `select ch.amount_cents, ch.paid_at, cl.name as client, p.name as plan, to_char(ch.due_on, 'DD/MM') as due
       from subscription_charges ch join subscriptions s on s.id = ch.subscription_id
       join clients cl on cl.id = s.client_id join plans p on p.id = s.plan_id where ch.id = $1`,
    [id],
  );
  if (!c) return { error: "Mensalidade não encontrada." };
  if (c.paid_at) return { error: "Esta mensalidade já está paga." };
  const [pay] = await q<{ id: number }>(
    `insert into payments (day, kind, category, method, amount_cents, user_id, description)
     values ($1, 'entrada', 'assinatura', $2, $3, $4, $5) returning id`,
    [todayLocal(), method, c.amount_cents, user.id, `Mensalidade ${c.plan} (venc. ${c.due}) · ${c.client}`],
  );
  await q("update subscription_charges set paid_at = now(), method = $2, payment_id = $3 where id = $1", [id, method, pay.id]);
  await audit(user, "Recebeu mensalidade", `${c.client} · ${c.plan} · ${fmtMoney(c.amount_cents)} ${METHOD_LABEL[method]}`);
  refresh();
  return { ok: "Recebido." };
}

export async function undoCharge(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("charge_id"));
  const [c] = await q<{ payment_id: number | null; client: string }>(
    `update subscription_charges ch set paid_at = null, method = null, payment_id = null
       from subscriptions s, clients cl, (select payment_id from subscription_charges where id = $1) old
      where ch.id = $1 and s.id = ch.subscription_id and cl.id = s.client_id
      returning old.payment_id, cl.name as client`,
    [id],
  );
  if (!c) return { error: "Mensalidade não encontrada." };
  if (c.payment_id) await q("delete from payments where id = $1", [c.payment_id]);
  await audit(user, "Desfez recebimento de mensalidade", c.client);
  refresh();
  return { ok: "Desfeito." };
}

// ---------- usar a assinatura num atendimento (Agenda) ----------

export async function useSubscription(appointmentId: number): Promise<{ ok?: string; error?: string }> {
  const user = await requireUser();
  const [a] = await q<{ id: number; barber_id: number; client_id: number; service_name: string; price_cents: number; day: string; subscription_id: number | null; status: string }>(
    `select id, barber_id, client_id, service_name, price_cents, subscription_id, status,
            to_char(starts_at at time zone '${TZ}', 'YYYY-MM-DD') as day
       from appointments where id = $1`,
    [appointmentId],
  );
  if (!a || !canManageBarber(user, a.barber_id)) return { error: "Sem permissão para este atendimento." };
  if (a.subscription_id) return { error: "Este atendimento já está na assinatura." };
  if (a.status === "cancelado" || a.status === "faltou") return { error: "O atendimento foi cancelado." };
  const sub = (await activeSubsFor([a.client_id], a.day)).get(a.client_id);
  if (!sub) return { error: "Este cliente não tem assinatura ativa." };
  const covered = coveredServices(a.service_name, sub.usage);
  if (!covered.length) return { error: `O ${sub.plan_name} não inclui ${a.service_name}.` };
  const over = covered.find((c) => c.used >= c.qty);
  if (over) return { error: `Já usou os ${over.qty} de ${over.name} do mês. Cobre normalmente.` };
  // Desconta só o que o plano cobre (ex.: Corte + Sobrancelha no plano de corte → paga só a sobrancelha).
  const prices = await q<{ price_cents: number }>("select price_cents from services where id = any($1::int[])", [covered.map((c) => c.service_id)]);
  const discount = Math.min(a.price_cents, prices.reduce((s, p) => s + p.price_cents, 0));
  await q("update appointments set subscription_id = $2, discount_cents = $3 where id = $1", [a.id, sub.id, discount]);
  await audit(user, "Usou a assinatura num atendimento", `${a.service_name} · ${sub.plan_name}`);
  refresh();
  return { ok: "Atendimento na assinatura." };
}

export async function unuseSubscription(appointmentId: number): Promise<{ ok?: string; error?: string }> {
  const user = await requireUser();
  const [a] = await q<{ barber_id: number; service_name: string }>("select barber_id, service_name from appointments where id = $1", [appointmentId]);
  if (!a || !canManageBarber(user, a.barber_id)) return { error: "Sem permissão para este atendimento." };
  await q("update appointments set subscription_id = null, discount_cents = 0 where id = $1", [appointmentId]);
  await audit(user, "Tirou o atendimento da assinatura", a.service_name);
  refresh();
  return { ok: "Voltou a ser cobrado normalmente." };
}
