"use client";

import { useEffect, useState } from "react";

import type { Locale } from "@lib/i18n";
import type { ValueCheck } from "@lib/plausibility";
import { parseNumber } from "@lib/number";

/**
 * Warnungen zu Einzelwerten und Paaren (lib/plausibility.ts → VALUE_CHECKS):
 * Prozent zwischen 0 und 100 (bzw. eigene Bandbreite), Zieljahr nach dem
 * Basisjahr, Basisjahr nicht nach dem Berichtsjahr, Abweichung zum Vorjahr
 * über 50 %. Nur Hinweis — gespeichert wird trotzdem.
 */
export function ValueChecks({
  checks,
  codes,
  reportingYear,
  locale,
}: {
  checks: ValueCheck[];
  /** metrics.key → Code der Frage („1.2.6.4"). */
  codes: Record<string, string>;
  reportingYear: number | null;
  locale: Locale;
}) {
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    const num = (key: string): number | null => {
      const el = document.querySelector<HTMLInputElement>(`[data-metric-key="${key}"]`);
      if (!el || el.disabled || !el.value.trim()) return null;
      return parseNumber(el.value.trim(), locale);
    };
    const update = () => {
      const next: string[] = [];
      for (const c of checks) {
        if (c.kind === "percent") {
          for (const k of c.keys) {
            const v = num(k);
            if (v !== null && (v < 0 || v > 100)) next.push(`${codes[k] ?? k}: a share must be between 0 and 100 %.`);
          }
        } else if (c.kind === "range") {
          for (const k of c.keys) {
            const v = num(k);
            if (v !== null && (v < c.min || v > c.max)) next.push(`${codes[k] ?? k}: the value should be between ${c.min} and ${c.max}.`);
          }
        } else if (c.kind === "deviation") {
          for (const [k, before] of Object.entries(c.prev)) {
            const v = num(k);
            if (v === null || before === 0) continue;
            const change = (v - before) / Math.abs(before);
            if (Math.abs(change) > c.threshold) {
              const pct = Math.round(change * 100);
              next.push(
                `${codes[k] ?? k}: ${pct > 0 ? "+" : ""}${pct} % compared with last period (${before.toLocaleString(locale === "en" ? "en-GB" : "de-DE")}) — please check, or explain it in the comment.`,
              );
            }
          }
        } else if (c.kind === "after") {
          const a = num(c.earlier);
          const b = num(c.later);
          if (a !== null && b !== null && b <= a) {
            next.push(`${codes[c.later] ?? c.later}: the target year should be after the base year (${codes[c.earlier] ?? c.earlier}).`);
          }
        } else if (c.kind === "notFuture" && reportingYear !== null) {
          const v = num(c.key);
          if (v !== null && v > reportingYear) {
            next.push(`${codes[c.key] ?? c.key}: the base year should not be after the reporting year (${reportingYear}).`);
          }
        }
      }
      setWarnings((prev) => (prev.join("|") === next.join("|") ? prev : next));
    };
    document.addEventListener("input", update);
    document.addEventListener("change", update);
    const obs = new MutationObserver(update);
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
    update();
    return () => {
      document.removeEventListener("input", update);
      document.removeEventListener("change", update);
      obs.disconnect();
    };
  }, [checks, codes, reportingYear, locale]);

  if (warnings.length === 0) return null;
  return (
    <div className="space-y-1 border-t border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
      {warnings.map((w) => (
        <p key={w}>⚠ {w}</p>
      ))}
    </div>
  );
}
