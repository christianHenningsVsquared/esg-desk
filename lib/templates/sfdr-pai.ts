// SFDR PAI als eigenes, fest verankertes Rahmenwerk.
//
// Die Invest-Europe-Vorlage enthält auf PC-Ebene einen SFDR-PAI-Teil (Codes
// „PAI …"). Er wird beim Import als eigenes Rahmenwerk angelegt, damit eine
// Kampagne Invest Europe auch OHNE PAIs abfragen kann (z. B. Art.-6-Fonds).
// Die Datenpunkte zeigen auf dieselben Metriken wie die Hauptfragen (PAI 1.1 =
// 2.2.3 …) — die Firma beantwortet eine Kennzahl weiterhin nur einmal.
import type { TemplateLevel } from "./invest-europe-2025";

export const SFDR_PAI_KEY = "sfdr_pai";
export const SFDR_PAI_NAME = "SFDR PAI — Portfolio Company (RTS Annex I, Table 1)";

export function isPaiCode(code: string): boolean {
  return /^PAI\s/.test(code);
}

/** PC-Ebene aufteilen: Invest Europe ohne PAI-Teil + SFDR PAI. */
export function splitSfdrPai(levels: TemplateLevel[]): TemplateLevel[] {
  return levels.flatMap((l) => {
    if (l.frameworkKey !== "invest_europe_pc") return [l];
    const pai = l.datapoints.filter((d) => isPaiCode(d.ref));
    if (pai.length === 0) return [l];
    return [
      { ...l, datapoints: l.datapoints.filter((d) => !isPaiCode(d.ref)) },
      {
        ...l,
        frameworkKey: SFDR_PAI_KEY,
        name: SFDR_PAI_NAME,
        description: "Principal adverse impact indicators for investee companies (SFDR RTS Annex I, Table 1). Asked in addition to Invest Europe when the fund reports PAIs.",
        datapoints: pai,
      },
    ];
  });
}
