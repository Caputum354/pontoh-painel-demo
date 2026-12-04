"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import type { Plan, SubRow } from "@/lib/subscriptions";
import { fmtMoney, fmtPhone } from "@/lib/time";
import type { FormState } from "../../actions";
import { btn, btnOutline } from "../../ui";
import { createSubscription, receiveCharge, savePlan, undoCharge, unuseSubscription, updateSubscription, useSubscription } from "./actions";

const field =
  "h-12 w-full rounded-xl border border-line-2 bg-ink px-3 text-[16px] text-cream placeholder:text-mute/60 focus:border-gold focus:outline-none";
const lbl = "mb-1.5 block text-[13px] font-semibold text-cream-2";
const money = (c: number) => (c / 100).toLocaleString("pt-BR", { minimumFractionDigits: c % 100 ? 2 : 0 });
const METHODS = [
  ["pix", "Pix"],
  ["dinheiro", "Dinheiro"],
  ["debito", "Débito"],
  ["credito", "Crédito"],
] as const;

function Msg({ s }: { s?: FormState }) {
  if (s?.error) return <p role="alert" className="text-[14px] text-red-300">{s.error}</p>;
  if (s?.ok) return <p role="status" className="text-[14px] font-semibold text-emerald-300">✓ {s.ok}</p>;
  return null;
}

/** Receber a mensalidade: escolhe a forma e confirma. Entra no Caixa. */
export function ReceiveCharge({ chargeId, amount }: { chargeId: number; amount: number }) {
  const [state, action, pending] = useActionState(receiveCharge, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="charge_id" value={chargeId} />
      <select name="method" defaultValue="pix" aria-label="Forma de pagamento" className="h-10 rounded-full border border-line-2 bg-ink px-3 text-[14px] text-cream focus:border-gold focus:outline-none">
        {METHODS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <button type="submit" className={btn} disabled={pending}>
        {pending ? "…" : `Receber ${fmtMoney(amount)}`}
      </button>
      <Msg s={state} />
    </form>
  );
}

export function UndoCharge({ chargeId }: { chargeId: number }) {
  const [state, action, pending] = useActionState(undoCharge, undefined);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm("Desfazer o recebimento desta mensalidade? O lançamento sai do Caixa.")) e.preventDefault();
      }}
      className="flex items-center gap-2"
    >
      <input type="hidden" name="charge_id" value={chargeId} />
      <button type="submit" className="text-[13px] font-semibold text-mute underline-offset-2 hover:text-red-300 hover:underline" disabled={pending}>
        Desfazer
      </button>
      <Msg s={state} />
    </form>
  );
}

export function NewSubscription({ plans, today }: { plans: Plan[]; today: string }) {
  const [state, action, pending] = useActionState(createSubscription, undefined);
  const active = plans.filter((p) => p.active);
  const [planId, setPlanId] = useState(active[0]?.id ?? 0);
  const plan = plans.find((p) => p.id === planId);
  if (!active.length) return <p className="text-[15px] text-mute">Crie um plano primeiro (abaixo, em Planos).</p>;
  return (
    <form action={action} className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      <label>
        <span className={lbl}>Nome do cliente</span>
        <input name="name" required maxLength={80} className={field} placeholder="Nome e sobrenome" />
      </label>
      <label>
        <span className={lbl}>WhatsApp</span>
        <input name="phone" required inputMode="tel" className={field} placeholder="(11) 99999-8888" />
        <span className="mt-1 block text-[12px] text-mute">Se já é cliente, usa o cadastro que existe.</span>
      </label>
      <label>
        <span className={lbl}>Plano</span>
        <select name="plan_id" value={planId} onChange={(e) => setPlanId(Number(e.target.value))} className={field}>
          {active.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {fmtMoney(p.price_cents)}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={lbl}>Mensalidade (R$)</span>
        <input name="price" inputMode="decimal" key={planId} placeholder={plan ? money(plan.price_cents) : ""} className={field} />
        <span className="mt-1 block text-[12px] text-mute">Deixe vazio para usar o valor do plano.</span>
      </label>
      <label>
        <span className={lbl}>Vence todo dia</span>
        <input name="due_day" type="number" min={1} max={31} required defaultValue={Number(today.slice(8, 10))} className={field} />
      </label>
      <label>
        <span className={lbl}>Começa em</span>
        <input name="started_on" type="date" required defaultValue={today} className={field} />
      </label>
      <div className="flex flex-wrap items-center gap-3 md:col-span-2 lg:col-span-3">
        <button type="submit" className={`${btn} min-h-12 px-6 text-[13px]`} disabled={pending}>
          {pending ? "Salvando…" : "Cadastrar assinante"}
        </button>
        <Msg s={state} />
      </div>
    </form>
  );
}

export function EditSubscription({ sub, plans }: { sub: SubRow; plans: Plan[] }) {
  const [state, action, pending] = useActionState(updateSubscription, undefined);
  return (
    <form action={action} className="grid gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-4">
      <input type="hidden" name="id" value={sub.id} />
      <label>
        <span className={lbl}>Plano</span>
        <select name="plan_id" defaultValue={sub.plan_id} className={field}>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.active ? "" : " (desativado)"}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className={lbl}>Mensalidade (R$)</span>
        <input name="price" inputMode="decimal" required defaultValue={money(sub.price_cents)} className={field} />
      </label>
      <label>
        <span className={lbl}>Vence todo dia</span>
        <input name="due_day" type="number" min={1} max={31} required defaultValue={sub.due_day} className={field} />
      </label>
      <label>
        <span className={lbl}>Situação</span>
        <select name="status" defaultValue={sub.status} className={field}>
          <option value="ativa">Ativa</option>
          <option value="pausada">Pausada (não cobra)</option>
          <option value="cancelada">Cancelada</option>
        </select>
      </label>
      <label className="sm:col-span-2 lg:col-span-4">
        <span className={lbl}>Observação</span>
        <input name="notes" defaultValue={sub.notes ?? ""} maxLength={300} className={field} placeholder="Ex.: combinou pagar no dia 10" />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
        <button type="submit" className={btnOutline} disabled={pending}>
          {pending ? "…" : "Salvar alterações"}
        </button>
        <a href={`https://wa.me/${sub.phone}`} target="_blank" rel="noopener" className="text-[14px] font-semibold text-gold hover:text-gold-hi">
          WhatsApp {fmtPhone(sub.phone)}
        </a>
        <Msg s={state} />
      </div>
    </form>
  );
}

