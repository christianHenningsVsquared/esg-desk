// SFDR PAI – zusätzliche Indikatoren für Beteiligungsunternehmen.
//
// Quelle: Delegierte Verordnung (EU) 2022/1288, Anhang I, Tabelle 2 (Klima und
// Umwelt) und Tabelle 3 (Soziales, Menschenrechte, Korruption) — Stand EUR-Lex,
// Anhang I seither unverändert (VO 2023/363 betrifft andere Anhänge). Indikator-
// und Metriktexte wörtlich, Definitionen aus Anhang I als Ausfüllhilfe.
//
// Gefragt werden die Rohdaten je Firma; Anteile, gewichtete Durchschnitte und
// „je Mio. € investiert" rechnet die App auf Fondsebene (TODO 36). Was Invest
// Europe schon abfragt, zeigt auf DIESELBE Metrik (metricKey ie2025_…): die Firma
// beantwortet es nicht doppelt, im SFDR-Block steht dann eine verknüpfte Zeile.
// Nicht als Frage: T2.9 (Chemie, abgeleitet aus NACE 0.1.6 — verknüpft) und
// T2.16 (Green Bonds, Merkmal des Instruments auf Fondsebene).
// Aufschlüsselung T2.5 nach ESRS E1-5 (die Verordnung gibt keine Einteilung vor).
import { IE_EDITIONS, IE_LATEST } from "./invest-europe";
import type { TemplateDatapoint, TemplateLevel } from "./invest-europe-2025";

export const SFDR_ADDITIONAL_VERSION = "2022";
const RTS = "SFDR RTS (EU) 2022/1288, Annex I";

type Dp = Pick<TemplateDatapoint, "ref" | "label" | "valueType" | "unit" | "category" | "metricKey"> & {
  section: string;
  definition: string;
  choices?: string[] | null;
};

function level(frameworkKey: string, name: string, description: string, dps: Dp[]): TemplateLevel {
  return {
    level: "pc",
    frameworkKey,
    name,
    description,
    datapoints: dps.map((d, i) => ({
      ref: d.ref,
      label: d.label,
      valueType: d.valueType,
      unit: d.unit,
      choices: d.choices ?? null,
      section: [d.section],
      sortOrder: 5000 + (i + 1) * 10,
      tiers: [],
      sfdr: RTS,
      esrs: null,
      category: d.category,
      aggregation: d.valueType === "number" && d.unit !== "ratio" && d.unit !== "(currency)" ? "sum" : "none",
      metricKey: d.metricKey,
      help: { definition: d.definition, guidance: null, links: ["https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R1288"] },
      formula: null,
      exportScale: null,
    })),
  };
}

const T2 = "Table 2 – additional environmental indicators";
const T3 = "Table 3 – additional social indicators";

