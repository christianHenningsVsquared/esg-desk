// Fondsrechnung: SFDR-PAIs und financed emissions aus den Firmendaten (TODO 36,
// abgestimmt im Team 2026-10-08/09).
//
// Regeln:
// - Zurechnung mit den genauen Werten aus Portfolio & Scope: Anteil des Fonds an
//   einer Firma = Fair Value ÷ Unternehmenswert (EVIC) zum jeweiligen Stichtag
//   (holding_valuations) — nicht die Beteiligungsquote.
// - Firmendaten: nur vom eigenen Mandanten freigegebene Versionen (value_reviews),
//   Jahreswerte der Berichtsperiode.
// - Mittelwert über die Quartalsenden der Periode (RTS Art. 6 Abs. 3): je Stichtag
//   die Beteiligungswerte dieses Datums × Jahreswert der Firma; liegen nur
//   Jahresendwerte vor, gilt nur das Jahresende (Hinweis in der Erklärung).
// - Beträge in Fremdwährung (0.1.12) zum EZB-Referenzkurs des Periodenendes in EUR.
//
// Gelesen wird mit dem Client des Nutzers (RLS): ein VC rechnet nur mit seinen
// Fonds, Bewertungen und den eigenen Freigaben.

import "server-only";

import { esgDb } from "@lib/db/client";
import { listHoldings, listValuations } from "@lib/db/holdings";
import { getPeriod } from "@lib/db/periods";
import { applyCorrection, CORRECTION_COLUMNS, tenantValuesFor, type Correction } from "@lib/db/values";
import { eurRates, toEur, type FxRate } from "@lib/fx";
import { pushDatesFor } from "@lib/push-dates";
import { PAI_ADDITIONAL_NAMES, SFDR_PAI_TABLE2, SFDR_PAI_TABLE3, paiIndicatorList, paiIndicatorOf } from "@lib/templates/sfdr-pai-additional";

// ─── Firmendaten ─────────────────────────────────────────────────────────

type Version = {
  metric_id: string;
  org_unit_id: string;
  version_no: number;
  value_number: number | null;
  value_text: string | null;
  value_bool: boolean | null;
  value_json: unknown;
};

/** Antworten einer Firma (freigegebene Versionen), nach Metrik-Schlüssel. */
class Company {
  constructor(
    readonly id: string,
    readonly name: string,
    private readonly byKey: Map<string, Version>,
    private readonly rates: Map<string, FxRate>,
  ) {}

  has(): boolean {
    return this.byKey.size > 0;
  }

  /** Zahl; null bei fehlender Antwort oder „nicht verfügbar“. */
  num(key: string): number | null {
    const v = this.byKey.get(key);
    if (!v || v.value_number === null) return null;
    const n = Number(v.value_number);
    return Number.isFinite(n) ? n : null;
  }

  /** Text einer Auswahl (z. B. „No“, „C.20.13“). */
  choice(key: string): string | null {
    const v = this.byKey.get(key);
    if (!v) return null;
    if (typeof v.value_json === "string") return v.value_json;
    return v.value_text ?? null;
  }

  /** Ja/Nein: Boolean oder Auswahl, die mit „Yes“/„No“ beginnt. */
  yes(key: string): boolean | null {
    const v = this.byKey.get(key);
    if (!v) return null;
    if (v.value_bool !== null) return v.value_bool;
    const t = this.choice(key);
    if (typeof t !== "string") return null;
    if (/^\s*(yes|ja)\b/i.test(t)) return true;
    if (/^\s*(no|nein)\b/i.test(t)) return false;
    return null;
  }

  /** Betrag in EUR (Firmenwährung 0.1.12, EZB-Kurs am Periodenende). */
  eur(key: string): number | null {
    const n = this.num(key);
    if (n === null) return null;
    return toEur(n, this.choice("ie2025_pc_0_1_12") ?? "EUR", this.rates);
  }

  /** Gesamtemissionen Scope 1–3: market-based, sonst location-based (PAI 1.6 / 1.5), sonst Summe. */
  totalGhg(): number | null {
    const mb = this.num("ie2025_pc_pai_1_6");
    if (mb !== null) return mb;
    const lb = this.num("ie2025_pc_pai_1_5");
    if (lb !== null) return lb;
    const s1 = this.num("ie2025_pc_2_2_3");
    const s2 = this.num("ie2025_pc_pai_1_3") ?? this.num("ie2025_pc_pai_1_2");
    const s3 = this.num("ie2025_pc_2_2_5");
    return s1 !== null && s2 !== null && s3 !== null ? s1 + s2 + s3 : null;
  }

