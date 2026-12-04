"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { notifySite } from "@/lib/integration";
import { expandShopToBarbers } from "@/lib/shop";
import { canManageBarber, requireUser } from "@/lib/auth";
import { createAppointment } from "@/lib/booking";
import { cancelPendingPix } from "@/lib/mercadopago";
import { q } from "@/lib/db";
import { isDay, parseHHMM } from "@/lib/time";
import type { FormState } from "../actions";

// ---------- agenda ----------

const STATUSES = ["marcado", "cancelado", "faltou"] as const;

export async function setStatus(id: number, status: (typeof STATUSES)[number]) {
  const user = await requireUser();
  if (!STATUSES.includes(status)) return;
  const [a] = await q<{ barber_id: number; service_name: string; at: string; pay_status: string | null }>(
    `select barber_id, service_name, pay_status, to_char(starts_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') at from appointments where id = $1`,
    [id],
  );
  if (!a || !canManageBarber(user, a.barber_id)) return;
  try {
    // Cancelou um horário que esperava Pix: o QR para de valer. Reabriu um que tinha vencido: vira "paga na barbearia".
    await q(
      `update appointments set status = $2,
         pay_status = case when $2 = 'cancelado' and pay_status = 'pending' then 'expired'
                           when $2 = 'marcado' and pay_status = 'expired' then null else pay_status end
       where id = $1`,
      [id, status],
    );
    if (status === "cancelado" && a.pay_status === "pending") await cancelPendingPix(id);
    const label = { marcado: "Reabriu horário", cancelado: "Cancelou horário", faltou: "Marcou falta" }[status];
    await audit(user, label, `${a.at} · ${a.service_name}`);
  } catch {
    // Desfazer um cancelamento falha se o horário já foi ocupado por outro cliente.
  }
  revalidatePath("/painel", "layout");
}

export async function createManual(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const barberId = Number(form.get("barber"));
  if (!canManageBarber(user, barberId)) return { error: "Você só pode marcar na sua agenda." };
  const day = String(form.get("day") ?? "");
  const min = parseHHMM(form.get("time"));
  if (!isDay(day) || min === null) return { error: "Escolha o dia e o horário." };
  const r = await createAppointment(
    {
      serviceIds: form.getAll("services").map(Number),
      barberId,
      day,
      min,
      name: String(form.get("name") ?? ""),
      phone: String(form.get("phone") ?? ""),
      optin: false,
    },
    "painel",
  );
  if (!r.ok) return { error: r.error };
  await audit(user, "Marcou horário pelo painel", `${r.day.split("-").reverse().join("/")} ${r.time} · ${r.serviceName} · ${r.barberName}`);
  revalidatePath("/painel", "layout");
  redirect(`/painel?dia=${day}`);
}

// ---------- disponibilidade ----------

function readHours(form: FormData, prefix: string) {
  const start = parseHHMM(form.get(`${prefix}start`));
  const rawEnd = parseHHMM(form.get(`${prefix}end`));
  const end = rawEnd === 0 ? 24 * 60 : rawEnd; // "00:00" na saída = meia-noite
  const bs = parseHHMM(form.get(`${prefix}bs`));
  const be = parseHHMM(form.get(`${prefix}be`));
  return { start, end, bs, be };
}

function checkHours(h: ReturnType<typeof readHours>, label: string): string | null {
  if (h.start === null || h.end === null) return `${label}: preencha entrada e saída.`;
  if (h.end <= h.start) return `${label}: a saída precisa ser depois da entrada.`;
  if ((h.bs === null) !== (h.be === null)) return `${label}: preencha o início e o fim do intervalo (ou deixe os dois vazios).`;
  if (h.bs !== null && h.be !== null && (h.be <= h.bs || h.bs < h.start || h.be > h.end)) {
    return `${label}: o intervalo precisa ficar dentro do expediente.`;
  }
  return null;
}

