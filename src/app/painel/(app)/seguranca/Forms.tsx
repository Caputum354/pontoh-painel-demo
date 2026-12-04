"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { FormState } from "../../actions";
import { btn, input, label } from "../../ui";
import { changeEmail, changePassword, confirmTotp, disableTotp, regenerateCodes, type CodesState } from "./actions";

const codeInput = `${input} max-w-[180px] text-center font-display text-xl tracking-[0.25em]`;

function Msg({ s }: { s: FormState }) {
  if (s?.error) return <p role="alert" className="text-sm text-red-300">{s.error}</p>;
  if (s?.ok) return <p role="status" className="text-sm font-semibold text-emerald-300">✓ {s.ok}</p>;
  return null;
}

function Codes({ codes, after }: { codes: string[]; after?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-gold/60 bg-gold/5 p-5">
      <p className="font-semibold text-gold-hi">Guarde estes códigos de recuperação</p>
      <p className="mt-1 text-sm text-cream-2">
        Se perder o celular, cada código deixa entrar uma vez. Anote em papel ou tire um print e guarde num lugar seguro. Eles não aparecem de novo.
      </p>
      <ul className="mt-4 grid grid-cols-2 gap-2 font-mono text-[15px] tracking-wider sm:grid-cols-4">
        {codes.map((c) => (
          <li key={c} className="rounded-lg border border-line-2 bg-ink px-3 py-2 text-center">
            {c}
          </li>
        ))}
      </ul>
      {after}
    </div>
  );
}

export function ConfirmTotpForm({ isOwner }: { isOwner: boolean }) {
  const [state, action, pending] = useActionState<CodesState, FormData>(confirmTotp, undefined);
  if (state?.codes) {
    return (
      <Codes
        codes={state.codes}
        after={
          <Link href="/painel" className={`${btn} mt-5`}>
            {isOwner ? "Pronto, ir para o painel" : "Pronto"}
          </Link>
        }
      />
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div>
        <label className={label} htmlFor="totp-code">Código que aparece no app</label>
        <input id="totp-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={codeInput} required />
      </div>
      <button className={`${btn} min-h-11`} disabled={pending}>
        {pending ? "Conferindo…" : "Ativar"}
      </button>
      <div className="w-full">
        <Msg s={state} />
      </div>
    </form>
  );
}

export function RegenerateForm() {
  const [state, action, pending] = useActionState<CodesState, FormData>(regenerateCodes, undefined);
  if (state?.codes) return <Codes codes={state.codes} />;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div>
        <label className={label} htmlFor="regen-code">Código atual do app</label>
        <input id="regen-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={codeInput} required />
      </div>
      <button className={`${btn} min-h-11`} disabled={pending}>
        Gerar novos códigos
      </button>
      <div className="w-full">
        <Msg s={state} />
      </div>
    </form>
  );
}

export function DisableForm() {
  const [state, action, pending] = useActionState(disableTotp, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div>
        <label className={label} htmlFor="off-code">Código atual do app</label>
        <input id="off-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={codeInput} required />
      </div>
      <button className="inline-flex min-h-11 items-center rounded-full border border-red-400/40 px-4 text-[12px] font-bold uppercase tracking-[0.12em] text-red-300 hover:bg-red-400/10" disabled={pending}>
        Desativar
      </button>
      <div className="w-full">
        <Msg s={state} />
      </div>
    </form>
  );
}

export function EmailForm({ login, email }: { login: string; email: string | null }) {
  const [state, action, pending] = useActionState(changeEmail, undefined);
  return (
    <form action={action} className="grid max-w-2xl gap-3 sm:grid-cols-2">
      <input type="hidden" name="login" value={login} autoComplete="username" />
      <div>
        <label className={label} htmlFor="em-new">E-mail</label>
        <input id="em-new" name="email" type="email" defaultValue={email ?? ""} autoCapitalize="none" autoComplete="email" className={input} required />
      </div>
      <div>
        <label className={label} htmlFor="em-cur">Senha atual (para confirmar)</label>
        <input id="em-cur" name="current" type="password" autoComplete="current-password" className={input} required />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button className={btn} disabled={pending}>
          {pending ? "…" : "Salvar e-mail"}
        </button>
        <Msg s={state} />
      </div>
    </form>
  );
}

export function PasswordForm({ login }: { login: string }) {
  const [state, action, pending] = useActionState(changePassword, undefined);
  return (
    <form action={action} className="grid max-w-2xl gap-3 sm:grid-cols-3">
      <input type="hidden" name="login" value={login} autoComplete="username" />
      <div>
        <label className={label} htmlFor="pw-cur">Senha atual</label>
        <input id="pw-cur" name="current" type="password" autoComplete="current-password" className={input} required />
      </div>
      <div>
        <label className={label} htmlFor="pw-new">Nova senha (mín. 10)</label>
        <input id="pw-new" name="password" type="password" minLength={10} autoComplete="new-password" className={input} required />
      </div>
      <div>
        <label className={label} htmlFor="pw-new2">Repita</label>
        <input id="pw-new2" name="password2" type="password" autoComplete="new-password" className={input} required />
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
        <button className={btn} disabled={pending}>
          {pending ? "…" : "Trocar senha"}
        </button>
        <Msg s={state} />
      </div>
    </form>
  );
}
