// Regeln für die Übernahme aus der Vorperiode (Smart Mapping, SPEC §2.2).
// Die Vorschläge legt lib/db/requests.ts → seedSuggestionsFromPreviousPeriod an;
// ob ein Vorschlag das Eingabefeld VORBELEGT oder nur als Hinweis daneben steht,
// entscheidet prefillsInput() in der KPI-Eingabe und den Aufgaben.

import type { ValueType } from "./db/types";

/**
 * Fragen, deren Vorschlag aus einer ANDEREN Metrik der Vorperiode kommt:
 * „FTE am Ende des Vorjahres" (0.1.8) ist der Vorjahreswert von „FTE am Ende
 * des Berichtsjahres" (0.1.7). metrics.key → metrics.key.
 */
/**
 * Mit dem Namen der Einheit (Stammdaten) vorbelegt, solange nichts gespeichert
 * ist — änderbar: GP name.
 */
export const PREFILL_UNIT_NAME = new Set(["ie2025_gp_0_0_1_1", "ie2025_fund_0_1_1"]); // GP name, Fund name

export const PREVIOUS_PERIOD_SOURCE: Record<string, string> = {
  ie2025_pc_0_1_8: "ie2025_pc_0_1_7",
};

/**
 * Ja/Nein-Fragen, bei denen nur ein „Ja" übernommen wird: eine Richtlinie, die
 * es gab, gibt es meist weiter; ein „Nein" soll jedes Jahr neu beantwortet
 * werden. Präfixe von metrics.key (Invest Europe „Sustainability-related policies").
 */
export const CARRY_ONLY_YES_PREFIXES = ["ie2025_pc_0_2_1_", "ie2025_gp_0_1_3_", "ie2026_gp_0_2_1_"];

const pc = (...refs: string[]) => refs.map((r) => `ie2025_pc_${r}`);
const range = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);

/**
 * Dasselbe für einzelne Fragen (exakte metrics.key, kein Präfix: 6.1 ≠ 6.1.1),
 * Entscheidung 2026-10-07. Bei Auswahlfragen zählt jede „Yes…"-Antwort
 * („Yes (ISO 14001 certified)"), „No…" wird nicht übernommen.
 * - Zustände, die meist bleiben: Verantwortlichkeit, Cyber-Maßnahmen, Circular
 *   economy, UNGC-Monitoring, EMS, Klimastrategie, Mitarbeiterbefragung,
 *   Whistleblower, Menschenrechts-Due-Diligence.
 * - Ausschluss-/Exposure-Fragen: Fossil fuel, Biodiversität, kontroverse
 *   Waffen, Paris-Ausschlüsse — ein „No" wird jedes Jahr bewusst neu bestätigt.
 *   Ausnahme Hochrisiko-Sektoren (PAI 6.1–6.9): übernehmen Yes UND No
 *   — 9 Sektorfragen, die sich selten ändern.
 */
export const CARRY_ONLY_YES_KEYS = new Set([
  ...pc(...range("0_2_3_", 1, 7)), // Responsibility for implementation (ohne 0.2.3.8 „No responsibility assigned")
  ...pc(...range("4_2_2_", 1, 4)), // Cyber-Maßnahmen (ohne 4.2.2.5 „no programme")
  ...pc("2_5_3", "pai_11_1"),
  ...pc("2_1_1", "2_3_1", "2_3_2", "2_3_3", "2_3_5", "3_4_1", "3_4_3", "3_7_1"),
  ...pc("pai_4_1", "2_6_1", "pai_14_1", ...range("1_2_", 1, 5)), // 2.6.1 = PAI 7.1
  // Fondsebene: Legal and policy, ESG-related improvement measures
  ...range("ie2025_fund_0_2_", 1, 5),
  ...range("ie2025_fund_0_3_", 1, 6),
]);

/**
 * Nie übernehmen: betrifft nur das Berichtsjahr (Vorfälle, Verstöße, deren
 * Erläuterungen, Jahresbewertungen) oder hängt an sich ändernder Regulierung
 * (CSRD-Pflicht, Omnibus). Dazu die „negativen" Ankreuzfelder.
 */
export const NEVER_CARRY_KEYS = new Set(
  pc(
    "pai_10_1", "pai_10_1_1", // Verstöße UNGC/OECD
    "0_3_1_2", "3_6_1_1", "4_2_1_1", "2_3_4_1", // Erläuterungen zu Vorfällen, Unfällen, Datenlecks, Emissionspfad
    "2_3_4", "1_1_1", "1_3_1", // Emissionspfad im Jahr, Taxonomie-Prüfung, CSRD-Pflicht
    "0_2_3_8", "4_2_2_5", // „No responsibility assigned", „no cyber programme"
  ).concat(["ie2025_fund_0_2_5_1"]), // Fonds: Erläuterung zu „UN Global Compact nicht eingehalten"
);

/** Darf der Vorjahreswert als Vorschlag übernommen werden? (Zahlen: nur als Hinweis, siehe prefillsInput) */
export function carriesForward(
  metricKey: string,
  previous: { value_bool?: boolean | null; value_json?: unknown },
): boolean {
  if (NEVER_CARRY_KEYS.has(metricKey)) return false;
  const onlyYes = CARRY_ONLY_YES_KEYS.has(metricKey) || CARRY_ONLY_YES_PREFIXES.some((p) => metricKey.startsWith(p));
  if (!onlyYes) return true;
  return previous.value_bool === true || (typeof previous.value_json === "string" && /^yes\b/i.test(previous.value_json));
}

/**
 * Belegt der Vorschlag das Eingabefeld vor? Zahlen nicht — FTE, Umsatz,
 * Emissionen ändern sich jedes Jahr, ein vorbelegter Vorjahreswert wird sonst
 * einfach abgeschickt (Entscheidung 2026-10-07). Sie zeigen den
 * Vorjahreswert nur als Hinweis. Ausnahme: Fragen, die selbst nach dem Vorjahr
 * fragen (PREVIOUS_PERIOD_SOURCE) — dort ist der Vorschlag die richtige Antwort.
 */
/**
 * Zahlen, die trotzdem aus dem Vorjahr vorbelegt werden: SFDR-Zielparameter
 * (Reduktionsambition, financed emissions im Basisjahr, Basis- und Zieljahr) —
 * laut Vorlage nur im ersten Jahr oder bei Änderungen auszufüllen.
 */
export const PREFILL_NUMBERS = new Set(
  [2, 3].flatMap((b) => [2, 3, 4, 5].map((n) => `ie2025_fund_1_${b}_6_${n}`)),
);

export function prefillsInput(metricKey: string, valueType: ValueType): boolean {
  if (metricKey in PREVIOUS_PERIOD_SOURCE || PREFILL_NUMBERS.has(metricKey)) return true;
  return valueType !== "number";
}
