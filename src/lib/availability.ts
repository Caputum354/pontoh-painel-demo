import { q } from "./db";
import { nowMinutes, SLOT_STEP, TZ, todayLocal, weekdayOf } from "./time";

export type DaySchedule = {
  works: boolean;
  start: number;
  end: number;
  breakStart: number | null;
  breakEnd: number | null;
  /** true quando vem de um "dia especial", não da semana padrão. */
  special: boolean;
  note: string | null;
};

type Row = {
  id: number;
  w_works: boolean | null;
  w_start: number | null;
  w_end: number | null;
  w_bs: number | null;
  w_be: number | null;
  o_works: boolean | null;
  o_start: number | null;
  o_end: number | null;
  o_bs: number | null;
  o_be: number | null;
  o_note: string | null;
};

const OFF: DaySchedule = { works: false, start: 0, end: 0, breakStart: null, breakEnd: null, special: false, note: null };

/** Expediente de cada barbeiro no dia: dia especial, se houver; senão, a semana padrão. */
export async function getSchedules(day: string): Promise<Map<number, DaySchedule>> {
  const rows = await q<Row>(
    `select b.id,
            w.works w_works, w.start_min w_start, w.end_min w_end, w.break_start_min w_bs, w.break_end_min w_be,
            o.works o_works, o.start_min o_start, o.end_min o_end, o.break_start_min o_bs, o.break_end_min o_be, o.note o_note
     from barbers b
     left join weekly_hours w on w.barber_id = b.id and w.weekday = $2
     left join day_overrides o on o.barber_id = b.id and o.day = $1::date`,
    [day, weekdayOf(day)],
  );
  const map = new Map<number, DaySchedule>();
  for (const r of rows) {
    if (r.o_works !== null) {
      map.set(r.id, {
        works: r.o_works && r.o_start !== null && r.o_end !== null,
        start: r.o_start ?? 0,
        end: r.o_end ?? 0,
        breakStart: r.o_bs,
        breakEnd: r.o_be,
        special: true,
        note: r.o_note,
      });
    } else if (r.w_works) {
      map.set(r.id, { works: true, start: r.w_start!, end: r.w_end!, breakStart: r.w_bs, breakEnd: r.w_be, special: false, note: null });
    } else {
      map.set(r.id, { ...OFF });
    }
  }
  return map;
}

export type Busy = { barber_id: number; start: number; end: number; id: number };

/** Horários ocupados no dia (em minutos locais). */
export function getBusy(day: string) {
  return q<Busy>(
    `select id, barber_id,
            (extract(epoch from (starts_at at time zone '${TZ}') - $1::date::timestamp) / 60)::int as start,
            (extract(epoch from (ends_at at time zone '${TZ}') - $1::date::timestamp) / 60)::int as "end"
     from appointments
     where status in ('marcado', 'concluido')
       and not (coalesce(pay_status, '') = 'pending' and pay_deadline < now()) -- Pix vencido: já está livre
       and starts_at < ($1::date + 1)::timestamp at time zone '${TZ}'
       and ends_at > $1::date::timestamp at time zone '${TZ}'`,
    [day],
  );
}

/** Intervalos fechados avulsos do dia (editados direto na grade da Agenda). */
export function getBlocks(day: string) {
  return q<{ barber_id: number; start: number; end: number }>(
    `select barber_id, start_min as start, end_min as "end" from day_blocks where day = $1::date order by start_min`,
    [day],
  );
}

/** Antecedência mínima para marcar no mesmo dia. */
const LEAD_MIN = 10;

export function freeSlots(day: string, s: DaySchedule, busy: Busy[], duration: number): number[] {
  if (!s.works || duration <= 0) return [];
  const today = todayLocal();
  if (day < today) return [];
  const earliest = day === today ? nowMinutes() + LEAD_MIN : 0;
  const out: number[] = [];
  for (let t = s.start; t + duration <= s.end; t += SLOT_STEP) {
    if (t < earliest) continue;
    const end = t + duration;
    if (s.breakStart !== null && s.breakEnd !== null && t < s.breakEnd && end > s.breakStart) continue;
    if (busy.some((b) => t < b.end && end > b.start)) continue;
    out.push(t);
  }
  return out;
}

/**
 * Horários livres no dia. Com barberId = null ("sem preferência"),
 * junta os horários de todos e diz quais barbeiros estão livres em cada um.
 */
export async function availableSlots(day: string, duration: number, barberIds: number[]) {
  const [schedules, appts, blocks] = await Promise.all([getSchedules(day), getBusy(day), getBlocks(day)]);
  // Bloqueios contam como ocupados.
  const busy: Busy[] = [...appts, ...blocks.map((b) => ({ ...b, id: 0 }))];
  const byTime = new Map<number, number[]>();
  for (const id of barberIds) {
    const s = schedules.get(id);
    if (!s) continue;
    for (const t of freeSlots(day, s, busy.filter((b) => b.barber_id === id), duration)) {
      byTime.set(t, [...(byTime.get(t) ?? []), id]);
    }
  }
  return new Map([...byTime.entries()].sort((a, b) => a[0] - b[0]));
}