export const SFDR_PAI_TABLE2 = level(
  "sfdr_pai_t2",
  "SFDR PAI — Table 2: additional climate and environment indicators",
  "Additional indicators for investee companies (SFDR RTS Annex I, Table 2). A PAI statement reports at least one of them.",
  [
    { ref: "PAI T2.1", section: `${T2} › Emissions`, label: "Emissions of inorganic pollutants", valueType: "number", unit: "t", category: "environment", metricKey: "sfdr2022_t2_1",
      definition: "RTS metric: Tonnes of inorganic pollutants equivalent per million EUR invested, expressed as a weighted average.\n\n‘Inorganic pollutants’ means emissions within or lower than the emission levels associated with the best available techniques (BAT-AEL) as defined in Article 3, point (13) of Directive 2010/75/EU, for the Large Volume Inorganic Chemicals- Solids and Others industry." },
    { ref: "PAI T2.2", section: `${T2} › Emissions`, label: "Emissions of air pollutants", valueType: "number", unit: "t", category: "environment", metricKey: "sfdr2022_t2_2",
      definition: "RTS metric: Tonnes of air pollutants equivalent per million EUR invested, expressed as a weighted average.\n\n‘Air pollutants’ means direct emissions of sulphur dioxides (SO2), nitrogen oxides (NOx), non-methane volatile organic compounds (NMVOC), and fine particulate matter (PM2,5) as defined in Article 3, points (5) to (8), of Directive (EU) 2016/2284, ammonia (NH3) as referred to in that Directive and heavy metals (HM) as referred to in Annex I to that Directive." },
    { ref: "PAI T2.3", section: `${T2} › Emissions`, label: "Emissions of ozone-depleting substances", valueType: "number", unit: "t CFC-11 eq", category: "environment", metricKey: "sfdr2022_t2_3",
      definition: "RTS metric: Tonnes of ozone-depleting substances equivalent per million EUR invested, expressed as a weighted average.\n\n‘Ozone depletion substances’ mean substances listed in the Montreal Protocol on Substances that Deplete the Ozone Layer." },
    { ref: "PAI T2.4", section: `${T2} › Emissions`, label: "Carbon emission reduction initiatives aimed at aligning with the Paris Agreement (GHG emission reduction target)", valueType: "choice", unit: null, category: "environment", metricKey: "ie2025_pc_2_3_2",
      definition: "RTS metric: Share of investments in investee companies without carbon emission reduction initiatives aimed at aligning with the Paris Agreement.\n\nAnswered once with Invest Europe question 2.3.2." },
    { ref: "PAI T2.5.1", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: fuel from coal and coal products", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_1",
      definition: "RTS metric: Share of energy from non-renewable sources used by investee companies broken down by each non-renewable energy source.\n\n‘Non-renewable energy sources’ means energy sources other than wind, solar (solar thermal and solar photovoltaic) and geothermal energy, ambient energy, tide, wave and other ocean energy, hydropower, biomass, landfill gas, sewage treatment plant gas, and biogas. Breakdown as in ESRS E1-5; together the six lines make up the non-renewable energy consumption (PAI 5.2)." },
    { ref: "PAI T2.5.2", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: fuel from crude oil and petroleum products", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_2",
      definition: "Part of the breakdown of non-renewable energy consumption by source (ESRS E1-5)." },
    { ref: "PAI T2.5.3", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: fuel from natural gas", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_3",
      definition: "Part of the breakdown of non-renewable energy consumption by source (ESRS E1-5)." },
    { ref: "PAI T2.5.4", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: fuel from other fossil sources", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_4",
      definition: "Part of the breakdown of non-renewable energy consumption by source (ESRS E1-5)." },
    { ref: "PAI T2.5.5", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: purchased or acquired electricity, heat, steam and cooling from fossil sources", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_5",
      definition: "Part of the breakdown of non-renewable energy consumption by source (ESRS E1-5)." },
    { ref: "PAI T2.5.6", section: `${T2} › Energy performance`, label: "Non-renewable energy consumption: from nuclear sources", valueType: "number", unit: "kWh", category: "environment", metricKey: "sfdr2022_t2_5_6",
      definition: "Part of the breakdown of non-renewable energy consumption by source (ESRS E1-5)." },
    { ref: "PAI T2.6.1", section: `${T2} › Water, waste and material emissions`, label: "Water consumption", valueType: "number", unit: "m³", category: "environment", metricKey: "sfdr2022_t2_6_1",
      definition: "RTS metric: Average amount of water consumed by the investee companies (in cubic meters) per million EUR of revenue of investee companies. Revenue is taken from Invest Europe question 0.1.9." },
    { ref: "PAI T2.6.2", section: `${T2} › Water, waste and material emissions`, label: "Water recycled and reused", valueType: "number", unit: "m³", category: "environment", metricKey: "sfdr2022_t2_6_2",
      definition: "RTS metric: Weighted average percentage of water recycled and reused by investee companies. The percentage is calculated from this amount and the water consumption." },
    { ref: "PAI T2.7", section: `${T2} › Water, waste and material emissions`, label: "Does the company have a water management policy?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_7",
      definition: "RTS metric: Share of investments in investee companies without water management policies." },
    { ref: "PAI T2.8", section: `${T2} › Water, waste and material emissions`, label: "Does the company have sites located in areas of high water stress?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_8",
      definition: "RTS metric: Share of investments in investee companies with sites located in areas of high water stress without a water management policy.\n\n‘Areas of high water stress’ means regions where the percentage of total water withdrawn is high (40-80 %) or extremely high (greater than 80 %) in the World Resources Institute’s (WRI) Water Risk Atlas tool ‘Aqueduct’." },
    { ref: "PAI T2.9", section: `${T2} › Water, waste and material emissions`, label: "Industry classification (NACE) — chemicals production (Division 20.2)", valueType: "choice", unit: null, category: "environment", metricKey: "ie2025_pc_0_1_6",
      definition: "RTS metric: Share of investments in investee companies the activities of which fall under Division 20.2 of Annex I to Regulation (EC) No 1893/2006. Derived from the NACE code (Invest Europe question 0.1.6) — no separate answer." },
    { ref: "PAI T2.10", section: `${T2} › Water, waste and material emissions`, label: "Do the company's activities cause land degradation, desertification or soil sealing?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_10",
      definition: "RTS metric: Share of investments in investee companies the activities of which cause land degradation, desertification or soil sealing." },
    { ref: "PAI T2.11", section: `${T2} › Water, waste and material emissions`, label: "Does the company have sustainable land/agriculture practices or policies?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_11",
      definition: "RTS metric: Share of investments in investee companies without sustainable land/agriculture practices or policies." },
    { ref: "PAI T2.12", section: `${T2} › Water, waste and material emissions`, label: "Does the company have sustainable oceans/seas practices or policies?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_12",
      definition: "RTS metric: Share of investments in investee companies without sustainable oceans/seas practices or policies." },
    { ref: "PAI T2.13", section: `${T2} › Water, waste and material emissions`, label: "Non-recycled waste generated", valueType: "number", unit: "t", category: "environment", metricKey: "sfdr2022_t2_13",
      definition: "RTS metric: Tonnes of non-recycled waste generated by investee companies per million EUR invested, expressed as a weighted average.\n\n‘Non-recycled waste’ means any waste not recycled within the meaning of ‘recycling’ in Article 3(17) of Directive 2008/98/EC." },
    { ref: "PAI T2.14.1", section: `${T2} › Water, waste and material emissions`, label: "Do the company's operations affect threatened species?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_14_1",
      definition: "RTS metric: Share of investments in investee companies whose operations affect threatened species.\n\n‘Threatened species’ means endangered species, including flora and fauna, listed in the European Red List or the IUCN Red List, as referred to in Section 7 of Annex II to Delegated Regulation (EU) 2021/2139." },
    { ref: "PAI T2.14.2", section: `${T2} › Water, waste and material emissions`, label: "Does the company have a biodiversity protection policy covering operational sites owned, leased, managed in, or adjacent to, a protected area or an area of high biodiversity value outside protected areas?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_14_2",
      definition: "RTS metric: Share of investments in investee companies without a biodiversity protection policy covering operational sites owned, leased, managed in, or adjacent to, a protected area or an area of high biodiversity value outside protected areas.\n\n‘Protected area’ means designated areas in the European Environment Agency’s Common Database on Designated Areas (CDDA). ‘Area of high biodiversity value outside protected areas’ means land with high biodiversity value as referred to in Article 7b(3) of Directive 98/70/EC." },
    { ref: "PAI T2.15", section: `${T2} › Water, waste and material emissions`, label: "Does the company have a policy to address deforestation?", valueType: "boolean", unit: null, category: "environment", metricKey: "sfdr2022_t2_15",
      definition: "RTS metric: Share of investments in companies without a policy to address deforestation.\n\n‘Deforestation’ means the temporary or permanent human-induced conversion of forested land to non-forested land." },
  ],
);

