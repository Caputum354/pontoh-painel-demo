import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { METHOD_LABEL, type Method } from "@/lib/caixa";
import { q } from "@/lib/db";
import { addMonths, chargeState, ensureCharges, isMonth, listPlans, listSubscriptions, monthLabel, monthOf, usageFor, type ChargeState } from "@/lib/subscriptions";
import { fmtMoney, todayLocal } from "@/lib/time";
import { card, pageTitle } from "../../ui";
import { EditSubscription, NewSubscription, PlanForm, ReceiveCharge, UndoCharge } from "./SubForms";

export const metadata = { title: "Assinaturas · Painel" };

const FILTERS = { todos: "Todos", receber: "A receber", vencidas: "Vencidas", pagas: "Pagas", inativos: "Pausados e cancelados" } as const;
type Filter = keyof typeof FILTERS;

const PILL: Record<ChargeState, { text: string; cls: string }> = {
  paga: { text: "Paga", cls: "border-emerald-400/50 bg-emerald-400/10 text-emerald-300" },
  vencida: { text: "Vencida", cls: "border-red-400/50 bg-red-400/10 text-red-300" },
  "a-vencer": { text: "A vencer", cls: "border-gold/50 bg-gold/10 text-gold-hi" },
};
const h2 = "font-display text-xl font-semibold uppercase tracking-[0.03em] md:text-2xl";
const ddmm = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

