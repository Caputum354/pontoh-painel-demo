import { randomBytes } from "node:crypto";
import { availableSlots } from "./availability";
import { pickServices } from "./data";
import { pgCode, q } from "./db";
import { chargeFor, createSitePix, expireOverdue, getMp, needsPix } from "./mercadopago";
import { addDays, BOOKING_DAYS, fmtMin, isDay, normalizePhone, todayLocal, toTimestamp } from "./time";

export type BookingInput = {
  serviceIds: number[];
  /** 0 = sem preferência (escolhe o primeiro barbeiro livre). */
  barberId: number;
  day: string;
  min: number;
  name: string;
  phone: string;
  optin: boolean;
};

/** Pix a pagar para confirmar o horário (só quando o Pix automático — Mercado Pago ou Sicredi — está ligado e a regra pede). */
export type BookingPix = {
  token: string;
  qrCode: string;
  qrBase64: string;
  ticketUrl: string | null;
  amount: number;
  deposit: boolean;
  deadline: string;
};

export type BookingResult =
  | { ok: true; id: number; barberName: string; serviceName: string; day: string; time: string; price: number; pix?: BookingPix }
  | { ok: false; error: string };

/** Máximo de horários futuros em aberto por telefone (evita agenda lotada por engano ou abuso). */
const MAX_OPEN_PER_PHONE = 3;

/** Cria ou atualiza o cliente pelo telefone. O aceite de WhatsApp só é ligado aqui, nunca desligado. */
export async function upsertClient(name: string, phone: string, optin: boolean) {
  const [c] = await q<{ id: number }>(
    `insert into clients (name, phone, whatsapp_optin, optin_at, optin_source)
     values ($1, $2, $3, case when $3 then now() end, case when $3 then 'Marcou a caixinha ao agendar pelo site' end)
     on conflict (phone) do update
       set name = $1,
           whatsapp_optin = clients.whatsapp_optin or $3,
           optin_at = coalesce(clients.optin_at, case when $3 then now() end),
           optin_source = case when clients.whatsapp_optin then clients.optin_source
                               when $3 then 'Marcou a caixinha ao agendar pelo site' else clients.optin_source end
     returning id`,
    [name, phone, optin],
  );
  return c.id;
}

/**
 * Agendamento.
 * - source "site": só aceita horários livres dentro do expediente.
 * - source "painel": encaixe; aceita qualquer horário que não bata com outro do mesmo barbeiro.
 */
export async function createAppointment(input: BookingInput, source: "site" | "painel"): Promise<BookingResult> {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80);
  const phone = normalizePhone(input.phone);
  if (name.length < 2) return { ok: false, error: "Informe o nome." };
  if (!phone) return { ok: false, error: "WhatsApp inválido. Use DDD + número, ex.: (84) 99999-8888." };
  if (!isDay(input.day) || !Number.isInteger(input.min) || input.min < 0 || input.min >= 24 * 60) {
    return { ok: false, error: "Escolha um dia e um horário." };
  }

  const picked = await pickServices(input.serviceIds);
  if (!picked) return { ok: false, error: "Escolha pelo menos um serviço." };

  const barbers = await q<{ id: number; name: string }>("select id, name from barbers where active order by sort, id");
  const candidates = input.barberId === 0 ? barbers : barbers.filter((b) => b.id === input.barberId);
  if (!candidates.length) return { ok: false, error: "Barbeiro não encontrado." };

  let order = candidates.map((b) => b.id);
  // Horários que esperavam Pix e venceram são liberados antes de tudo.
  await expireOverdue().catch((err) => console.error("liberar vencidos falhou", err));
  const mp = source === "site" ? await getMp() : null;
  const pix = mp && needsPix(mp, picked.services.map((s) => s.category)) ? { cents: chargeFor(mp, picked.price), minutes: mp.minutes } : null;
  if (source === "site") {
    const today = todayLocal();
    if (input.day < today || input.day > addDays(today, BOOKING_DAYS)) return { ok: false, error: "Dia fora da agenda." };
    const slots = await availableSlots(input.day, picked.duration, order);
    const free = slots.get(input.min);
    if (!free?.length) return { ok: false, error: "Esse horário acabou de ser ocupado. Escolha outro, por favor." };
    order = free;

    const [open] = await q<{ n: number }>(
      `select count(*)::int n from appointments a join clients c on c.id = a.client_id
       where c.phone = $1 and a.status = 'marcado' and a.starts_at > now()`,
      [phone],
    );
    if (open.n >= MAX_OPEN_PER_PHONE) {
      return { ok: false, error: `Você já tem ${open.n} horários marcados. Fale com a barbearia para marcar mais.` };
    }
  }

  const clientId = await upsertClient(name, phone, input.optin);
  const starts = toTimestamp(input.day, input.min);
  const ends = toTimestamp(input.day, input.min + picked.duration);

  // Tenta cada barbeiro livre; o banco recusa se outro agendamento entrou no meio.
  for (const barberId of order) {
    try {
      const token = pix ? randomBytes(24).toString("base64url") : null;
      // Com Pix: o horário fica reservado até o prazo (nunca depois do início do atendimento).
      const [row] = await q<{ id: number; deadline: string | null }>(
        `insert into appointments (barber_id, client_id, service_id, service_name, price_cents, starts_at, ends_at, source,
                                   pay_status, pay_deadline, pay_amount_cents, pay_token)
         values ($1, $2, $3, $4, $5, $6, $7, $8,
                 case when $9::int is not null then 'pending' end,
                 case when $9::int is not null then least(now() + make_interval(mins => $10::int), $6::timestamptz) end,
                 $9, $11)
         returning id, pay_deadline as deadline`,
        [barberId, clientId, picked.services[0].id, picked.name, picked.price, starts, ends, source, pix?.cents ?? null, pix?.minutes ?? 0, token],
      );
      let pixOut: BookingPix | undefined;
      if (pix && mp && token && row.deadline) {
        const deadlineMs = new Date(row.deadline).getTime();
        try {
          const created = await createSitePix(mp, { id: row.id, cents: pix.cents, serviceName: picked.name, clientName: name, deadlineMs });
          pixOut = {
            token,
            qrCode: created.qrCode,
            qrBase64: created.qrBase64,
            ticketUrl: created.ticketUrl,
            amount: pix.cents,
            deposit: pix.cents < picked.price,
            deadline: new Date(deadlineMs).toISOString(),
          };
        } catch (err) {
          // Sem Pix gerado o horário não fica reservado: apaga e avisa o cliente.
          console.error("Pix do agendamento falhou", err);
          await q("delete from appointments where id = $1", [row.id]);
          return { ok: false, error: "Não conseguimos gerar o Pix agora. Tente de novo em instantes ou fale com a barbearia." };
        }
      }
      return {
        pix: pixOut,
        ok: true,
        id: row.id,
        barberName: barbers.find((b) => b.id === barberId)!.name,
        serviceName: picked.name,
        day: input.day,
        time: fmtMin(input.min),
        price: picked.price,
      };
    } catch (err) {
      if (pgCode(err) !== "23P01") throw err;
    }
  }
  return {
    ok: false,
    error: source === "site" ? "Esse horário acabou de ser ocupado. Escolha outro, por favor." : "Esse barbeiro já tem um horário nesse intervalo.",
  };
}
