"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Recarrega os dados da agenda sozinho: novos horários do site aparecem sem precisar atualizar a página. */
export default function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  const [at, setAt] = useState<string | null>(null);

  useEffect(() => {
    const stamp = () => setAt(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      router.refresh();
      stamp();
    };
    stamp();
    const id = setInterval(tick, seconds * 1000);
    // Voltou para o app/aba depois de um tempo? Atualiza na hora.
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, [router, seconds]);

  return (
    <p className="flex items-center gap-2 text-xs text-mute" aria-live="off">
      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
      Ao vivo{at ? ` · atualizado às ${at}` : ""}
    </p>
  );
}
