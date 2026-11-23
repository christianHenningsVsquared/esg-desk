// Berechnete Metriken (metrics.formula). Rein und ohne Datenbankzugriff, damit
// Server (Speichern) und Browser (Live-Anzeige im Fragebogen) dieselbe Regel
// auswerten.
//
// - „difference": erster Eingang minus Summe der übrigen, z. B.
//   Umsatz außerhalb EU = Umsatz gesamt − Umsatz innerhalb EU,
//   männliche FTE = FTE gesamt − weiblich − nicht-binär − andere.
// - „sum": Summe aller Eingänge, z. B. C-Suite gesamt = weiblich + … + männlich.
// - „linear": Summe mit Vorzeichen je Eingang (coef = +1/−1), z. B.
//   Organic Net New Hires = FTE − FTE Vorjahr − M&A-Zugänge + M&A-Abgänge.
//   allowNegative: Ergebnis darf negativ sein (Netto-Abbau ist eine echte Antwort).
//   skipUnavailable (nur „sum"): nicht verfügbare / entfallene Eingänge zählen
//   nicht mit — die Summe zeigt, was da ist, mit Vermerk (PAI 1.5 ohne Scope 3).
// - „copy": übernimmt einen Eingang, aber nur solange die Auswahlfrage `when.key`
//   auf `when.equals` steht; sonst ist die Frage ein normales Eingabefeld
//   (PAI 1.2 = 2.2.4, wenn bei 2.2.4.1 „Location-based" gewählt ist).

export type Formula =
  | { op: "difference"; of: string[] }
  | { op: "sum"; of: string[]; skipUnavailable?: boolean }
  | { op: "linear"; of: string[]; coef: number[]; allowNegative?: boolean }
  | { op: "copy"; of: [string]; when: { key: string; equals: string } };

/** Ist die Formel gerade aktiv? „copy" nur bei passender Auswahl, alle anderen immer. */
export function formulaActive(f: Formula, switchValue: unknown): boolean {
  return f.op !== "copy" || switchValue === f.when.equals;
}

/** Vorzeichen je Eingang, für alle Formelarten einheitlich. */
export function formulaSigns(f: Formula): number[] {
  if (f.op === "linear") return f.coef;
  if (f.op === "copy") return [1];
  return f.of.map((_, i) => (i === 0 || f.op === "sum" ? 1 : -1));
}

export function parseFormula(raw: unknown): Formula | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as { op?: unknown; of?: unknown; coef?: unknown; allowNegative?: unknown; skipUnavailable?: unknown; when?: unknown };
  if (!Array.isArray(f.of) || !f.of.every((k) => typeof k === "string")) return null;
  if (f.op === "copy") {
    const w = f.when as { key?: unknown; equals?: unknown } | undefined;
    if (f.of.length !== 1 || typeof w?.key !== "string" || typeof w.equals !== "string") return null;
    return { op: "copy", of: [f.of[0] as string], when: { key: w.key, equals: w.equals } };
  }
  if (f.of.length < 2) return null;
  if (f.op === "difference") return { op: f.op, of: f.of as string[] };
  if (f.op === "sum") return { op: f.op, of: f.of as string[], skipUnavailable: f.skipUnavailable === true };
  if (f.op === "linear" && Array.isArray(f.coef) && f.coef.length === f.of.length && f.coef.every((c) => typeof c === "number")) {
    return { op: "linear", of: f.of as string[], coef: f.coef as number[], allowNegative: f.allowNegative === true };
  }
  return null;
}

/** Eingangsmetriken (metrics.key) einer Formel. */
export function formulaInputs(f: Formula): string[] {
  return [...f.of];
}

export type FormulaResult =
  | { kind: "value"; value: number }
  | { kind: "missing" }
  | { kind: "negative"; value: number };

/**
 * Nur für die Live-Anzeige: Zwischenstand, solange noch Eingänge fehlen
 * (fehlende zählen als 0). Summen ab der ersten Angabe; bei Differenzen erst,
 * wenn alle Plus-Eingänge (der Gesamtwert) da sind — sonst stünde da z. B.
 * „−10 männliche FTE". Gespeichert wird weiterhin nur das vollständige Ergebnis.
 */
export function previewFormula(
  f: Formula,
  values: Record<string, number | null | undefined>,
): FormulaResult | { kind: "partial"; value: number; filled: number; total: number } {
  const full = evaluateFormula(f, values);
  if (full.kind !== "missing") return full;
  const signs = formulaSigns(f);
  const present = f.of.map((k) => values[k] !== null && values[k] !== undefined);
  const filled = present.filter(Boolean).length;
  const baseThere = signs.every((s, i) => s < 0 || present[i]);
  if (filled === 0 || (f.op !== "sum" && !baseThere)) return full;
  const value = Math.round(f.of.reduce((acc, k, i) => acc + signs[i] * (values[k] ?? 0), 0) * 1e6) / 1e6;
  const negativeOk = f.op === "linear" && f.allowNegative;
  if (value < 0 && !negativeOk) return { kind: "negative", value };
  return { kind: "partial", value, filled, total: f.of.length };
}

/** Werte der Eingänge per metrics.key → Ergebnis. Fehlt ein Eingang, gibt es (noch) keinen Wert. */
export function evaluateFormula(f: Formula, values: Record<string, number | null | undefined>): FormulaResult {
  const nums = f.of.map((k) => values[k]);
  if (nums.some((n) => n === null || n === undefined)) return { kind: "missing" };
  const signs = formulaSigns(f);
  const raw = (nums as number[]).reduce((acc, n, i) => acc + signs[i] * n, 0);
  // Auf 6 Nachkommastellen runden, sonst bleibt 8.6 − 7 = 1.5999999999999996 stehen.
  const value = Math.round(raw * 1e6) / 1e6;
  const negativeOk = f.op === "linear" && f.allowNegative;
  return value < 0 && !negativeOk ? { kind: "negative", value } : { kind: "value", value };
}
