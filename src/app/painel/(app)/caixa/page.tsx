import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { CATEGORY_LABEL, getPixConfig, METHOD_LABEL, type Category, type Method } from "@/lib/caixa";
import { listBarbers } from "@/lib/data";
import { q } from "@/lib/db";
import { addDays, dayParts, fmtMoney, TZ, todayLocal } from "@/lib/time";
import { card, pageTitle } from "../../ui";
import { CloseCashForm, MovementForm, OpenCashForm, ReopenButton, UndoButton } from "./CaixaForms";
import CobrarPanel from "./CobrarPanel";

const PERIODS = { hoje: "Hoje", "7d": "Últimos 7 dias", mes: "Este mês", "mes-passado": "Mês passado" } as const;
type Period = keyof typeof PERIODS;

function range(p: Period, today: string): [string, string] {
  const monthStart = `${today.slice(0, 8)}01`;
  if (p === "hoje") return [today, today];
  if (p === "7d") return [addDays(today, -6), today];
  if (p === "mes-passado") {
    const end = addDays(monthStart, -1);
    return [`${end.slice(0, 8)}01`, end];
  }
  return [monthStart, today];
}

type Mov = {
  id: number;
  day: string;
  hora: string;
  kind: "entrada" | "saida";
  category: Category;
  method: Method;
  amount_cents: number;
  description: string | null;
  user_name: string | null;
};

const h2 = "font-display text-xl font-semibold uppercase tracking-[0.03em]";

const TABS = [
  ["geral", "Visão geral", "/painel/caixa"],
  ["cobrar", "Cobrar", "/painel/caixa?aba=cobrar"],
] as const;