export default async function AssinaturasPage({ searchParams }: { searchParams: Promise<{ mes?: string; f?: string }> }) {
  await requireOwner();
  const sp = await searchParams;
  const today = todayLocal();
  const month = isMonth(sp.mes) ? sp.mes : monthOf(today);
  const filter: Filter = sp.f && sp.f in FILTERS ? (sp.f as Filter) : "todos";
  await ensureCharges(month);

  const [plans, subs, services] = await Promise.all([
    listPlans(),
    listSubscriptions(month),
    q<{ id: number; name: string }>("select id, name from services where active order by sort, id"),
  ]);
  const usage = await usageFor(subs.filter((s) => s.status === "ativa").map((s) => s.id), month);
  const withState = subs.map((s) => ({ ...s, state: s.due_on ? chargeState({ paid_at: s.paid_at, due_on: s.due_on }, today) : null }));
  const active = withState.filter((s) => s.status === "ativa");

  const sum = (st: ChargeState) => {
    const list = withState.filter((s) => s.state === st);
    return { n: list.length, total: list.reduce((a, s) => a + (s.amount_cents ?? 0), 0) };
  };
  const totals = { paga: sum("paga"), "a-vencer": sum("a-vencer"), vencida: sum("vencida") };
  const shown = withState.filter((s) =>
    filter === "todos"
      ? s.status === "ativa" || s.state
      : filter === "receber"
        ? s.state === "a-vencer"
        : filter === "vencidas"
          ? s.state === "vencida"
          : filter === "pagas"
            ? s.state === "paga"
            : s.status !== "ativa",
  );
  const url = (m: string, f: Filter = filter) => `/painel/assinaturas?mes=${m}${f === "todos" ? "" : `&f=${f}`}`;
  const count: Record<Filter, number> = {
    todos: withState.filter((s) => s.status === "ativa" || s.state).length,
    receber: totals["a-vencer"].n,
    vencidas: totals.vencida.n,
    pagas: totals.paga.n,
    inativos: withState.filter((s) => s.status !== "ativa").length,
  };

  return (
    <div className="mx-auto flex max-w-[1192px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={pageTitle}>Assinaturas</h1>
          <p className="mt-1 text-[15px] text-mute">Clube Ponto.H: mensalidades do mês, quem está em dia e quanto cada assinante já usou.</p>
        </div>
        <nav aria-label="Mês" className="flex items-center gap-2">
          <Link href={url(addMonths(month, -1))} aria-label="Mês anterior" className="grid h-11 w-11 place-items-center rounded-full border border-line-2 text-lg hover:border-gold">
            ←
          </Link>
          <span className="min-w-[170px] text-center font-display text-[20px] font-semibold capitalize">{monthLabel(month)}</span>
          <Link href={url(addMonths(month, 1))} aria-label="Próximo mês" className="grid h-11 w-11 place-items-center rounded-full border border-line-2 text-lg hover:border-gold">
            →
          </Link>
        </nav>
      </header>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Assinantes ativos", String(active.length), "text-cream"],
          [`Recebido (${totals.paga.n})`, fmtMoney(totals.paga.total), "text-emerald-300"],
          [`A receber (${totals["a-vencer"].n})`, fmtMoney(totals["a-vencer"].total), "text-gold-hi"],
          [`Vencidas (${totals.vencida.n})`, fmtMoney(totals.vencida.total), "text-red-300"],
        ].map(([k, v, c]) => (
          <div key={k} className={`${card} p-4`}>
            <dt className="text-[13px] font-semibold uppercase tracking-[0.12em] text-mute">{k}</dt>
            <dd className={`mt-1 whitespace-nowrap font-display text-[26px] font-semibold tabular-nums md:text-[30px] ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <details className={`${card} p-5 md:p-6`}>
        <summary className="cursor-pointer font-display text-xl font-semibold uppercase tracking-[0.03em] text-gold hover:text-gold-hi">+ Novo assinante</summary>
        <div className="mt-5">
          <NewSubscription plans={plans} today={today} />
        </div>
      </details>

      <nav aria-label="Filtrar assinantes" className="flex flex-wrap gap-2">
        {(Object.keys(FILTERS) as Filter[]).map((k) => (
          <Link
            key={k}
            href={url(month, k)}
            aria-current={filter === k ? "page" : undefined}
            className={`rounded-full border px-4 py-2 text-[14px] font-semibold ${filter === k ? "border-gold bg-gold/10 text-gold-hi" : "border-line-2 text-cream-2 hover:border-gold"}`}
          >
            {FILTERS[k]} <span className="tabular-nums text-mute">({count[k]})</span>
          </Link>
        ))}
      </nav>

      <section className={card}>
        {shown.length === 0 ? (
          <p className="p-6 text-[15px] text-mute">Ninguém neste filtro.</p>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map((s) => {
              const use = usage.get(s.id) ?? [];
              return (
                <li key={s.id} className={`px-4 py-4 md:px-6 ${s.status === "ativa" ? "" : "opacity-70"}`}>
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
                    <div className="min-w-0 lg:w-[300px] lg:flex-none">
                      <p className="text-[17px] font-semibold">{s.client_name}</p>
                      <p className="text-[14px] text-cream-2">
                        {s.plan_name} · {fmtMoney(s.price_cents)} · vence dia {s.due_day}
                        {s.status !== "ativa" && <span className="ml-1 font-semibold uppercase text-mute"> · {s.status}</span>}
                      </p>
                    </div>
                    <div className="min-w-0 flex-1 text-[14px] text-cream-2">
                      {use.length > 0 && s.status === "ativa" && (
                        <p className="flex flex-wrap gap-x-4 gap-y-1">
                          {use.map((u) => (
                            <span key={u.service_id} className={u.used >= u.qty ? "text-gold-hi" : ""}>
                              {u.name}: <strong className="tabular-nums">{u.used}</strong> de {u.qty}
                            </span>
                          ))}
                        </p>
                      )}
                      {s.notes && <p className="mt-1 line-clamp-2 text-[13px] text-mute">{s.notes}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 lg:justify-end">
                      {s.state && s.due_on && (
                        <span className={`whitespace-nowrap rounded-full border px-3 py-1 text-[13px] font-semibold ${PILL[s.state].cls}`}>
                          {PILL[s.state].text} · {ddmm(s.due_on)}
                          {s.state === "paga" && s.method ? ` · ${METHOD_LABEL[s.method as Method] ?? s.method}` : ""}
                        </span>
                      )}
                      {s.charge_id && s.state !== "paga" && <ReceiveCharge chargeId={s.charge_id} amount={s.amount_cents ?? s.price_cents} />}
                      {s.charge_id && s.state === "paga" && (s.paid_by_caixa ? <UndoCharge chargeId={s.charge_id} /> : <span className="text-[12px] text-mute">pago no sistema antigo</span>)}
                    </div>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[13px] font-semibold text-mute hover:text-gold-hi">Editar, pausar ou cancelar</summary>
                    <EditSubscription sub={s} plans={plans} />
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Planos</h2>
        <p className="mb-5 mt-1 text-[15px] text-mute">O que cada plano inclui por mês. Os marcados “Mostrar no site” aparecem no Clube do site.</p>
        <ul className="flex flex-col gap-4">
          {plans.map((p) => (
            <li key={p.id} className={`rounded-xl border border-line p-4 ${p.active ? "" : "opacity-70"}`}>
              <details>
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-display text-[20px] font-semibold uppercase">{p.name}</span>
                  <span className="font-display text-[20px] font-semibold text-gold tabular-nums">{fmtMoney(p.price_cents)}</span>
                  <span className="text-[14px] text-cream-2">
                    {p.items.map((i) => `${i.qty}× ${i.name}`).join(" + ") || "sem serviços definidos"} · {p.subscribers} assinante{p.subscribers === 1 ? "" : "s"}
                  </span>
                  {!p.active && <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] font-semibold text-mute">Desativado</span>}
                </summary>
                <div className="mt-4">
                  <PlanForm plan={p} services={services} />
                </div>
              </details>
            </li>
          ))}
        </ul>
        <details className="mt-4">
          <summary className="cursor-pointer text-[15px] font-semibold text-gold hover:text-gold-hi">+ Novo plano</summary>
          <div className="mt-4 rounded-xl border border-dashed border-line-2 p-4">
            <PlanForm services={services} />
          </div>
        </details>
      </section>
    </div>
  );
}
