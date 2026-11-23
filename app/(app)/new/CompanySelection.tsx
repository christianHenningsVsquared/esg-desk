"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@components/ui/button";
import { Select } from "@components/ui/field";
import { PC_TIERS, PC_TIER_LABELS } from "@lib/db/types";

/**
 * Auswahl und Sammelaktionen für Schritt 3.
 *
 * Die Zeilen bleiben serverseitig gerendert und ihre Kästchen bleiben
 * unkontrolliert — das Formular wird von einer Server Action abgeschickt, eine
 * Spiegelung des Zustands nach React brächte nichts als eine zweite Wahrheit.
 * Gezählt und gesetzt wird deshalb über das DOM, aufgehängt an einem einzigen
 * `change`-Zuhörer am Container.
 *
 * Der Sammelbalken klebt am unteren Rand. Bei 40 Beteiligungen stand er vorher
 * unter der Liste und damit außerhalb des Sichtfelds: man hakte oben an und
 * fand die Aktion nicht.
 */
export function CompanySelection({
  selectableCount,
  children,
}: {
  /** Zeilen mit Kästchen — offen und aktiv. */
  selectableCount: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(0);

  const boxes = useCallback(
    () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLInputElement>('input[name="ids"]') ?? [],
      ),
    [],
  );

  const recount = useCallback(() => {
    const n = boxes().filter((b) => b.checked).length;
    setSelected(n);
    if (allRef.current) {
      allRef.current.checked = n > 0 && n === selectableCount;
      allRef.current.indeterminate = n > 0 && n < selectableCount;
    }
  }, [boxes, selectableCount]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    recount();
    el.addEventListener("change", recount);
    return () => el.removeEventListener("change", recount);
  }, [recount]);

  const toggleAll = (checked: boolean) => {
    for (const b of boxes()) b.checked = checked;
    recount();
  };

  const none = selected === 0;

  return (
    <div ref={ref}>
      {selectableCount > 0 && (
        <div className="flex items-center gap-3 border-b border-neutral-100 px-5 py-2">
          <input
            ref={allRef}
            type="checkbox"
            id="sel-all"
            className="h-4 w-4 shrink-0 rounded border-neutral-300"
            onChange={(e) => toggleAll(e.currentTarget.checked)}
          />
          <label htmlFor="sel-all" className="text-xs text-neutral-600">
            Alle auswählen
          </label>
          <span className="text-xs text-neutral-400" aria-live="polite">
            {selected} von {selectableCount} ausgewählt
          </span>
        </div>
      )}

      {children}

      {selectableCount > 0 && (
        <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-b-xl border-t border-neutral-200 bg-neutral-50/95 px-5 py-3 backdrop-blur">
          <span className="text-xs text-neutral-500">
            {none ? "Erst Unternehmen markieren" : `Für die ${selected} markierten:`}
          </span>
          <label htmlFor="bulk_tier" className="sr-only">
            Größenklasse für die Auswahl
          </label>
          <Select id="bulk_tier" name="bulk_tier" compact defaultValue="" className="w-56" disabled={none}>
            <option value="" disabled>
              — Größenklasse —
            </option>
            {PC_TIERS.map((t) => (
              <option key={t} value={t}>
                {PC_TIER_LABELS[t]}
              </option>
            ))}
          </Select>
          <Button
            type="submit"
            name="op"
            value="bulk_set"
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={none}
          >
            Zuordnen &amp; bestätigen
          </Button>
          <Button
            type="submit"
            name="op"
            value="bulk_deactivate"
            variant="danger"
            className="h-8 px-3 text-xs"
            disabled={none}
          >
            Stilllegen
          </Button>
          <Button
            type="submit"
            name="op"
            value="bulk_activate"
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={none}
          >
            Reaktivieren
          </Button>
        </div>
      )}
    </div>
  );
}
