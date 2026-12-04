"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { refundOnline } from "./caixa/actions";

/** Devolve pelo Pix (Mercado Pago ou Sicredi) o que o cliente pagou online (com cancelamento junto, se pedido). */
export default function RefundButton({
  id,
  label,
  confirmText,
  className,
  alsoCancel = false,
}: {
  id: number;
  label: string;
  confirmText: string;
  className: string;
  alsoCancel?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() => {
          if (!window.confirm(confirmText)) return;
          start(async () => {
            setMsg(await refundOnline(id, alsoCancel));
            router.refresh();
          });
        }}
      >
        {pending ? "Devolvendo…" : label}
      </button>
      {msg?.error && <span role="alert" className="text-xs text-red-300">{msg.error}</span>}
      {msg?.ok && <span role="status" className="text-xs text-emerald-300">✓ {msg.ok}</span>}
    </span>
  );
}
