import { q } from "./db";

export type Barber = { id: number; name: string; img: string | null; active: boolean; sort: number };
export type Service = {
  id: number;
  name: string;
  category: "servico" | "quimica";
  duration_min: number;
  price_cents: number;
  img: string | null;
  show_duration: boolean;
  active: boolean;
  sort: number;
};

export function listBarbers(opts: { activeOnly?: boolean } = {}) {
  return q<Barber>(`select id, name, img, active, sort from barbers ${opts.activeOnly ? "where active" : ""} order by sort, id`);
}

export function listServices(opts: { activeOnly?: boolean } = {}) {
  return q<Service>(
    `select id, name, category, duration_min, price_cents, img, show_duration, active, sort
     from services ${opts.activeOnly ? "where active" : ""} order by sort, id`,
  );
}

/** Soma duração e preço de vários serviços, na ordem escolhida. */
export async function pickServices(ids: number[]) {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 6);
  if (!unique.length) return null;
  const rows = await q<Service>(
    `select id, name, category, duration_min, price_cents, img, show_duration, active, sort
     from services where active and id = any($1::int[])`,
    [unique],
  );
  if (rows.length !== unique.length) return null;
  const ordered = unique.map((id) => rows.find((r) => r.id === id)!);
  return {
    services: ordered,
    name: ordered.map((s) => s.name).join(" + "),
    duration: ordered.reduce((a, s) => a + s.duration_min, 0),
    price: ordered.reduce((a, s) => a + s.price_cents, 0),
  };
}