function Tabs({ active }: { active: (typeof TABS)[number][0] }) {
  return (
    <nav aria-label="Abas do caixa" className="mt-4 flex gap-1 border-b border-line">
      {TABS.map(([k, l, href]) => (
        <Link
          key={k}
          href={href}
          aria-current={k === active ? "page" : undefined}
          className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold uppercase tracking-[0.08em] ${
            k === active ? "border-gold text-gold-hi" : "border-transparent text-cream-2 hover:text-cream"
          }`}
        >
          {l}
        </Link>
      ))}
    </nav>
  );
}
const shortDay = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

export default async function CaixaPage({ searchParams }: { searchParams: Promise<{ periodo?: string; aba?: string }> }) {
  await requireOwner();
  const sp = await searchParams;

  if (sp.aba === "cobrar") {
    const [barbers, pix] = await Promise.all([listBarbers({ activeOnly: true }), getPixConfig()]);
    return (
      <div className="flex max-w-3xl flex-col gap-6">
        <div>
          <h1 className={pageTitle}>Caixa</h1>
          <Tabs active="cobrar" />
        </div>
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${h2} mb-1`}>Cobrar</h2>
          <p className="mb-5 text-sm text-mute">
            Para cobrar no balcão o que não está na agenda. Horários marcados continuam sendo recebidos na Agenda (toque no horário → Receber).
          </p>
          <CobrarPanel barbers={barbers.map((b) => ({ id: b.id, name: b.name }))} pixReady={Boolean(pix)} />
        </section>
      </div>
    );
  }

  const period: Period = sp.periodo && sp.periodo in PERIODS ? (sp.periodo as Period) : "hoje";
  const today = todayLocal();
  const [from, to] = range(period, today);
  const isToday = period === "hoje";

  const [movs, [session], commissions, pending, barbers] = await Promise.all([
    q<Mov>(
      `select p.id, p.day::text as day, to_char(p.created_at at time zone '${TZ}', 'HH24:MI') as hora, p.kind, p.category, p.method,
              p.amount_cents, p.description, u.name as user_name
       from payments p left join users u on u.id = p.user_id
       where p.day between $1::date and $2::date order by p.created_at desc`,
      [from, to],
    ),
    q<{ opened: string; opening_cents: number; closed: string | null; counted_cents: number | null; note: string | null }>(
      `select to_char(opened_at at time zone '${TZ}', 'HH24:MI') as opened, opening_cents,
              to_char(closed_at at time zone '${TZ}', 'HH24:MI') as closed, counted_cents, note
       from cash_sessions where day = $1::date`,
      [today],
    ),
    q<{ id: number; name: string; pct: string; services: number; tips: number; visits: number }>(
      `select b.id, b.name, b.commission_pct::text as pct,
              (coalesce(sum(p.amount_cents) filter (where p.category = 'atendimento'), 0)
               - coalesce(sum(p.amount_cents) filter (where p.category = 'devolucao'), 0))::int as services,
              coalesce(sum(p.amount_cents) filter (where p.category = 'gorjeta'), 0)::int as tips,
              count(distinct p.appointment_id) filter (where p.category = 'atendimento')::int as visits
       from barbers b left join payments p on p.barber_id = b.id and p.day between $1::date and $2::date
       where b.active group by b.id, b.name, b.commission_pct, b.sort order by b.sort`,
      [from, to],
    ),
    // Atendimentos que já terminaram e ainda não foram pagos por completo (no período).
    q<{ id: number; day: string; start: string; client: string; barber: string; due: number; paid: number }>(
      `select a.id, (a.starts_at at time zone '${TZ}')::date::text as day, to_char(a.starts_at at time zone '${TZ}', 'HH24:MI') as start,
              c.name as client, b.name as barber, (a.price_cents - a.discount_cents)::int as due,
              coalesce(pp.paid, 0)::int as paid
       from appointments a
       join clients c on c.id = a.client_id
       join barbers b on b.id = a.barber_id
       left join (select appointment_id, sum(amount_cents) as paid from payments where category = 'atendimento' group by appointment_id) pp
         on pp.appointment_id = a.id
       where a.status in ('marcado', 'concluido') and a.ends_at <= now()
         and a.starts_at >= $1::date::timestamp at time zone '${TZ}' and a.starts_at < ($2::date + 1)::timestamp at time zone '${TZ}'
         and coalesce(pp.paid, 0) < a.price_cents - a.discount_cents
       order by a.starts_at desc limit 300`,
      [from, to],
    ),
    listBarbers({ activeOnly: true }),
  ]);

  const sum = (f: (m: Mov) => boolean) => movs.filter(f).reduce((a, m) => a + m.amount_cents, 0);
  // Reforço/retirada de troco não são receita nem despesa: só mudam o dinheiro da gaveta.
  const totalIn = sum((m) => m.kind === "entrada" && m.category !== "reforco");
  const totalOut = sum((m) => m.kind === "saida" && m.category !== "retirada");
  const byMethod = (["pix", "dinheiro", "debito", "credito", "online"] as Method[])
    .map((m) => ({ m, v: sum((x) => x.kind === "entrada" && x.method === m && x.category !== "reforco") }))
    .filter((x) => x.v > 0);
  const toReceive = pending.reduce((a, p) => a + (p.due - p.paid), 0);

  // Dinheiro que deveria estar na gaveta hoje.
  const cashIn = sum((m) => m.day === today && m.method === "dinheiro" && m.kind === "entrada");
  const cashOut = sum((m) => m.day === today && m.method === "dinheiro" && m.kind === "saida");
  const expectedCash = (session?.opening_cents ?? 0) + cashIn - cashOut;
  const diff = (session?.counted_cents ?? 0) - expectedCash;

  const days: { day: string; in: number; out: number }[] = [];
  if (!isToday) {
    for (let d = from; d <= to && days.length < 40; d = addDays(d, 1)) {
      days.push({
        day: d,
        in: sum((m) => m.day === d && m.kind === "entrada" && m.category !== "reforco"),
        out: sum((m) => m.day === d && m.kind === "saida" && m.category !== "retirada"),
      });
    }
  }
  const maxDay = Math.max(1, ...days.map((d) => Math.max(d.in, d.out)));

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className={pageTitle}>Caixa</h1>
        <Tabs active="geral" />
        <nav aria-label="Período" className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">
          {(Object.keys(PERIODS) as Period[]).map((p) => (
            <Link
              key={p}
              href={`/painel/caixa?periodo=${p}`}
              aria-current={p === period ? "page" : undefined}
              className={`flex-none rounded-full border px-4 py-2 text-sm font-semibold ${
                p === period ? "border-gold bg-gold/10 text-gold-hi" : "border-line text-cream-2 hover:border-line-2"
              }`}
            >
              {PERIODS[p]}
            </Link>
          ))}
        </nav>
      </div>

      {isToday && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={h2}>Caixa de hoje</h2>
          {!session ? (
            <div className="mt-3">
              <p className="mb-4 text-sm text-mute">Abra o caixa no começo do dia informando quanto tem de troco na gaveta.</p>
              <OpenCashForm />
            </div>
          ) : !session.closed ? (
            <div className="mt-3">
              <p className="mb-4 text-sm text-cream-2">
                Aberto às {session.opened} com {fmtMoney(session.opening_cents)} de troco · dinheiro que deve estar na gaveta agora:{" "}
                <strong className="text-gold">{fmtMoney(expectedCash)}</strong>
              </p>
              <CloseCashForm expected={fmtMoney(expectedCash)} />
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-cream-2">
                Fechado às {session.closed}. Esperado {fmtMoney(expectedCash)} · contado {fmtMoney(session.counted_cents ?? 0)} ·{" "}
                {diff === 0 ? (
                  <strong className="text-emerald-300">bateu certinho</strong>
                ) : (
                  <strong className={diff > 0 ? "text-gold" : "text-red-300"}>
                    {diff > 0 ? "sobrou" : "faltou"} {fmtMoney(Math.abs(diff))}
                  </strong>
                )}
                {session.note ? ` · ${session.note}` : ""}
              </p>
              <ReopenButton />
            </div>
          )}
        </section>
      )}

      <dl className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        {[
          ["Entradas", fmtMoney(totalIn), "text-emerald-300"],
          ["Saídas", fmtMoney(totalOut), "text-red-300"],
          ["Saldo", fmtMoney(totalIn - totalOut), totalIn - totalOut >= 0 ? "text-cream" : "text-red-300"],
          ["A receber", fmtMoney(toReceive), "text-gold"],
        ].map(([k, v, c]) => (
          <div key={k} className={`${card} p-4 md:p-5`}>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">{k}</dt>
            <dd className={`mt-1 whitespace-nowrap font-display text-[24px] font-semibold leading-tight tabular-nums md:text-[28px] ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>

      {byMethod.length > 0 && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${h2} mb-4`}>Entradas por forma de pagamento</h2>
          <ul className="flex flex-col gap-3">
            {byMethod.map(({ m, v }) => (
              <li key={m}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-semibold">{METHOD_LABEL[m]}</span>
                  <span className="tabular-nums">
                    {fmtMoney(v)} <span className="text-mute">· {Math.round((v / Math.max(1, totalIn)) * 100)}%</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-ink-3">
                  <div className="h-full rounded-full bg-gold/85" style={{ width: `${(v / Math.max(1, totalIn)) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isToday && days.length > 1 && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={h2}>Fluxo de caixa por dia</h2>
          <p className="mb-4 text-xs text-mute">Verde = entrou · vermelho = saiu. Passe o dedo ou o mouse numa barra para ver os valores.</p>
          <div className="flex h-40 items-end gap-[3px]" role="img" aria-label="Entradas e saídas por dia">
            {days.map((d) => {
              const p = dayParts(d.day);
              return (
                <div key={d.day} tabIndex={0} className="group relative flex h-full min-w-0 flex-1 items-end gap-px">
                  <div className="w-1/2 rounded-t-[3px] bg-emerald-400/70" style={{ height: `${(d.in / maxDay) * 100}%` }} />
                  <div className="w-1/2 rounded-t-[3px] bg-red-400/70" style={{ height: `${(d.out / maxDay) * 100}%` }} />
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-line-2 bg-ink px-3 py-2 text-xs shadow-xl group-hover:block group-focus:block">
                    <p className="font-semibold">
                      {p.wd} {p.d} {p.m}
                    </p>
                    <p className="text-emerald-300">+ {fmtMoney(d.in)}</p>
                    <p className="text-red-300">− {fmtMoney(d.out)}</p>
                    <p>= {fmtMoney(d.in - d.out)}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-gold-hi">Ver em tabela</summary>
            <table className="mt-3 w-full text-left">
              <thead className="text-[11px] uppercase tracking-[0.12em] text-mute">
                <tr>
                  <th className="py-1">Dia</th>
                  <th className="py-1 text-right">Entrou</th>
                  <th className="py-1 text-right">Saiu</th>
                  <th className="py-1 text-right">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day} className="border-t border-line">
                    <td className="py-1.5 text-cream-2">
                      {dayParts(d.day).wd} {dayParts(d.day).d} {dayParts(d.day).m}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{fmtMoney(d.in)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtMoney(d.out)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtMoney(d.in - d.out)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>
      )}

      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Comissões dos barbeiros</h2>
        <p className="mb-4 mt-1 text-sm text-mute">
          Sobre o que foi recebido de atendimentos no período. Gorjetas são 100% do barbeiro. A % de cada um fica em Ajustes → Barbeiros.
        </p>
        <ul className="flex flex-col divide-y divide-line">
          {commissions.map((c) => {
            const pct = Number(c.pct);
            const comm = Math.round((c.services * pct) / 100);
            const cells: [string, React.ReactNode][] = [
              ["Atend. pagos", c.visits],
              ["Recebido", fmtMoney(c.services)],
              ["Comissão", pct ? `${fmtMoney(comm)} (${pct}%)` : <span className="text-mute">defina a %</span>],
              ["Gorjetas", fmtMoney(c.tips)],
            ];
            return (
              <li key={c.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:gap-6">
                <p className="font-semibold sm:w-40 sm:flex-none">{c.name}</p>
                <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-4">
                  {cells.map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-[11px] uppercase tracking-[0.12em] text-mute">{k}</dt>
                      <dd className="tabular-nums">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div className="flex items-baseline justify-between gap-3 sm:block sm:flex-none sm:text-right">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-mute">A repassar</p>
                  <p className="font-display text-[22px] font-semibold tabular-nums text-gold">{fmtMoney(comm + c.tips)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {isToday && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${h2} mb-1`}>Lançar entrada ou saída</h2>
          <p className="mb-4 text-sm text-mute">
            Atendimentos são recebidos direto na Agenda (toque no horário → Receber). Aqui ficam produtos, despesas e movimentos de troco.
          </p>
          <MovementForm barbers={barbers.map((b) => ({ id: b.id, name: b.name }))} />
        </section>
      )}

      {pending.length > 0 && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${h2} mb-3`}>A receber ({pending.length})</h2>
          <ul className="flex flex-col divide-y divide-line text-sm">
            {pending.slice(0, 30).map((p) => (
              <li key={p.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                <div className="flex items-center justify-between gap-3 sm:contents">
                  <span className="tabular-nums text-mute sm:w-[110px] sm:flex-none">
                    {shortDay(p.day)} {p.start}
                  </span>
                  <span className="font-semibold tabular-nums text-gold sm:order-3">{fmtMoney(p.due - p.paid)}</span>
                </div>
                <div className="flex items-center justify-between gap-3 sm:contents">
                  <span className="min-w-0 sm:order-2 sm:flex-1">
                    <span className="font-semibold">{p.client}</span> <span className="text-mute">· {p.barber}</span>
                  </span>
                  <Link
                    href={`/painel?dia=${p.day}`}
                    className="flex-none text-[11px] font-semibold uppercase tracking-[0.12em] text-cream-2 hover:text-gold-hi sm:order-4"
                  >
                    Abrir na agenda
                  </Link>
                </div>
              </li>
            ))}
          </ul>
          {pending.length > 30 && <p className="mt-2 text-xs text-mute">e mais {pending.length - 30}…</p>}
        </section>
      )}

      <section className={`${card} p-5 md:p-6`}>
        <h2 className={`${h2} mb-3`}>Lançamentos {isToday ? "de hoje" : "do período"}</h2>
        {movs.length === 0 ? (
          <p className="text-sm text-mute">Nada lançado ainda.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line text-sm">
            {movs.slice(0, 150).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="w-[96px] flex-none tabular-nums text-mute">{isToday ? m.hora : `${shortDay(m.day)} ${m.hora}`}</span>
                <span className="min-w-[180px] flex-1">
                  <span className="font-semibold">{CATEGORY_LABEL[m.category]}</span>
                  {m.description && <span className="text-cream-2"> · {m.description}</span>}
                  <span className="text-mute">
                    {" "}
                    · {METHOD_LABEL[m.method]}
                    {m.user_name ? ` · por ${m.user_name}` : ""}
                  </span>
                </span>
                <span className={`font-semibold tabular-nums ${m.kind === "entrada" ? "text-emerald-300" : "text-red-300"}`}>
                  {m.kind === "entrada" ? "+" : "−"} {fmtMoney(m.amount_cents)}
                </span>
                <UndoButton id={m.id} what={`${CATEGORY_LABEL[m.category]} ${fmtMoney(m.amount_cents)}`} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
