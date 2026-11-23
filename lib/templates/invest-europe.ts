// Fassungen der Invest-Europe-Vorlage (2026-10-27).
//
// Jede Fassung bringt ihre Fragen (generiert, lib/templates/invest-europe-<Jahr>.ts),
// ihre Arbeitsmappe für den Export und ihre Blattnamen mit. Die 2026er-Fassung hebt
// die Grenze zwischen Minimum und Intermediate von 15 auf 25 FTE — die Blätter
// heißen deshalb anders, und eine Mappe verrät ihre Fassung an den Blattnamen.
//
// Welche Fassung gilt, entscheidet die Berichtsperiode (lib/ie-version.ts): die
// 2025er bleibt für alte Zyklen und den Upload alter Mappen, neue Zyklen bekommen
// die neueste. Werte hängen an der Metrik, nicht an der Frage — eine Frage, die es
// in beiden Fassungen gibt, teilt sich die Metrik (scripts/extract-invest-europe.py).

import { INVEST_EUROPE_2025, INVEST_EUROPE_VERSION, type PcTier, type TemplateDatapoint, type TemplateLevel } from "./invest-europe-2025";
import { INVEST_EUROPE_2026, INVEST_EUROPE_2026_VERSION } from "./invest-europe-2026";

export type IeVersion = typeof INVEST_EUROPE_VERSION | typeof INVEST_EUROPE_2026_VERSION;

/** Blatt der Vorlage je Ebene; bei Firmen je Größenklasse. */
export type SheetKey = PcTier | "fund" | "gp";

export type IeEdition = {
  version: IeVersion;
  levels: TemplateLevel[];
  /** Arbeitsmappe unter lib/templates, die der Export befüllt. */
  file: string;
  sheets: Record<SheetKey, string>;
  /** Minimum gilt unter dieser FTE-Zahl; Intermediate bis 250, Full darüber. */
  minimumBelowFte: number;
};

export const IE_EDITIONS: Record<IeVersion, IeEdition> = {
  "2025": {
    version: "2025",
    levels: INVEST_EUROPE_2025,
    file: "invest-europe-2025.xlsx",
    sheets: {
      minimum: "1. Minimum PC (<15 FTE)",
      intermediate: "2. Intermediate PC (15-250 FTE)",
      full: "3. Full PC (>250 FTE)",
      fund: "5. Additional - Fund level",
      gp: "6. Additional - GP level",
    },
    minimumBelowFte: 15,
  },
  "2026": {
    version: "2026",
    levels: INVEST_EUROPE_2026,
    file: "invest-europe-2026.xlsx",
    sheets: {
      minimum: "1. Minimum PC (<25 FTE)",
      intermediate: "2. Intermediate PC (25-250 FTE)",
      full: "3. Full PC (>250 FTE)",
      fund: "5. Additional - Fund level",
      gp: "6. Additional - GP level",
    },
    minimumBelowFte: 25,
  },
};

/** Neueste Fassung — für neue Zyklen und überall, wo keine Periode im Spiel ist. */
export const IE_LATEST: IeVersion = "2026";

/** Älteste zuerst. */
export const IE_VERSIONS = Object.keys(IE_EDITIONS).sort() as IeVersion[];

export function isIeVersion(v: unknown): v is IeVersion {
  return typeof v === "string" && v in IE_EDITIONS;
}

/** Fassung zu einer Versionsangabe (frameworks.version); Unbekanntes → neueste. */
export function ieEdition(version?: string | null): IeEdition {
  return isIeVersion(version) ? IE_EDITIONS[version] : IE_EDITIONS[IE_LATEST];
}

/** Gilt für Perioden, die in diesem Jahr enden: FY2025 → 2025, FY2026 und später → 2026. */
export function ieVersionForYear(year: number): IeVersion {
  let out = IE_VERSIONS[0];
  for (const v of IE_VERSIONS) if (Number(v) <= year) out = v;
  return out;
}

/** Größenklasse laut Invest Europe: Minimum unter der Grenze der Fassung, Intermediate bis 250, Full darüber. */
export function tierForFte(fte: number, version: IeVersion = IE_LATEST): PcTier {
  if (fte < IE_EDITIONS[version].minimumBelowFte) return "minimum";
  if (fte <= 250) return "intermediate";
  return "full";
}

/** FTE-Spanne einer Größenklasse als Text: „<25 FTE", „25–250 FTE", „>250 FTE". */
export function tierRange(tier: PcTier, version: IeVersion = IE_LATEST): string {
  const lim = IE_EDITIONS[version].minimumBelowFte;
  return tier === "minimum" ? `<${lim} FTE` : tier === "intermediate" ? `${lim}–250 FTE` : ">250 FTE";
}

/**
 * Fassung einer Arbeitsmappe. Zuerst an den Blattnamen (Minimum/Intermediate heißen je
 * Fassung anders); trägt die Mappe nur Blätter, die in allen Fassungen gleich heißen
 * (Full, 4–6 — etwa die Datei eines anderen Anbieters), an den Referenzen darin: die
 * Fassung mit den meisten Referenzen, die es nur in ihr gibt. Nichts Eindeutiges → null.
 */
export function ieVersionOf(sheetNames: readonly string[], refs: Iterable<string> = []): IeVersion | null {
  const have = new Set(sheetNames);
  for (const v of [...IE_VERSIONS].reverse()) {
    const s = IE_EDITIONS[v].sheets;
    if (have.has(s.minimum) || have.has(s.intermediate)) return v;
  }
  const seen = new Set(refs);
  const all = (v: IeVersion) => new Set(IE_EDITIONS[v].levels.flatMap((l) => l.datapoints.map((d) => `${l.level}:${d.ref}`)));
  const sets = new Map(IE_VERSIONS.map((v) => [v, all(v)]));
  let best: IeVersion | null = null;
  let bestHits = 0;
  for (const v of IE_VERSIONS) {
    const others = IE_VERSIONS.filter((o) => o !== v).map((o) => sets.get(o)!);
    const hits = [...sets.get(v)!].filter((r) => seen.has(r) && !others.some((o) => o.has(r))).length;
    if (hits > bestHits) [best, bestHits] = [v, hits];
  }
  return best;
}

/** Referenz der Vorlage → Datenpunkt, je Ebene einer Fassung. */
export function datapointsByRef(version: IeVersion, level: TemplateLevel["level"]): Map<string, TemplateDatapoint> {
  const lv = IE_EDITIONS[version].levels.find((l) => l.level === level);
  return new Map((lv?.datapoints ?? []).map((d) => [d.ref, d]));
}