export const SFDR_PAI_TABLE3 = level(
  "sfdr_pai_t3",
  "SFDR PAI — Table 3: additional social, human rights and anti-corruption indicators",
  "Additional indicators for investee companies (SFDR RTS Annex I, Table 3). A PAI statement reports at least one of them.",
  [
    { ref: "PAI T3.1", section: `${T3} › Social and employee matters`, label: "Workplace accident prevention policy ((occupational) health & safety policy)", valueType: "boolean", unit: null, category: "social", metricKey: "ie2025_pc_0_2_1_7",
      definition: "RTS metric: Share of investments in investee companies without a workplace accident prevention policy. Answered once with Invest Europe question 0.2.1.7." },
    { ref: "PAI T3.2.1", section: `${T3} › Social and employee matters`, label: "Number of work-related injuries (accidents)", valueType: "number", unit: "count", category: "social", metricKey: "ie2025_pc_3_6_1",
      definition: "RTS metric: Rate of accidents in investee companies expressed as a weighted average. The rate is calculated from the number of accidents (Invest Europe question 3.6.1) and the total hours worked." },
    { ref: "PAI T3.2.2", section: `${T3} › Social and employee matters`, label: "Total hours worked by employees", valueType: "number", unit: "h", category: "social", metricKey: "sfdr2022_t3_2_2",
      definition: "Needed to calculate the rate of accidents (RTS metric: Rate of accidents in investee companies expressed as a weighted average)." },
    { ref: "PAI T3.3", section: `${T3} › Social and employee matters`, label: "Number of workdays lost to injuries, accidents, fatalities or illness", valueType: "number", unit: "days", category: "social", metricKey: "sfdr2022_t3_3",
      definition: "RTS metric: Number of workdays lost to injuries, accidents, fatalities or illness of investee companies expressed as a weighted average." },
    { ref: "PAI T3.4", section: `${T3} › Social and employee matters`, label: "Does the company have a supplier code of conduct (against unsafe working conditions, precarious work, child labour and forced labour)?", valueType: "boolean", unit: null, category: "social", metricKey: "sfdr2022_t3_4",
      definition: "RTS metric: Share of investments in investee companies without any supplier code of conduct (against unsafe working conditions, precarious work, child labour and forced labour)." },
    { ref: "PAI T3.5", section: `${T3} › Social and employee matters`, label: "Does the company have a grievance/complaints handling mechanism related to employee matters?", valueType: "boolean", unit: null, category: "social", metricKey: "sfdr2022_t3_5",
      definition: "RTS metric: Share of investments in investee companies without any grievance/complaints handling mechanism related to employee matters." },
    { ref: "PAI T3.6", section: `${T3} › Social and employee matters`, label: "Whistleblower protection (whistleblower procedure)", valueType: "choice", unit: null, category: "governance", metricKey: "ie2025_pc_3_4_3",
      definition: "RTS metric: Share of investments in entities without policies on the protection of whistleblowers. Answered once with Invest Europe question 3.4.3.\n\n‘Whistleblower’ means ‘reporting person’ as defined in Article 5(7) of Directive (EU) 2019/1937." },
    { ref: "PAI T3.7.1", section: `${T3} › Social and employee matters`, label: "Number of incidents of discrimination reported", valueType: "number", unit: "count", category: "social", metricKey: "sfdr2022_t3_7_1",
      definition: "RTS metric: Number of incidents of discrimination reported in investee companies expressed as a weighted average." },
    { ref: "PAI T3.7.2", section: `${T3} › Social and employee matters`, label: "Number of incidents of discrimination leading to sanctions", valueType: "number", unit: "count", category: "social", metricKey: "sfdr2022_t3_7_2",
      definition: "RTS metric: Number of incidents of discrimination leading to sanctions in investee companies expressed as a weighted average." },
    { ref: "PAI T3.8", section: `${T3} › Social and employee matters`, label: "CEO pay ratio: annual total compensation of the highest compensated individual to the median annual total compensation for all employees (excluding the highest-compensated individual)", valueType: "number", unit: "ratio", category: "governance", metricKey: "sfdr2022_t3_8",
      definition: "RTS metric: Average ratio within investee companies of the annual total compensation for the highest compensated individual to the median annual total compensation for all employees (excluding the highest-compensated individual). Enter the ratio, e.g. 4.5." },
    { ref: "PAI T3.9", section: `${T3} › Human rights`, label: "Human rights policy", valueType: "boolean", unit: null, category: "social", metricKey: "ie2025_pc_0_2_1_8",
      definition: "RTS metric: Share of investments in entities without a human rights policy. Answered once with Invest Europe question 0.2.1.8.\n\n‘Human rights policy’ means a policy commitment approved at board level on human rights that the economic activities of the investee company shall be in line with the UN Guiding Principles on Business and Human Rights." },
    { ref: "PAI T3.10", section: `${T3} › Human rights`, label: "Human rights due diligence process", valueType: "choice", unit: null, category: "social", metricKey: "ie2025_pc_3_7_1",
      definition: "RTS metric: Share of investments in entities without a due diligence process to identify, prevent, mitigate and address adverse human rights impacts. Answered once with Invest Europe question 3.7.1." },
    { ref: "PAI T3.11", section: `${T3} › Human rights`, label: "Does the company have policies against trafficking in human beings?", valueType: "boolean", unit: null, category: "social", metricKey: "sfdr2022_t3_11",
      definition: "RTS metric: Share of investments in investee companies without policies against trafficking in human beings." },
    { ref: "PAI T3.12", section: `${T3} › Human rights`, label: "Is the company exposed to operations and suppliers at significant risk of incidents of child labour?", valueType: "boolean", unit: null, category: "social", metricKey: "sfdr2022_t3_12",
      definition: "RTS metric: Share of investments in investee companies exposed to operations and suppliers at significant risk of incidents of child labour in terms of geographic areas or type of operation." },
    { ref: "PAI T3.13", section: `${T3} › Human rights`, label: "Is the company exposed to operations and suppliers at significant risk of incidents of forced or compulsory labour?", valueType: "boolean", unit: null, category: "social", metricKey: "sfdr2022_t3_13",
      definition: "RTS metric: Share of the investments in investee companies exposed to operations and suppliers at significant risk of incidents of forced or compulsory labour in terms of geographic areas and/or the type of operation." },
    { ref: "PAI T3.14", section: `${T3} › Human rights`, label: "Number of identified cases of severe human rights issues and incidents", valueType: "number", unit: "count", category: "social", metricKey: "sfdr2022_t3_14",
      definition: "RTS metric: Number of cases of severe human rights issues and incidents connected to investee companies on a weighted average basis." },
    { ref: "PAI T3.15", section: `${T3} › Anti-corruption and anti-bribery`, label: "Anti-corruption and anti-bribery policy (consistent with the United Nations Convention against Corruption)", valueType: "boolean", unit: null, category: "governance", metricKey: "ie2025_pc_0_2_1_9",
      definition: "RTS metric: Share of investments in entities without policies on anti-corruption and anti-bribery consistent with the United Nations Convention against Corruption. Answered once with Invest Europe question 0.2.1.9." },
    { ref: "PAI T3.16", section: `${T3} › Anti-corruption and anti-bribery`, label: "Have insufficiencies been identified in actions taken to address breaches in procedures and standards of anti-corruption and anti-bribery?", valueType: "boolean", unit: null, category: "governance", metricKey: "sfdr2022_t3_16",
      definition: "RTS metric: Share of investments in investee companies with identified insufficiencies in actions taken to address breaches in procedures and standards of anti-corruption and anti-bribery." },
    { ref: "PAI T3.17.1", section: `${T3} › Anti-corruption and anti-bribery`, label: "Number of convictions for violations of anti-corruption and anti-bribery laws", valueType: "number", unit: "count", category: "governance", metricKey: "sfdr2022_t3_17_1",
      definition: "RTS metric: Numbers of convictions and amount of fines for violations of anti-corruption and anti-bribery laws by investee companies." },
    { ref: "PAI T3.17.2", section: `${T3} › Anti-corruption and anti-bribery`, label: "Amount of fines for violations of anti-corruption and anti-bribery laws", valueType: "number", unit: "(currency)", category: "governance", metricKey: "sfdr2022_t3_17_2",
      definition: "RTS metric: Numbers of convictions and amount of fines for violations of anti-corruption and anti-bribery laws by investee companies. Amount in the reporting currency (0.1.12)." },
  ],
);

