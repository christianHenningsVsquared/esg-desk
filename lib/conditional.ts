// Folgefragen, die an einer ZAHL hängen statt an Ja/Nein: Ist die Anzahl 0,
// gibt es nichts zu beschreiben (Entscheidung 2026-10-07). Die
// „If …"-Folgefragen mit Ja/Nein-Elternfrage erkennt lib/db/portal.ts selbst.
// Folgefrage (metrics.key) → Elternfrage (metrics.key).
export const ZERO_DISABLES: Record<string, string> = {
  ie2025_pc_0_3_1_2: "ie2025_pc_0_3_1_1", // Qualitative information on material ESG incidents ← Anzahl
  ie2025_pc_3_6_1_1: "ie2025_pc_3_6_1", //   Please elaborate on major injuries ← Anzahl Arbeitsunfälle
  ie2025_pc_3_6_3: "ie2025_pc_3_6_1", //     Days lost due to injury ← Anzahl Arbeitsunfälle
  ie2025_pc_4_2_1_1: "ie2025_pc_4_2_1", //   Qualitative information on data breaches ← Anzahl
  ie2025_gp_0_2_2: "ie2025_gp_0_2_1", //     GP: Qualitative information on incidents ← Anzahl
};

// Folgefragen, die an einer AUSWAHL hängen: Bei bestimmten Antworten der
// Elternfrage entfallen sie. GHG-Block (Entscheidung 2026-10-07): Was
// bei „Calculation of GHG emissions" gewählt ist, bestimmt, welche Scopes es
// überhaupt geben kann.
// Folgefrage (metrics.key) → { Elternfrage, Antworten, bei denen sie entfällt }.
const GHG_NO = ["No"];
const GHG_UP_TO_1 = ["No", "Yes - GHG Protocol Scope 1"];
const GHG_UP_TO_2 = ["No", "Yes - GHG Protocol Scope 1", "Yes - GHG Protocol Scope 1&2"];

function ghgRules(parent: string, keys: { total: string[]; scope1: string[]; scope2: string[]; scope3: string[] }) {
  const out: Record<string, { parent: string; disabledWhen: string[] }> = {};
  for (const k of [...keys.total, ...keys.scope1]) out[k] = { parent, disabledWhen: GHG_NO };
  for (const k of keys.scope2) out[k] = { parent, disabledWhen: GHG_UP_TO_1 };
  for (const k of keys.scope3) out[k] = { parent, disabledWhen: GHG_UP_TO_2 };
  return out;
}

export const CHOICE_DISABLES: Record<string, { parent: string; disabledWhen: string[] }> = {
  // Portfoliounternehmen: 2.2.1 → 2.2.2 … 2.2.5.20
  // SFDR PAI 1 hängt mit dran: Scope 2 (1.2/1.3) entfällt wie 2.2.4, die
  // Gesamtsummen (1.5/1.6) nur bei „No" (sonst Summe des Vorhandenen).
  ...ghgRules("ie2025_pc_2_2_1", {
    total: ["ie2025_pc_2_2_2", "ie2025_pc_pai_1_5", "ie2025_pc_pai_1_6"],
    scope1: ["ie2025_pc_2_2_3", "ie2025_pc_2_2_3_1"],
    scope2: ["ie2025_pc_2_2_4", "ie2025_pc_2_2_4_1", "ie2025_pc_pai_1_2", "ie2025_pc_pai_1_3"],
    scope3: ["ie2025_pc_2_2_5", "ie2025_pc_2_2_5_1", "ie2025_pc_2_2_5_17", "ie2025_pc_2_2_5_18", "ie2025_pc_2_2_5_19", "ie2025_pc_2_2_5_20"],
  }),
  // Cyber (4.2.2.x): „Wir haben kein Programm" = Ja → keine Maßnahmen abfragen.
  // Booleans kommen als „ja"/„nein" (Wert des Auswahlfelds). 4.2.2.3 ist seit der
  // 2026er Vorlage eine Auswahl Yes/No/N/A (eigene Metrik ie2026_…).
  ...Object.fromEntries(
    ["ie2025_pc_4_2_2_1", "ie2025_pc_4_2_2_2", "ie2025_pc_4_2_2_3", "ie2026_pc_4_2_2_3", "ie2025_pc_4_2_2_4"].map((k) => [
      k,
      { parent: "ie2025_pc_4_2_2_5", disabledWhen: ["ja"] },
    ]),
  ),
  // GP External engagement: „No" bei 0.1.1 (Standards) bzw. 0.1.2
  // (Initiativen) → die Abhakliste darunter entfällt („Other → please specify" über die Kette).
  // Neu in der 2026er Vorlage: GHG Protocol, PMDR (0.1.1.5/.13), EDCI, Level 20, VCA (0.1.2.10–12).
  ...Object.fromEntries(
    ["ie2025_gp_0_1_1_1", "ie2025_gp_0_1_1_2", "ie2025_gp_0_1_1_3", "ie2026_gp_0_1_1_5", "ie2025_gp_0_1_1_6", "ie2025_gp_0_1_1_7", "ie2025_gp_0_1_1_8", "ie2025_gp_0_1_1_10", "ie2025_gp_0_1_1_11", "ie2025_gp_0_1_1_12", "ie2026_gp_0_1_1_13"].map((k) => [
      k,
      { parent: "ie2025_gp_0_1_1", disabledWhen: ["nein"] },
    ]),
  ),
  ...Object.fromEntries(
    ["ie2025_gp_0_1_2_1", "ie2025_gp_0_1_2_3", "ie2025_gp_0_1_2_4", "ie2025_gp_0_1_2_6", "ie2025_gp_0_1_2_8", "ie2025_gp_0_1_2_9", "ie2026_gp_0_1_2_10", "ie2026_gp_0_1_2_11", "ie2026_gp_0_1_2_12"].map((k) => [
      k,
      { parent: "ie2025_gp_0_1_2", disabledWhen: ["nein"] },
    ]),
  ),
  // Fondsebene SFDR: der Artikel-8-Block (1.2.x) gilt nur bei „Article 8“,
  // der Artikel-9-Block (1.3.x) nur bei „Article 9“ in 1.1.1. Regel nur an den Oberfragen —
  // die „If yes …“-Folgefragen folgen über die Kette.
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((n) => [
      `ie2025_fund_1_2_${n}`,
      { parent: "ie2025_fund_1_1_1", disabledWhen: ["Article 6", "Article 9", "Not in scope of SFDR"] },
    ]),
  ),
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7].map((n) => [
      `ie2025_fund_1_3_${n}`,
      { parent: "ie2025_fund_1_1_1", disabledWhen: ["Article 6", "Article 8", "Not in scope of SFDR"] },
    ]),
  ),
  // GP: 1.1.2 → 1.1.3 … 1.1.6.2
  ...ghgRules("ie2025_gp_1_1_2", {
    total: ["ie2025_gp_1_1_3"],
    scope1: ["ie2025_gp_1_1_4", "ie2025_gp_1_1_4_1"],
    scope2: ["ie2025_gp_1_1_5", "ie2025_gp_1_1_5_1"],
    scope3: ["ie2025_gp_1_1_6", "ie2025_gp_1_1_6_1", "ie2025_gp_1_1_6_2"],
  }),
};

