"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Kompakter „N/A"-Schalter rechts in der Kopfzeile der Frage, links neben dem
 * Status (Tooltip mit dem vollen Text). Aktiv sperrt er das Antwortfeld; das Feld rechts daneben wird zur
 * Pflicht-Begründung — die bestehende Anmerkung oder, wo es keine gibt, ein
 * eingeblendetes Feld (`[name=n_<item>]`, `data-reason-only`). Der Server
 * speichert value_json = { not_available: true } mit der Begründung als note.
 */
export function NotAvailableToggle({
  itemId,
  defaultChecked,
  reasonRequired = true,
  labels,
}: {
  itemId: string;
  defaultChecked: boolean;
  /** false: N/A ohne Begründung (reine Erläuterungsfelder); das Begründungsfeld bleibt verborgen. */
  reasonRequired?: boolean;
  labels: { short: string; title: string; reason: string };
}) {
  const [checked, setChecked] = useState(defaultChecked);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const row = ref.current?.closest("li");
    if (!row) return;
    const answer = row.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="v_${itemId}"]`);
    if (answer) answer.disabled = checked;
    const note = row.querySelector<HTMLTextAreaElement>(`[name="n_${itemId}"]`);
    if (!note || !reasonRequired) return;
    if (note.dataset.origPlaceholder === undefined) note.dataset.origPlaceholder = note.placeholder;
    note.placeholder = checked ? labels.reason : note.dataset.origPlaceholder;
    note.required = checked;
    note.disabled = false;
    if (note.dataset.reasonOnly !== undefined) {
      note.hidden = !checked;
      if (!checked) note.value = ""; // reine Begründung ohne N/A gehört nicht zur Antwort
    }
    if (checked && !defaultChecked) note.focus();
  }, [checked, itemId, labels.reason, defaultChecked, reasonRequired]);

  return (
    <span ref={ref} className="flex shrink-0 items-center">
      {checked && <input type="hidden" name={`na_${itemId}`} value="on" />}
      <button
        type="button"
        title={labels.title}
        aria-label={labels.title}
        aria-pressed={checked}
        onClick={() => setChecked((c) => !c)}
        // Gleiche Maße wie <Badge> (components/ui/badge.tsx), damit N/A und Status auf einer Höhe stehen.
        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-normal tracking-wider ${
          checked
            ? "border-neutral-900 bg-neutral-900 text-white"
            : "border-neutral-200 bg-white text-neutral-400 hover:border-neutral-400 hover:text-neutral-700"
        }`}
      >
        {labels.short}
      </button>
    </span>
  );
}
