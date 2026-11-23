"use client";

import { useState } from "react";

/**
 * Auf- und Zuklappen von Tabellenzeilen einer Gruppe (z. B. die Firmen eines
 * Fonds in „New campaign“, Schritt 5). <details> geht in Tabellen nicht; die
 * Zeilen tragen data-row-group={group} und starten mit hidden, wenn zugeklappt.
 * Optik wie die übrigen Klappabschnitte der App: ▸, geöffnet um 90° gedreht.
 */
export function RowGroupToggle({ group, label, defaultOpen = false }: { group: string; label: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  function toggle() {
    const next = !open;
    setOpen(next);
    document.querySelectorAll<HTMLElement>(`[data-row-group="${group}"]`).forEach((row) => {
      row.hidden = !next;
    });
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-expanded={open}
      className="inline-flex items-center gap-2 text-left font-medium text-neutral-900 hover:text-neutral-700"
    >
      <span aria-hidden className={`shrink-0 text-neutral-400 transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
      {label}
    </button>
  );
}
