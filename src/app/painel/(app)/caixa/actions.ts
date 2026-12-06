"use server";

import QRCode from "qrcode";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { canManageBarber, isAdmin, requireOwner, requireUser } from "@/lib/auth";
import { CATEGORY_LABEL, getPixConfig, METHOD_LABEL, METHODS, parseMoney, pixPayload, type Category, type Method } from "@/lib/caixa";
import { q } from "@/lib/db";
import { counterStatus, createCounterPix, getMp, MpError, refundAppointment } from "@/lib/mercadopago";
import { fmtMoney, todayLocal } from "@/lib/time";
import type { FormState } from "../../actions";

const refresh = () => revalidatePath("/painel", "layout");

async function appointment(id: number) {
  const [a] = await q<{ id: number; barber_id: number; price_cents: number; discount_cents: number; service_name: string; client_name: string }>(
    `select a.id, a.barber_id, a.price_cents, a.discount_cents, a.service_name, c.name as client_name
     from appointments a join clients c on c.id = a.client_id where a.id = $1`,
    [id],
  );
  return a;
}

/** Recebe o pagamento de um atendimento (pode ser em partes, cada parte numa forma). */
export async function receivePayment(appointmentId: number, _: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  const a = await appointment(appointmentId);
  if (!a || !canManageBarber(user, a.barber_id)) return { error: "Sem permissão para este atendimento." };
  const method = String(f.get("method")) as Method;
  if (!(METHODS as readonly string[]).includes(method)) return { error: "Escolha a forma de pagamento." };
  const amount = parseMoney(f.get("amount")) ?? 0;
  const discount = parseMoney(f.get("discount")) ?? 0;
  const tip = parseMoney(f.get("tip")) ?? 0;
  if (discount > a.price_cents) return { error: "O desconto não pode ser maior que o valor do serviço." };
  if (amount <= 0 && tip <= 0) return { error: "Informe o valor recebido." };

  const today = todayLocal();
  if (discount !== a.discount_cents) await q("update appointments set discount_cents = $2 where id = $1", [a.id, discount]);
  if (amount > 0) {
    await q(
      `insert into payments (day, kind, category, method, amount_cents, appointment_id, barber_id, user_id, description)
       values ($1, 'entrada', 'atendimento', $2, $3, $4, $5, $6, $7)`,
      [today, method, amount, a.id, a.barber_id, user.id, `${a.service_name} · ${a.client_name}`],
    );
  }
  if (tip > 0) {
    await q(
      `insert into payments (day, kind, category, method, amount_cents, appointment_id, barber_id, user_id, description)
       values ($1, 'entrada', 'gorjeta', $2, $3, $4, $5, $6, $7)`,
      [today, method, tip, a.id, a.barber_id, user.id, `Gorjeta · ${a.client_name}`],
    );
  }
  await audit(user, "Recebeu pagamento", `${a.client_name} · ${fmtMoney(amount)} ${METHOD_LABEL[method]}${tip ? ` + gorjeta ${fmtMoney(tip)}` : ""}${discount ? ` · desconto ${fmtMoney(discount)}` : ""}`);
  refresh();
  return { ok: "Pagamento registrado." };
}

/** QR Code Pix com o valor, para o cliente pagar no balcão. */
export async function pixFor(appointmentId: number, cents: number): Promise<{ payload?: string; svg?: string; error?: string }> {
  const user = await requireUser();
  const a = await appointment(appointmentId);
  if (!a || !canManageBarber(user, a.barber_id)) return { error: "Sem permissão." };
  const cfg = await getPixConfig();
  if (!cfg) return { error: isAdmin(user) ? "Cadastre a chave Pix da barbearia em Ajustes." : "A chave Pix da barbearia ainda não foi cadastrada. Avise o dono." };
  if (!Number.isInteger(cents) || cents <= 0) return { error: "Informe o valor." };
  const payload = pixPayload(cfg, cents, `PH${a.id}`);
  const svg = await QRCode.toString(payload, { type: "svg", margin: 1, color: { dark: "#0b0a08", light: "#ffffff" } });
  return { payload, svg };
}

