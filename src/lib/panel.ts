import { isAdmin, type User } from "./auth";
import { listBarbers } from "./data";
import { q } from "./db";
import { TZ } from "./time";

/** Barbeiros que o usuário enxerga no painel: Dev e Dono veem todos, o barbeiro só ele mesmo. */
export async function visibleBarbers(user: User) {
  const all = await listBarbers({ activeOnly: true });
  return isAdmin(user) ? all : all.filter((b) => b.id === user.barber_id);
}

export type AgendaItem = {
  id: number;
  barber_id: number;
  start: number;
  end: number;
  service_name: string;
  price_cents: number;
  discount_cents: number;
  status: "marcado" | "concluido" | "cancelado" | "faltou";
  source: "site" | "painel";
  client_name: string;
  phone: string;
  whatsapp_optin: boolean;
  pay_status: "pending" | "paid" | "expired" | "refunded" | null;
  pay_deadline: string | null;
  pay_amount_cents: number | null;
  client_id: number;
  subscription_id: number | null;
};

export function agendaFor(day: string, barberIds: number[]) {
  return q<AgendaItem>(
    `select a.id, a.barber_id,
            (extract(epoch from (a.starts_at at time zone '${TZ}') - $1::date::timestamp) / 60)::int as start,
            (extract(epoch from (a.ends_at at time zone '${TZ}') - $1::date::timestamp) / 60)::int as "end",
            a.service_name, a.price_cents, a.discount_cents, a.status, a.source,
            c.name client_name, c.phone, c.whatsapp_optin, a.pay_status, a.pay_deadline, a.pay_amount_cents,
            a.client_id, a.subscription_id
     from appointments a
     join clients c on c.id = a.client_id
     where a.barber_id = any($2::int[])
       and a.starts_at >= $1::date::timestamp at time zone '${TZ}'
       and a.starts_at < ($1::date + 1)::timestamp at time zone '${TZ}'
     order by a.starts_at`,
    [day, barberIds],
  );
}
