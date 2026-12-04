"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { fmtMoney } from "@/lib/time";
import { counterPix, counterPixStatus, pixFor, receivePayment } from "./caixa/actions";

const METHOD_OPTIONS = [
  ["pix", "Pix"],
  ["dinheiro", "Dinheiro"],
  ["debito", "Débito"],
  ["credito", "Crédito"],
] as const;

const toCents = (s: string) => {
  const v = Number(s.replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(v) ? Math.round(v * 100) : 0;
};
const toInput = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: cents % 100 ? 2 : 0 });

const field = "h-10 w-full rounded-lg border border-line-2 bg-ink px-3 text-sm tabular-nums text-cream focus:border-gold focus:outline-none";

export default function ReceivePanel({
  appointmentId,
  price,
  discount,
  paid,
  tip,
  methods,
  mpOn = false,
  waitingSitePix = false,
  bySubscription = false,
}: {
  appointmentId: number;
  price: number;
  discount: number;
  paid: number;
  tip: number;
  methods: string[];
  /** Pix automático ligado (Mercado Pago ou Sicredi): o QR do Pix confirma sozinho. */
  mpOn?: boolean;
  waitingSitePix?: boolean;
  /** Atendimento da assinatura (o desconto cobre o que o plano inclui). */
  bySubscription?: boolean;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState(receivePayment.bind(null, appointmentId), undefined);
  const [method, setMethod] = useState<string>("pix");
  const [disc, setDisc] = useState(discount ? toInput(discount) : "");
  const due = Math.max(0, price - toCents(disc));
  const remaining = Math.max(0, due - paid);
  const [amount, setAmount] = useState(toInput(Math.max(0, price - discount - paid)));
  const [tipIn, setTipIn] = useState("");
  const [pix, setPix] = useState<{ payload?: string; svg?: string; error?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [loadingPix, startPix] = useTransition();
  const [open, setOpen] = useState(false);
  // Pix dinâmico (Mercado Pago ou Sicredi): QR com confirmação automática. O estático continua como alternativa.
  const [useStatic, setUseStatic] = useState(!mpOn);
  const [dyn, setDyn] = useState<{ mpId?: number; qrCode?: string; qrBase64?: string; error?: string } | null>(null);
  const [dynStatus, setDynStatus] = useState<string>("pending");
  const dynamic = method === "pix" && !useStatic;

  useEffect(() => {
    if (!dyn?.mpId || dynStatus === "approved") return;
    let stop = false;
    const id = setInterval(async () => {
      const r = await counterPixStatus(dyn.mpId!);
      if (stop || !r.status) return;
      setDynStatus(r.status);
      if (r.status === "approved") {
        clearInterval(id);
        setTimeout(() => router.refresh(), 1500);
      } else if (r.status === "cancelled" || r.status === "rejected" || r.status === "expired") {
        clearInterval(id);
      }
    }, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [dyn?.mpId, dynStatus, router]);

  const resetPix = () => {
    setPix(null);
    if (dynStatus !== "approved") {
      setDyn(null);
      setDynStatus("pending");
    }
  };

  const fullyPaid = (paid > 0 || (bySubscription && price - discount <= 0)) && paid >= Math.max(0, price - discount);

  if (fullyPaid && !open) {
    return (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 py-2.5 text-sm">
        <span className="font-semibold text-emerald-300">
          {paid === 0 && bySubscription ? "✓ Coberto pela assinatura" : `✓ Pago ${fmtMoney(paid)}`}
          {methods.length ? ` · ${methods.map((m) => METHOD_OPTIONS.find(([v]) => v === m)?.[1] ?? "Online").join(" + ")}` : ""}
          {tip ? ` · gorjeta ${fmtMoney(tip)}` : ""}
        </span>
        <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-semibold uppercase tracking-[0.12em] text-mute hover:text-gold-hi">
          + Gorjeta / ajuste
        </button>
      </div>
    );
  }

  return (
    <form action={action} className="mt-4 rounded-xl border border-gold/40 bg-ink p-3">
      <div className="mb-3 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-cream">Receber</span>
        <span className="text-mute">
          {discount || toCents(disc) ? <s className="mr-1">{fmtMoney(price)}</s> : null}
          {fmtMoney(due)}
          {paid > 0 && <span> · pago {fmtMoney(paid)} · falta <strong className="text-gold">{fmtMoney(remaining)}</strong></span>}
        </span>
      </div>

      {waitingSitePix && (
        <p className="mb-3 text-xs text-amber-200">Este horário ainda espera o Pix do site. Se o cliente preferir pagar aqui, receba normalmente.</p>
      )}
      <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Forma de pagamento">
        {METHOD_OPTIONS.map(([v, l]) => (
          <label
            key={v}
            className={`flex h-10 cursor-pointer items-center justify-center rounded-lg border text-[12px] font-bold uppercase tracking-[0.06em] ${
              method === v ? "border-gold bg-gold text-ink" : "border-line-2 text-cream-2 hover:border-gold"
            }`}
          >
            <input type="radio" name="method" value={v} checked={method === v} onChange={() => { setMethod(v); resetPix(); }} className="sr-only" />
            {l}
          </label>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <label>
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mute">Valor</span>
          <input name="amount" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); resetPix(); }} className={field} />
        </label>
        <label>
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mute">Desconto</span>
          <input
            name="discount"
            inputMode="decimal"
            placeholder="0"
            value={disc}
            onChange={(e) => {
              setDisc(e.target.value);
              setAmount(toInput(Math.max(0, price - toCents(e.target.value) - paid)));
              resetPix();
            }}
            className={field}
          />
        </label>
        <label>
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.12em] text-mute">Gorjeta</span>
          <input name="tip" inputMode="decimal" placeholder="0" value={tipIn} onChange={(e) => { setTipIn(e.target.value); resetPix(); }} className={field} />
        </label>
      </div>

      {dynamic && (
        <div className="mt-3">
          {!dyn?.qrBase64 && !dyn?.qrCode ? (
            <button
              type="button"
              disabled={loadingPix}
              onClick={() =>
                startPix(async () => {
                  setDynStatus("pending");
                  setDyn(await counterPix(appointmentId, { amount: toCents(amount), tip: toCents(tipIn), discount: toCents(disc) }));
                })
              }
              className="w-full rounded-lg border border-gold/60 py-2 text-[12px] font-bold uppercase tracking-[0.1em] text-gold-hi hover:border-gold"
            >
              {loadingPix ? "Gerando…" : `Gerar QR Pix de ${fmtMoney(toCents(amount) + toCents(tipIn))} (confirma sozinho)`}
            </button>
          ) : dynStatus === "approved" ? (
            <p role="status" className="rounded-lg border border-emerald-400/60 bg-emerald-400/10 py-3 text-center font-semibold text-emerald-300">
              ✓ Pix recebido! Já está no caixa.
            </p>
          ) : (
            <div className="flex flex-col items-center gap-2">
              {dyn.qrBase64 ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`data:image/png;base64,${dyn.qrBase64}`} alt="QR Code Pix" width={190} height={190} className="rounded-lg bg-white p-1" />
              ) : null}
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(dyn.qrCode ?? "");
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-gold hover:text-gold-hi"
              >
                {copied ? "Copiado ✓" : "Copiar Pix copia e cola"}
              </button>
              {dynStatus === "cancelled" || dynStatus === "rejected" || dynStatus === "expired" ? (
                <p className="text-center text-sm text-red-300">
                  Este Pix venceu.{" "}
                  <button type="button" onClick={resetPix} className="font-semibold underline">
                    Gerar outro
                  </button>
                </p>
              ) : (
                <p className="flex items-center gap-2 text-center text-xs text-mute">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" aria-hidden="true" /> Aguardando o pagamento… o horário fica verde sozinho.
                </p>
              )}
            </div>
          )}
          {dyn?.error && <p className="mt-2 text-sm text-red-300">{dyn.error}</p>}
          <button type="button" onClick={() => { setUseStatic(true); resetPix(); }} className="mt-2 block w-full text-center text-[11px] text-mute underline-offset-2 hover:text-cream hover:underline">
            Usar Pix estático (confirmo na mão)
          </button>
        </div>
      )}

      {method === "pix" && !dynamic && (
        <div className="mt-3">
          {!pix?.svg ? (
            <button
              type="button"
              disabled={loadingPix}
              onClick={() => startPix(async () => setPix(await pixFor(appointmentId, toCents(amount) + toCents(tipIn))))}
              className="w-full rounded-lg border border-line-2 py-2 text-[12px] font-bold uppercase tracking-[0.1em] text-cream hover:border-gold hover:text-gold-hi"
            >
              {loadingPix ? "Gerando…" : `Mostrar QR Pix de ${fmtMoney(toCents(amount) + toCents(tipIn))}`}
            </button>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="w-[190px] overflow-hidden rounded-lg bg-white p-1" dangerouslySetInnerHTML={{ __html: pix.svg }} />
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(pix.payload!);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="text-[11px] font-semibold uppercase tracking-[0.12em] text-gold hover:text-gold-hi"
              >
                {copied ? "Copiado ✓" : "Copiar Pix copia e cola"}
              </button>
              <p className="text-center text-xs text-mute">Confira no app do banco que o Pix caiu e toque em confirmar.</p>
            </div>
          )}
          {pix?.error && <p className="mt-2 text-sm text-red-300">{pix.error}</p>}
          {mpOn && (
            <button type="button" onClick={() => { setUseStatic(false); setPix(null); }} className="mt-2 block w-full text-center text-[11px] text-mute underline-offset-2 hover:text-cream hover:underline">
              Voltar ao Pix com confirmação automática
            </button>
          )}
        </div>
      )}

      {state?.error && <p role="alert" className="mt-3 text-sm text-red-300">{state.error}</p>}
      {state?.ok && <p role="status" className="mt-3 text-sm font-semibold text-emerald-300">✓ {state.ok}</p>}

      {!dynamic && <button type="submit" disabled={pending} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-gold-grad text-[12px] font-bold uppercase tracking-[0.12em] text-ink hover:brightness-110 disabled:opacity-50">
        {pending ? "Registrando…" : method === "pix" ? "Confirmar que o Pix caiu" : "Confirmar recebimento"}
      </button>}
    </form>
  );
}
