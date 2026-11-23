// Plausibilitätsprüfungen über mehrere Fragen (Entscheidung 2026-10-07):
// nur Warnung, gespeichert wird trotzdem. Live im Fragebogen (SumChecks).

/** Teile dürfen zusammen nicht über dem Gesamtwert liegen. totalFactor rechnet den Gesamtwert in die Einheit der Teile um. */
export type SumCheck = {
  id: "sector-energy" | "sector-revenue" | "nonrenewable-sources" | "board-under-represented" | "board-independent";
  parts: string[];
  total: string;
  totalFactor: number;
};

const SECTORS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export const SUM_CHECKS: SumCheck[] = [
  // PAI 6: Energieverbrauch je Hochrisiko-Sektor (kWh) ≤ Gesamtverbrauch 2.4.1 (kWh)
  { id: "sector-energy", parts: SECTORS.map((n) => `ie2025_pc_pai_6_${n}_1`), total: "ie2025_pc_2_4_1", totalFactor: 1 },
  // PAI 6: Umsatz je Sektor ≤ Gesamtumsatz 0.1.9 (beide volle Beträge)
  { id: "sector-revenue", parts: SECTORS.map((n) => `ie2025_pc_pai_6_${n}_2`), total: "ie2025_pc_0_1_9", totalFactor: 1 },
  // SFDR T2.5: Aufschlüsselung nach Quelle ≤ nicht erneuerbarer Verbrauch (PAI 5.2, kWh)
  { id: "nonrenewable-sources", parts: [1, 2, 3, 4, 5, 6].map((n) => `sfdr2022_t2_5_${n}`), total: "ie2025_pc_pai_5_2", totalFactor: 1 },
  // Board: Teilmengen ≤ Board insgesamt (4.1.1) — TODO 10, 2026-10-09. Die Aufteilung nach
  // Geschlecht ist schon eine Rechnung (4.1.1 = Summe), FTE ebenso (männlich = Differenz).
  { id: "board-under-represented", parts: ["ie2025_pc_4_1_6"], total: "ie2025_pc_4_1_1", totalFactor: 1 },
  { id: "board-independent", parts: ["ie2025_pc_4_1_7"], total: "ie2025_pc_4_1_1", totalFactor: 1 },
];

/** Einzelwert- und Paarprüfungen (nur Warnung), ValueChecks im Fragebogen. */
export type ValueCheck =
  | { kind: "percent"; keys: string[] } // 0–100 %
  | { kind: "range"; keys: string[]; min: number; max: number } // eigene Bandbreite (z. B. Pay Gap −100…100 %)
  | { kind: "after"; earlier: string; later: string } // later > earlier (Zieljahr nach Basisjahr)
  | { kind: "notFuture"; key: string } // ≤ Berichtsjahr (Basisjahr)
  | { kind: "deviation"; prev: Record<string, number>; threshold: number }; // Abweichung zum Vorjahr > threshold (0.5 = 50 %)

// Prozentwerte prüft der Fragebogen allgemein (alle Fragen mit Einheit %, percentChecks unten).
const sfdr = (block: 2 | 3): ValueCheck[] => [
  { kind: "after", earlier: `ie2025_fund_1_${block}_6_4`, later: `ie2025_fund_1_${block}_6_5` },
  { kind: "notFuture", key: `ie2025_fund_1_${block}_6_4` },
];

/** Fondsebene SFDR Artikel 8 (1.2.x) und 9 (1.3.x) — 2026-10-08. */
export const VALUE_CHECKS: ValueCheck[] = [
  ...sfdr(2),
  ...sfdr(3),
];

/** %-Fragen mit anderer Bandbreite als 0–100: der Gender Pay Gap darf negativ sein. */
export const PERCENT_RANGES: Record<string, [number, number]> = {
  ie2025_pc_3_2_1: [-100, 100],
};

/**
 * Allgemeine Prozentprüfung (TODO 10, 2026-10-09): jede Frage mit Einheit %
 * liegt zwischen 0 und 100 — außer den Bandbreiten in PERCENT_RANGES.
 */
export function percentChecks(questions: { key: string; unit: string | null }[]): ValueCheck[] {
  const pct = questions.filter((q) => q.unit === "%");
  const plain = pct.filter((q) => !(q.key in PERCENT_RANGES)).map((q) => q.key);
  const ranged = pct.filter((q) => q.key in PERCENT_RANGES);
  return [
    ...(plain.length > 0 ? [{ kind: "percent", keys: plain } as ValueCheck] : []),
    ...ranged.map((q) => ({ kind: "range", keys: [q.key], min: PERCENT_RANGES[q.key][0], max: PERCENT_RANGES[q.key][1] }) as ValueCheck),
  ];
}

/** Ab dieser relativen Abweichung zum Vorjahr gibt es einen Hinweis (TODO 10: „> 50 %“). */
export const DEVIATION_THRESHOLD = 0.5;

export function checkKeys(c: ValueCheck): string[] {
  if (c.kind === "percent" || c.kind === "range") return c.keys;
  if (c.kind === "after") return [c.earlier, c.later];
  if (c.kind === "deviation") return Object.keys(c.prev);
  return [c.key];
}

/**
 * Große Beträge in vollen Einheiten: unter dem Feld live „= 2.5 m EUR" zum
 * Gegencheck der Nullen (Umsatz, Bilanzsumme, Turnover, Sektor-Umsätze).
 */
export const SHOW_IN_MILLIONS = new Set([
  ...["0_1_9", "0_1_9_1", "0_1_10", "0_1_10_1", "0_1_11", "0_1_11_1"].map((r) => `ie2025_pc_${r}`),
  ...SECTORS.map((n) => `ie2025_pc_pai_6_${n}_2`),
]);
