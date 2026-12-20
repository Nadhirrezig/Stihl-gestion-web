"use client";

import { Delete } from "lucide-react";
import { useEffect } from "react";

/** Pavé numérique du code PIN (4 à 6 chiffres), utilisable aussi au clavier. */
export function PinPad(props: { value: string; onChange: (v: string) => void; onSubmit: () => void; disabled?: boolean; max?: number }) {
  const max = props.max ?? 6;
  const press = (d: string) => !props.disabled && props.value.length < max && props.onChange(props.value + d);
  const back = () => !props.disabled && props.onChange(props.value.slice(0, -1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") back();
      else if (e.key === "Enter" && props.value.length >= 4) props.onSubmit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="pinpad">
      <div className="pin-dots" aria-label={`${props.value.length} chiffre(s) saisi(s)`}>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={`pin-dot ${i < props.value.length ? "on" : ""} ${i >= 4 ? "optional" : ""}`} />
        ))}
      </div>
      <div className="pin-grid">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} className="pin-key" onClick={() => press(d)} disabled={props.disabled}>
            {d}
          </button>
        ))}
        <button className="pin-key pin-action" onClick={back} disabled={props.disabled} aria-label="Effacer">
          <Delete size={26} />
        </button>
        <button className="pin-key" onClick={() => press("0")} disabled={props.disabled}>
          0
        </button>
        <button className="pin-key pin-ok" onClick={props.onSubmit} disabled={props.disabled || props.value.length < 4}>
          OK
        </button>
      </div>
    </div>
  );
}
