// Pflicht-KPIs je VC unabhängig von der Größenklasse (TODO 33, 2026-10-09).
// Ein VC legt auf der Seite „Invest Europe — Portfolio Company“ fest, welche Fragen
// er jeder Firma stellt, auch wenn die Größenklasse sie nicht vorsieht. Gespeichert
// als Codes der Vorlage am Manager (org_units.always_ask), z. B. {2.2.3, 4.1.1}.
// Folgefragen gehören dazu: „2.2.3“ deckt auch 2.2.3.1 usw. ab.
import { IE_EDITIONS, IE_LATEST, type IeVersion } from "@lib/templates/invest-europe";
import type { TemplateDatapoint } from "@lib/templates/invest-europe-2025";
import { isPaiCode } from "@lib/templates/sfdr-pai";
import type { PcTier } from "@lib/db/types";

/** Deckt die Auswahl diesen Code ab (selbst oder als Folgefrage)? */
export function alwaysAsked(code: string, selected: readonly string[] | null | undefined): boolean {
  return (selected ?? []).some((c) => code === c || code.startsWith(`${c}.`));
}

type PcDatapoint = TemplateDatapoint;

/** Invest-Europe-Fragen der Firmenebene ohne PAI-Teil, in einer Fassung der Vorlage. */
export function pcDatapoints(version: IeVersion = IE_LATEST): PcDatapoint[] {
  return IE_EDITIONS[version].levels.find((l) => l.level === "pc")!.datapoints.filter((d) => !isPaiCode(d.ref));
}

/**
 * Wählbare Fragen: nicht in allen drei Größenklassen gefragt. Je Fragenfamilie nur
 * die oberste (die Folgefragen kommen automatisch mit), mit ihrer Zahl an Folgefragen.
 */
export function alwaysAskCandidates(version: IeVersion = IE_LATEST): { d: PcDatapoint; followUps: number }[] {
  const all: PcTier[] = ["minimum", "intermediate", "full"];
  const partial = pcDatapoints(version).filter((d) => !all.every((t) => d.tiers.includes(t)));
  const refs = partial.map((d) => d.ref);
  const roots = partial.filter((d) => !refs.some((r) => r !== d.ref && d.ref.startsWith(`${r}.`)));
  return roots.map((d) => ({ d, followUps: partial.filter((x) => x.ref.startsWith(`${d.ref}.`)).length }));
}

/** Zusätzliche Fragen für eine Größenklasse durch die Auswahl (für die Anzeige in New campaign). */
export function extraForTier(tier: PcTier, selected: readonly string[] | null | undefined, version: IeVersion = IE_LATEST): number {
  if (!selected?.length) return 0;
  return pcDatapoints(version).filter((d) => !d.tiers.includes(tier) && alwaysAsked(d.ref, selected)).length;
}
