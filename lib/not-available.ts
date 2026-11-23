// „Not available / not applicable" als ausdrückliche Antwort.
//
// Entscheidung 2026-10-07: Jede Frage braucht eine Antwort. „Not
// available" gibt es nur dort, wo eine Firma es ehrlich nicht wissen kann, und
// dann immer mit Begründung (Pflicht). Gespeichert als
// value_json = { not_available: true }, die Begründung im note.
//
// Folgefragen, die durch „No" bei der Elternfrage entfallen, bekommen beim
// Einreichen automatisch { not_available: true, reason: "conditional" }.

export type NotAvailableValue = { not_available: true; reason?: "conditional" };

export function isNotAvailable(v: { value_json?: unknown } | null | undefined): boolean {
  const j = v?.value_json;
  return Boolean(j && typeof j === "object" && (j as { not_available?: unknown }).not_available === true);
}

/**
 * „Not available" gibt es NUR bei diesen Fragen (metrics.key) — Positivliste,
 * Abschnitt für Abschnitt im Team festgelegt. Alles andere muss beantwortet
 * werden. Durchgesehen: GENERAL, REGULATORY REQUIREMENTS, ENVIRONMENTAL › GHG, Climate change
 * strategy, Energy, Water and waste, Biodiversity;
 * SOCIAL › DE&I, Pay equality; GOVERNANCE (kein N/A); SFDR PAI 1 (2026-10-07).
 */
const NA_ALLOWED = new Set([
  "ie2025_pc_0_1_2_1", // Identification system — nur wenn keines der fünf Systeme passt (Nicht-EU ohne LEI/D-U-N-S)
  "ie2025_pc_0_1_5", // Other EU country of substantial operations (1) — viele haben keins
  "ie2025_pc_0_1_5_1", // … (2)
  "ie2025_pc_1_1_1_1", // EU Taxonomy: % Turnover aligned
  "ie2025_pc_1_1_1_2", // % CAPEX aligned
  "ie2025_pc_1_1_1_3", // % OPEX aligned
  "ie2025_pc_1_2_1_1", // Paris Aligned Benchmarks: % of turnover …
  "ie2025_pc_1_2_2_1",
  "ie2025_pc_1_2_3_1",
  "ie2025_pc_1_2_4_1",
  "ie2025_pc_1_2_5_1",
  // ENVIRONMENTAL (2026-10-07)
  "ie2025_pc_2_2_5_18", // Emissionen der primären Scope-3-Kategorie — Vorlage: „If available"
  "ie2025_pc_2_2_5_19", // Sekundäre Scope-3-Quelle — wenn es nur eine relevante gibt
  "ie2025_pc_2_2_5_20", // Emissionen der sekundären Scope-3-Kategorie
  "ie2025_pc_2_4_1", // Energieverbrauch gesamt — Coworking/Untermiete ohne eigenen Zähler
  "ie2025_pc_2_4_2", // davon erneuerbar
  "ie2025_pc_2_3_4_1", // Climate change strategy: „Please elaborate" — Freitext, N/A ohne Begründung
  "ie2025_pc_2_5_1", // Emissions to water — wird oft nicht erfasst (Hinweis: keine → 0)
  "ie2025_pc_2_5_2", // Hazardous and radioactive waste — nicht getrennt erfasst (Hinweis: keine → 0)
  // SOCIAL (2026-10-07)
  "ie2025_pc_3_2_1", // Unadjusted gender pay gap — kleine Teams / Datenschutz
  // SFDR PAI (2026-10-07)
  "ie2025_pc_pai_1_3", // Scope 2 market-based — laut Vorlage optional (nur wenn nicht aus 2.2.4 übernommen)
  // GP Environmental (2026-10-08)
  "ie2025_gp_1_1_6_2", // Anteil financed emissions an Scope 3 — viele GPs rechnen PCAF noch nicht (später aus der App berechnet, TODO 36)
  "ie2025_gp_1_1_9", // Emission reduction target — „kein Ziel“ statt einer irreführenden 0
]);

/** N/A ohne Pflicht-Begründung — bei reinen Erläuterungsfeldern wäre sie doppelt. */
const NA_WITHOUT_REASON = new Set(["ie2025_pc_2_3_4_1"]);

export function notAvailableNeedsReason(metricKey: string): boolean {
  return !NA_WITHOUT_REASON.has(metricKey);
}

export function notAvailableAllowed(metricKey: string, hasFormula: boolean): boolean {
  return !hasFormula && NA_ALLOWED.has(metricKey);
}
