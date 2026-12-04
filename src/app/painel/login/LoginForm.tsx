"use client";

import { useActionState } from "react";
import { login, setupOwner, verify2fa } from "../actions";
import { btn, input, label } from "../ui";

function ErrorBox({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-xl border border-red-400/40 bg-red-400/10 px-3 py-2 text-sm text-red-200">
      {text}
    </p>
  );
}

const box = "flex flex-col gap-4 rounded-2xl border border-line bg-ink-2 p-6";

export default function LoginForm({ firstAccess, setupCodeRequired }: { firstAccess: boolean; setupCodeRequired: boolean }) {
  const [state, action, pending] = useActionState(firstAccess ? setupOwner : login, undefined);
  const [codeState, codeAction, codePending] = useActionState(verify2fa, undefined);

  if (codeState?.restart && typeof window !== "undefined") window.location.reload();

  if (state?.need2fa) {
    return (
      <form action={codeAction} className={box}>
        <div>
          <p className="font-semibold">Verificação em duas etapas</p>
          <p className="mt-1 text-sm text-mute">Abra o aplicativo autenticador no celular e digite o código de 6 dígitos de “Ponto.H Painel”.</p>
        </div>
        <div>
          <label className={label} htmlFor="code">Código</label>
          <input
            id="code"
            name="code"
            className={`${input} text-center font-display text-2xl tracking-[0.3em]`}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={10}
            required
          />
        </div>
        <ErrorBox text={codeState?.error} />
        <button type="submit" className={`${btn} min-h-12 w-full`} disabled={codePending}>
          {codePending ? "Conferindo…" : "Confirmar"}
        </button>
        <p className="text-xs leading-relaxed text-mute">Perdeu o celular? Digite um dos códigos de recuperação (formato ABCD-EFGH) no mesmo campo.</p>
      </form>
    );
  }

  return (
    <form action={action} className={box}>
      {firstAccess && setupCodeRequired && (
        <div>
          <label className={label} htmlFor="setup">Código de configuração</label>
          <input id="setup" name="setup" className={input} autoComplete="off" required />
          <p className="mt-1 text-xs text-mute">Recebido de quem instalou o painel. Só é pedido nesta primeira vez.</p>
        </div>
      )}
      {firstAccess && (
        <div>
          <label className={label} htmlFor="name">Seu nome</label>
          <input id="name" name="name" className={input} autoComplete="name" required />
        </div>
      )}
      {firstAccess ? (
        <div>
          <label className={label} htmlFor="email">E-mail</label>
          <input id="email" name="email" type="email" className={input} autoComplete="username" autoCapitalize="none" required />
          <p className="mt-1 text-xs text-mute">Para entrar, você vai poder usar o nome ou o e-mail.</p>
        </div>
      ) : (
        <div>
          <label className={label} htmlFor="login">Nome ou e-mail</label>
          <input id="login" name="login" className={input} autoComplete="username" autoCorrect="off" spellCheck={false} required />
        </div>
      )}
      <div>
        <label className={label} htmlFor="password">Senha</label>
        <input
          id="password"
          name="password"
          type="password"
          className={input}
          autoComplete={firstAccess ? "new-password" : "current-password"}
          minLength={firstAccess ? 10 : undefined}
          required
        />
        {firstAccess && <p className="mt-1 text-xs text-mute">Mínimo de 10 caracteres. Use uma senha que você não usa em outro lugar.</p>}
      </div>
      {firstAccess && (
        <div>
          <label className={label} htmlFor="password2">Repita a senha</label>
          <input id="password2" name="password2" type="password" className={input} autoComplete="new-password" required />
        </div>
      )}
      <ErrorBox text={state?.error} />
      <button type="submit" className={`${btn} mt-2 min-h-12 w-full`} disabled={pending}>
        {pending ? "Aguarde…" : firstAccess ? "Criar conta e entrar" : "Entrar"}
      </button>
    </form>
  );
}