/**
 * Abschnitte, die ganz an einer dieser Elternfragen hängen, verschwinden, wenn sie
 * nicht zutreffen — statt grau stehen zu bleiben: SFDR
 * Artikel-8/9-Blöcke je nach Einstufung in 1.1.1.
 */
export const HIDE_SECTION_WHEN_OFF = new Set(["ie2025_fund_1_1_1"]);

/**
 * Ja/Nein-Fragen, deren Abhakliste darunter als ein Dropdown mit Mehrfachauswahl
 * erscheint (components/ui/check-dropdown.tsx). Unterfragen = die Ja/Nein-Fragen,
 * die per CHOICE_DISABLES an ihr hängen; gespeichert wird weiter je Unterfrage.
 */
export const CHECK_GROUPS = new Set(["ie2025_gp_0_1_1", "ie2025_gp_0_1_2"]);

/**
 * Abhaklisten ohne Oberfrage: lose Ja/Nein-Fragen mit gemeinsamem Schlüssel-Präfix
 * als ein Dropdown mit Mehrfachauswahl. Code und Frage stehen
 * nur in der Oberfläche; gespeichert wird je Frage, Kommentare bleiben je Frage.
 */
export const CHECK_LISTS: { prefixes: string[]; code: string; label: string }[] = [
  // 2026 heißt der Block 0.2.1 (Policies unter „Legal and policy"), die Fragen führen die
  // 2025er-Metriken weiter; neu ist nur Responsible AI (ie2026_gp_0_2_1_9). Angezeigt wird
  // der Code der Fassung im Fragebogen (CheckListRow), „code" ist nur der Rückfall.
  { prefixes: ["ie2025_gp_0_1_3_", "ie2026_gp_0_2_1_"], code: "0.1.3", label: "What kind of policies do you have?" },
];

/** „If Other - Please specify": steht in der rechten Spalte neben seiner Elternfrage. */
export const isOtherSpecify = (name: string) => /^\s*if\s+other\b/i.test(name);

/** Antwort einer Auswahl- oder Ja/Nein-Frage so, wie CHOICE_DISABLES sie vergleicht. */
export function choiceOf(v: { value_json?: unknown; value_bool?: boolean | null } | null | undefined): string | null {
  if (!v) return null;
  if (typeof v.value_json === "string") return v.value_json;
  return v.value_bool === true ? "ja" : v.value_bool === false ? "nein" : null;
}

/** Entfällt diese Frage wegen der gespeicherten Antwort ihrer Auswahl-Elternfrage? */
export function choiceDisabled(key: string, parentChoice: string | null): boolean {
  const rule = CHOICE_DISABLES[key];
  return Boolean(rule && parentChoice !== null && rule.disabledWhen.includes(parentChoice));
}

// Fragen, bei denen die Anmerkung rechts Pflicht wird (Erklärung): Zahlen ab
// einem Wert > 0, Ja/Nein bei „Yes". Health & Safety: Todesfälle (the team
// 2026-10-07); GP: Major open litigations, Data breaches (2026-10-08).
export const NOTE_REQUIRED_IF_POSITIVE = new Set(["ie2025_pc_3_6_2", "ie2025_gp_0_2_3", "ie2025_gp_3_1_1"]);
