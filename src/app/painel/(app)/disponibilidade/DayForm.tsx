"use client";

import { useActionState, useState } from "react";
import { btn, input, label } from "../../ui";
import { saveDay } from "../actions";

const timeInput = `${input} [color-scheme:dark] tabular-nums`;

export default function DayForm({ barberId, initialDay, today }: { barberId: number; initialDay: string; today: string }) {
  const [state, action, pending] = useActionState(saveDay, undefined);
  const [mode, setMode] = useState<"off" | "hours">("off");

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="barber" value={barberId} />
      <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
        <div>
          <label className={label} htmlFor="day">Dia</label>
          <input id="day" name="day" type="date" min={today} defaultValue={initialDay} className={timeInput} required />
        </div>
        <fieldset>
          <legend className={label}>O que muda</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["off", "Folga o dia todo"],
                ["hours", "Horário diferente"],
              ] as const
            ).map(([v, text]) => (
              <label
                key={v}
                className={`flex h-11 cursor-pointer items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${
                  mode === v ? "border-gold bg-gold/10 text-gold-hi" : "border-line-2 text-cream-2"
                }`}
              >
                <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="accent-[#d4a84b]" />
                {text}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {mode === "hours" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["start", "Entrada", true],
              ["end", "Saída", true],
              ["bs", "Pausa de", false],
              ["be", "até", false],
            ] as const
          ).map(([k, text, required]) => (
            <div key={k}>
              <label className={label} htmlFor={`day-${k}`}>{text}</label>
              <input id={`day-${k}`} name={k} type="time" step={900} className={timeInput} required={required} />
            </div>
          ))}
        </div>
      )}

      <div>
        <label className={label} htmlFor="note">Observação (opcional)</label>
        <input id="note" name="note" maxLength={120} placeholder="Ex.: consulta médica" className={input} />
      </div>

      <p className="text-xs text-mute">Horários já marcados nesse dia continuam na agenda. Remarque ou cancele os que ficarem fora.</p>

      {state?.error && <p role="alert" className="rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">{state.error}</p>}
      {state?.ok && <p role="status" className="text-sm font-semibold text-emerald-300">✓ {state.ok}</p>}

      <button type="submit" className={`${btn} min-h-11 self-start px-6`} disabled={pending}>
        {pending ? "Salvando…" : "Salvar dia"}
      </button>
    </form>
  );
}
