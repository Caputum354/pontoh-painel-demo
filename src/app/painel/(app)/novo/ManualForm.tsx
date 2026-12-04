"use client";

import { useActionState, useEffect, useState } from "react";
import { fmtMoney } from "@/lib/time";
import { btn, card, input, label } from "../../ui";
import { createManual } from "../actions";

type Slot = { min: number; label: string };

export default function ManualForm({
  barbers,
  services,
  initialDay,
  initialBarber,
  today,
  initialTime = "",
}: {
  barbers: { id: number; name: string }[];
  services: { id: number; name: string; duration: number; price: number }[];
  initialDay: string;
  initialBarber: number;
  today: string;
  initialTime?: string;
}) {
  const [state, action, pending] = useActionState(createManual, undefined);
  const [barber, setBarber] = useState(initialBarber);
  const [day, setDay] = useState(initialDay);
  const [picked, setPicked] = useState<number[]>([]);
  const [time, setTime] = useState(initialTime);
  const [slots, setSlots] = useState<Slot[] | null>(null);

  const chosen = services.filter((s) => picked.includes(s.id));
  const total = chosen.reduce((a, s) => a + s.price, 0);
  const duration = chosen.reduce((a, s) => a + s.duration, 0);

  // Sugere horários livres (só para hoje em diante).
  useEffect(() => {
    if (!picked.length || !barber || day < today) {
      setSlots(null);
      return;
    }
    const ctrl = new AbortController();
    fetch(`/api/painel/horarios?servicos=${picked.join(",")}&barbeiro=${barber}&dia=${day}`, { signal: ctrl.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((d: { slots: Slot[] }) => setSlots(d.slots))
      .catch(() => {});
    return () => ctrl.abort();
  }, [picked, barber, day, today]);

  return (
    <form action={action} className="flex flex-col gap-5">
      <div className={`${card} grid gap-4 p-5 sm:grid-cols-2`}>
        <div>
          <label className={label} htmlFor="barber">Barbeiro</label>
          <select id="barber" name="barber" value={barber} onChange={(e) => setBarber(Number(e.target.value))} className={input}>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="day">Dia</label>
          <input id="day" name="day" type="date" value={day} onChange={(e) => setDay(e.target.value)} className={`${input} [color-scheme:dark]`} required />
        </div>
      </div>

      <fieldset className={`${card} p-5`}>
        <legend className="sr-only">Serviços</legend>
        <p className={label}>Serviços</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {services.map((s) => (
            <label
              key={s.id}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm ${
                picked.includes(s.id) ? "border-gold bg-gold/10" : "border-line"
              }`}
            >
              <input
                type="checkbox"
                name="services"
                value={s.id}
                checked={picked.includes(s.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))}
                className="h-4 w-4 accent-[#d4a84b]"
              />
              <span className="flex-1 font-semibold">{s.name}</span>
              <span className="text-xs text-mute">{s.duration} min</span>
              <span className="text-gold">{fmtMoney(s.price)}</span>
            </label>
          ))}
        </div>
        {chosen.length > 0 && (
          <p className="mt-3 text-sm text-cream-2">
            Total: <strong className="text-gold">{fmtMoney(total)}</strong> · {duration} min
          </p>
        )}
      </fieldset>

      <div className={`${card} p-5`}>
        <label className={label} htmlFor="time">Horário</label>
        {slots && slots.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {slots.map((s) => (
              <button
                key={s.min}
                type="button"
                onClick={() => setTime(s.label)}
                className={`h-9 rounded-lg border px-3 text-sm font-semibold tabular-nums ${
                  time === s.label ? "border-gold bg-gold text-ink" : "border-line hover:border-gold"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
        {slots && slots.length === 0 && <p className="mb-3 text-sm text-mute">Sem horário livre no expediente. Digite um horário para encaixar.</p>}
        {!picked.length && <p className="mb-3 text-sm text-mute">Escolha os serviços para ver os horários livres.</p>}
        <input id="time" name="time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} className={`${input} max-w-[160px] [color-scheme:dark]`} required />
      </div>

      <div className={`${card} grid gap-4 p-5 sm:grid-cols-2`}>
        <div>
          <label className={label} htmlFor="name">Nome do cliente</label>
          <input id="name" name="name" className={input} required minLength={2} />
        </div>
        <div>
          <label className={label} htmlFor="phone">WhatsApp do cliente</label>
          <input id="phone" name="phone" className={input} inputMode="tel" placeholder="(84) 99999-8888" required />
        </div>
      </div>

      {state?.error && (
        <p role="alert" className="rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          {state.error}
        </p>
      )}
      <button type="submit" className={`${btn} min-h-12 self-start px-8`} disabled={pending || !picked.length}>
        {pending ? "Salvando…" : "Marcar horário"}
      </button>
    </form>
  );
}