export const SFDR_PAI_ADDITIONAL: TemplateLevel[] = [SFDR_PAI_TABLE2, SFDR_PAI_TABLE3];

/** Indikator einer Frage: „PAI T2.5.3" → „T2.5", „PAI T3.9" → „T3.9". */
export function paiIndicatorOf(code: string): string | null {
  const m = /^PAI (T[23])\.(\d+)/.exec(code);
  return m ? `${m[1]}.${m[2]}` : null;
}

/** Offizielle Indikatornamen (RTS Annex I, Tabelle 2/3, Spalte „Adverse sustainability impact"). */
export const PAI_ADDITIONAL_NAMES: Record<string, string> = {
  "T2.1": "Emissions of inorganic pollutants",
  "T2.2": "Emissions of air pollutants",
  "T2.3": "Emissions of ozone-depleting substances",
  "T2.4": "Investments in companies without carbon emission reduction initiatives",
  "T2.5": "Breakdown of energy consumption by type of non-renewable sources of energy",
  "T2.6": "Water usage and recycling",
  "T2.7": "Investments in companies without water management policies",
  "T2.8": "Exposure to areas of high water stress",
  "T2.9": "Investments in companies producing chemicals",
  "T2.10": "Land degradation, desertification, soil sealing",
  "T2.11": "Investments in companies without sustainable land/agriculture practices",
  "T2.12": "Investments in companies without sustainable oceans/seas practices",
  "T2.13": "Non-recycled waste ratio",
  "T2.14": "Natural species and protected areas",
  "T2.15": "Deforestation",
  "T3.1": "Investments in companies without workplace accident prevention policies",
  "T3.2": "Rate of accidents",
  "T3.3": "Number of days lost to injuries, accidents, fatalities or illness",
  "T3.4": "Lack of a supplier code of conduct",
  "T3.5": "Lack of grievance/complaints handling mechanism related to employee matters",
  "T3.6": "Insufficient whistleblower protection",
  "T3.7": "Incidents of discrimination",
  "T3.8": "Excessive CEO pay ratio",
  "T3.9": "Lack of a human rights policy",
  "T3.10": "Lack of due diligence",
  "T3.11": "Lack of processes and measures for preventing trafficking in human beings",
  "T3.12": "Operations and suppliers at significant risk of incidents of child labour",
  "T3.13": "Operations and suppliers at significant risk of incidents of forced or compulsory labour",
  "T3.14": "Number of identified cases of severe human rights issues and incidents",
  "T3.15": "Lack of anti-corruption and anti-bribery policies",
  "T3.16": "Cases of insufficient action taken to address breaches of standards of anti-corruption and anti-bribery",
  "T3.17": "Number of convictions and amount of fines for violation of anti-corruption and anti-bribery laws",
};