const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export async function saveWeek(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const barberId = Number(form.get("barber"));
  if (!canManageBarber(user, barberId)) return { error: "Sem permissão para este barbeiro." };

  const rows: unknown[][] = [];
  for (let wd = 0; wd < 7; wd++) {
    const works = form.get(`d${wd}works`) === "on";
    const h = readHours(form, `d${wd}`);
    if (works) {
      const err = checkHours(h, DAY_NAMES[wd]);
      if (err) return { error: err };
    }
    // Dia de folga guarda o último horário digitado (ou o padrão) para facilitar religar depois.
    rows.push([barberId, wd, works, h.start ?? 540, h.end && h.end > (h.start ?? 540) ? h.end : 1080, works ? h.bs : null, works ? h.be : null]);
  }
  for (const r of rows) {
    await q(
      `insert into weekly_hours (barber_id, weekday, works, start_min, end_min, break_start_min, break_end_min)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (barber_id, weekday) do update set works = excluded.works, start_min = excluded.start_min,
         end_min = excluded.end_min, break_start_min = excluded.break_start_min, break_end_min = excluded.break_end_min`,
      r,
    );
  }
  await audit(user, "Alterou a semana padrão", `barbeiro #${barberId}`);
  // Barbeiro atendendo antes da abertura ou depois do fechamento? A barbearia passa a abrir/fechar junto.
  const changed = await expandShopToBarbers();
  if (changed.length) {
    await audit(user, "Horário da barbearia ajustado automaticamente", changed.map((d) => DAY_NAMES[d]).join(", "));
    await notifySite();
  }
  revalidatePath("/painel", "layout");
  return {
    ok: changed.length
      ? `Semana salva. O horário da barbearia foi estendido em ${changed.map((d) => DAY_NAMES[d].toLowerCase()).join(", ")} para aceitar agendamentos nesse horário.`
      : "Semana salva.",
  };
}

export async function saveDay(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const barberId = Number(form.get("barber"));
  if (!canManageBarber(user, barberId)) return { error: "Sem permissão para este barbeiro." };
  const day = String(form.get("day") ?? "");
  if (!isDay(day)) return { error: "Escolha o dia." };
  const mode = String(form.get("mode"));
  const note = String(form.get("note") ?? "").trim().slice(0, 120) || null;

  if (mode === "off") {
    await q(
      `insert into day_overrides (barber_id, day, works, note) values ($1, $2, false, $3)
       on conflict (barber_id, day) do update set works = false, start_min = null, end_min = null,
         break_start_min = null, break_end_min = null, note = excluded.note`,
      [barberId, day, note],
    );
  } else {
    const h = readHours(form, "");
    const err = checkHours(h, "Horário do dia");
    if (err) return { error: err };
    await q(
      `insert into day_overrides (barber_id, day, works, start_min, end_min, break_start_min, break_end_min, note)
       values ($1, $2, true, $3, $4, $5, $6, $7)
       on conflict (barber_id, day) do update set works = true, start_min = excluded.start_min, end_min = excluded.end_min,
         break_start_min = excluded.break_start_min, break_end_min = excluded.break_end_min, note = excluded.note`,
      [barberId, day, h.start, h.end, h.bs, h.be, note],
    );
  }
  await audit(user, mode === "off" ? "Marcou folga" : "Mudou horário de um dia", `barbeiro #${barberId} · ${day.split("-").reverse().join("/")}`);
  revalidatePath("/painel", "layout");
  return { ok: "Dia salvo." };
}

export async function removeDay(barberId: number, day: string) {
  const user = await requireUser();
  if (!canManageBarber(user, barberId) || !isDay(day)) return;
  await q("delete from day_overrides where barber_id = $1 and day = $2", [barberId, day]);
  await audit(user, "Removeu dia especial", `barbeiro #${barberId} · ${day.split("-").reverse().join("/")}`);
  revalidatePath("/painel", "layout");
}
