"use client";

import { useEffect, useState } from "react";

import { previewFormula, type Formula } from "@lib/formula";
import type { Locale } from "@lib/i18n";
import { parseNumber } from "@lib/number";

/**
 * Anzeige einer berechneten Antwort im Fragebogen, live aus den Eingabefeldern
 * der Eingangsfragen (gefunden über `data-metric-key`). Gespeichert wird der
 * Wert serverseitig (lib/db/calculated.ts) — das hier ist nur die Vorschau.
 */
export function CalculatedValue({
  metricKey,
  formula,
  initial,
  initialNote,
  unit,
  unitTemplate,
  codes,
  labels,
}: {
  /** Eigene Metrik — Ansichtszeilen (LinkedValue) lesen den Wert über data-calc-value. */
  metricKey: string;
  formula: Formula;
  initial: number | null;
  /** Vermerk am gespeicherten Wert („Excludes 2.2.5 …"), bis die Live-Rechnung übernimmt. */
  initialNote?: string | null;
  /** Angezeigte Einheit (Währung schon eingesetzt) und ihre Vorlage für CurrencyUnitSync. */
  unit: string | null;
  unitTemplate: string | null;
  /** Code je Eingang (metrics.key → „2.2.5"), für den Vermerk fehlender Summanden. */
  codes: Record<string, string>;
  labels: {
    calculated: string;
    missing: string;
    /** Zwischenstand bei Teilangaben, mit {filled}/{total} („so far – 2 of 4 answers"). */
    partial: string;
    /** Summe ohne nicht verfügbare / entfallene Eingänge, mit {codes} („excl. 2.2.5"). */
    excludes: string;
    notAvailable: string;
    negative: string;
    numberLocale: string;
    locale: Locale;
  };
}) {
  type Text = { value: string; tone: "ok" | "partial" | "muted" | "error"; note?: string };
  const [text, setText] = useState<Text>(() =>
    initial === null
      ? { value: labels.missing, tone: "muted" }
      : { value: fmt(initial), tone: "ok", note: initialNote ? excludesFrom(initialNote) : undefined },
  );

  function fmt(n: number) {
    return n.toLocaleString(labels.numberLocale, { maximumFractionDigits: 4 });
  }
  function excludesFrom(note: string) {
    const m = note.match(/^(?:Excludes|Ohne) (.+?) \(/);
    return m ? labels.excludes.replace("{codes}", m[1]) : undefined;
  }

  useEffect(() => {
    // Eingabefeld eines Eingangs. Ist es eine übernommene Frage (PAI 1.2 ← 2.2.4,
    // gerade gekoppelt), zählt das Feld, aus dem übernommen wird.
    const field = (key: string, depth = 0): HTMLInputElement | null => {
      const el = document.querySelector<HTMLInputElement>(`[data-metric-key="${key}"]`);
      const row = el?.closest<HTMLElement>("[data-link-switch]");
      if (row?.dataset.linked === "1" && row.dataset.linkSource && depth < 3) return field(row.dataset.linkSource, depth + 1);
      return el;
    };
    const update = () => {
      const els = formula.of.map((k) => field(k));
      if (els.every((el) => !el)) return; // Eingänge gesperrt → Serverwert bleibt
      // Summe des Vorhandenen: gesperrte Felder (N/A oder entfallen) zählen nicht.
      const skip = formula.op === "sum" && formula.skipUnavailable;
      const excluded = skip ? formula.of.filter((_, i) => els[i]?.disabled) : [];
      const rest = formula.of.filter((k) => !excluded.includes(k));
      if (skip && rest.length === 0) {
        setText({ value: labels.notAvailable, tone: "muted" });
        return;
      }
      const values = Object.fromEntries(
        formula.of.map((k, i) => {
          const raw = els[i]?.value.trim() ?? "";
          return [k, raw ? parseNumber(raw, labels.locale) : null];
        }),
      );
      const active: Formula = excluded.length > 0 ? { op: "sum", of: rest } : formula;
      const r = previewFormula(active, values);
      const note =
        excluded.length > 0 ? labels.excludes.replace("{codes}", excluded.map((k) => codes[k] ?? k).join(", ")) : undefined;
      const next: Text =
        r.kind === "missing"
          ? { value: labels.missing, tone: "muted" }
          : r.kind === "partial"
            ? {
                value: fmt(r.value),
                tone: "partial",
                note: labels.partial.replace("{filled}", String(r.filled)).replace("{total}", String(r.total)),
              }
            : r.kind === "negative"
              ? { value: `${fmt(r.value)} — ${labels.negative}`, tone: "error" }
              : { value: fmt(r.value), tone: "ok", note };
      setText((prev) => (prev.value === next.value && prev.tone === next.tone && prev.note === next.note ? prev : next));
    };
    // Jede Eingabe, jede Auswahl und jedes Sperren/Koppeln kann die Rechnung ändern.
    document.addEventListener("input", update);
    document.addEventListener("change", update);
    const obs = new MutationObserver(update);
    obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled", "data-linked"] });
    update(); // Teilangaben aus dem Entwurf gleich beim Laden zeigen
    return () => {
      document.removeEventListener("input", update);
      document.removeEventListener("change", update);
      obs.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(formula)]);

  const tone =
    text.tone === "error"
      ? "text-red-700"
      : text.tone === "muted"
        ? "text-neutral-400"
        : text.tone === "partial"
          ? "text-neutral-500"
          : "text-neutral-900";
  return (
    <div className="flex min-h-9 items-center rounded-lg border border-dashed border-neutral-200 bg-neutral-50 px-2 text-sm">
      <span className={tone} data-calc-value={metricKey} data-calc-tone={text.tone}>
        {text.value}
      </span>
      {(text.tone === "ok" || text.tone === "partial") && unit && (
        <span className="ml-1.5 text-neutral-500" data-unit-template={unitTemplate ?? undefined}>
          {unit}
        </span>
      )}
      <span className={`ml-auto pl-2 text-right text-[11px] ${text.note && text.tone === "ok" ? "text-amber-700" : "text-neutral-400"}`}>
        {text.note ?? labels.calculated}
      </span>
    </div>
  );
}
