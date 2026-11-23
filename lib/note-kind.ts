// Welches Anmerkungsfeld neben einer Antwort steht.
//
// Vorher stand überall „Anmerkung zur Methodik" — auch neben dem Firmennamen,
// wo es nichts zu erläutern gibt. Entscheidung 2026-10-07:
//
//   - Freitext-Antworten:           kein Feld (die Antwort ist selbst Text)
//   - Stammdaten (Company/Fund/GP
//     fundamentals), außer Zahlen:  kein Feld (Name, Kennung, Land, Währung …)
//   - Zahlen:                       „Quelle oder Berechnungsmethode" — bei FTE,
//                                   Umsatz, Emissionen ist genau das die Frage
//   - Ja/Nein, Auswahl, Datum:      „Kommentar"
//   - Ausnahmen ohne Feld:          FTE-Zahlen (NO_NOTE) — eine Kopfzahl braucht
//                                   keine Quellenangabe

import type { ValueType } from "./db/types";
import type { Locale } from "./i18n";

export type NoteKind = "none" | "source" | "comment";

const MASTER_DATA_SECTIONS = ["Company fundamentals", "Fund fundamentals", "GP fundamentals"];

/** Einzelne Metriken ohne Anmerkungsfeld (metrics.key). */
const NO_NOTE = new Set([
  "ie2025_pc_0_1_7", "ie2025_pc_0_1_8", // FTE
  "ie2025_pc_3_1_1", "ie2025_pc_3_1_2", "ie2025_pc_3_1_3", // DE&I: FTE nach Geschlecht
  "ie2025_pc_3_1_6", "ie2025_pc_3_1_7", "ie2025_pc_3_1_8", "ie2025_pc_3_1_9", // C-Suite nach Geschlecht
  "ie2025_pc_3_6_1", // Arbeitsunfälle — erläutert wird in 3.6.1.1 darunter
  "ie2025_pc_4_1_2", "ie2025_pc_4_1_3", "ie2025_pc_4_1_4", "ie2025_pc_4_1_5", // Board nach Geschlecht
  "ie2025_pc_4_2_1", // Datenlecks — erläutert wird in 4.2.1.1 darunter
  // GP DE&I: FTE und Partner nach Geschlecht (Totals berechnet)
  "ie2025_gp_2_1_2", "ie2025_gp_2_1_3", "ie2025_gp_2_1_4", "ie2025_gp_2_1_5",
  "ie2025_gp_2_1_7", "ie2025_gp_2_1_8", "ie2025_gp_2_1_9", "ie2025_gp_2_1_10",
  // Fondsebene DE&I: Partner nach Geschlecht (Total berechnet)
  "ie2025_fund_2_1_2", "ie2025_fund_2_1_3", "ie2025_fund_2_1_4", "ie2025_fund_2_1_5",
  // GP External engagement: Abhaklisten unter 0.1.1 (Standards) und 0.1.2 (Initiativen) —
  // kommentiert wird an der Oberfrage.
  "ie2025_gp_0_1_1_1", "ie2025_gp_0_1_1_2", "ie2025_gp_0_1_1_3", "ie2025_gp_0_1_1_6", "ie2025_gp_0_1_1_7", "ie2025_gp_0_1_1_8", "ie2025_gp_0_1_1_10", "ie2025_gp_0_1_1_11", "ie2025_gp_0_1_1_12",
  "ie2025_gp_0_1_2_1", "ie2025_gp_0_1_2_3", "ie2025_gp_0_1_2_4", "ie2025_gp_0_1_2_6", "ie2025_gp_0_1_2_8", "ie2025_gp_0_1_2_9",
  // … dieselben Abhaklisten, neu in der 2026er Vorlage
  "ie2026_gp_0_1_1_5", "ie2026_gp_0_1_1_13", "ie2026_gp_0_1_2_10", "ie2026_gp_0_1_2_11", "ie2026_gp_0_1_2_12",
]);

/** Zahlen, bei denen ein freier Kommentar statt „Quelle/Berechnungsmethode" passt. */
const COMMENT_NOTE = new Set([
  "ie2025_pc_3_1_11", "ie2025_pc_3_1_12", "ie2025_pc_3_1_13", "ie2025_pc_3_1_14", // Gründer noch angestellt
  "ie2025_pc_3_3_1", "ie2025_pc_3_3_2", "ie2025_pc_3_3_3", "ie2025_pc_3_3_4", "ie2025_pc_3_3_5", "ie2025_pc_3_3_6", // Employment
  "ie2026_pc_3_3_10", "ie2026_pc_3_3_11", // Employment 2026: Total Leavers / Total New Hires statt EU-Aufteilung
  "ie2025_pc_3_6_2", // Todesfälle — ab > 0 Pflicht (NOTE_REQUIRED_IF_POSITIVE)
  "ie2025_pc_4_1_6", "ie2025_pc_4_1_7", // Board: unterrepräsentierte Gruppen, unabhängige Mitglieder
  "ie2025_gp_3_1_1", // GP Datenpannen — ab > 0 Pflicht (NOTE_REQUIRED_IF_POSITIVE)
]);

/** `section` = Abschnittspfad der Frage, als Array oder als „A › B"-Text (metrics.description). */
export function noteKind(
  valueType: ValueType,
  section: string[] | string | null,
  metricKey?: string,
): NoteKind {
  if (valueType === "text" || (metricKey && NO_NOTE.has(metricKey))) return "none";
  const path = Array.isArray(section) ? section.join(" › ") : (section ?? "");
  const masterData = MASTER_DATA_SECTIONS.some((s) => path.includes(s));
  if (valueType === "number") return metricKey && COMMENT_NOTE.has(metricKey) ? "comment" : "source";
  return masterData ? "none" : "comment";
}

const LABELS: Record<Locale, Record<Exclude<NoteKind, "none">, string>> = {
  de: { source: "Quelle oder Berechnungsmethode (optional)", comment: "Kommentar (optional)" },
  en: { source: "Source or calculation method (optional)", comment: "Comment (optional)" },
};

export function notePlaceholder(kind: NoteKind, locale: Locale): string | null {
  return kind === "none" ? null : LABELS[locale][kind];
}
