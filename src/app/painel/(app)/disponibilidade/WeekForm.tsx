"use client";

import { useActionState, useState } from "react";
import { fmtMin, WEEKDAYS } from "@/lib/time";
import { btn, btnOutline } from "../../ui";
import { saveWeek } from "../actions";

export type WeekRow = {
  weekday: number;
  works: boolean;
  start_min: number;
  end_min: number;
  break_start_min: number | null;
  break_end_min: number | null;
};

type Day = { works: boolean; start: string; end: string; bs: string; be: string };

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // semana começando na segunda
const timeInput =
  "h-10 w-full min-w-0 rounded-lg border border-line-2 bg-ink px-2 text-sm tabular-nums text-cream [color-scheme:dark] focus:border-gold focus:outline-none";

export default function WeekForm({ barberId, rows }: { barberId: number; rows: WeekRow[] }) {
  const [state, action, pending] = useActionState(saveWeek, undefined);
  const [days, setDays] = useState<Day[]>(() =>
    Array.from({ length: 7 }, (_, wd) => {
      const r = rows.find((x) => x.weekday === wd);
      return r
        ? {
            works: r.works,
            start: fmtMin(r.start_min),
            end: r.end_min >= 1440 ? "00:00" : fmtMin(r.end_min),
            bs: r.break_start_min !== null ? fmtMin(r.break_start_min) : "",
            be: r.break_end_min !== null ? fmtMin(r.break_end_min) : "",
          }
        : { works: false, start: "09:00", end: "18:00", bs: "", be: "" };
    }),
  );
  const set = (wd: number, patch: Partial<Day>) => setDays((d) => d.map((x, i) => (i === wd ? { ...x, ...patch } : x)));

  const copyMonday = () => setDays((d) => d.map((x, i) => (i >= 2 && i <= 5 ? { ...d[1] } : x)));

  return (
    <form action={action}>
      <input type="hidden" name="barber" value={barberId} />
      <div className="mb-2 hidden grid-cols-[150px_1fr_1fr_1fr_1fr] gap-3 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-mute md:grid">
        <span>Dia</span>
        <span>Entrada</span>
        <span>Saída</span>
        <span>Pausa de</span>
        <span>até</span>
      </div>
      <ul className="flex flex-col gap-2">
        {ORDER.map((wd) => {
          const d = days[wd];
          return (
            <li
              key={wd}
              className={`grid grid-cols-2 items-center gap-3 rounded-xl border p-3 md:grid-cols-[150px_1fr_1fr_1fr_1fr] ${
                d.works ? "border-line" : "border-dashed border-line"
              }`}
            >
              <label className="col-span-2 flex cursor-pointer items-center gap-3 md:col-span-1">
                <input
                  type="checkbox"
                  name={`d${wd}works`}
                  checked={d.works}
                  onChange={(e) => set(wd, { works: e.target.checked })}
                  className="h-5 w-5 accent-[#d4a84b]"
                />
                <span className="font-semibold">{WEEKDAYS[wd]}</span>
                {!d.works && <span className="text-xs font-semibold uppercase tracking-[0.12em] text-red-300">Folga</span>}
              </label>
              {(
                [
                  ["start", "Entrada"],
                  ["end", "Saída"],
                  ["bs", "Pausa de"],
                  ["be", "até"],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className={d.works ? "" : "opacity-35"}>
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute md:hidden">{lbl}</span>
                  <input
                    type="time"
                    step={900}
                    name={`d${wd}${k}`}
                    value={d[k]}
                    readOnly={!d.works}
                    tabIndex={d.works ? undefined : -1}
                    onChange={(e) => set(wd, { [k]: e.target.value })}
                    className={timeInput}
                    aria-label={`${WEEKDAYS[wd]}: ${lbl}`}
                  />
                </label>
              ))}
            </li>
          );
        })}
      </ul>

      {state?.error && <p role="alert" className="mt-4 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">{state.error}</p>}
      {state?.ok && <p role="status" className="mt-4 text-sm font-semibold text-emerald-300">✓ {state.ok}</p>}

      <div className="mt-5 flex flex-wrap gap-3">
        <button type="submit" className={`${btn} min-h-11 px-6`} disabled={pending}>
          {pending ? "Salvando…" : "Salvar semana"}
        </button>
        <button type="button" onClick={copyMonday} className={btnOutline}>
          Copiar segunda para terça–sexta
        </button>
      </div>
    </form>
  );
}
