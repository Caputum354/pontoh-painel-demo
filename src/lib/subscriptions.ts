import { q } from "./db";
import { TZ, todayLocal } from "./time";

// Assinaturas (Clube Ponto.H) — tabelas em db/009_assinaturas.sql. Página: Painel → Assinaturas.
// Mensalidade cobrada à mão: cada mês o assinante tem uma cobrança (a vencer, vencida ou paga).
// Uso: o atendimento marcado como "da assinatura" na Agenda conta no mês e não é cobrado na hora.

export type PlanItem = { service_id: number; name: string; qty: number };
export type Plan = {
  id: number;
  name: string;
  description: string | null;
  price_cents: number;
  active: boolean;
  show_on_site: boolean;
  items: PlanItem[];
  subscribers: number;
};

export async function listPlans(): Promise<Plan[]> {
  return q<Plan>(
    `select p.id, p.name, p.description, p.price_cents, p.active, p.show_on_site,
            coalesce((select json_agg(json_build_object('service_id', i.service_id, 'name', s.name, 'qty', i.qty) order by s.sort, s.id)
                        from plan_items i join services s on s.id = i.service_id where i.plan_id = p.id), '[]') as items,
            (select count(*) from subscriptions x where x.plan_id = p.id and x.status = 'ativa')::int as subscribers
       from plans p order by p.active desc, p.sort, p.price_cents`,
  );
}

/** Planos para o site (Clube): só os ativos marcados "No site". */
export async function listSitePlans() {
  const plans = await listPlans();
  return plans
    .filter((p) => p.active && p.show_on_site)
    .map((p) => ({ id: p.id, name: p.name, description: p.description, price: p.price_cents, items: p.items.map((i) => ({ name: i.name, qty: i.qty })) }));
}

// ---------- mês e vencimento ----------

export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export const monthOf = (day: string) => day.slice(0, 7);
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`;

/**
 * Cria (se ainda não existem) as mensalidades do mês para quem está ativo.
 * Só a partir do mês em que o assinante entrou no painel novo (quem veio do sistema antigo não ganha meses atrasados).
 */
export async function ensureCharges(month: string) {
  if (!isMonth(month) || month > addMonths(monthOf(todayLocal()), 1)) return;
  await q(
    `insert into subscription_charges (subscription_id, due_on, amount_cents)
     select s.id, d.due_on, s.price_cents
       from subscriptions s
       cross join lateral (
         select make_date(split_part($1, '-', 1)::int, split_part($1, '-', 2)::int,
                least(s.due_day, extract(day from (($1 || '-01')::date + interval '1 month' - interval '1 day'))::int)) as due_on
       ) d
      where s.status = 'ativa'
        and d.due_on >= s.started_on
        and d.due_on >= date_trunc('month', s.created_at at time zone '${TZ}')::date
     on conflict (subscription_id, due_on) do nothing`,
    [month],
  );
}

export type ChargeState = "paga" | "vencida" | "a-vencer";
export const chargeState = (c: { paid_at: string | null; due_on: string }, today = todayLocal()): ChargeState =>
  c.paid_at ? "paga" : c.due_on < today ? "vencida" : "a-vencer";

export type SubRow = {
  id: number;
  client_id: number;
  client_name: string;
  phone: string;
  plan_id: number;
  plan_name: string;
  price_cents: number;
  due_day: number;
  started_on: string;
  status: "ativa" | "pausada" | "cancelada";
  notes: string | null;
  charge_id: number | null;
  due_on: string | null;
  amount_cents: number | null;
  paid_at: string | null;
  method: string | null;
  paid_by_caixa: boolean;
};

/** Assinantes com a mensalidade do mês escolhido. */
export async function listSubscriptions(month: string): Promise<SubRow[]> {
  return q<SubRow>(
    `select s.id, s.client_id, c.name as client_name, c.phone, s.plan_id, p.name as plan_name, s.price_cents, s.due_day,
            to_char(s.started_on, 'YYYY-MM-DD') as started_on, s.status, s.notes,
            ch.id as charge_id, to_char(ch.due_on, 'YYYY-MM-DD') as due_on, ch.amount_cents, ch.paid_at, ch.method,
            (ch.payment_id is not null) as paid_by_caixa
       from subscriptions s
       join clients c on c.id = s.client_id
       join plans p on p.id = s.plan_id
       left join subscription_charges ch on ch.subscription_id = s.id and to_char(ch.due_on, 'YYYY-MM') = $1
      order by (s.status = 'ativa') desc, lower(c.name)`,
    [month],
  );
}

export type Usage = { service_id: number; name: string; qty: number; used: number };

/** Quanto cada assinante já usou do plano no mês (atendimentos marcados como da assinatura). */
export async function usageFor(subIds: number[], month: string): Promise<Map<number, Usage[]>> {
  if (!subIds.length) return new Map();
  const rows = await q<Usage & { subscription_id: number }>(
    `select s.id as subscription_id, i.service_id, sv.name, i.qty,
            (select count(*) from appointments a
              where a.subscription_id = s.id and a.status in ('marcado', 'concluido')
                and to_char(a.starts_at at time zone '${TZ}', 'YYYY-MM') = $2
                and exists (select 1 from unnest(string_to_array(a.service_name, ' + ')) n where lower(trim(n)) = lower(sv.name)))::int as used
       from subscriptions s
       join plan_items i on i.plan_id = s.plan_id
       join services sv on sv.id = i.service_id
      where s.id = any($1::int[])
      order by sv.sort, sv.id`,
    [subIds, month],
  );
  const map = new Map<number, Usage[]>();
  for (const r of rows) {
    const list = map.get(r.subscription_id) ?? [];
    list.push({ service_id: r.service_id, name: r.name, qty: r.qty, used: r.used });
    map.set(r.subscription_id, list);
  }
  return map;
}

export type ClientSub = { id: number; plan_name: string; usage: Usage[]; charge: ChargeState | null };

/** Assinatura ativa de cada cliente (para a Agenda), com uso e mensalidade do mês do dia mostrado. */
export async function activeSubsFor(clientIds: number[], day: string): Promise<Map<number, ClientSub>> {
  if (!clientIds.length) return new Map();
  const month = monthOf(day);
  const subs = await q<{ id: number; client_id: number; plan_name: string; paid_at: string | null; due_on: string | null }>(
    `select distinct on (s.client_id) s.id, s.client_id, p.name as plan_name, ch.paid_at, to_char(ch.due_on, 'YYYY-MM-DD') as due_on
       from subscriptions s
       join plans p on p.id = s.plan_id
       left join subscription_charges ch on ch.subscription_id = s.id and to_char(ch.due_on, 'YYYY-MM') = $2
      where s.client_id = any($1::int[]) and s.status = 'ativa'
      order by s.client_id, s.started_on desc`,
    [clientIds, month],
  );
  const usage = await usageFor(subs.map((s) => s.id), month);
  return new Map(
    subs.map((s) => [
      s.client_id,
      { id: s.id, plan_name: s.plan_name, usage: usage.get(s.id) ?? [], charge: s.due_on ? chargeState({ paid_at: s.paid_at, due_on: s.due_on }) : null },
    ]),
  );
}

/** Serviços do atendimento ("Corte + Barba") que o plano cobre. */
export function coveredServices(serviceName: string, usage: Usage[]): Usage[] {
  const names = serviceName.split(" + ").map((n) => n.trim().toLowerCase());
  return usage.filter((u) => names.includes(u.name.toLowerCase()));
}
