"use client";

import { useEffect, useState } from "react";

import type { Locale } from "@lib/i18n";
import { parseNumber } from "@lib/number";

/** Unter einem Betragsfeld in vollen Einheiten: live „= 2.5 m EUR" (Gegencheck zu Angaben in Mio.). */
export function MillionsHint({
  metricKey,
  unit,
  unitTemplate,
  locale,
}: {
  metricKey: string;
  /** „m EUR" — Währung schon eingesetzt; unitTemplate hält CurrencyUnitSync aktuell. */
  unit: string;
  unitTemplate: string;
  locale: Locale;
}) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const el = document.querySelector<HTMLInputElement>(`[data-metric-key="${metricKey}"]`);
      const n = el && el.value.trim() ? parseNumber(el.value.trim(), locale) : null;
      setText(
        n !== null && Number.isFinite(n)
          ? `= ${(n / 1_000_000).toLocaleString(locale === "en" ? "en-GB" : "de-DE", { maximumFractionDigits: 3 })}`
          : null,
      );
    };
    document.addEventListener("input", update);
    update();
    return () => document.removeEventListener("input", update);
  }, [metricKey, locale]);
  if (!text) return null;
  return (
    <p className="mt-1 text-[11px] text-neutral-400">
      {text} <span data-unit-template={unitTemplate}>{unit}</span>
    </p>
  );
}
