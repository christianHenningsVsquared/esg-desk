// SFDR-Einstufung eines Fonds = Antwort auf Invest-Europe-Fondsfrage 1.1.1
// („How is the fund marketed under the EU SFDR?"). Auswahl wie in der Vorlage.
export const SFDR_METRIC = "ie2025_fund_1_1_1";
export const SFDR_CLASSES = ["Article 6", "Article 8", "Article 9", "Not in scope of SFDR"] as const;

/** PAI-Tabellen vorbelegt: an bei Artikel 8/9 und solange nichts erfasst ist. */
export function paiOnFor(cls: string | null): boolean {
  return cls === null || cls === "Article 8" || cls === "Article 9";
}
