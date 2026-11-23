"use client";

import { useEffect } from "react";

/**
 * Fragen, die je nach einer Auswahl weiter oben übernommen oder selbst
 * eingegeben werden (PAI 1.2 / 1.3 ← 2.2.4, je nach 2.2.4.1). Die Zeile trägt
 * `data-link-switch` (Auswahlfrage), `data-link-equals` (Antwort, bei der
 * übernommen wird) und `data-linked`; darin `[data-when-linked]` (Anzeige des
 * übernommenen Werts) und `[data-when-open]` (Eingabe, N/A, Anmerkung).
 * Gekoppelt: Eingabeteile aus und gesperrt — sie schicken nichts mit, der
 * Server übernimmt den Wert (lib/db/calculated.ts).
 */
export function LinkSwitches() {
  useEffect(() => {
    const apply = () => {
      document.querySelectorAll<HTMLElement>("[data-link-switch]").forEach((row) => {
        const sw = document.querySelector<HTMLSelectElement>(`[data-metric-key="${row.dataset.linkSwitch}"]`);
        if (!sw) return; // Auswahl freigegeben/gesperrt → Serverstand bleibt
        // Ist die Auswahlfrage selbst gesperrt (z. B. kein Scope 2), wird nicht gekoppelt.
        const linked = !sw.disabled && sw.value === row.dataset.linkEquals;
        if ((row.dataset.linked === "1") !== linked) row.dataset.linked = linked ? "1" : "0";
        row.querySelectorAll<HTMLElement>("[data-when-linked]").forEach((el) => (el.hidden = !linked));
        row.querySelectorAll<HTMLElement>("[data-when-open]").forEach((el) => {
          el.hidden = linked;
          el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea").forEach((c) => {
            if (linked) c.disabled = true;
            // Entsperren nur, wenn die Zeile nicht ohnehin entfällt (ConditionalQuestions)
            // und kein N/A gesetzt ist (das sperrt das Antwortfeld selbst).
            else if (c.dataset.linkLocked === "1") {
              const rowOff = row.style.opacity === "0.5";
              const naOn = Boolean(row.querySelector('input[type="hidden"][name^="na_"]')) && c.name.startsWith("v_");
              if (!rowOff && !naOn) c.disabled = false;
            }
            c.dataset.linkLocked = linked ? "1" : "0";
          });
        });
      });
    };
    // Nach den anderen Reglern (ConditionalQuestions, N/A) laufen, die beim selben Ereignis entsperren.
    const later = () => setTimeout(apply, 0);
    document.addEventListener("change", later);
    apply();
    return () => document.removeEventListener("change", later);
  }, []);
  return null;
}