  /** Umsatz in Mio. EUR (0.1.11 Turnover). */
  revenueEurM(): number | null {
    const r = this.eur("ie2025_pc_0_1_11");
    return r !== null && r > 0 ? r / 1e6 : null;
  }
}

// ─── Indikatoren ─────────────────────────────────────────────────────────

/**
 * Rechenarten (RTS Annex I, Formeln der Tabelle 1):
 * - financed: Σ (FV/EVIC × x)                                   (PAI 1)
 * - perMio:   Σ (FV/EVIC × x) ÷ Wert aller Investitionen in Mio. € (PAI 2, 8, 9 …)
 * - intensity: Σ (FV/Wert aller Inv. × x ÷ Umsatz in Mio. €)     (PAI 3)
 * - share:    Σ FV der Firmen mit nachteiliger Antwort ÷ Wert aller Inv. × 100
 * - avg:      Σ FV × x ÷ Σ FV der Firmen mit Daten (gewichteter Durchschnitt)
 */
type Kind = "financed" | "perMio" | "intensity" | "share" | "avg";
type Def = {
  id: string;
  table: 1 | 2 | 3;
  theme: string;
  indicator: string;
  metric: string;
  unit: string;
  kind: Kind;
  /** Wert der Firma; bei „share“: true = nachteilig, false = nicht nachteilig, null = keine Angabe. */
  get: (c: Company) => number | boolean | null;
  /** Nur für die Auswahl aus Tabelle 2/3: Indikator-Kennung (z. B. „T2.4“). */
  pick?: string;
  note?: string;
};

const notYes = (c: Company, key: string) => {
  const y = c.yes(key);
  return y === null ? null : !y;
};
const ratio = (a: number | null, b: number | null, factor = 100) => (a !== null && b !== null && b > 0 ? (a / b) * factor : null);

const T1_CLIMATE = "Climate and other environment-related indicators";
const T1_SOCIAL = "Indicators for social and employee, respect for human rights, anti-corruption and anti-bribery matters";
const SECTORS: [string, string, number][] = [
  ["A", "Agriculture, forestry and fishing", 1],
  ["B", "Mining and quarrying", 2],
  ["C", "Manufacturing", 3],
  ["D", "Electricity, gas, steam and air conditioning supply", 4],
  ["E", "Water supply, sewerage, waste management and remediation", 5],
  ["F", "Construction", 6],
  ["G", "Wholesale and retail trade, repair of motor vehicles", 7],
  ["H", "Transportation and storage", 8],
  ["L", "Real estate activities", 9],
];

