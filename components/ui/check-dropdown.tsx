"use client";

import { useEffect, useRef, useState } from "react";

type Option = {
  itemId: string; alsoAsked: string; metricKey: string; label: string; checked: boolean;
  /** Schon beantwortet (Ja oder Nein) — ohne Oberfrage heißt „alle mit Nein" = „None of these". */
  answered?: boolean;
  /** Anmerkung der Frage; mit `notes` erscheint sie rechts, solange die Option gewählt ist. */
  note?: string;
};
type Specify = { itemId: string; alsoAsked: string; label: string; value: string; otherKey: string };

const CONTROL =
  "w-full min-h-9 rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/10 disabled:bg-neutral-50 disabled:text-neutral-500";

/** „TCFD (Task Force …)" → „TCFD" — für die Zusammenfassung im geschlossenen Feld. */
const short = (label: string) => label.split(/\s+[(—–]/)[0];

/**
 * Ja/Nein-Frage mit Abhakliste darunter (GP 0.1.1 „Use of any … standard or
 * framework" → 0.1.1.1 … 0.1.1.12) als ein Dropdown mit Mehrfachauswahl.
 *
 * Gespeichert wird weiter je Frage, wie die Vorlage es verlangt: die Oberfrage
 * „ja", sobald etwas gewählt ist, „nein" bei „None of these"; jede Unterfrage
 * „ja"/„nein". Der Invest-Europe-Export bleibt damit unverändert.
 *
 * Füllt beide Spalten der Fragezeile: links das Dropdown, rechts „If Other -
 * Please specify" (nur aktiv, wenn „Other" gewählt ist).
 *
 * Ohne Oberfrage (`parentItemId` null, GP 0.1.3 „Sustainability-related policies
 * (multiple choice)"): nur die Ja/Nein-Fragen der Liste; „None of these" setzt
 * alle auf Nein. Mit `notes` steht rechts je gewählter Option ihr Kommentarfeld.
 */
export function CheckDropdown({
  parentItemId, parentKey, initial, options, specify, disabled, notes, labels,
}: {
  parentItemId: string | null;
  parentKey: string | null;
  initial: "ja" | "nein" | "";
  options: Option[];
  specify: Specify | null;
  disabled: boolean;
  /** Kommentarfelder je gewählter Option; Platzhalter mit „{label}" für die Option. */
  notes?: { placeholder: string } | null;
  labels: { placeholder: string; none: string };
}) {
  const headless = parentItemId === null;
  const [selected, setSelected] = useState(
    () => new Set(headless || initial === "ja" ? options.filter((o) => o.checked).map((o) => o.metricKey) : []),
  );
  const [none, setNone] = useState(
    headless ? !options.some((o) => o.checked) && options.every((o) => o.answered) : initial === "nein",
  );
  const [noteText, setNoteText] = useState(() => Object.fromEntries(options.map((o) => [o.itemId, o.note ?? ""])));
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const parentInput = useRef<HTMLInputElement>(null);
  const first = useRef(true);

  const parentValue = selected.size > 0 ? "ja" : none ? "nein" : "";
  const childValue = (key: string) => (parentValue === "ja" ? (selected.has(key) ? "ja" : "nein") : "");
  const anyNotes = Boolean(notes) && !disabled;
  const otherOn = specify ? selected.has(specify.otherKey) : false;

  // Versteckte Felder ändern sich ohne Ereignis — Auto-Save und Folgefragen sollen es trotzdem merken.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    (parentInput.current ?? box.current)?.dispatchEvent(new Event("change", { bubbles: true }));
  }, [selected, none]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const toggle = (key: string) => {
    setNone(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const summary =
    selected.size > 0
      ? options.filter((o) => selected.has(o.metricKey)).map((o) => short(o.label)).join(", ")
      : none
        ? labels.none
        : labels.placeholder;

  return (
    <>
      <div ref={box} className="relative">
        {/* Gesperrt (Folgefrage entfallen): nichts abschicken, wie bei den übrigen Feldern. */}
        {!disabled && (
          <>
            {!headless && (
              <input ref={parentInput} type="hidden" name={`v_${parentItemId}`} value={parentValue} data-metric-key={parentKey ?? undefined} />
            )}
            {options.map((o) => (
              <span key={o.itemId} hidden>
                <input type="hidden" name="item_ids" value={o.itemId} />
                {o.alsoAsked && <input type="hidden" name={`a_${o.itemId}`} value={o.alsoAsked} />}
                <input type="hidden" name={`v_${o.itemId}`} value={childValue(o.metricKey)} data-metric-key={o.metricKey} />
                {/* Kommentar nicht gewählter Optionen unverändert mitschicken — sonst ginge er beim Speichern verloren. */}
                {anyNotes && !selected.has(o.metricKey) && <input type="hidden" name={`n_${o.itemId}`} value={noteText[o.itemId] ?? ""} />}
              </span>
            ))}
          </>
        )}
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={`${CONTROL} flex items-center gap-2 text-left`}
        >
          <span className={`min-w-0 flex-1 truncate ${selected.size === 0 && !none ? "text-neutral-500" : ""}`}>{summary}</span>
          <span aria-hidden className="shrink-0 text-xs text-neutral-400">▾</span>
        </button>
        {open && (
          <div role="listbox" aria-multiselectable className="absolute left-0 right-0 z-20 mt-1 max-h-80 overflow-y-auto rounded-lg border border-neutral-200 bg-white py-1 shadow-lg">
            {options.map((o) => (
              <label key={o.itemId} className="flex cursor-pointer items-start gap-2 px-3 py-1.5 text-sm text-neutral-800 hover:bg-neutral-50">
                <input
                  type="checkbox"
                  checked={selected.has(o.metricKey)}
                  onChange={() => toggle(o.metricKey)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300"
                />
                <span>{o.label}</span>
              </label>
            ))}
            <div className="my-1 border-t border-neutral-100" />
            <label className="flex cursor-pointer items-start gap-2 px-3 py-1.5 text-sm text-neutral-800 hover:bg-neutral-50">
              <input
                type="checkbox"
                checked={none}
                onChange={() => {
                  setNone((v) => !v);
                  setSelected(new Set());
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300"
              />
              <span>{labels.none}</span>
            </label>
          </div>
        )}
      </div>
      {anyNotes && (
        <div className="space-y-1.5">
          {options
            .filter((o) => selected.has(o.metricKey))
            .map((o) => (
              <div key={o.itemId}>
                <label htmlFor={`n-${o.itemId}`} className="sr-only">{notes!.placeholder.replace("{label}", short(o.label))}</label>
                <textarea
                  id={`n-${o.itemId}`}
                  name={`n_${o.itemId}`}
                  rows={1}
                  value={noteText[o.itemId] ?? ""}
                  onChange={(e) => setNoteText((prev) => ({ ...prev, [o.itemId]: e.target.value }))}
                  placeholder={notes!.placeholder.replace("{label}", short(o.label))}
                  className={`${CONTROL} resize-y placeholder-neutral-400`}
                />
              </div>
            ))}
        </div>
      )}
      {specify && (
        <div>
          <label htmlFor={`in-${specify.itemId}`} className="sr-only">{specify.label}</label>
          {!disabled && <input type="hidden" name="item_ids" value={specify.itemId} />}
          {!disabled && specify.alsoAsked && <input type="hidden" name={`a_${specify.itemId}`} value={specify.alsoAsked} />}
          <textarea
            id={`in-${specify.itemId}`}
            name={`v_${specify.itemId}`}
            rows={1}
            defaultValue={specify.value}
            disabled={disabled || !otherOn}
            placeholder={specify.label}
            className={`${CONTROL} resize-y placeholder-neutral-400`}
          />
        </div>
      )}
    </>
  );
}
