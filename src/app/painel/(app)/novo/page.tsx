import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listServices } from "@/lib/data";
import { visibleBarbers } from "@/lib/panel";
import { isDay, todayLocal } from "@/lib/time";
import { pageTitle } from "../../ui";
import ManualForm from "./ManualForm";

export default async function NovoPage({ searchParams }: { searchParams: Promise<{ dia?: string; barbeiro?: string; hora?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const [barbers, services] = await Promise.all([visibleBarbers(user), listServices({ activeOnly: true })]);
  const day = isDay(sp.dia) ? sp.dia : todayLocal();

  return (
    <div className="max-w-2xl">
      <Link href={`/painel?dia=${day}`} className="text-xs font-semibold uppercase tracking-[0.16em] text-mute hover:text-gold-hi">
        ← Agenda
      </Link>
      <h1 className={`${pageTitle} mb-2 mt-3`}>Novo horário</h1>
      <p className="mb-8 text-sm text-mute">Para cliente que ligou, mandou mensagem ou chegou sem marcar. Pode encaixar fora dos horários sugeridos.</p>
      <ManualForm
        barbers={barbers.map((b) => ({ id: b.id, name: b.name }))}
        services={services.map((s) => ({ id: s.id, name: s.name, duration: s.duration_min, price: s.price_cents }))}
        initialDay={day}
        initialBarber={Number(sp.barbeiro) || barbers[0]?.id || 0}
        today={todayLocal()}
        initialTime={/^\d{2}:\d{2}$/.test(sp.hora ?? "") ? sp.hora! : ""}
      />
    </div>
  );
}