/**
 * Wie weit Invest Europe einen Indikator schon abfragt:
 * "all" = jede Teilfrage zeigt auf eine IE-Metrik, die IE bei allen Größenklassen stellt — nie eine Zusatzfrage;
 * "from_intermediate" = IE-Metrik, aber nicht bei Minimum-Firmen (< 25 FTE, Fassung 2026) — dort eine Zusatzfrage;
 * null = mindestens eine Teilfrage ist neu.
 */
export type IeCoverage = "all" | "from_intermediate" | null;

// Größenklassen der neuesten Fassung — der Hinweis gilt dem nächsten Zyklus.
const IE_TIERS = new Map<string, string[]>(
  IE_EDITIONS[IE_LATEST].levels.filter((l) => l.frameworkKey === "invest_europe_pc").flatMap((l) => l.datapoints.filter((d) => !/^PAI\s/.test(d.ref)).map((d) => [d.metricKey, d.tiers] as const)),
);

/** Indikatoren einer Zusatztabelle für Auswahllisten (Assistent, Vorauswahl des VC). */
export function paiIndicatorList(frameworkKey: "sfdr_pai_t2" | "sfdr_pai_t3"): { id: string; name: string; ie: IeCoverage }[] {
  const tbl = frameworkKey === "sfdr_pai_t2" ? SFDR_PAI_TABLE2 : SFDR_PAI_TABLE3;
  const out: { id: string; name: string; ie: IeCoverage }[] = [];
  const rank = { all: 2, from_intermediate: 1 } as const;
  for (const d of tbl.datapoints) {
    const id = paiIndicatorOf(d.ref);
    if (!id) continue;
    const tiers = /^ie\d{4}_/.test(d.metricKey) ? (IE_TIERS.get(d.metricKey) ?? []) : null;
    const ie: IeCoverage = tiers === null ? null : tiers.includes("minimum") ? "all" : "from_intermediate";
    const cur = out.find((x) => x.id === id);
    if (!cur) out.push({ id, name: PAI_ADDITIONAL_NAMES[id] ?? d.label, ie });
    else if (cur.ie === null || ie === null) cur.ie = null;
    else cur.ie = rank[cur.ie] <= rank[ie] ? cur.ie : ie;
  }
  return out;
}