const TABLE1: Def[] = [
  { id: "PAI 1.1", table: 1, theme: T1_CLIMATE, indicator: "1. GHG emissions", metric: "Scope 1 GHG emissions", unit: "tCO2e", kind: "financed", get: (c) => c.num("ie2025_pc_2_2_3") },
  { id: "PAI 1.2", table: 1, theme: T1_CLIMATE, indicator: "1. GHG emissions", metric: "Scope 2 GHG emissions (location-based)", unit: "tCO2e", kind: "financed", get: (c) => c.num("ie2025_pc_pai_1_2") },
  { id: "PAI 1.3", table: 1, theme: T1_CLIMATE, indicator: "1. GHG emissions", metric: "Scope 2 GHG emissions (market-based)", unit: "tCO2e", kind: "financed", get: (c) => c.num("ie2025_pc_pai_1_3") },
  { id: "PAI 1.4", table: 1, theme: T1_CLIMATE, indicator: "1. GHG emissions", metric: "Scope 3 GHG emissions", unit: "tCO2e", kind: "financed", get: (c) => c.num("ie2025_pc_2_2_5") },
  { id: "PAI 1.5", table: 1, theme: T1_CLIMATE, indicator: "1. GHG emissions", metric: "Total GHG emissions", unit: "tCO2e", kind: "financed", get: (c) => c.totalGhg(), note: "Scope 2 market-based where reported, otherwise location-based." },
  { id: "PAI 2", table: 1, theme: T1_CLIMATE, indicator: "2. Carbon footprint", metric: "Carbon footprint (Scope 1–3)", unit: "tCO2e/M€ invested", kind: "perMio", get: (c) => c.totalGhg() },
  { id: "PAI 3", table: 1, theme: T1_CLIMATE, indicator: "3. GHG intensity of investee companies", metric: "GHG intensity (Scope 1–3)", unit: "tCO2e/M€ revenue", kind: "intensity", get: (c) => c.totalGhg() },
  { id: "PAI 4", table: 1, theme: T1_CLIMATE, indicator: "4. Exposure to companies active in the fossil fuel sector", metric: "Share of investments in companies active in the fossil fuel sector", unit: "%", kind: "share", get: (c) => c.yes("ie2025_pc_pai_4_1") },
  {
    id: "PAI 5", table: 1, theme: T1_CLIMATE, indicator: "5. Share of non-renewable energy consumption and production",
    metric: "Share of non-renewable energy consumption and production", unit: "%", kind: "avg",
    get: (c) => {
      const cons = c.num("ie2025_pc_2_4_1");
      const nonCons = c.num("ie2025_pc_pai_5_2");
      if (cons === null || nonCons === null) return null;
      const prod = c.num("ie2025_pc_pai_5_4") ?? 0;
      const nonProd = c.num("ie2025_pc_pai_5_5") ?? 0;
      return ratio(nonCons + nonProd, cons + prod);
    },
  },
  ...SECTORS.map(([code, name, n]): Def => ({
    id: `PAI 6.${code}`, table: 1, theme: T1_CLIMATE, indicator: "6. Energy consumption intensity per high impact climate sector",
    metric: `NACE ${code} – ${name}`, unit: "GWh/M€ revenue", kind: "avg",
    get: (c) => {
      if (c.yes(`ie2025_pc_pai_6_${n}`) !== true) return null;
      const kwh = c.num(`ie2025_pc_pai_6_${n}_1`);
      const rev = c.eur(`ie2025_pc_pai_6_${n}_2`);
      return kwh !== null && rev !== null && rev > 0 ? kwh / 1e6 / (rev / 1e6) : null;
    },
  })),
  { id: "PAI 7", table: 1, theme: T1_CLIMATE, indicator: "7. Activities negatively affecting biodiversity-sensitive areas", metric: "Share of investments with sites/operations in or near biodiversity-sensitive areas negatively affecting them", unit: "%", kind: "share", get: (c) => c.yes("ie2025_pc_2_6_1") },
  { id: "PAI 8", table: 1, theme: T1_CLIMATE, indicator: "8. Emissions to water", metric: "Tonnes of emissions to water", unit: "t/M€ invested", kind: "perMio", get: (c) => c.num("ie2025_pc_2_5_1") },
  { id: "PAI 9", table: 1, theme: T1_CLIMATE, indicator: "9. Hazardous waste and radioactive waste ratio", metric: "Tonnes of hazardous and radioactive waste", unit: "t/M€ invested", kind: "perMio", get: (c) => c.num("ie2025_pc_2_5_2") },
  { id: "PAI 10", table: 1, theme: T1_SOCIAL, indicator: "10. Violations of UN Global Compact principles and OECD Guidelines", metric: "Share of investments involved in violations", unit: "%", kind: "share", get: (c) => c.yes("ie2025_pc_pai_10_1") },
  { id: "PAI 11", table: 1, theme: T1_SOCIAL, indicator: "11. Lack of processes and compliance mechanisms to monitor compliance with UNGC principles and OECD Guidelines", metric: "Share of investments without policies to monitor compliance", unit: "%", kind: "share", get: (c) => notYes(c, "ie2025_pc_pai_11_1") },
  { id: "PAI 12", table: 1, theme: T1_SOCIAL, indicator: "12. Unadjusted gender pay gap", metric: "Average unadjusted gender pay gap", unit: "%", kind: "avg", get: (c) => c.num("ie2025_pc_3_2_1") },
  { id: "PAI 13", table: 1, theme: T1_SOCIAL, indicator: "13. Board gender diversity", metric: "Average share of female board members", unit: "%", kind: "avg", get: (c) => ratio(c.num("ie2025_pc_4_1_2"), c.num("ie2025_pc_4_1_1")) },
  { id: "PAI 14", table: 1, theme: T1_SOCIAL, indicator: "14. Exposure to controversial weapons", metric: "Share of investments involved in controversial weapons", unit: "%", kind: "share", get: (c) => c.yes("ie2025_pc_pai_14_1") },
];

const n2 = (id: string) => `${id.replace(/^T/, "")}. ${PAI_ADDITIONAL_NAMES[id] ?? id}`;
const T2_THEME = "Additional climate and other environment-related indicators";
const T3_THEME = "Additional indicators for social and employee, human rights, anti-corruption and anti-bribery matters";
const startsNo = (c: Company, key: string) => {
  const t = c.choice(key);
  return t === null ? null : /^\s*no\b/i.test(t);
};

