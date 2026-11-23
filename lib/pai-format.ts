// Anzeige der PAI-Erklärung — gemeinsam für die Seite „PAI statement“ und ihre
// Druckansicht (/print/pai), damit beide dieselben Zahlen gleich schreiben.

/** „31 Dec 2025“ */
export function paiDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Wert einer Indikatorzeile: ab 1.000 ohne Nachkommastellen, sonst zwei; Prozent mit „%“. */
export function paiNum(v: number | null, unit: string): string {
  if (v === null) return "—";
  const digits = Math.abs(v) >= 1000 ? 0 : 2;
  const n = v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return unit === "%" ? `${n} %` : n;
}

export const PAI_TABLE_TITLE: Record<1 | 2 | 3, string> = {
  1: "Table 1 — Indicators applicable to investments in investee companies",
  2: "Table 2 — Additional climate and other environment-related indicators",
  3: "Table 3 — Additional social and employee, human rights, anti-corruption and anti-bribery indicators",
};
