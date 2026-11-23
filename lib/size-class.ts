// Größenklasse ↔ gemeldete FTE (TODO 11, 2026-10-09).
//
// Die Klasse legt der Manager fest (Portfolio & Scope). Die App warnt, wenn die
// zuletzt gemeldeten FTE (IE 0.1.7) zu einer anderen Klasse gehören — in der
// Review queue an der FTE-Antwort (mit „Übernehmen“), im Assistenten (Schritt 4)
// und neben dem Feld in Portfolio & Scope.

import "server-only";

import { esgDb } from "@lib/db/client";
import { PC_TIER_LABELS, type PcTier } from "@lib/db/types";

export const FTE_KEY = "ie2025_pc_0_1_7";

// Größenklasse laut Invest Europe — Grenze je Fassung der Vorlage: 2025 Minimum
// unter 15 FTE, ab 2026 unter 25 (lib/templates/invest-europe.ts). Ohne Fassung
// die neueste: der Hinweis gilt dem nächsten Zyklus.
import { tierForFte } from "@lib/templates/invest-europe";
export { tierForFte };

/** Kurzname ohne Klammer: „Intermediate“. */
export function tierName(tier: PcTier): string {
  return PC_TIER_LABELS[tier].replace(/\s*\(.*\)$/, "");
}

export type LatestFte = { fte: number; periodLabel: string; suggested: PcTier };

/**
 * Zuletzt gemeldete FTE je Firma (eingereicht oder freigegeben, jüngste Periode).
 * RLS: nur Firmen, die der Aufrufer sieht.
 */
export async function latestFte(companyIds: string[]): Promise<Map<string, LatestFte>> {
  const out = new Map<string, LatestFte>();
  if (companyIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("metric_values")
    .select("org_unit_id, value_number, status, metrics!inner(key), reporting_periods!inner(label, ends_on)")
    .eq("metrics.key", FTE_KEY)
    .in("org_unit_id", companyIds)
    .in("status", ["submitted", "in_review", "approved"]);
  type Row = { org_unit_id: string; value_number: number | null; reporting_periods: { label: string; ends_on: string } };
  const rows = ((data ?? []) as unknown as Row[])
    .filter((r) => r.value_number !== null)
    .sort((a, b) => b.reporting_periods.ends_on.localeCompare(a.reporting_periods.ends_on));
  for (const r of rows) {
    if (out.has(r.org_unit_id)) continue;
    const fte = Number(r.value_number);
    out.set(r.org_unit_id, { fte, periodLabel: r.reporting_periods.label, suggested: tierForFte(fte) });
  }
  return out;
}
