import { availableSlots } from "./availability";
import { pickServices } from "./data";
import { q } from "./db";
import { addDays, BOOKING_DAYS, fmtMin, isDay, todayLocal } from "./time";

/** Horários livres de um dia (barberId 0 = sem preferência). Usado pelo site e pelo painel. */
export async function slotsFor(day: unknown, serviceIds: number[], barberId: number) {
  const today = todayLocal();
  if (!isDay(day) || day < today || day > addDays(today, BOOKING_DAYS) || !Number.isInteger(barberId)) return [];
  const picked = await pickServices(serviceIds);
  if (!picked) return [];
  const barbers = await q<{ id: number }>("select id from barbers where active order by sort, id");
  const target = barberId === 0 ? barbers.map((b) => b.id) : barbers.filter((b) => b.id === barberId).map((b) => b.id);
  const slots = await availableSlots(day, picked.duration, target);
  return [...slots.keys()].map((min) => ({ min, label: fmtMin(min) }));
}

export const parseIds = (raw: string | null) => (raw ?? "").split(",").map(Number);
