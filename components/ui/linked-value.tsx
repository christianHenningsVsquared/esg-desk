"use client";

import { useEffect, useState } from "react";

import type { Locale } from "@lib/i18n";
import { parseNumber } from "@lib/number";

/**
 * Ansichtszeile für dieselbe Kennzahl an zweiter Stelle der Vorlage (PAI 1.1 =
 * 2.2.3): zeigt live, was oben eingetragen ist, und springt per Klick dorthin.
 */
export function LinkedValue({
  sourceKey,
  initial,
  unit,
  href,
  locale,
  labels,
}: {
  sourceKey: string;
  initial: string | null;
  unit: string | null;
  href: string;
  locale: Locale;
  labels: { empty: string; notAvailable: string; from: string };
}) {
  const [text, setText] = useState<string | null>(initial);

  useEffect(() => {
    const update = () => {
      const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-metric-key="${sourceKey}"]`);
      if (!el) {
        // Oben berechnet (z. B. 4.1.1 Board gesamt): den angezeigten Wert übernehmen.
        const calc = document.querySelector<HTMLElement>(`[data-calc-value="${sourceKey}"]`);
        if (calc) setText(calc.dataset.calcTone === "ok" || calc.dataset.calcTone === "partial" ? calc.textContent : null);
        return; // sonst gesperrt (freigegeben) → Serverwert bleibt
      }
      if (el.disabled) return setText(labels.notAvailable);
      const raw = el instanceof HTMLSelectElement ? (el.value ? el.selectedOptions[0]?.text ?? el.value : "") : el.value.trim();
      // Zahlen so formatiert wie in den Rechenfeldern („12,000").
      const n = el.dataset.numberLocale !== undefined && raw ? parseNumber(raw, locale) : null;
      setText(n !== null && Number.isFinite(n) ? n.toLocaleString(locale === "en" ? "en-GB" : "de-DE", { maximumFractionDigits: 4 }) : raw || null);
    };
    // Nach React-Rendern der Rechenfelder lesen.
    const later = () => setTimeout(update, 0);
    document.addEventListener("input", later);
    document.addEventListener("change", later);
    const obs = new MutationObserver(later);
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled", "data-calc-tone"] });
    update();
    return () => {
      document.removeEventListener("input", later);
      document.removeEventListener("change", later);
      obs.disconnect();
    };
  }, [sourceKey, labels.notAvailable, locale]);

  const na = text === labels.notAvailable;
  return (
    <div className="flex min-h-9 items-center rounded-lg border border-dashed border-neutral-200 bg-neutral-50 px-2 text-sm">
      <span className={text && !na ? "text-neutral-900" : "text-neutral-400"}>{text ?? labels.empty}</span>
      {text && !na && unit && <span className="ml-1.5 text-neutral-500">{unit}</span>}
      <a href={href} className="ml-auto pl-2 text-[11px] text-neutral-400 hover:text-neutral-700">
        {labels.from}
      </a>
    </div>
  );
}
