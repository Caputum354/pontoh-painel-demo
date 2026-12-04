"use client";

import { useTransition } from "react";
import { setStatus } from "./actions";

export default function StatusButton({
  id,
  status,
  label,
  confirmText,
  className,
}: {
  id: number;
  status: "marcado" | "cancelado" | "faltou";
  label: string;
  confirmText?: string;
  className: string;
}) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() => {
        if (confirmText && !window.confirm(confirmText)) return;
        start(() => setStatus(id, status));
      }}
    >
      {pending ? "…" : label}
    </button>
  );
}
