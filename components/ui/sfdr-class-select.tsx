"use client";

import { SFDR_CLASSES, paiOnFor } from "@lib/sfdr";

/**
 * SFDR-Einstufung im Assistenten nachtragen (New campaign, Schritt 5), wenn für
 * den Fonds noch keine erfasst ist. Stellt die Haken für Tabelle 1–3 der Zeile
 * gleich passend um; gespeichert wird beim Senden als Fondsfrage 1.1.1.
 */
export function SfdrClassSelect({ fundId, fundName }: { fundId: string; fundName: string }) {
  return (
    <>
      <label htmlFor={`sfdr_${fundId}`} className="sr-only">SFDR classification for {fundName}</label>
      <select
        id={`sfdr_${fundId}`}
        name={`sfdr_${fundId}`}
        defaultValue=""
        onChange={(e) => {
          const on = paiOnFor(e.target.value || null);
          for (const p of ["pai", "pai_t2", "pai_t3"]) {
            const box = document.getElementById(`${p}_${fundId}`) as HTMLInputElement | null;
            if (box) box.checked = on;
          }
        }}
        className="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm text-neutral-900 focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
      >
        <option value="">not recorded — set now</option>
        {SFDR_CLASSES.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    </>
  );
}