const TABLE2: Def[] = [
  { id: "T2.1", pick: "T2.1", table: 2, theme: T2_THEME, indicator: n2("T2.1"), metric: "Tonnes of inorganic pollutants", unit: "t/M€ invested", kind: "perMio", get: (c) => c.num("sfdr2022_t2_1") },
  { id: "T2.2", pick: "T2.2", table: 2, theme: T2_THEME, indicator: n2("T2.2"), metric: "Tonnes of air pollutants", unit: "t/M€ invested", kind: "perMio", get: (c) => c.num("sfdr2022_t2_2") },
  { id: "T2.3", pick: "T2.3", table: 2, theme: T2_THEME, indicator: n2("T2.3"), metric: "Tonnes of ozone-depleting substances", unit: "t CFC-11 eq/M€ invested", kind: "perMio", get: (c) => c.num("sfdr2022_t2_3") },
  { id: "T2.4", pick: "T2.4", table: 2, theme: T2_THEME, indicator: n2("T2.4"), metric: "Share of investments without carbon emission reduction initiatives", unit: "%", kind: "share", get: (c) => startsNo(c, "ie2025_pc_2_3_2") },
  ...["coal and coal products", "crude oil and petroleum products", "natural gas", "other fossil sources", "purchased electricity, heat, steam and cooling from fossil sources", "nuclear sources"].map((src, i): Def => ({
    id: `T2.5.${i + 1}`, pick: "T2.5", table: 2, theme: T2_THEME, indicator: n2("T2.5"), metric: `Share from ${src}`, unit: "% of non-renewable energy", kind: "avg",
    get: (c) => ratio(c.num(`sfdr2022_t2_5_${i + 1}`), c.num("ie2025_pc_pai_5_2")),
  })),
  { id: "T2.6.1", pick: "T2.6", table: 2, theme: T2_THEME, indicator: n2("T2.6"), metric: "Average water consumed per M€ revenue", unit: "m³/M€ revenue", kind: "avg", get: (c) => { const w = c.num("sfdr2022_t2_6_1"); const r = c.revenueEurM(); return w !== null && r !== null ? w / r : null; } },
  { id: "T2.6.2", pick: "T2.6", table: 2, theme: T2_THEME, indicator: n2("T2.6"), metric: "Weighted average share of water recycled and reused", unit: "%", kind: "avg", get: (c) => ratio(c.num("sfdr2022_t2_6_2"), c.num("sfdr2022_t2_6_1")) },
  { id: "T2.7", pick: "T2.7", table: 2, theme: T2_THEME, indicator: n2("T2.7"), metric: "Share of investments without water management policies", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t2_7") },
  {
    id: "T2.8", pick: "T2.8", table: 2, theme: T2_THEME, indicator: n2("T2.8"), metric: "Share of investments with sites in areas of high water stress without a water management policy", unit: "%", kind: "share",
    get: (c) => { const stress = c.yes("sfdr2022_t2_8"); if (stress === null) return null; if (!stress) return false; const pol = c.yes("sfdr2022_t2_7"); return pol === null ? null : !pol; },
  },
  { id: "T2.9", pick: "T2.9", table: 2, theme: T2_THEME, indicator: n2("T2.9"), metric: "Share of investments in companies whose activities fall under NACE C.20.2", unit: "%", kind: "share", get: (c) => { const n = c.choice("ie2025_pc_0_1_6"); return n === null ? null : /^C\.?20\.2/.test(n); } },
  { id: "T2.10", pick: "T2.10", table: 2, theme: T2_THEME, indicator: n2("T2.10"), metric: "Share of investments whose activities cause land degradation, desertification or soil sealing", unit: "%", kind: "share", get: (c) => c.yes("sfdr2022_t2_10") },
  { id: "T2.11", pick: "T2.11", table: 2, theme: T2_THEME, indicator: n2("T2.11"), metric: "Share of investments without sustainable land/agriculture practices or policies", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t2_11") },
  { id: "T2.12", pick: "T2.12", table: 2, theme: T2_THEME, indicator: n2("T2.12"), metric: "Share of investments without sustainable oceans/seas practices or policies", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t2_12") },
  { id: "T2.13", pick: "T2.13", table: 2, theme: T2_THEME, indicator: n2("T2.13"), metric: "Tonnes of non-recycled waste", unit: "t/M€ invested", kind: "perMio", get: (c) => c.num("sfdr2022_t2_13") },
  { id: "T2.14.1", pick: "T2.14", table: 2, theme: T2_THEME, indicator: n2("T2.14"), metric: "Share of investments whose operations affect threatened species", unit: "%", kind: "share", get: (c) => c.yes("sfdr2022_t2_14_1") },
  { id: "T2.14.2", pick: "T2.14", table: 2, theme: T2_THEME, indicator: n2("T2.14"), metric: "Share of investments without a biodiversity protection policy for sites in or near protected areas", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t2_14_2") },
  { id: "T2.15", pick: "T2.15", table: 2, theme: T2_THEME, indicator: n2("T2.15"), metric: "Share of investments without a policy to address deforestation", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t2_15") },
];

const TABLE3: Def[] = [
  { id: "T3.1", pick: "T3.1", table: 3, theme: T3_THEME, indicator: n2("T3.1"), metric: "Share of investments without a workplace accident prevention policy", unit: "%", kind: "share", get: (c) => notYes(c, "ie2025_pc_0_2_1_7") },
  {
    id: "T3.2", pick: "T3.2", table: 3, theme: T3_THEME, indicator: n2("T3.2"), metric: "Rate of accidents (work-related injuries per 1,000,000 hours worked)", unit: "rate", kind: "avg",
    get: (c) => ratio(c.num("ie2025_pc_3_6_1"), c.num("sfdr2022_t3_2_2"), 1_000_000), note: "Rate per 1,000,000 hours worked (ESRS S1-14).",
  },
  { id: "T3.3", pick: "T3.3", table: 3, theme: T3_THEME, indicator: n2("T3.3"), metric: "Average number of workdays lost to injuries, accidents, fatalities or illness", unit: "days", kind: "avg", get: (c) => c.num("sfdr2022_t3_3") },
  { id: "T3.4", pick: "T3.4", table: 3, theme: T3_THEME, indicator: n2("T3.4"), metric: "Share of investments without a supplier code of conduct", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t3_4") },
  { id: "T3.5", pick: "T3.5", table: 3, theme: T3_THEME, indicator: n2("T3.5"), metric: "Share of investments without a grievance/complaints handling mechanism for employee matters", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t3_5") },
  { id: "T3.6", pick: "T3.6", table: 3, theme: T3_THEME, indicator: n2("T3.6"), metric: "Share of investments without policies on the protection of whistleblowers", unit: "%", kind: "share", get: (c) => startsNo(c, "ie2025_pc_3_4_3") },
  { id: "T3.7.1", pick: "T3.7", table: 3, theme: T3_THEME, indicator: n2("T3.7"), metric: "Average number of incidents of discrimination reported", unit: "count", kind: "avg", get: (c) => c.num("sfdr2022_t3_7_1") },
  { id: "T3.7.2", pick: "T3.7", table: 3, theme: T3_THEME, indicator: n2("T3.7"), metric: "Average number of incidents of discrimination leading to sanctions", unit: "count", kind: "avg", get: (c) => c.num("sfdr2022_t3_7_2") },
  { id: "T3.8", pick: "T3.8", table: 3, theme: T3_THEME, indicator: n2("T3.8"), metric: "Average CEO pay ratio", unit: "ratio", kind: "avg", get: (c) => c.num("sfdr2022_t3_8") },
  { id: "T3.9", pick: "T3.9", table: 3, theme: T3_THEME, indicator: n2("T3.9"), metric: "Share of investments without a human rights policy", unit: "%", kind: "share", get: (c) => notYes(c, "ie2025_pc_0_2_1_8") },
  { id: "T3.10", pick: "T3.10", table: 3, theme: T3_THEME, indicator: n2("T3.10"), metric: "Share of investments without a human rights due diligence process", unit: "%", kind: "share", get: (c) => startsNo(c, "ie2025_pc_3_7_1") },
  { id: "T3.11", pick: "T3.11", table: 3, theme: T3_THEME, indicator: n2("T3.11"), metric: "Share of investments without policies against trafficking in human beings", unit: "%", kind: "share", get: (c) => notYes(c, "sfdr2022_t3_11") },
  { id: "T3.12", pick: "T3.12", table: 3, theme: T3_THEME, indicator: n2("T3.12"), metric: "Share of investments exposed to operations/suppliers at significant risk of child labour", unit: "%", kind: "share", get: (c) => c.yes("sfdr2022_t3_12") },
  { id: "T3.13", pick: "T3.13", table: 3, theme: T3_THEME, indicator: n2("T3.13"), metric: "Share of investments exposed to operations/suppliers at significant risk of forced labour", unit: "%", kind: "share", get: (c) => c.yes("sfdr2022_t3_13") },
  { id: "T3.14", pick: "T3.14", table: 3, theme: T3_THEME, indicator: n2("T3.14"), metric: "Average number of severe human rights issues and incidents", unit: "count", kind: "avg", get: (c) => c.num("sfdr2022_t3_14") },
  { id: "T3.15", pick: "T3.15", table: 3, theme: T3_THEME, indicator: n2("T3.15"), metric: "Share of investments without anti-corruption and anti-bribery policies", unit: "%", kind: "share", get: (c) => notYes(c, "ie2025_pc_0_2_1_9") },
  { id: "T3.16", pick: "T3.16", table: 3, theme: T3_THEME, indicator: n2("T3.16"), metric: "Share of investments with insufficient actions to address breaches of anti-corruption standards", unit: "%", kind: "share", get: (c) => c.yes("sfdr2022_t3_16") },
  { id: "T3.17.1", pick: "T3.17", table: 3, theme: T3_THEME, indicator: n2("T3.17"), metric: "Average number of convictions for violations of anti-corruption and anti-bribery laws", unit: "count", kind: "avg", get: (c) => c.num("sfdr2022_t3_17_1") },
  { id: "T3.17.2", pick: "T3.17", table: 3, theme: T3_THEME, indicator: n2("T3.17"), metric: "Average amount of fines for violations of anti-corruption and anti-bribery laws", unit: "EUR", kind: "avg", get: (c) => c.eur("sfdr2022_t3_17_2") },
];

/** Alle Metrik-Schlüssel, die die Rechnung von den Firmen liest. */
const COMPANY_KEYS = [
  "ie2025_pc_0_1_6", "ie2025_pc_0_1_11", "ie2025_pc_0_1_12", "ie2025_pc_0_2_1_7", "ie2025_pc_0_2_1_8", "ie2025_pc_0_2_1_9",
  "ie2025_pc_2_2_3", "ie2025_pc_2_2_5", "ie2025_pc_2_3_2", "ie2025_pc_2_4_1", "ie2025_pc_2_5_1", "ie2025_pc_2_5_2", "ie2025_pc_2_6_1",
  "ie2025_pc_3_2_1", "ie2025_pc_3_4_3", "ie2025_pc_3_6_1", "ie2025_pc_3_7_1", "ie2025_pc_4_1_1", "ie2025_pc_4_1_2",
  "ie2025_pc_pai_1_2", "ie2025_pc_pai_1_3", "ie2025_pc_pai_1_5", "ie2025_pc_pai_1_6", "ie2025_pc_pai_4_1",
  "ie2025_pc_pai_5_2", "ie2025_pc_pai_5_4", "ie2025_pc_pai_5_5", "ie2025_pc_pai_10_1", "ie2025_pc_pai_11_1", "ie2025_pc_pai_14_1",
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`ie2025_pc_pai_6_${n}`, `ie2025_pc_pai_6_${n}_1`, `ie2025_pc_pai_6_${n}_2`]),
  ...[...SFDR_PAI_TABLE2.datapoints, ...SFDR_PAI_TABLE3.datapoints].map((d) => d.metricKey).filter((k) => k.startsWith("sfdr2022_")),
];

// ─── Ergebnis ────────────────────────────────────────────────────────────

export type PaiRow = {
  id: string;
  table: 1 | 2 | 3;
  theme: string;
  indicator: string;
  metric: string;
  unit: string;
  /** Mittel über die Stichtage; null = keine Firma mit Daten. */
  value: number | null;
  /** Abdeckung am letzten Stichtag: Firmen mit Daten / alle, Anteil am Fondswert. */
  coverage: { companies: number; total: number; valuePct: number };
  note: string | null;
};

export type FundPai = {
  fundId: string;
  periodId: string;
  periodLabel: string;
  /** Stichtage, über die gemittelt wurde (aufsteigend). */
  dates: string[];
  /** Mehr als ein Stichtag (Quartalsenden) vorhanden. */
  averaged: boolean;
  /** Wert aller Investitionen (Fair Value, Mittel über die Stichtage) in EUR. */
  totalValueEur: number | null;
  rows: PaiRow[];
  /** Firmen ohne Bewertung, ohne freigegebene Daten, mit Währung ohne EZB-Kurs. */
  gaps: { noValuation: string[]; noApprovedData: string[]; noFx: string[] };
  /** Kurzformen für die Fund & GP survey. */
  financedTotal: number | null;
  carbonFootprint: number | null;
};

type Position = { company: Company; fv: number; evic: number | null };

function compute(def: Def, positions: Position[]): { value: number | null; withData: number; coveredFv: number } {
  const total = positions.reduce((a, p) => a + p.fv, 0);
  let acc = 0;
  let w = 0;
  let withData = 0;
  let coveredFv = 0;
  for (const p of positions) {
    const x = def.get(p.company);
    if (x === null) continue;
    if (def.kind === "financed" || def.kind === "perMio") {
      if (typeof x !== "number" || p.evic === null || p.evic <= 0) continue;
      acc += (p.fv / p.evic) * x;
    } else if (def.kind === "intensity") {
      const rev = p.company.revenueEurM();
      if (typeof x !== "number" || rev === null || total <= 0) continue;
      acc += (p.fv / total) * (x / rev);
    } else if (def.kind === "share") {
      if (x === true) acc += p.fv;
    } else {
      if (typeof x !== "number") continue;
      acc += p.fv * x;
      w += p.fv;
    }
    withData++;
    coveredFv += p.fv;
  }
  if (withData === 0) return { value: null, withData, coveredFv };
  const value =
    def.kind === "financed" ? acc
    : def.kind === "perMio" ? (total > 0 ? acc / (total / 1e6) : null)
    : def.kind === "intensity" ? acc
    : def.kind === "share" ? (total > 0 ? (acc / total) * 100 : null)
    : w > 0 ? acc / w : null;
  return { value, withData, coveredFv };
}

/** Freigegebene Versionen (eigener Mandant) der Firmen für eine Periode, nach Schlüssel. */
async function approvedByCompany(companyIds: string[], periodId: string): Promise<Map<string, Map<string, Version>>> {
  const db = await esgDb();
  const { data: metrics } = await db.from("metrics").select("id, key").in("key", COMPANY_KEYS);
  const keyById = new Map(((metrics ?? []) as { id: string; key: string }[]).map((m) => [m.id, m.key]));
  const out = new Map<string, Map<string, Version>>();
  if (companyIds.length === 0 || keyById.size === 0) return out;
  const { data } = await db
    .from("value_reviews")
    .select(`decision, ${CORRECTION_COLUMNS}, value_versions!inner(metric_id, org_unit_id, version_no, value_number, value_text, value_bool, value_json, period_id)`)
    .eq("decision", "approved")
    .eq("value_versions.period_id", periodId)
    .in("value_versions.org_unit_id", companyIds)
    .in("value_versions.metric_id", [...keyById.keys()]);
  for (const row of (data ?? []) as unknown as ({ value_versions: Version } & Correction)[]) {
    // Eigene Korrektur (Freigeben mit Korrektur) gilt statt der Antwort der Firma.
    const v = applyCorrection(row.value_versions, row);
    const key = keyById.get(v.metric_id);
    if (!key) continue;
    const m = out.get(v.org_unit_id) ?? new Map<string, Version>();
    const cur = m.get(key);
    if (!cur || cur.version_no < v.version_no) m.set(key, v);
    out.set(v.org_unit_id, m);
  }
  // Mandanteneigene Werte (Import durch den VC) dort, wo keine freigegebene Antwort der Firma vorliegt.
  for (const [unitId, vals] of await tenantValuesFor(companyIds, periodId)) {
    const m = out.get(unitId) ?? new Map<string, Version>();
    for (const [metricId, tv] of vals) {
      const key = keyById.get(metricId);
      if (!key || m.has(key)) continue;
      m.set(key, { metric_id: metricId, org_unit_id: unitId, period_id: periodId, version_no: 0, value_number: tv.value_number, value_text: tv.value_text, value_bool: tv.value_bool, value_json: tv.value_json } as Version);
    }
    out.set(unitId, m);
  }
  return out;
}

/** Tabelle-2/3-Indikatoren, die dieser Fonds in der Periode abgefragt hat, plus die immer über Invest Europe abgedeckten. */
async function selectedAdditional(fundId: string, periodId: string): Promise<Set<string>> {
  const picked = new Set<string>();
  for (const key of ["sfdr_pai_t2", "sfdr_pai_t3"] as const) {
    for (const ind of paiIndicatorList(key)) if (ind.ie === "all") picked.add(ind.id);
  }
  const db = await esgDb();
  const { data } = await db
    .from("data_requests")
    .select("id, frameworks!inner(key)")
    .eq("scope_org_unit_id", fundId)
    .eq("period_id", periodId)
    .in("frameworks.key", ["sfdr_pai_t2", "sfdr_pai_t3"]);
  const requestIds = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (requestIds.length === 0) return picked;
  const { data: items } = await db.from("request_items").select("metrics!inner(key)").in("request_id", requestIds);
  const indicatorByKey = new Map<string, string>();
  for (const d of [...SFDR_PAI_TABLE2.datapoints, ...SFDR_PAI_TABLE3.datapoints]) {
    const id = paiIndicatorOf(d.ref);
    if (id) indicatorByKey.set(d.metricKey, id);
  }
  for (const it of (items ?? []) as unknown as { metrics: { key: string } }[]) {
    const id = indicatorByKey.get(it.metrics.key);
    if (id) picked.add(id);
  }
  return picked;
}

/**
 * PAI-Werte eines Fonds für eine Periode. Gibt null zurück, wenn es keine
 * Bewertungen (Fair Value) in Portfolio & Scope gibt — dann rechnet nichts.
 */
export async function fundPai(fundId: string, periodId: string): Promise<FundPai | null> {
  // Unabhängige Abfragen gleichzeitig (Performance, 2026-10-09): Periode, Beteiligungen und Tabelle-2/3-Auswahl.
  const selectedP = selectedAdditional(fundId, periodId);
  const [periodRes, holdingsRes] = await Promise.all([getPeriod(periodId), listHoldings(fundId, { includeExited: true })]);
  const period = periodRes.data;
  if (!period) return null;
  const holdings = holdingsRes.data ?? [];
  const companyIds = [...new Set(holdings.map((h) => h.company_id))];
  const approvedP = approvedByCompany(companyIds, periodId);
  const valuations = (await listValuations(holdings.map((h) => h.id))).data ?? [];
  const periodDates = pushDatesFor(period).map((d) => d.date);
  // Stichtage, an denen für diesen Fonds Werte gepusht wurden.
  const dates = periodDates.filter((d) => valuations.some((v) => v.as_of === d && v.fair_value_eur !== null)).sort();
  if (dates.length === 0) return null;

  const [approved, selected] = await Promise.all([approvedP, selectedP]);
  // Währungen der Firmen (0.1.12) stehen erst in den Antworten — danach die Kurse zum Periodenende.
  const currencies = [...approved.values()]
    .map((m) => {
      const v = m.get("ie2025_pc_0_1_12");
      return typeof v?.value_json === "string" ? v.value_json : v?.value_text ?? null;
    })
    .filter((c): c is string => Boolean(c));
  const fx = await eurRates(currencies, period.ends_on);

  const name = (id: string) => holdings.find((h) => h.company_id === id)?.company?.name ?? id;
  const companies = new Map(companyIds.map((id) => [id, new Company(id, name(id), approved.get(id) ?? new Map(), fx)]));
  const defs = [...TABLE1, ...TABLE2.filter((d) => selected.has(d.pick!)), ...TABLE3.filter((d) => selected.has(d.pick!))];

  // Positionen je Stichtag: gehaltene Beteiligungen mit Fair Value an diesem Datum.
  const positionsAt = (date: string): Position[] =>
    holdings
      .filter((h) => (!h.held_since || h.held_since <= date) && (!h.exited_on || h.exited_on > date))
      .map((h) => {
        const v = valuations.find((x) => x.holding_id === h.id && x.as_of === date);
        if (!v || v.fair_value_eur === null) return null;
        return { company: companies.get(h.company_id)!, fv: Number(v.fair_value_eur), evic: v.company_value_eur === null ? null : Number(v.company_value_eur) };
      })
      .filter((p): p is Position => p !== null && p.fv > 0);

  const perDate = dates.map((d) => positionsAt(d));
  const last = perDate[perDate.length - 1];
  const rows: PaiRow[] = defs.map((def) => {
    const results = perDate.map((pos) => compute(def, pos));
    const vals = results.map((r) => r.value).filter((v): v is number => v !== null);
    const lastRes = results[results.length - 1];
    const lastTotal = last.reduce((a, p) => a + p.fv, 0);
    return {
      id: def.id,
      table: def.table,
      theme: def.theme,
      indicator: def.indicator,
      metric: def.metric,
      unit: def.unit,
      value: vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null,
      coverage: { companies: lastRes.withData, total: last.length, valuePct: lastTotal > 0 ? (lastRes.coveredFv / lastTotal) * 100 : 0 },
      note: def.note ?? null,
    };
  });

  const totals = perDate.map((pos) => pos.reduce((a, p) => a + p.fv, 0));
  const lastIds = new Set(last.map((p) => p.company.id));
  const heldIds = holdings.filter((h) => h.is_active).map((h) => h.company_id);
  const currencyOf = (c: Company) => c.choice("ie2025_pc_0_1_12");
  return {
    fundId,
    periodId,
    periodLabel: period.label,
    dates,
    averaged: dates.length > 1,
    totalValueEur: totals.length > 0 ? totals.reduce((a, b) => a + b, 0) / totals.length : null,
    rows,
    gaps: {
      noValuation: heldIds.filter((id) => !lastIds.has(id)).map(name),
      noApprovedData: [...lastIds].filter((id) => !companies.get(id)!.has()).map(name),
      noFx: [...lastIds]
        .map((id) => companies.get(id)!)
        .filter((c) => { const cur = currencyOf(c); return cur !== null && !fx.has(cur.toUpperCase()); })
        .map((c) => `${c.name} (${currencyOf(c)})`),
    },
    financedTotal: rows.find((r) => r.id === "PAI 1.5")?.value ?? null,
    carbonFootprint: rows.find((r) => r.id === "PAI 2")?.value ?? null,
  };
}
