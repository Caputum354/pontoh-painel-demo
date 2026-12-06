"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { btn, input, label } from "../../ui";
import { chargePix, registerCharge } from "./actions";

const toCents = (raw: string) => {
  const clean = raw.replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const v = Number(clean);
  return clean && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0;
};
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const KINDS = [
  ["servico", "Serviço sem horário"],
  ["produto", "Produto"],
  ["outro", "Outro"],
] as const;

type Way = "pix" | "dinheiro" | "cartao";
const WAYS: [Way, string, string][] = [
  ["pix", "Pix", "QR Code na tela"],
  ["dinheiro", "Dinheiro", "calcula o troco"],
  ["cartao", "Cartão", "débito ou crédito"],
];

const chip = (on: boolean) =>
  `rounded-full border px-4 py-2 text-sm font-semibold ${on ? "border-gold bg-gold/10 text-gold-hi" : "border-line text-cream-2 hover:border-line-2"}`;

/** Cobrança no balcão sem horário na agenda: Pix (QR com a chave da barbearia), dinheiro ou cartão. */
export default function CobrarPanel({ barbers, pixReady }: { barbers: { id: number; name: string }[]; pixReady: boolean }) {
  const [state, action, saving] = useActionState(registerCharge, undefined);
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>("servico");
  const [way, setWay] = useState<Way>("pix");
  const [card, setCard] = useState<"debito" | "credito">("debito");
  const [received, setReceived] = useState("");
  const [pix, setPix] = useState<{ payload?: string; svg?: string; receiver?: string; error?: string; cents?: number } | null>(null);
  const [loadingPix, startPix] = useTransition();
  const [copied, setCopied] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const cents = toCents(amount);
  const change = way === "dinheiro" ? toCents(received) - cents : 0;
  const method = way === "cartao" ? card : way;
  // O QR vale só para o valor em que foi gerado.
  const pixValid = pix?.svg && pix.cents === cents;

  // Depois de registrar, limpa a tela para a próxima cobrança.
  useEffect(() => {
    if (!state?.ok) return;
    formRef.current?.reset();
    setAmount("");
    setReceived("");
    setPix(null);
  }, [state]);

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-5">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="method" value={method} />

      <div className="max-w-[260px]">
        <label className={label} htmlFor="c-amount">Valor</label>
        <input
          id="c-amount"
          name="amount"
          inputMode="decimal"
          placeholder="0,00"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className={`${input} font-display text-2xl tabular-nums`}
          required
        />
      </div>

      <div>
        <p className={label}>O que é</p>
        <div className="flex flex-wrap gap-2">
          {KINDS.map(([v, l]) => (
            <button key={v} type="button" aria-pressed={kind === v} onClick={() => setKind(v)} className={chip(kind === v)}>
              {l}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor="c-barber">Barbeiro {kind === "servico" ? "" : "(opcional)"}</label>
          <select id="c-barber" name="barber" defaultValue="" className={input} required={kind === "servico"}>
            <option value="">—</option>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="c-desc">Descrição (opcional)</label>
          <input id="c-desc" name="description" maxLength={120} placeholder={kind === "produto" ? "Ex.: pomada" : kind === "servico" ? "Ex.: corte" : ""} className={input} />
        </div>
      </div>

      <div>
        <p className={label}>Forma de pagamento</p>
        <div className="grid grid-cols-3 gap-2 sm:max-w-[520px]">
          {WAYS.map(([v, l, hint]) => (
            <button
              key={v}
              type="button"
              aria-pressed={way === v}
              onClick={() => setWay(v)}
              className={`flex flex-col items-center rounded-xl border px-2 py-3 ${way === v ? "border-gold bg-gold/10 text-gold-hi" : "border-line text-cream hover:border-line-2"}`}
            >
              <span className="font-display text-lg font-semibold uppercase">{l}</span>
              <span className="text-[11px] text-mute">{hint}</span>
            </button>
          ))}
        </div>
      </div>

      {way === "pix" && (
        <div className="rounded-xl border border-line p-4">
          {!pixReady ? (
            <p className="text-sm text-mute">Cadastre a chave Pix da barbearia em Ajustes → Chave Pix para mostrar o QR Code aqui.</p>
          ) : !pixValid ? (
            <button
              type="button"
              disabled={loadingPix || !cents}
              onClick={() => startPix(async () => setPix({ ...(await chargePix(cents)), cents }))}
              className="w-full rounded-lg border border-line-2 py-3 text-[13px] font-bold uppercase tracking-[0.1em] text-cream hover:border-gold hover:text-gold-hi disabled:opacity-50"
            >
              {loadingPix ? "Gerando…" : cents ? `Mostrar QR Pix de ${money(cents)}` : "Digite o valor para gerar o QR Pix"}
            </button>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="w-[230px] overflow-hidden rounded-lg bg-white p-1" dangerouslySetInnerHTML={{ __html: pix.svg! }} />
              <p className="font-display text-2xl font-semibold tabular-nums text-gold">{money(cents)}</p>
              {pix.receiver && <p className="text-xs text-mute">Recebedor: {pix.receiver}</p>}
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
              <p className="text-center text-xs text-mute">Confira no app do banco que o Pix caiu e toque em “Recebi”.</p>
            </div>
          )}
          {pix?.error && <p className="mt-2 text-sm text-red-300">{pix.error}</p>}
        </div>
      )}

      {way === "dinheiro" && (
        <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line p-4">
          <div className="w-[200px]">
            <label className={label} htmlFor="c-received">Valor entregue pelo cliente</label>
            <input id="c-received" name="received" inputMode="decimal" placeholder="Ex.: 50" value={received} onChange={(e) => setReceived(e.target.value)} className={input} />
          </div>
          {toCents(received) > 0 && cents > 0 && (
            <p className={`pb-2 text-lg font-semibold tabular-nums ${change >= 0 ? "text-emerald-300" : "text-red-300"}`}>
              {change >= 0 ? `Troco: ${money(change)}` : `Faltam ${money(-change)}`}
            </p>
          )}
        </div>
      )}

      {way === "cartao" && (
        <div className="flex flex-wrap gap-2 rounded-xl border border-line p-4">
          {(["debito", "credito"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={card === c} onClick={() => setCard(c)} className={chip(card === c)}>
              {c === "debito" ? "Débito" : "Crédito"}
            </button>
          ))}
          <p className="basis-full text-xs text-mute">Passe na maquininha e toque em “Recebi” quando aprovar.</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <button className={`${btn} min-h-12 px-8`} disabled={saving || !cents || (way === "dinheiro" && change < 0 && toCents(received) > 0)}>
          {saving ? "Registrando…" : cents ? `Recebi ${money(cents)}` : "Recebi"}
        </button>
        {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
        {state?.ok && <p role="status" className="text-sm font-semibold text-emerald-300">✓ {state.ok}</p>}
      </div>
    </form>
  );
}
