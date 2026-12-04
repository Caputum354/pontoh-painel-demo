"use client";

import { useActionState } from "react";
import type { FormState } from "../../actions";
import { btn } from "../../ui";

/** Formulário com botão e mensagem de resultado; os campos vêm prontos do servidor. */
export default function RowForm({
  action,
  children,
  submit = "Salvar",
  className = "",
}: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children: React.ReactNode;
  submit?: string;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={btn} disabled={pending}>
          {pending ? "…" : submit}
        </button>
        {state?.error && <span role="alert" className="text-sm text-red-300">{state.error}</span>}
        {state?.ok && <span role="status" className="text-sm text-emerald-300">✓ {state.ok}</span>}
      </div>
    </form>
  );
}