/** Pix dinâmico (Mercado Pago ou Sicredi) no balcão: o horário fica pago sozinho quando o cliente paga. */
export async function counterPix(
  appointmentId: number,
  cents: { amount: number; tip: number; discount: number },
): Promise<{ mpId?: number; qrCode?: string; qrBase64?: string; error?: string }> {
  const user = await requireUser();
  const a = await appointment(appointmentId);
  if (!a || !canManageBarber(user, a.barber_id)) return { error: "Sem permissão." };
  const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 100_000_00;
  if (!ok(cents.amount) || !ok(cents.tip) || !ok(cents.discount)) return { error: "Valor inválido." };
  if (cents.amount <= 0) return { error: "Informe o valor." };
  if (cents.discount > a.price_cents) return { error: "O desconto não pode ser maior que o valor do serviço." };
  const mp = await getMp();
  if (!mp.ready) return { error: "O Pix automático não está ligado em Ajustes. Use o Pix estático." };
  try {
    const r = await createCounterPix(mp, {
      id: a.id,
      amount: cents.amount,
      tip: cents.tip,
      discount: cents.discount,
      serviceName: a.service_name,
      clientName: a.client_name,
      userId: user.id,
    });
    await audit(user, `Gerou Pix do ${mp.label} no balcão`, `${a.client_name} · ${fmtMoney(cents.amount + cents.tip)}`);
    return r;
  } catch (err) {
    console.error("Pix do balcão falhou", err);
    return { error: err instanceof MpError && (err.status === 401 || err.status === 403) ? err.message : `O ${mp.label} não respondeu. Tente de novo ou use o Pix estático.` };
  }
}

/** Pergunta se o Pix do balcão já foi pago. */
export async function counterPixStatus(mpId: number): Promise<{ status?: string; error?: string }> {
  await requireUser();
  try {
    const status = await counterStatus(Number(mpId));
    if (status === "approved") refresh();
    return { status: status ?? "unknown" };
  } catch {
    return { error: "Sem resposta do banco. Tentando de novo…" };
  }
}

/** Devolve ao cliente o que ele pagou online (Pix do site ou do balcão, pelo Mercado Pago ou Sicredi). Só Dev/Dono. */
export async function refundOnline(appointmentId: number, alsoCancel = false): Promise<{ ok?: string; error?: string }> {
  const user = await requireOwner();
  try {
    if (alsoCancel) {
      await q(
        `update appointments set status = 'cancelado', pay_status = case when pay_status = 'pending' then 'expired' else pay_status end
         where id = $1 and status = 'marcado'`,
        [appointmentId],
      );
      await audit(user, "Cancelou horário", `#${appointmentId} · para devolver o pagamento`);
    }
    const total = await refundAppointment(appointmentId, user);
    refresh();
    return { ok: `Devolução de ${fmtMoney(total)} pedida. O dinheiro volta para a conta do cliente.` };
  } catch (err) {
    console.error("devolução falhou", err);
    refresh();
    return { error: err instanceof MpError ? `A devolução não foi aceita: ${err.message}` : "Não consegui falar com o banco. Tente de novo." };
  }
}

/** Desfaz um lançamento (lançado errado). Só Dev/Dono. */
export async function undoPayment(paymentId: number) {
  const user = await requireOwner();
  // Se era mensalidade de assinatura, ela volta a ficar em aberto.
  await q("update subscription_charges set paid_at = null, method = null, payment_id = null where payment_id = $1", [paymentId]);
  const [p] = await q<{ amount_cents: number; category: Category; method: Method }>(
    "delete from payments where id = $1 returning amount_cents, category, method",
    [paymentId],
  );
  if (p) await audit(user, "Desfez lançamento do caixa", `${CATEGORY_LABEL[p.category]} · ${fmtMoney(p.amount_cents)} ${METHOD_LABEL[p.method]}`);
  refresh();
}

// ---------- aba Cobrar (cobrança no balcão sem horário na agenda) ----------

/** QR Code Pix com o valor, na chave Pix da barbearia (cadastrada em Ajustes). */
export async function chargePix(cents: number): Promise<{ payload?: string; svg?: string; receiver?: string; error?: string }> {
  await requireOwner();
  if (!Number.isInteger(cents) || cents <= 0 || cents >= 100_000_00) return { error: "Informe o valor." };
  const cfg = await getPixConfig();
  if (!cfg) return { error: "Cadastre a chave Pix da barbearia em Ajustes → Chave Pix." };
  const payload = pixPayload(cfg, cents, `PHC${Date.now().toString(36)}`);
  const svg = await QRCode.toString(payload, { type: "svg", margin: 1, color: { dark: "#0b0a08", light: "#ffffff" } });
  return { payload, svg, receiver: cfg.name };
}

const CHARGE_KINDS = { servico: "atendimento", produto: "produto", outro: "outro_entrada" } as const satisfies Record<string, Category>;

