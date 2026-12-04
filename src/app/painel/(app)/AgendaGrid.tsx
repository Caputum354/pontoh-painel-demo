"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ChargeState, Usage } from "@/lib/subscriptions";
import { fmtMin, fmtMoney, fmtPhone } from "@/lib/time";
import { UseSubButton } from "./assinaturas/SubForms";
import { dayOff, resetDay, toggleSlot } from "./grade-actions";
import ReceivePanel from "./ReceivePanel";
import RefundButton from "./RefundButton";
import StatusButton from "./StatusButton";

export type GridItem = {
  id: number;
  start: number;
  end: number;
  client_name: string;
  phone: string;
  service_name: string;
  price_cents: number;
  status: "marcado" | "concluido" | "cancelado" | "faltou";
  source: "site" | "painel";
  paid: number;
  tip: number;
  discount: number;
  methods: string[];
  /** Pix do site: "pending" aguardando (com prazo), "paid" pago (inteiro ou sinal). */
  pay_status: "pending" | "paid" | "expired" | "refunded" | null;
  pay_deadline: number | null;
  pay_amount_cents: number | null;
  /** Quanto ainda dá para devolver do que foi pago online (Mercado Pago ou Sicredi). */
  refundable: number;
  /** Atendimento usado da assinatura. */
  subscription_id: number | null;
  /** Assinatura ativa do cliente (uso no mês do dia mostrado). */
  sub: { plan: string; usage: Usage[]; charge: ChargeState | null; covers: boolean } | null;
};

export type GridBarber = {
  id: number;
  name: string;
  img: string | null;
  canEdit: boolean;
  works: boolean;
  start: number;
  end: number;
  special: boolean;
  closed: [number, number][]; // pausa + bloqueios avulsos
  items: GridItem[];
};

const SLOT = 30; // cada linha da grade = 30 min
const PX = 1.6; // pixels por minuto (linha de 30 min = 48 px)
const DAY_END = 24 * 60;

type CellState = "open" | "blocked" | "outside" | "off";

function cellState(b: GridBarber, a: number): CellState {
  if (!b.works) return "off";
  if (a < b.start || a + SLOT > b.end) return "outside";
  if (b.closed.some(([x, y]) => a < y && a + SLOT > x)) return "blocked";
  return "open";
}

