"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { canManageBarber, requireUser } from "@/lib/auth";
import { getSchedules } from "@/lib/availability";
import { q } from "@/lib/db";
import { fmtMin, isDay, TZ } from "@/lib/time";

type Range = [number, number];
const DAY_END = 24 * 60;

/** Junta intervalos que se encostam/sobrepõem e descarta os vazios. */
function merge(list: Range[]): Range[] {
  const sorted = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Tira [a, b) de uma lista de intervalos. */
function subtract(list: Range[], [a, b]: Range): Range[] {
  return list.flatMap(([x, y]): Range[] => {
    if (b <= x || a >= y) return [[x, y]];
    return [
      [x, Math.min(a, y)],
      [Math.max(b, x), y],
    ].filter(([p, r]) => r > p) as Range[];
  });
}

async function hasClientIn(barberId: number, day: string, a: number, b: number) {
  const [r] = await q<{ n: number }>(
    `select count(*)::int n from appointments
     where barber_id = $1 and status in ('marcado', 'concluido')
       and starts_at < ($2::date::timestamp + make_interval(mins => $4)) at time zone '${TZ}'
       and ends_at > ($2::date::timestamp + make_interval(mins => $3)) at time zone '${TZ}'`,
    [barberId, day, a, b],
  );
  return r.n > 0;
}

async function saveDay(barberId: number, day: string, works: boolean, start: number, end: number, blocks: Range[]) {
  // Guarda o dia como "dia especial" (expediente) + bloqueios avulsos.
  await q(
    `insert into day_overrides (barber_id, day, works, start_min, end_min, break_start_min, break_end_min)
     values ($1, $2, $3, $4, $5, null, null)
     on conflict (barber_id, day) do update set works = excluded.works, start_min = excluded.start_min, end_min = excluded.end_min,
       break_start_min = null, break_end_min = null`,
    [barberId, day, works, works ? start : null, works ? end : null],
  );
  await q("delete from day_blocks where barber_id = $1 and day = $2", [barberId, day]);
  if (works && blocks.length) {
    await q(
      `insert into day_blocks (barber_id, day, start_min, end_min)
       select $1, $2::date, s, e from unnest($3::int[], $4::int[]) as x(s, e)`,
      [barberId, day, blocks.map((b) => b[0]), blocks.map((b) => b[1])],
    );
  }
}

/**
 * Um toque num horário da grade (a até b, em minutos):
 * livre → fecha · fechado dentro do expediente → abre · fora do expediente → estende o expediente até ali · folga → trabalha só ali.
 */
export async function toggleSlot(barberId: number, day: string, a: number, b: number): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!canManageBarber(user, barberId)) return { error: "Você só pode mudar a sua própria agenda." };
  if (!isDay(day) || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b > DAY_END || b <= a) return { error: "Horário inválido." };

  const s = (await getSchedules(day)).get(barberId);
  if (!s) return { error: "Barbeiro não encontrado." };
  const existing = await q<{ start_min: number; end_min: number }>(
    "select start_min, end_min from day_blocks where barber_id = $1 and day = $2",
    [barberId, day],
  );
  let blocks: Range[] = existing.map((x) => [x.start_min, x.end_min]);
  if (s.breakStart !== null && s.breakEnd !== null) blocks.push([s.breakStart, s.breakEnd]); // pausa vira bloqueio editável
  let { works, start, end } = s;
  let action: string;

  if (!works) {
    works = true;
    start = a;
    end = b;
    blocks = [];
    action = "Abriu horário em dia de folga";
  } else if (a < start || b > end) {
    // Fora do expediente: estende e mantém fechado o espaço entre o expediente e o horário tocado.
    if (a < start) {
      blocks.push([b, start]);
      start = a;
    }
    if (b > end) {
      blocks.push([end, a]);
      end = b;
    }
    action = "Abriu horário extra";
  } else if (blocks.some(([x, y]) => a < y && b > x)) {
    blocks = subtract(blocks, [a, b]);
    action = "Abriu horário";
  } else {
    if (await hasClientIn(barberId, day, a, b)) return { error: "Tem cliente marcado nesse horário. Cancele ou remarque antes de fechar." };
    blocks.push([a, b]);
    action = "Fechou horário";
  }

  // Arruma: junta bloqueios, corta no expediente e encolhe as pontas fechadas.
  blocks = merge(blocks.map(([x, y]): Range => [Math.max(x, start), Math.min(y, end)]));
  while (blocks.length && blocks[0][0] <= start) start = Math.max(start, blocks.shift()![1]);
  while (blocks.length && blocks[blocks.length - 1][1] >= end) end = Math.min(end, blocks.pop()![0]);
  if (start >= end) works = false;

  await saveDay(barberId, day, works, start, end, blocks);
  await audit(user, action, `barbeiro #${barberId} · ${day.split("-").reverse().join("/")} ${fmtMin(a)}–${fmtMin(b)}`);
  revalidatePath("/painel", "layout");
  return {};
}

/** Folga no dia inteiro (não deixa se houver cliente marcado). */
export async function dayOff(barberId: number, day: string): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!canManageBarber(user, barberId) || !isDay(day)) return { error: "Sem permissão." };
  if (await hasClientIn(barberId, day, 0, DAY_END)) return { error: "Tem cliente marcado nesse dia. Cancele ou remarque antes de dar folga." };
  await saveDay(barberId, day, false, 0, 0, []);
  await audit(user, "Marcou folga", `barbeiro #${barberId} · ${day.split("-").reverse().join("/")}`);
  revalidatePath("/painel", "layout");
  return {};
}

/** Volta o dia para a semana padrão (apaga dia especial e bloqueios). */
export async function resetDay(barberId: number, day: string): Promise<{ error?: string }> {
  const user = await requireUser();
  if (!canManageBarber(user, barberId) || !isDay(day)) return { error: "Sem permissão." };
  await q("delete from day_blocks where barber_id = $1 and day = $2", [barberId, day]);
  await q("delete from day_overrides where barber_id = $1 and day = $2", [barberId, day]);
  await audit(user, "Voltou o dia para a semana padrão", `barbeiro #${barberId} · ${day.split("-").reverse().join("/")}`);
  revalidatePath("/painel", "layout");
  return {};
}
