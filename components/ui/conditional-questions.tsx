"use client";

import { useEffect } from "react";

import { parseNumber } from "@lib/number";

/** „No", „Nein", „No - but we plan …" — dieselbe Regel wie saysNo() in lib/db/portal.ts. */
const SAYS_NO = /^\s*(nein|no)\b/i;

/**
 * Folgefragen („If yes …", „If Section A …", „If Other …") live sperren, sobald
 * die Elternfrage mit „No" beantwortet wird — ohne erst speichern zu müssen.
 * Gesperrte Felder werden nicht abgeschickt, es entsteht also keine Antwort.
 *
 * Folgefragen tragen `data-depends-on` (metrics.key der Elternfrage) und
 * `data-na-text` (Hinweis); Elternfelder `data-metric-key`.
 */
export function ConditionalQuestions() {
  useEffect(() => {
    const apply = (parentKey: string, value: string, forceOff = false) => {
      const no = value === "nein" || SAYS_NO.test(value);
      // Ist die Elternfrage selbst gesperrt, bleiben ihre Folgefragen es auch.
      const parentOff =
        forceOff || Boolean(document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-metric-key="${parentKey}"]`)?.disabled);
      document.querySelectorAll<HTMLElement>(`[data-depends-on="${parentKey}"]`).forEach((row) => {
        // data-active-when="no": „If no, please specify …" — gesperrt, sobald Ja gewählt ist.
        // data-active-when="nonzero": Beschreibung zu einer Anzahl — gesperrt bei 0.
        const when = row.dataset.activeWhen;
        // data-active-when="choice": entfällt bei den in data-disabled-when gelisteten Antworten.
        const disabledWhen: string[] = when === "choice" ? JSON.parse(row.dataset.disabledWhen ?? "[]") : [];
        const off = parentOff ||
          (when === "choice"
            ? disabledWhen.includes(value)
            : when === "nonzero"
              ? parseNumber(value) === 0
              : when === "no"
                ? Boolean(value) && !no
                : no);
        row.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea").forEach((el) => {
          if (el.type === "hidden") return;
          // Mit „N/A" bleibt das Antwortfeld gesperrt, auch wenn die Zeile wieder gilt.
          const na = el.name.startsWith("v_") && Boolean(row.querySelector('input[type="hidden"][name^="na_"]'));
          el.disabled = off || na;
        });
        row.style.opacity = off ? "0.5" : "1"; // "1" überstimmt opacity-50 aus dem Server-Rendering
        const note = row.querySelector<HTMLElement>("[data-na-note]");
        if (note) {
          note.hidden = !off;
          // Über die Kette gesperrt: Begründung der Elternzeile übernehmen („… your answer to 4.2.2.5").
          const parentNote = document
            .querySelector(`[data-metric-key="${parentKey}"]`)
            ?.closest<HTMLElement>("[data-depends-on]")
            ?.querySelector<HTMLElement>("[data-na-note]");
          note.textContent = parentOff && parentNote?.textContent ? parentNote.textContent : (note.dataset.ownText ?? note.textContent);
        }
        // Kette: Folgefragen dieser Zeile mitnehmen (gesperrt → auch deren Folgefragen sperren).
        const own = row.querySelector<HTMLInputElement | HTMLSelectElement>("[data-metric-key]");
        if (own?.dataset.metricKey && own.dataset.metricKey !== parentKey) {
          apply(own.dataset.metricKey, own.value, off);
        }
      });
    };
    // Abschnitte mit data-hide-when-off (SFDR Artikel 8/9) verschwinden ganz,
    // wenn alle ihre Fragen entfallen — statt grau stehen zu bleiben.
    const hideSections = () => {
      document.querySelectorAll<HTMLElement>("[data-hide-when-off]").forEach((section) => {
        const rows = [...section.querySelectorAll<HTMLElement>("li[data-depends-on]")];
        const off = (r: HTMLElement) => r.style.opacity === "0.5" || (r.style.opacity === "" && r.classList.contains("opacity-50"));
        section.hidden = rows.length > 0 && rows.every(off);
      });
    };
    // Ausgangszustand (gespeicherte oder vorbelegte Antworten).
    document.querySelectorAll<HTMLElement>("[data-depends-on]").forEach((row) => {
      const key = row.dataset.dependsOn!;
      const parent = document.querySelector<HTMLSelectElement | HTMLInputElement>(`[data-metric-key="${key}"]`);
      if (parent) apply(key, parent.value);
    });
    hideSections();
    const onChange = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if ((t instanceof HTMLSelectElement || t instanceof HTMLInputElement) && t.dataset.metricKey) {
        apply(t.dataset.metricKey, t.value);
        hideSections();
      }
    };
    // „input" zusätzlich, damit eine getippte 0 sofort greift, nicht erst beim Verlassen.
    document.addEventListener("change", onChange);
    document.addEventListener("input", onChange);
    return () => {
      document.removeEventListener("change", onChange);
      document.removeEventListener("input", onChange);
    };
  }, []);
  return null;
}
