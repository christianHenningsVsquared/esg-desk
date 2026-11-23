"use client";

import { useEffect, useState } from "react";

import { Select } from "@components/ui/field";

const STORAGE_KEY = "esg-org:fund";

/**
 * Fonds-Filter der Liste „Portfolio companies“. Filtert im Browser, ohne
 * Server: Zeilen tragen `data-org-funds` (Fonds-IDs ihrer Wurzel-Firma, durch Leerzeichen getrennt)
 * und werden nur aus- und eingeblendet — kein Neuladen, die Scrollposition bleibt. Die Auswahl
 * merkt sich der Browser (localStorage), wie die Klappstände der Abschnitte.
 */
export function OrgFundFilter({
  options,
  total,
}: {
  options: { id: string; label: string; count: number }[];
  total: number;
}) {
  const [fund, setFund] = useState("");

  function apply(next: string) {
    let shown = 0;
    document.querySelectorAll<HTMLElement>("[data-org-funds]").forEach((el) => {
      const visible = !next || el.dataset.orgFunds!.split(" ").includes(next);
      // hidden-Attribut für divide-y (überspringt [hidden]), dazu style: display:flex per Klasse schlägt [hidden].
      el.hidden = !visible;
      el.style.display = visible ? "" : "none";
      if (visible && el.dataset.orgRoot) shown++;
    });
    document.querySelectorAll<HTMLElement>("[data-org-empty]").forEach((el) => {
      el.hidden = !(next && shown === 0);
    });
  }

  useEffect(() => {
    let saved = "";
    try {
      saved = window.localStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      /* privates Fenster o. ä. — dann eben „All funds“ */
    }
    if (saved && options.some((o) => o.id === saved)) {
      setFund(saved);
      apply(saved);
    }
    // Nur beim Laden: gespeicherte Auswahl anwenden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function change(next: string) {
    setFund(next);
    apply(next);
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, next);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ohne Gedächtnis weiter */
    }
  }

  return (
    // Ohne Label (2026-11-04: „Fund“ ist klar); eigener Pfeil wie der Klapppfeil der Karte (▸ gedreht).
    <div className="relative">
      <Select
        id="org_fund"
        aria-label="Fund"
        compact
        value={fund}
        onChange={(e) => change(e.target.value)}
        className="w-64 appearance-none pr-8"
      >
        <option value="">All funds ({total})</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label} ({o.count})
          </option>
        ))}
      </Select>
      <span
        aria-hidden
        className="pointer-events-none absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 rotate-90 items-center justify-center text-neutral-400"
      >
        ▸
      </span>
    </div>
  );
}
