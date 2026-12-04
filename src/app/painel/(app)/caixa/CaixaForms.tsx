"use client";

import { useActionState, useState, useTransition } from "react";
import { btn, btnOutline, input, label } from "../../ui";
import { addMovement, closeCash, openCash, reopenCash, undoPayment } from "./actions";

function Msg({ s }: { s?: { error?: string; ok?: string } }) {
  if (s?.error) return <p role="alert" className="text-sm text-red-300">{s.error}</p>;
  if (s?.ok) return <p role="status" className="text-sm font-semibold text-emerald-300">✓ {s.ok}</p>;
  return null;
}

export function OpenCashForm() {
  const [state, action, pending] = useActionState(openCash, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="w-[180px]">
        <label className={label} htmlFor="opening">Troco inicial na gaveta</label>
        <input id="opening" name="opening" inputMode="decimal" placeholder="Ex.: 100" className={input} />
      </div>
      <button className={`${btn} min-h-11`} disabled={pending}>Abrir caixa</button>
      <Msg s={state} />
    </form>
  );
}

export function CloseCashForm({ expected }: { expected: string }) {
  const [state, action, pending] = useActionState(closeCash, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div className="w-[200px]">
        <label className={label} htmlFor="counted">Dinheiro contado na gaveta</label>
        <input id="counted" name="counted" inputMode="decimal" placeholder={`Esperado: ${expected}`} className={input} required />
      </div>
      <div className="min-w-[200px] flex-1">
        <label className={label} htmlFor="note">Observação (opcional)</label>
        <input id="note" name="note" maxLength={200} className={input} />
      </div>
      <button className={`${btn} min-h-11`} disabled={pending}>Fechar caixa</button>
      <Msg s={state} />
    </form>
  );
}

export function ReopenButton() {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={btnOutline}
      disabled={pending}
      onClick={() => window.confirm("Reabrir o caixa de hoje?") && start(() => reopenCash())}
    >
      Reabrir caixa
    </button>
  );
}

const TYPES = [
  ["produto", "Venda de produto", "entrada"],
  ["outro_entrada", "Outra entrada", "entrada"],
  ["despesa", "Despesa", "saida"],
  ["retirada", "Retirada do caixa (dinheiro)", "saida"],
  ["reforco", "Reforço de troco (dinheiro)", "entrada"],
] as const;

export function MovementForm({ barbers }: { barbers: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(addMovement, undefined);
  const [type, setType] = useState<string>("produto");
  const cashOnly = type === "retirada" || type === "reforco";
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_0.8fr_1.6fr_1fr_auto] lg:items-end">
      <div>
        <label className={label} htmlFor="m-type">Tipo</label>
        <select id="m-type" name="category" value={type} onChange={(e) => setType(e.target.value)} className={input}>
          {TYPES.map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={label} htmlFor="m-method">Forma</label>
        <select id="m-method" name="method" disabled={cashOnly} defaultValue="pix" className={input}>
          <option value="pix">Pix</option>
          <option value="dinheiro">Dinheiro</option>
          <option value="debito">Débito</option>
          <option value="credito">Crédito</option>
        </select>
      </div>
      <div>
        <label className={label} htmlFor="m-amount">Valor</label>
        <input id="m-amount" name="amount" inputMode="decimal" placeholder="0" className={input} required />
      </div>
      <div>
        <label className={label} htmlFor="m-desc">Descrição</label>
        <input id="m-desc" name="description" maxLength={120} placeholder={type === "despesa" ? "Ex.: conta de luz" : type === "produto" ? "Ex.: pomada" : ""} className={input} />
      </div>
      <div>
        <label className={label} htmlFor="m-barber">Barbeiro (opcional)</label>
        <select id="m-barber" name="barber" defaultValue="" className={input}>
          <option value="">—</option>
          {barbers.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
      </div>
      <button className={`${btn} min-h-11`} disabled={pending}>Lançar</button>
      <div className="sm:col-span-2 lg:col-span-6">
        <Msg s={state} />
      </div>
    </form>
  );
}

export function UndoButton({ id, what }: { id: number; what: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => window.confirm(`Desfazer o lançamento "${what}"?`) && start(() => undoPayment(id))}
      className="text-[11px] font-semibold uppercase tracking-[0.12em] text-mute hover:text-red-300"
    >
      {pending ? "…" : "Desfazer"}
    </button>
  );
}
