// Welche Fassung der Invest-Europe-Vorlage für eine Periode gilt (2026-10-27).
//
// 1. Läuft in der Periode schon eine Invest-Europe-Kampagne, deren Fassung — eine
//    nachgemeldete Firma landet sonst in einer anderen Fassung als der Rest des Zyklus.
// 2. Sonst das Jahr, in dem die Periode endet: FY2025 → 2025, FY2026 → 2026.
//
// Die Rahmenwerke einer Fassung (PC, Fonds, GP und der PAI-Teil der PC-Ebene)
// tragen die Fassung als frameworks.version.
import "server-only";

import { esgDb } from "@lib/db/client";
import { IE_LATEST, ieVersionForYear, isIeVersion, type IeVersion } from "@lib/templates/invest-europe";

/** Rahmenwerke, die es je Fassung gibt (frameworks.key). */
export const IE_FRAMEWORK_KEYS = ["invest_europe_pc", "invest_europe_fund", "invest_europe_gp", "sfdr_pai"] as const;

export function isIeFrameworkKey(key: string): boolean {
  return (IE_FRAMEWORK_KEYS as readonly string[]).includes(key);
}

export async function ieVersionForPeriod(periodId: string): Promise<IeVersion> {
  const db = await esgDb();
  const [reqs, period] = await Promise.all([
    db.from("data_requests").select("frameworks!inner(key, version)").eq("period_id", periodId).in("frameworks.key", [...IE_FRAMEWORK_KEYS]),
    db.from("reporting_periods").select("ends_on").eq("id", periodId).maybeSingle(),
  ]);
  type Row = { frameworks: { key: string; version: string } | { key: string; version: string }[] | null };
  const pinned = ((reqs.data ?? []) as unknown as Row[])
    .flatMap((r) => (Array.isArray(r.frameworks) ? r.frameworks : r.frameworks ? [r.frameworks] : []))
    .map((f) => f.version)
    .filter(isIeVersion)
    .sort();
  if (pinned.length > 0) return pinned[pinned.length - 1];
  const endsOn = (period.data as { ends_on: string } | null)?.ends_on;
  return endsOn ? ieVersionForYear(Number(endsOn.slice(0, 4))) : IE_LATEST;
}

/** frameworks.key → id der Invest-Europe-Rahmenwerke einer Fassung. */
export async function ieFrameworkIds(version: IeVersion): Promise<Map<string, string>> {
  const db = await esgDb();
  const { data } = await db.from("frameworks").select("id, key").in("key", [...IE_FRAMEWORK_KEYS]).eq("version", version);
  return new Map(((data ?? []) as { id: string; key: string }[]).map((f) => [f.key, f.id]));
}
