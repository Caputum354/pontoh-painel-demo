import Link from "next/link";
import { getBlocks, getSchedules } from "@/lib/availability";
import { canManageBarber, isAdmin, requireUser } from "@/lib/auth";
import { getMp, housekeeping, refundableByAppointment } from "@/lib/mercadopago";
import { paidByAppointment } from "@/lib/caixa";
import { agendaFor, visibleBarbers } from "@/lib/panel";
import { shopHoursFor } from "@/lib/shop";
import { activeSubsFor, coveredServices } from "@/lib/subscriptions";
import { addDays, fmtDayLong, fmtMin, fmtMoney, isDay, nowMinutes, todayLocal } from "@/lib/time";
import { btn, btnOutline, card, pageTitle } from "../ui";
import AgendaGrid, { type GridBarber } from "./AgendaGrid";
import AutoRefresh from "./AutoRefresh";
import RefundButton from "./RefundButton";
import StatusButton from "./StatusButton";

export default async function AgendaPage({ searchParams }: { searchParams: Promise<{ dia?: string; desde?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayLocal();
  const day = isDay(sp.dia) ? sp.dia : today;
  const barbers = await visibleBarbers(user);

  if (!barbers.length) {
    return (
      <div className={`${card} max-w-xl p-6`}>
        <h1 className={pageTitle}>Agenda</h1>
        <p className="mt-3 text-cream-2">Seu acesso ainda não está ligado a um barbeiro. Peça ao dono para ligar em Ajustes → Acessos.</p>
      </div>
    );
  }

  const ids = barbers.map((b) => b.id);
  // Libera horários com Pix vencido e confere Pix pendentes antes de mostrar a agenda.
  await housekeeping();
  const [schedules, items, blocks, shop] = await Promise.all([getSchedules(day), agendaFor(day, ids), getBlocks(day), shopHoursFor(day)]);

  const [paidMap, refundable, mp, subs] = await Promise.all([
    paidByAppointment(items.map((i) => i.id)),
    refundableByAppointment(items.map((i) => i.id)),
    getMp(),
    activeSubsFor([...new Set(items.map((i) => i.client_id))], day),
  ]);
  // Devolver vale para Pix já pagos por qualquer um dos dois, enquanto as credenciais dele continuarem salvas.
  const canRefund = isAdmin(user) && Boolean(mp.token || mp.sicredi);
  const isToday = day === today;
  const isPastDay = day < today;
  const nowMin = isToday ? nowMinutes() : isPastDay ? 24 * 60 : -1;

  // A grade começa na abertura da loja (ou antes, se alguém abriu mais cedo) e vai até 00:00.
  const earliest = Math.min(
    shop.open ? shop.start : 540,
    ...ids.map((id) => schedules.get(id)).filter((s) => s?.works).map((s) => s!.start),
    ...items.map((i) => i.start),
  );
  const wanted = Number(sp.desde);
  const gridStart = Number.isInteger(wanted) && wanted >= 0 && wanted <= 22 ? Math.min(wanted * 60, Math.floor(earliest / 60) * 60) : Math.floor(earliest / 60) * 60;

  const gridBarbers: GridBarber[] = barbers.map((b) => {
    const s = schedules.get(b.id)!;
    const closed: [number, number][] = blocks.filter((x) => x.barber_id === b.id).map((x) => [x.start, x.end]);
    if (s.breakStart !== null && s.breakEnd !== null) closed.push([s.breakStart, s.breakEnd]);
    return {
      id: b.id,
      name: b.name,
      img: b.img,
      canEdit: canManageBarber(user, b.id),
      works: s.works,
      start: s.start,
      end: s.end,
      special: s.special,
      closed,
      items: items
        .filter((i) => i.barber_id === b.id)
        .map((i) => ({
          ...i,
          discount: i.discount_cents,
          paid: paidMap.get(i.id)?.paid ?? 0,
          tip: paidMap.get(i.id)?.tip ?? 0,
          methods: paidMap.get(i.id)?.methods ?? [],
          pay_deadline: i.pay_deadline ? new Date(i.pay_deadline).getTime() : null,
          refundable: refundable.get(i.id) ?? 0,
          sub: (() => {
            const s = subs.get(i.client_id);
            return s ? { plan: s.plan_name, usage: s.usage, charge: s.charge, covers: coveredServices(i.service_name, s.usage).length > 0 } : null;
          })(),
        })),
    };
  });

  const active = items.filter((i) => i.status === "marcado" || i.status === "concluido");
  const expected = active.reduce((a, i) => a + i.price_cents, 0);
  const done = active.filter((i) => i.end <= nowMin).reduce((a, i) => a + i.price_cents, 0);
  const cancelled = items.filter((i) => i.status === "cancelado");
  const noShows = items.filter((i) => i.status === "faltou").length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={pageTitle}>Agenda</h1>
          <p className="mt-1 text-cream-2 first-letter:uppercase">
            {fmtDayLong(day)}
            {isToday && (
              <span className="ml-2 rounded-full border border-gold/60 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-gold">Hoje</span>
            )}
          </p>
          <p className="mt-1 text-sm text-mute">
            Barbearia:{" "}
            {shop.open ? (
              <>
                <span className="text-cream-2">
                  {fmtMin(shop.start)}–{fmtMin(shop.end)}
                </span>
                {shop.extended && <span className="text-gold"> · estendido pelo horário dos barbeiros</span>}
              </>
            ) : (
              <span className="text-red-300">fechada</span>
            )}
          </p>
          <div className="mt-2">
            <AutoRefresh />
          </div>
        </div>
        <Link href={`/painel/novo?dia=${day}`} className={btn}>
          + Novo horário
        </Link>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Link href={`/painel?dia=${addDays(day, -1)}`} className={btnOutline} aria-label="Dia anterior">
          ‹
        </Link>
        <Link href="/painel" className={btnOutline}>
          Hoje
        </Link>
        <Link href={`/painel?dia=${addDays(day, 1)}`} className={btnOutline} aria-label="Próximo dia">
          ›
        </Link>
        <form className="flex items-center gap-2" action="/painel">
          <input
            type="date"
            name="dia"
            defaultValue={day}
            aria-label="Ir para o dia"
            className="h-10 rounded-full border border-line-2 bg-ink px-4 text-sm text-cream [color-scheme:dark] focus:border-gold focus:outline-none"
          />
          <button className={btnOutline}>Ir</button>
        </form>
      </div>

      <dl className="mb-5 grid grid-cols-3 gap-3 md:max-w-xl">
        {[
          ["Horários", String(active.length)],
          ["Previsto", fmtMoney(expected)],
          [day > today ? "Já feito" : "Feito", fmtMoney(done)],
        ].map(([k, v]) => (
          <div key={k} className={`${card} px-4 py-3`}>
            <dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">{k}</dt>
            <dd className="mt-1 font-display text-2xl font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <AgendaGrid
        key={day}
        day={day}
        isToday={isToday}
        isPast={isPastDay}
        nowMin={nowMin}
        gridStart={gridStart}
        barbers={gridBarbers}
        mpOn={mp.ready}
        canRefund={canRefund}
      />

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-mute">
        <p>
          Toque num horário livre para marcar um cliente. Horários que já passaram contam como atendidos{noShows ? ` · ${noShows} falta(s) no dia` : ""}.
        </p>
        {gridStart > 0 && !isPastDay && (
          <Link href={`/painel?dia=${day}&desde=${gridStart / 60 - 1}`} className="font-semibold uppercase tracking-[0.12em] text-gold hover:text-gold-hi">
            Mostrar a partir das {fmtMin(gridStart - 60)}
          </Link>
        )}
      </div>

      {cancelled.length > 0 && (
        <details className={`${card} mt-5 p-4`}>
          <summary className="cursor-pointer text-sm font-semibold text-cream-2">
            {cancelled.length} cancelado{cancelled.length > 1 ? "s" : ""} neste dia
          </summary>
          <ul className="mt-3 flex flex-col divide-y divide-line text-sm">
            {cancelled.map((i) => {
              const b = barbers.find((x) => x.id === i.barber_id)!;
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="tabular-nums text-mute">
                    {fmtMin(i.start)}–{fmtMin(i.end)}
                  </span>
                  <span className="font-semibold line-through decoration-mute/60">{i.client_name}</span>
                  <span className="text-mute">
                    {i.service_name} · {b.name}
                  </span>
                  {i.pay_status === "expired" && <span className="text-xs text-gold">Pix não pago no prazo</span>}
                  {i.pay_status === "refunded" && <span className="text-xs text-emerald-300">Pagamento devolvido</span>}
                  {canRefund && (refundable.get(i.id) ?? 0) > 0 && (
                    <RefundButton
                      id={i.id}
                      label={`Devolver ${fmtMoney(refundable.get(i.id)!)}`}
                      confirmText={`Devolver ${fmtMoney(refundable.get(i.id)!)} para ${i.client_name}? O dinheiro volta para a conta do cliente pelo Pix.`}
                      className="rounded-full border border-red-400/40 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] text-red-300 hover:bg-red-400/10"
                    />
                  )}
                  {canManageBarber(user, b.id) && !isPastDay && (
                    <StatusButton
                      id={i.id}
                      status="marcado"
                      label="Desfazer"
                      className="ml-auto rounded-full border border-line-2 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] text-mute hover:border-gold hover:text-gold-hi"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
