import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { q } from "@/lib/db";
import { addDays, dayParts, fmtMoney, TZ, todayLocal } from "@/lib/time";
import { card, pageTitle } from "../../ui";

const PERIODS = {
  hoje: "Hoje",
  "7d": "Últimos 7 dias",
  mes: "Este mês",
  "mes-passado": "Mês passado",
} as const;
type Period = keyof typeof PERIODS;

function range(p: Period, today: string): [string, string] {
  const monthStart = `${today.slice(0, 8)}01`;
  switch (p) {
    case "hoje":
      return [today, today];
    case "7d":
      return [addDays(today, -6), today];
    case "mes-passado": {
      const lastMonthEnd = addDays(monthStart, -1);
      return [`${lastMonthEnd.slice(0, 8)}01`, lastMonthEnd];
    }
    default:
      return [monthStart, addDays(`${addDays(monthStart, 32).slice(0, 8)}01`, -1)];
  }
}

// Intervalo [início, fim] em dias locais → timestamps.
const WHERE = `a.starts_at >= $1::date::timestamp at time zone '${TZ}' and a.starts_at < ($2::date + 1)::timestamp at time zone '${TZ}'`;
// "Realizado" = horário que já terminou e não foi cancelado nem marcado como falta.
const DONE = `a.status in ('marcado', 'concluido') and a.ends_at <= now()`;

