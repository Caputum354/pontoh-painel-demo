import { getSchedules } from "./availability";
import { q } from "./db";
import { weekdayOf } from "./time";

// Horário de funcionamento da barbearia (o que o site mostra em "Horários de atendimento").
// Nunca fica menor que o horário dos barbeiros: se alguém atende antes da abertura ou depois do
// fechamento, a barbearia passa a abrir/fechar junto, e o site aceita agendamento nesse horário.

export type ShopDay = { weekday: number; open: boolean; open_min: number; close_min: number };

export function getShopWeek() {
  return q<ShopDay>("select weekday, open, open_min, close_min from shop_hours order by weekday");
}

/** Horário real de um dia: o cadastrado, esticado para cobrir os barbeiros (inclui folgas e horários extras daquele dia). */
export async function shopHoursFor(day: string) {
  const [week, schedules, active] = await Promise.all([
    getShopWeek(),
    getSchedules(day),
    q<{ id: number }>("select id from barbers where active"),
  ]);
  const base = week.find((w) => w.weekday === weekdayOf(day));
  let start = base?.open ? base.open_min : Infinity;
  let end = base?.open ? base.close_min : -Infinity;
  for (const { id } of active) {
    const s = schedules.get(id);
    if (!s?.works) continue;
    start = Math.min(start, s.start);
    end = Math.max(end, s.end);
  }
  const open = start < end;
  return {
    open,
    start: open ? start : 0,
    end: open ? end : 0,
    /** true quando algum barbeiro fez o dia passar do horário cadastrado. */
    extended: open && (!base?.open || start < base.open_min || end > base.close_min),
  };
}

/**
 * Semana padrão: se algum barbeiro atende fora do horário da barbearia, a barbearia passa a abrir mais cedo
 * ou fechar mais tarde naquele dia da semana. Devolve os dias da semana que mudaram.
 */
export async function expandShopToBarbers(): Promise<number[]> {
  const [rows, week] = await Promise.all([
    q<{ weekday: number; start: number; end: number }>(
      `select w.weekday, min(w.start_min)::int as start, max(w.end_min)::int as "end"
       from weekly_hours w join barbers b on b.id = w.barber_id
       where b.active and w.works group by w.weekday`,
    ),
    getShopWeek(),
  ]);
  const changed: number[] = [];
  for (const r of rows) {
    const s = week.find((w) => w.weekday === r.weekday);
    const open = s?.open ? Math.min(s.open_min, r.start) : r.start;
    const close = s?.open ? Math.max(s.close_min, r.end) : r.end;
    if (s?.open && open === s.open_min && close === s.close_min) continue;
    await q(
      `insert into shop_hours (weekday, open, open_min, close_min) values ($1, true, $2, $3)
       on conflict (weekday) do update set open = true, open_min = excluded.open_min, close_min = excluded.close_min`,
      [r.weekday, open, close],
    );
    changed.push(r.weekday);
  }
  return changed;
}