/** Registra no caixa o que foi cobrado na aba Cobrar (Pix, dinheiro ou cartão). */
export async function registerCharge(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const kind = String(f.get("kind")) as keyof typeof CHARGE_KINDS;
  const category = CHARGE_KINDS[kind];
  if (!category) return { error: "Escolha o que está sendo cobrado." };
  const method = String(f.get("method")) as Method;
  if (!(METHODS as readonly string[]).includes(method)) return { error: "Escolha a forma de pagamento." };
  const amount = parseMoney(f.get("amount"));
  if (!amount) return { error: "Informe o valor." };
  const barberId = Number(f.get("barber")) || null;
  if (kind === "servico" && !barberId) return { error: "Escolha o barbeiro que fez o serviço (entra na comissão dele)." };
  const received = method === "dinheiro" ? parseMoney(f.get("received")) : null;
  if (received !== null && received > 0 && received < amount) return { error: "O valor recebido em dinheiro é menor que o valor cobrado." };
  const description = String(f.get("description") ?? "").trim().slice(0, 120) || null;
  await q(
    `insert into payments (day, kind, category, method, amount_cents, barber_id, user_id, description) values ($1, 'entrada', $2, $3, $4, $5, $6, $7)`,
    [todayLocal(), category, method, amount, barberId, user.id, description],
  );
  await audit(user, "Cobrou no caixa", `${CATEGORY_LABEL[category]} · ${fmtMoney(amount)} ${METHOD_LABEL[method]}${description ? ` · ${description}` : ""}`);
  refresh();
  const change = received && received > amount ? ` Troco: ${fmtMoney(received - amount)}.` : "";
  return { ok: `${fmtMoney(amount)} no ${METHOD_LABEL[method]} registrado no caixa.${change}` };
}

const MANUAL: Category[] = ["produto", "outro_entrada", "despesa", "retirada", "reforco"];

/** Entradas e saídas que não são atendimento: venda de produto, despesas, retirada e reforço de troco. */
export async function addMovement(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const category = String(f.get("category")) as Category;
  if (!MANUAL.includes(category)) return { error: "Escolha o tipo." };
  const method = (category === "retirada" || category === "reforco" ? "dinheiro" : String(f.get("method"))) as Method;
  if (!(METHODS as readonly string[]).includes(method)) return { error: "Escolha a forma." };
  const amount = parseMoney(f.get("amount"));
  if (!amount) return { error: "Informe o valor." };
  const kind = category === "produto" || category === "outro_entrada" || category === "reforco" ? "entrada" : "saida";
  const description = String(f.get("description") ?? "").trim().slice(0, 120) || null;
  const barberId = Number(f.get("barber")) || null;
  await q(
    `insert into payments (day, kind, category, method, amount_cents, barber_id, user_id, description) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [todayLocal(), kind, category, method, amount, barberId, user.id, description],
  );
  await audit(user, `Caixa: ${CATEGORY_LABEL[category]}`, `${fmtMoney(amount)} ${METHOD_LABEL[method]}${description ? ` · ${description}` : ""}`);
  refresh();
  return { ok: `${CATEGORY_LABEL[category]} registrada: ${fmtMoney(amount)}.` };
}

export async function openCash(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const opening = parseMoney(f.get("opening")) ?? 0;
  const day = todayLocal();
  const [row] = await q<{ id: number }>(
    `insert into cash_sessions (day, opened_by, opening_cents) values ($1, $2, $3) on conflict (day) do nothing returning id`,
    [day, user.id, opening],
  );
  if (!row) return { error: "O caixa de hoje já foi aberto." };
  await audit(user, "Abriu o caixa", `troco inicial ${fmtMoney(opening)}`);
  refresh();
  return { ok: "Caixa aberto." };
}

export async function closeCash(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const counted = parseMoney(f.get("counted"));
  if (counted === null) return { error: "Conte o dinheiro da gaveta e informe o total." };
  const note = String(f.get("note") ?? "").trim().slice(0, 200) || null;
  const [row] = await q<{ id: number }>(
    `update cash_sessions set closed_at = now(), closed_by = $2, counted_cents = $3, note = $4
     where day = $1 and closed_at is null returning id`,
    [todayLocal(), user.id, counted, note],
  );
  if (!row) return { error: "Não há caixa aberto hoje." };
  await audit(user, "Fechou o caixa", `dinheiro contado ${fmtMoney(counted)}`);
  refresh();
  return { ok: "Caixa fechado." };
}

/** Reabre o caixa do dia (se fechou por engano). */
export async function reopenCash() {
  const user = await requireOwner();
  await q("update cash_sessions set closed_at = null, closed_by = null, counted_cents = null where day = $1", [todayLocal()]);
  await audit(user, "Reabriu o caixa");
  refresh();
}