/** "4:05" */
function fmtLeft(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const hatch = "bg-[repeating-linear-gradient(135deg,rgba(243,238,228,0.045)_0_6px,transparent_6px_12px)]";

export default function AgendaGrid({
  day,
  isToday,
  isPast,
  nowMin,
  gridStart,
  barbers,
  mpOn = false,
  canRefund = false,
}: {
  day: string;
  isToday: boolean;
  isPast: boolean;
  nowMin: number;
  gridStart: number;
  barbers: GridBarber[];
  mpOn?: boolean;
  canRefund?: boolean;
}) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [picked, setPicked] = useState<{ barberId: number; itemId: number } | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);

  // Relógio dos horários aguardando Pix (só liga quando há algum). Quando um prazo acaba, recarrega: o painel libera o horário.
  const deadlines = barbers.flatMap((b) => b.items.filter((i) => i.pay_status === "pending" && i.pay_deadline && i.status === "marcado").map((i) => i.pay_deadline!));
  const [nowMs, setNowMs] = useState<number | null>(null);
  const expiredSeen = useRef(new Set<number>());
  const hasPending = deadlines.length > 0;
  useEffect(() => {
    if (!hasPending) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasPending]);
  useEffect(() => {
    if (nowMs === null) return;
    const due = deadlines.filter((d) => d + 2000 < nowMs && !expiredSeen.current.has(d));
    if (due.length) {
      due.forEach((d) => expiredSeen.current.add(d));
      router.refresh();
    }
  }, [nowMs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sempre lê os dados mais novos (depois de cancelar/marcar falta o cartão já mostra o novo estado).
  const selBarber = picked ? barbers.find((b) => b.id === picked.barberId) : undefined;
  const selItem = selBarber?.items.find((i) => i.id === picked!.itemId);
  const selected = selBarber && selItem ? { barber: selBarber, item: selItem } : null;
  const setSelected = (v: { barber: GridBarber; item: GridItem } | null) => setPicked(v ? { barberId: v.barber.id, itemId: v.item.id } : null);

  const height = (DAY_END - gridStart) * PX;
  const rows = Array.from({ length: (DAY_END - gridStart) / SLOT }, (_, i) => gridStart + i * SLOT);
  const anyEditable = barbers.some((b) => b.canEdit) && !isPast;

  // Abre a grade perto da hora atual (ou do primeiro atendimento).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const first = Math.min(...barbers.flatMap((b) => b.items.map((i) => i.start)), DAY_END);
    const target = isToday ? nowMin - 60 : first < DAY_END ? first - 30 : gridStart;
    el.scrollTop = Math.max(0, (target - gridStart) * PX);
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (key: string, fn: () => Promise<{ error?: string }>) => {
    setError(null);
    setPendingKey(key);
    start(async () => {
      const r = await fn();
      if (r.error) setError(r.error);
      setPendingKey(null);
      router.refresh();
    });
  };

  const onCell = (b: GridBarber, a: number, state: CellState) => {
    if (!b.canEdit || isPast) return;
    if (edit) {
      run(`${b.id}-${a}`, () => toggleSlot(b.id, day, a, a + SLOT));
    } else if (state === "open") {
      router.push(`/painel/novo?dia=${day}&barbeiro=${b.id}&hora=${fmtMin(a)}`);
    }
  };

  return (
    <div>
      {/* Barra de ações */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-cream-2" aria-label="Legenda">
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-line-2 bg-ink-2" /> Livre
          </li>
          <li className="flex items-center gap-1.5">
            <span className={`h-3 w-3 rounded-sm border border-line bg-ink ${hatch}`} /> Fechado
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-gold/70 bg-gold/25" /> Marcado
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-emerald-400/40 bg-emerald-400/15" /> Atendido
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-emerald-400 bg-[#0f4a2c]" /> Pago
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-dashed border-amber-300 bg-amber-300/15" /> Aguardando Pix
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-red-400/50 bg-red-400/15" /> Faltou
          </li>
        </ul>
        {anyEditable && (
          <button
            type="button"
            onClick={() => {
              setEdit((v) => !v);
              setError(null);
            }}
            aria-pressed={edit}
            className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-[12px] font-bold uppercase tracking-[0.12em] transition-colors ${
              edit ? "bg-gold-grad text-ink" : "border border-line-2 text-cream hover:border-gold hover:text-gold-hi"
            }`}
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              {edit ? <path d="M5 12l5 5L20 7" /> : <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />}
            </svg>
            {edit ? "Concluir" : "Editar disponibilidade"}
          </button>
        )}
      </div>

      {edit && (
        <p className="mb-3 rounded-xl border border-gold/50 bg-gold/10 px-4 py-2.5 text-sm text-cream">
          Toque num horário para <strong className="text-gold-hi">abrir</strong> ou <strong className="text-gold-hi">fechar</strong>. Fora do expediente, o
          toque estende o dia até ali (ex.: abrir às 21:00).
        </p>
      )}
      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-2.5 text-sm text-red-200">
          {error}
        </p>
      )}

      {/* Grade */}
      <div ref={scroller} className="relative isolate max-h-[72svh] overflow-auto overscroll-contain rounded-2xl border border-line bg-ink">
        <div className="grid" style={{ gridTemplateColumns: `52px repeat(${barbers.length}, minmax(148px, 1fr))` }}>
          {/* Cabeçalhos */}
          <div className="sticky left-0 top-0 z-30 border-b border-r border-line bg-ink-2" />
          {barbers.map((b) => (
            <div key={b.id} className="sticky top-0 z-20 min-w-0 border-b border-r border-line bg-ink-2 px-3 py-2.5 last:border-r-0">
              <div className="flex items-center gap-2">
                <span className="relative h-8 w-8 flex-none overflow-hidden rounded-full border border-line-2 bg-ink-3">
                  <Image src={b.img ?? "/img/pontoh-logo-dourado.png"} alt="" fill sizes="32px" className="object-cover" />
                </span>
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-semibold leading-tight">{b.name}</p>
                  <p className={`truncate text-[11px] ${b.works ? "text-mute" : "font-semibold text-red-300"}`}>
                    {b.works ? `${fmtMin(b.start)}–${fmtMin(b.end)}${b.special ? " · alterado" : ""}` : "Folga"}
                  </p>
                </div>
              </div>
              {edit && b.canEdit && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {b.works && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => run(`${b.id}-off`, () => dayOff(b.id, day))}
                      className="whitespace-nowrap rounded-full border border-line-2 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-cream-2 hover:border-red-300 hover:text-red-300"
                    >
                      Folga
                    </button>
                  )}
                  {(b.special || !b.works) && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => run(`${b.id}-reset`, () => resetDay(b.id, day))}
                      className="whitespace-nowrap rounded-full border border-line-2 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-cream-2 hover:border-gold hover:text-gold-hi"
                    >
                      Voltar ao padrão
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Coluna das horas */}
          <div className="sticky left-0 z-10 border-r border-line bg-ink" style={{ height }}>
            {rows.map((m) => (
              <span
                key={m}
                className={`absolute right-1.5 text-[11px] tabular-nums ${m === gridStart ? "translate-y-0.5" : "-translate-y-1/2"} ${
                  m % 60 === 0 ? "font-semibold text-cream-2" : "text-mute/60"
                }`}
                style={{ top: (m - gridStart) * PX }}
              >
                {m % 60 === 0 ? fmtMin(m) : ":30"}
              </span>
            ))}
            {isToday && nowMin >= gridStart && (
              <span className="absolute right-0.5 -translate-y-1/2 rounded bg-red-400 px-1 text-[10px] font-bold text-ink" style={{ top: (nowMin - gridStart) * PX }}>
                {fmtMin(nowMin)}
              </span>
            )}
          </div>

          {/* Colunas dos barbeiros */}
          {barbers.map((b) => (
            <div key={b.id} className="relative min-w-0 border-r border-line last:border-r-0" style={{ height }}>
              {rows.map((a) => {
                const state = cellState(b, a);
                const open = state === "open";
                const key = `${b.id}-${a}`;
                const clickable = b.canEdit && !isPast && (edit || open);
                return (
                  <button
                    key={a}
                    type="button"
                    tabIndex={clickable ? 0 : -1}
                    disabled={!clickable || isPending}
                    onClick={() => onCell(b, a, state)}
                    aria-label={`${b.name} ${fmtMin(a)}: ${open ? "livre" : "fechado"}${edit ? (open ? ", tocar para fechar" : ", tocar para abrir") : ""}`}
                    className={`group absolute inset-x-0 border-b ${a % 60 === 30 ? "border-line" : "border-line/40"} ${
                      open ? "bg-ink-2" : `bg-ink ${hatch}`
                    } ${clickable ? "cursor-pointer" : "cursor-default"} ${pendingKey === key ? "animate-pulse" : ""} ${
                      edit && clickable ? "hover:outline hover:outline-1 hover:-outline-offset-1 hover:outline-gold" : ""
                    }`}
                    style={{ top: (a - gridStart) * PX, height: SLOT * PX }}
                  >
                    {clickable && (
                      <span className="pointer-events-none hidden text-[11px] font-semibold uppercase tracking-[0.1em] text-gold group-hover:inline group-focus-visible:inline">
                        {edit ? (open ? "Fechar" : "Abrir") : "+ Marcar"}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Atendimentos */}
              {b.items
                .filter((i) => i.status !== "cancelado")
                .map((i) => {
                  const past = isPast || (isToday && i.end <= nowMin);
                  const fullyPaid = i.paid > 0 && i.paid >= i.price_cents - i.discount;
                  const paidOnline = i.pay_status === "paid";
                  const waiting = i.pay_status === "pending" && i.status === "marcado";
                  const left = waiting && i.pay_deadline && nowMs !== null ? i.pay_deadline - nowMs : null;
                  const tone =
                    i.status === "faltou"
                      ? "border-red-400/60 bg-[#2a1614] text-red-100"
                      : waiting
                        ? "border-dashed border-amber-300 bg-[#2b2410] text-cream"
                        : fullyPaid || paidOnline
                          ? "border-emerald-400 bg-[#0f4a2c] text-cream"
                          : past
                            ? "border-emerald-400/40 bg-[#14231c] text-cream"
                            : "border-gold/70 bg-[#2a2111] text-cream";
                  const h = Math.max(24, (i.end - i.start) * PX - 3);
                  return (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => setSelected({ barber: b, item: i })}
                      className={`absolute inset-x-1 z-[5] overflow-hidden rounded-lg border px-2 py-1 text-left shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition-[filter] hover:brightness-125 ${tone} ${
                        edit ? "pointer-events-none opacity-60" : ""
                      }`}
                      style={{ top: (i.start - gridStart) * PX + 1, height: h }}
                    >
                      <p className="truncate text-[11px] font-semibold tabular-nums leading-tight text-cream-2">
                        {fmtMin(i.start)}–{fmtMin(i.end)}
                        {i.status === "faltou" && <span className="ml-1 text-red-300">· faltou</span>}
                        {fullyPaid ? (
                          <span className="ml-1 text-emerald-300">· ✓ pago</span>
                        ) : paidOnline ? (
                          <span className="ml-1 text-emerald-300">· ✓ sinal</span>
                        ) : null}
                        {waiting && <span className="ml-1 font-bold text-amber-300">· ⏱ {left !== null ? fmtLeft(left) : "Pix"}</span>}
                      </p>
                      {h >= 34 && (
                        <p className="truncate text-[13px] font-semibold leading-tight">
                          {i.sub && <span title={`Assinante ${i.sub.plan}`} className="mr-1 text-gold">★</span>}
                          {i.client_name}
                        </p>
                      )}
                      {h >= 52 && <p className="truncate text-[11px] leading-tight text-mute">{i.service_name}</p>}
                    </button>
                  );
                })}

              {/* Linha de agora */}
              {isToday && nowMin >= gridStart && (
                <div className="pointer-events-none absolute inset-x-0 z-[6] h-0.5 bg-red-400/90" style={{ top: (nowMin - gridStart) * PX }} />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Detalhes do atendimento */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 md:items-center" onClick={() => setSelected(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Horário de ${selected.item.client_name}`}
            className="w-full max-w-[400px] rounded-2xl border border-line-2 bg-ink-2 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-display text-2xl font-semibold tabular-nums">
                  {fmtMin(selected.item.start)} <span className="text-mute">– {fmtMin(selected.item.end)}</span>
                </p>
                <p className="text-sm text-mute">com {selected.barber.name}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} aria-label="Fechar" className="rounded-full p-2 text-mute hover:text-cream">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <p className="mt-4 text-lg font-semibold">{selected.item.client_name}</p>
            <p className="text-cream-2">
              {selected.item.service_name} · <span className="text-gold">{fmtMoney(selected.item.price_cents)}</span>
            </p>
            <p className="mt-1 text-xs uppercase tracking-[0.14em] text-mute">{selected.item.source === "site" ? "Marcado pelo site" : "Marcado no painel"}</p>
            {selected.item.pay_status === "pending" && selected.item.status === "marcado" && (
              <p className="mt-3 rounded-xl border border-dashed border-amber-300/70 bg-amber-300/10 px-3 py-2.5 text-sm text-amber-100">
                ⏱ Aguardando o Pix de {fmtMoney(selected.item.pay_amount_cents ?? selected.item.price_cents)}
                {selected.item.pay_amount_cents && selected.item.pay_amount_cents < selected.item.price_cents ? " (sinal)" : ""}.{" "}
                {selected.item.pay_deadline && nowMs !== null && (
                  <strong>Faltam {fmtLeft(selected.item.pay_deadline - nowMs)}</strong>
                )}
                <span className="block text-xs text-amber-100/70">Se o cliente não pagar a tempo, o horário é cancelado e liberado sozinho.</span>
              </p>
            )}
            {selected.item.pay_status === "paid" && selected.item.pay_amount_cents && selected.item.pay_amount_cents < selected.item.price_cents && (
              <p className="mt-3 text-sm text-emerald-300">✓ Sinal de {fmtMoney(selected.item.pay_amount_cents)} pago pelo site. O resto é pago na barbearia.</p>
            )}
            {selected.item.sub && (
              <div className="mt-3 rounded-xl border border-gold/40 bg-gold/5 px-3 py-2.5 text-sm">
                <p className="font-semibold text-gold-hi">
                  ★ Assinante · {selected.item.sub.plan}
                  {selected.item.sub.charge === "vencida" && <span className="ml-2 font-semibold text-red-300">mensalidade vencida</span>}
                </p>
                {selected.item.sub.usage.length > 0 && (
                  <p className="mt-0.5 text-cream-2">
                    Neste mês: {selected.item.sub.usage.map((u) => `${u.name} ${u.used} de ${u.qty}`).join(" · ")}
                  </p>
                )}
                {selected.barber.canEdit &&
                  (selected.item.subscription_id ? (
                    <>
                      <p className="mt-1 font-semibold text-emerald-300">✓ Este atendimento é da assinatura</p>
                      <UseSubButton appointmentId={selected.item.id} undo label="Cobrar normalmente" />
                    </>
                  ) : (
                    selected.item.sub.covers &&
                    (selected.item.status === "marcado" || selected.item.status === "concluido") && (
                      <UseSubButton appointmentId={selected.item.id} label="Usar a assinatura" />
                    )
                  ))}
              </div>
            )}
            {selected.barber.canEdit && (selected.item.status === "marcado" || selected.item.status === "concluido") && (
              <ReceivePanel
                key={`${selected.item.id}-${selected.item.paid}-${selected.item.tip}-${selected.item.discount}`}
                appointmentId={selected.item.id}
                price={selected.item.price_cents}
                discount={selected.item.discount}
                paid={selected.item.paid}
                tip={selected.item.tip}
                methods={selected.item.methods}
                mpOn={mpOn}
                waitingSitePix={selected.item.pay_status === "pending"}
                bySubscription={Boolean(selected.item.subscription_id)}
              />
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <a
                href={`https://wa.me/${selected.item.phone}`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-10 items-center rounded-full border border-line-2 px-4 text-[12px] font-bold uppercase tracking-[0.1em] text-cream hover:border-gold hover:text-gold-hi"
              >
                WhatsApp {fmtPhone(selected.item.phone)}
              </a>
              {canRefund && selected.item.status === "marcado" && selected.item.refundable > 0 && (
                <RefundButton
                  id={selected.item.id}
                  alsoCancel
                  label={`Cancelar e devolver ${fmtMoney(selected.item.refundable)}`}
                  confirmText={`Cancelar o horário de ${selected.item.client_name} às ${fmtMin(selected.item.start)} e devolver ${fmtMoney(selected.item.refundable)} pelo Pix?`}
                  className="inline-flex min-h-10 items-center rounded-full border border-red-400/40 px-4 text-[12px] font-bold uppercase tracking-[0.1em] text-red-300 hover:bg-red-400/10"
                />
              )}
              {selected.barber.canEdit && selected.item.status === "marcado" && !(isPast || (isToday && selected.item.end <= nowMin)) && (
                <StatusButton
                  id={selected.item.id}
                  status="cancelado"
                  label={selected.item.refundable > 0 ? "Só cancelar" : "Cancelar horário"}
                  confirmText={`Cancelar o horário de ${selected.item.client_name} às ${fmtMin(selected.item.start)}?${
                    selected.item.refundable > 0 ? " O valor pago online NÃO será devolvido agora (dá para devolver depois na lista de cancelados)." : ""
                  }`}
                  className="inline-flex min-h-10 items-center rounded-full border border-red-400/40 px-4 text-[12px] font-bold uppercase tracking-[0.1em] text-red-300 hover:bg-red-400/10"
                />
              )}
              {selected.barber.canEdit && selected.item.status === "marcado" && (isPast || (isToday && selected.item.end <= nowMin)) && (
                <StatusButton
                  id={selected.item.id}
                  status="faltou"
                  label="Marcar falta"
                  className="inline-flex min-h-10 items-center rounded-full border border-red-400/40 px-4 text-[12px] font-bold uppercase tracking-[0.1em] text-red-300 hover:bg-red-400/10"
                />
              )}
              {selected.barber.canEdit && selected.item.status === "faltou" && (
                <StatusButton
                  id={selected.item.id}
                  status="marcado"
                  label="Desfazer falta"
                  className="inline-flex min-h-10 items-center rounded-full border border-line-2 px-4 text-[12px] font-bold uppercase tracking-[0.1em] text-cream-2 hover:border-gold hover:text-gold-hi"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