export default async function ResumoPage({ searchParams }: { searchParams: Promise<{ periodo?: string }> }) {
  await requireOwner();
  const sp = await searchParams;
  const period: Period = sp.periodo && sp.periodo in PERIODS ? (sp.periodo as Period) : "mes";
  const today = todayLocal();
  const [from, to] = range(period, today);
  const args = [from, to];

  const [[totals], byBarber, byService, byDay] = await Promise.all([
    q<{ revenue: number; visits: number; expected: number; no_show: number; cancelled: number; clients: number; new_clients: number }>(
      `select
         coalesce(sum(a.price_cents) filter (where ${DONE}), 0)::int revenue,
         count(*) filter (where ${DONE})::int visits,
         coalesce(sum(a.price_cents) filter (where a.status = 'marcado' and a.ends_at > now()), 0)::int expected,
         count(*) filter (where a.status = 'faltou')::int no_show,
         count(*) filter (where a.status = 'cancelado')::int cancelled,
         count(distinct a.client_id) filter (where ${DONE})::int clients,
         count(distinct a.client_id) filter (where ${DONE} and not exists (
           select 1 from appointments p where p.client_id = a.client_id and p.status in ('marcado', 'concluido')
             and p.starts_at < $1::date::timestamp at time zone '${TZ}'))::int new_clients
       from appointments a where ${WHERE}`,
      args,
    ),
    q<{ name: string; visits: number; revenue: number }>(
      `select b.name, count(a.id)::int visits, coalesce(sum(a.price_cents), 0)::int revenue
       from barbers b
       left join appointments a on a.barber_id = b.id and ${WHERE} and ${DONE}
       where b.active or a.id is not null
       group by b.id, b.name, b.sort order by revenue desc, b.sort`,
      args,
    ),
    q<{ name: string; visits: number; revenue: number }>(
      `select a.service_name name, count(*)::int visits, sum(a.price_cents)::int revenue
       from appointments a where ${WHERE} and ${DONE}
       group by a.service_name order by revenue desc limit 10`,
      args,
    ),
    q<{ day: string; revenue: number; visits: number }>(
      `select (a.starts_at at time zone '${TZ}')::date::text as day, sum(a.price_cents)::int revenue, count(*)::int visits
       from appointments a where ${WHERE} and ${DONE} group by 1`,
      args,
    ),
  ]);

  const ticket = totals.visits ? Math.round(totals.revenue / totals.visits) : 0;
  const days: { day: string; revenue: number; visits: number }[] = [];
  for (let d = from; d <= to && days.length < 40; d = addDays(d, 1)) {
    days.push(byDay.find((x) => x.day === d) ?? { day: d, revenue: 0, visits: 0 });
  }
  const maxDay = Math.max(1, ...days.map((d) => d.revenue));
  const maxBarber = Math.max(1, ...byBarber.map((b) => b.revenue));
  const maxService = Math.max(1, ...byService.map((s) => s.revenue));

  const tiles = [
    { k: "Faturado", v: fmtMoney(totals.revenue), hint: "Horários que já passaram" },
    { k: "Atendimentos", v: String(totals.visits), hint: `${totals.clients} clientes diferentes` },
    { k: "Ticket médio", v: fmtMoney(ticket), hint: "Por atendimento" },
    { k: "Ainda a receber", v: fmtMoney(totals.expected), hint: "Marcados no período" },
    { k: "Clientes novos", v: String(totals.new_clients), hint: "Primeira visita" },
    { k: "Faltas", v: String(totals.no_show), hint: `${totals.cancelled} cancelados` },
  ];

  return (
    <div className="max-w-5xl">
      <h1 className={pageTitle}>Resumo</h1>
      <nav aria-label="Período" className="no-scrollbar -mx-4 mb-8 mt-4 flex gap-2 overflow-x-auto px-4">
        {(Object.keys(PERIODS) as Period[]).map((p) => (
          <Link
            key={p}
            href={`/painel/resumo?periodo=${p}`}
            aria-current={p === period ? "page" : undefined}
            className={`flex-none rounded-full border px-4 py-2 text-sm font-semibold ${
              p === period ? "border-gold bg-gold/10 text-gold-hi" : "border-line text-cream-2 hover:border-line-2"
            }`}
          >
            {PERIODS[p]}
          </Link>
        ))}
      </nav>

      <dl className="mb-8 grid grid-cols-2 gap-3 md:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.k} className={`${card} p-4 md:p-5`}>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">{t.k}</dt>
            <dd className="mt-1 font-display text-[28px] font-semibold leading-tight md:text-[34px]">{t.v}</dd>
            <dd className="text-xs text-mute">{t.hint}</dd>
          </div>
        ))}
      </dl>

      {days.length > 1 && (
        <section className={`${card} mb-6 p-5 md:p-6`}>
          <h2 className="font-display text-lg font-semibold uppercase tracking-[0.03em]">Faturado por dia</h2>
          <p className="mb-5 text-xs text-mute">Passe o dedo ou o mouse numa barra para ver o valor.</p>
          <div className="flex h-44 items-end gap-[2px]" role="img" aria-label="Faturamento por dia no período">
            {days.map((d) => {
              const p = dayParts(d.day);
              return (
                <div key={d.day} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" tabIndex={0}>
                  <div
                    className="w-full rounded-t-[4px] bg-gold/85 transition-colors group-hover:bg-gold-hi group-focus:bg-gold-hi"
                    style={{ height: `${d.revenue ? Math.max(2, (d.revenue / maxDay) * 100) : 0}%` }}
                  />
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-line-2 bg-ink px-3 py-2 text-xs shadow-xl group-hover:block group-focus:block">
                    <p className="font-semibold">
                      {p.wd} {p.d} {p.m}
                    </p>
                    <p className="text-cream-2">
                      {fmtMoney(d.revenue)} · {d.visits} atend.
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between border-t border-line pt-2 text-[11px] text-mute">
            <span>
              {dayParts(from).d} {dayParts(from).m}
            </span>
            <span>
              {dayParts(to).d} {dayParts(to).m}
            </span>
          </div>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-gold-hi">Ver em tabela</summary>
            <table className="mt-3 w-full text-left">
              <tbody>
                {days.map((d) => (
                  <tr key={d.day} className="border-b border-line">
                    <td className="py-1.5 text-cream-2">
                      {dayParts(d.day).wd} {dayParts(d.day).d} {dayParts(d.day).m}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{d.visits}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtMoney(d.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {[
          { title: "Por barbeiro", rows: byBarber, max: maxBarber },
          { title: "Serviços que mais faturam", rows: byService, max: maxService },
        ].map((block) => (
          <section key={block.title} className={`${card} p-5 md:p-6`}>
            <h2 className="mb-4 font-display text-lg font-semibold uppercase tracking-[0.03em]">{block.title}</h2>
            {block.rows.every((r) => r.visits === 0) ? (
              <p className="text-sm text-mute">Nenhum atendimento no período.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {block.rows.map((r) => (
                  <li key={r.name}>
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate font-semibold">{r.name}</span>
                      <span className="whitespace-nowrap tabular-nums">
                        <span className="text-mute">{r.visits}× · </span>
                        {fmtMoney(r.revenue)}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-ink-3">
                      <div className="h-full rounded-full bg-gold/85" style={{ width: `${(r.revenue / block.max) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
