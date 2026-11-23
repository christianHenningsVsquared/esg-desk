"use client";

import { useEffect, useState } from "react";

import type { Locale } from "@lib/i18n";
import { parseNumber } from "@lib/number";

type Rule = { id: string; parts: string[]; total: string; totalFactor: number; message: string };

/**
 * Warnung, wenn Teilwerte zusammen über dem Gesamtwert liegen (lib/plausibility.ts).
 * Nur Hinweis — gespeichert wird trotzdem. Gesperrte (N/A, entfallene) Felder zählen nicht.
 */
export function SumChecks({ rules, locale }: { rules: Rule[]; locale: Locale }) {
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    const fmt = (n: number) => n.toLocaleString(locale === "en" ? "en-GB" : "de-DE", { maximumFractionDigits: 2 });
    const num = (key: string): number | null => {
      const el = document.querySelector<HTMLInputElement>(`[data-metric-key="${key}"]`);
      if (el) {
        if (el.disabled || !el.value.trim()) return null;
        return parseNumber(el.value.trim(), locale);
      }
      // Berechneter Gesamtwert (z. B. Board 4.1.1 = Summe): Anzeige der Rechnung, nur wenn sie gilt.
      const calc = document.querySelector<HTMLElement>(`[data-calc-value="${key}"]`);
      if (!calc || (calc.dataset.calcTone !== "ok" && calc.dataset.calcTone !== "partial")) return null;
      const t = (calc.textContent ?? "").trim();
      return t ? parseNumber(t, locale) : null;
    };
    const update = () => {
      const next: string[] = [];
      for (const r of rules) {
        const total = num(r.total);
        if (total === null) continue;
        const parts = r.parts.map(num).filter((n): n is number => n !== null);
        if (parts.length === 0) continue;
        const sum = parts.reduce((a, b) => a + b, 0);
        const limit = total * r.totalFactor;
        if (sum > limit + 1e-9) next.push(r.message.replace("{sum}", fmt(sum)).replace("{total}", fmt(limit)));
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
  }, [rules, locale]);

  if (warnings.length === 0) return null;
  return (
    <div className="space-y-1 border-t border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
      {warnings.map((w) => (
        <p key={w}>⚠ {w}</p>
      ))}
    </div>
  );
}
