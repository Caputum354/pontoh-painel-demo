"use client";

import { useActionState, useEffect, useState } from "react";
import { fmtMin, WEEKDAYS } from "@/lib/time";
import { btn } from "../../ui";
import { saveShopHours } from "./actions";

type Day = { open: boolean; start: string; end: string };
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // semana começando na segunda
const toInput = (min: number) => (min >= 1440 ? "00:00" : fmtMin(min));
const timeInput =
  "h-10 w-full min-w-0 rounded-lg border border-line-2 bg-ink px-2 text-sm tabular-nums text-cream [color-scheme:dark] focus:border-gold focus:outline-none";

export default function ShopHoursForm({
  week,
  barberRange,
}: {
  week: { weekday: number; open: boolean; open_min: number; close_min: number }[];
  /** Menor entrada e maior saída dos barbeiros em cada dia da semana (para mostrar ao lado). */
  barberRange: Record<number, { start: number; end: number } | undefined>;
}) {
  const [state, action, pending] = useActionState(saveShopHours, undefined);
  const fromWeek = () =>
    Array.from({ length: 7 }, (_, wd): Day => {
      const r = week.find((x) => x.weekday === wd);
      return r ? { open: r.open, start: toInput(r.open_min), end: toInput(r.close_min) } : { open: false, start: "09:00", end: "18:00" };
    });
  const [days, setDays] = useState<Day[]>(fromWeek);
  // Depois de salvar, mostra o que ficou gravado (a barbearia pode ter se esticado para cobrir os barbeiros).
  const weekKey = JSON.stringify(week);
  useEffect(() => setDays(fromWeek()), [weekKey, state]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (wd: number, patch: Partial<Day>) => setDays((d) => d.map((x, i) => (i === wd ? { ...x, ...patch } : x)));

  return (
    <form action={action}>
      <div className="mb-2 hidden grid-cols-[150px_1fr_1fr_1.4fr] gap-3 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute md:grid">
        <span>Dia</span>
        <span>Abre</span>
        <span>Fecha</span>
        <span>Barbeiros atendem</span>
      </div>
      <ul className="flex flex-col gap-2">
        {ORDER.map((wd) => {
          const d = days[wd];
          const br = barberRange[wd];
          return (
            <li
              key={wd}
              className={`grid grid-cols-2 items-center gap-3 rounded-xl border p-3 md:grid-cols-[150px_1fr_1fr_1.4fr] ${d.open ? "border-line" : "border-dashed border-line"}`}
            >
              <label className="col-span-2 flex cursor-pointer items-center gap-3 md:col-span-1">
                <input type="checkbox" name={`s${wd}open`} checked={d.open} onChange={(e) => set(wd, { open: e.target.checked })} className="h-5 w-5 accent-[#d4a84b]" />
                <span className="font-semibold">{WEEKDAYS[wd]}</span>
                {!d.open && <span className="text-xs font-semibold uppercase tracking-[0.12em] text-red-300">Fechado</span>}
              </label>
              {(
                [
                  ["start", "Abre"],
                  ["end", "Fecha"],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className={d.open ? "" : "opacity-35"}>
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute md:hidden">{lbl}</span>
                  <input
                    type="time"
                    step={900}
                    name={`s${wd}${k}`}
                    value={d[k]}
                    readOnly={!d.open}
                    tabIndex={d.open ? undefined : -1}
                    onChange={(e) => set(wd, { [k]: e.target.value })}
                    className={timeInput}
                    aria-label={`${WEEKDAYS[wd]}: ${lbl}`}
                  />
                </label>
              ))}
              <p className="col-span-2 text-xs text-mute md:col-span-1">
                <span className="md:hidden">Barbeiros: </span>
                {br ? `${fmtMin(br.start)}–${fmtMin(br.end)}` : "ninguém"}
              </p>
            </li>
          );
        })}
      </ul>

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 text-sm leading-relaxed text-cream-2">
        <input type="checkbox" name="apply" className="mt-0.5 h-5 w-5 flex-none accent-[#d4a84b]" />
        <span>
          <strong className="text-cream">Encaixar os barbeiros neste horário.</strong> Corta o horário de quem entra antes da abertura ou sai depois do
          fechamento, e dá folga a todos nos dias fechados. Sem marcar, a barbearia se estica para cobrir quem atende fora do horário.
        </span>
      </label>

      {state?.error && <p role="alert" className="mt-4 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">{state.error}</p>}
      {state?.ok && <p role="status" className="mt-4 text-sm font-semibold text-emerald-300">✓ {state.ok}</p>}

      <button type="submit" className={`${btn} mt-5 min-h-11 px-6`} disabled={pending}>
        {pending ? "Salvando…" : "Salvar horário de funcionamento"}
      </button>
    </form>
  );
}
