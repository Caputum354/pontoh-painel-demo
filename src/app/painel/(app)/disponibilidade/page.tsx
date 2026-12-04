import Image from "next/image";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { q } from "@/lib/db";
import { visibleBarbers } from "@/lib/panel";
import { fmtDayLong, fmtMin, isDay, todayLocal } from "@/lib/time";
import { card, pageTitle } from "../../ui";
import { removeDay } from "../actions";
import DayForm from "./DayForm";
import WeekForm, { type WeekRow } from "./WeekForm";

export default async function DisponibilidadePage({ searchParams }: { searchParams: Promise<{ barbeiro?: string; dia?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const barbers = await visibleBarbers(user);
  if (!barbers.length) {
    return <p className="text-cream-2">Seu acesso ainda não está ligado a um barbeiro. Peça ao dono para ligar em Ajustes → Acessos.</p>;
  }
  const barber = barbers.find((b) => b.id === Number(sp.barbeiro)) ?? barbers[0];
  const today = todayLocal();

  const [week, specials] = await Promise.all([
    q<WeekRow>(
      `select weekday, works, start_min, end_min, break_start_min, break_end_min
       from weekly_hours where barber_id = $1 order by weekday`,
      [barber.id],
    ),
    q<{ day: string; works: boolean; start_min: number | null; end_min: number | null; note: string | null }>(
      `select day::text, works, start_min, end_min, note from day_overrides
       where barber_id = $1 and day >= $2::date order by day limit 60`,
      [barber.id, today],
    ),
  ]);

  return (
    <div className="max-w-4xl">
      <h1 className={pageTitle}>Disponibilidade</h1>
      <p className="mb-6 mt-1 text-sm text-mute">O site só oferece horários dentro do que estiver aqui.</p>

      {barbers.length > 1 && (
        <nav aria-label="Barbeiro" className="no-scrollbar -mx-4 mb-8 flex gap-2 overflow-x-auto px-4">
          {barbers.map((b) => {
            const on = b.id === barber.id;
            return (
              <Link
                key={b.id}
                href={`/painel/disponibilidade?barbeiro=${b.id}`}
                aria-current={on ? "page" : undefined}
                className={`flex flex-none items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-4 text-sm font-semibold ${
                  on ? "border-gold bg-gold/10 text-gold-hi" : "border-line text-cream-2 hover:border-line-2"
                }`}
              >
                <span className="relative h-8 w-8 overflow-hidden rounded-full bg-ink-3">
                  <Image src={b.img ?? "/img/pontoh-logo-dourado.png"} alt="" fill sizes="32px" className="object-cover" />
                </span>
                {b.name}
              </Link>
            );
          })}
        </nav>
      )}

      <section className={`${card} mb-6 scroll-mt-24 p-5 md:p-6`} id="dia">
        <h2 className="font-display text-xl font-semibold uppercase tracking-[0.03em]">Dia especial</h2>
        <p className="mb-5 mt-1 text-sm text-mute">Folga, médico, sair mais cedo… Vale só para o dia escolhido.</p>
        <DayForm key={`${barber.id}-${sp.dia ?? ""}`} barberId={barber.id} initialDay={isDay(sp.dia) && sp.dia >= today ? sp.dia : today} today={today} />

        {specials.length > 0 && (
          <div className="mt-6 border-t border-line pt-5">
            <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.2em] text-mute">Próximos dias especiais</h3>
            <ul className="flex flex-col gap-2">
              {specials.map((s) => (
                <li key={s.day} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line px-4 py-3">
                  <span className="min-w-[180px] font-semibold first-letter:uppercase">{fmtDayLong(s.day)}</span>
                  <span className={s.works ? "text-gold" : "text-red-300"}>
                    {s.works && s.start_min !== null && s.end_min !== null ? `${fmtMin(s.start_min)}–${fmtMin(s.end_min)}` : "Folga"}
                  </span>
                  {s.note && <span className="text-sm text-mute">{s.note}</span>}
                  <form action={removeDay.bind(null, barber.id, s.day)} className="ml-auto">
                    <button className="text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">Remover</button>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={`${card} p-5 md:p-6`}>
        <h2 className="font-display text-xl font-semibold uppercase tracking-[0.03em]">Semana padrão de {barber.name}</h2>
        <p className="mb-5 mt-1 text-sm text-mute">Repete toda semana. Deixe a pausa vazia se não houver.</p>
        <WeekForm key={barber.id} barberId={barber.id} rows={week} />
      </section>
    </div>
  );
}