export function PlanForm({ plan, services }: { plan?: Plan; services: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(savePlan, undefined);
  const qty = (id: number) => plan?.items.find((i) => i.service_id === id)?.qty ?? "";
  return (
    <form action={action} className="flex flex-col gap-4">
      {plan && <input type="hidden" name="id" value={plan.id} />}
      <div className="grid gap-4 md:grid-cols-[1fr_180px]">
        <label>
          <span className={lbl}>Nome do plano</span>
          <input name="name" required maxLength={60} defaultValue={plan?.name} className={field} placeholder="Ex.: Plano Silver" />
        </label>
        <label>
          <span className={lbl}>Mensalidade (R$)</span>
          <input name="price" required inputMode="decimal" defaultValue={plan ? money(plan.price_cents) : ""} className={field} placeholder="130" />
        </label>
      </div>
      <label>
        <span className={lbl}>Frase do plano (aparece no site)</span>
        <input name="description" maxLength={300} defaultValue={plan?.description ?? ""} className={field} placeholder="Ex.: Corte 4 vezes no mês!" />
      </label>
      <fieldset>
        <legend className={lbl}>Incluído por mês (deixe vazio o que não entra)</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {services.map((s) => (
            <label key={s.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2">
              <input
                name={`qty_${s.id}`}
                type="number"
                min={0}
                max={99}
                defaultValue={qty(s.id)}
                aria-label={`Quantas vezes ${s.name} por mês`}
                className="h-10 w-16 rounded-lg border border-line-2 bg-ink px-2 text-center text-[16px] text-cream focus:border-gold focus:outline-none"
              />
              <span className="min-w-0 text-[14px] text-cream-2">× {s.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-[15px] text-cream-2">
          <input type="checkbox" name="show_on_site" defaultChecked={plan?.show_on_site ?? true} className="h-5 w-5 accent-[#d4a84b]" /> Mostrar no site (Clube)
        </label>
        {plan && (
          <label className="flex items-center gap-2 text-[15px] text-cream-2">
            <input type="checkbox" name="active" defaultChecked={plan.active} className="h-5 w-5 accent-[#d4a84b]" /> Aceitando novos assinantes
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={`${btn} min-h-12 px-6 text-[13px]`} disabled={pending}>
          {pending ? "Salvando…" : plan ? "Salvar plano" : "Criar plano"}
        </button>
        <Msg s={state} />
      </div>
    </form>
  );
}

/** Agenda: usar (ou devolver) a assinatura neste atendimento. */
export function UseSubButton({ appointmentId, undo = false, label }: { appointmentId: number; undo?: boolean; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = undo ? await unuseSubscription(appointmentId) : await useSubscription(appointmentId);
            setMsg(r);
            if (r.ok) router.refresh();
          })
        }
        className={undo ? "text-[13px] font-semibold text-mute underline-offset-2 hover:text-cream hover:underline" : btn}
      >
        {pending ? "…" : label}
      </button>
      {msg?.error && <span role="alert" className="text-[13px] text-red-300">{msg.error}</span>}
    </div>
  );
}
