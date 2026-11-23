// Antworten für die Invest-Europe-Exporte (Reports, 2026-10-09).
//
// Ohne Berichtsobjekt: gelesen wird direkt, was der eigene Mandant freigegeben
// hat (inkl. eigener Korrekturen) — je Einheit das Blatt ihrer Ebene, bei Firmen
// samt der PAI-Zeilen, die die Vorlage im Firmenblatt und in Blatt 4 führt.
import "server-only";

import { masterPrefill } from "@lib/company-id";
import { esgDb } from "@lib/db/client";
import { ieFrameworkIds, ieVersionForPeriod } from "@lib/ie-version";
import { listPeriods } from "@lib/db/periods";
import { collectTemplateAnswers } from "@lib/db/reports";
import type { CellValue, SheetKey } from "@lib/export/invest-europe-xlsx";
import type { OrgUnitRow, ReportingPeriodRow, ReportRow } from "@lib/db/types";
import type { IeVersion } from "@lib/templates/invest-europe";

const FRAMEWORK_FOR: Record<"company" | "fund" | "manager", string> = {
  company: "invest_europe_pc",
  fund: "invest_europe_fund",
  manager: "invest_europe_gp",
};

/** Blatt der Vorlage für eine Einheit; Firmen nach Größenklasse (ohne Klasse: Minimum, wie beim Versand). */
export function sheetForUnit(unit: Pick<OrgUnitRow, "kind" | "pc_tier">): SheetKey | null {
  if (unit.kind === "fund") return "fund";
  if (unit.kind === "manager") return "gp";
  if (unit.kind === "company") return (unit.pc_tier ?? "minimum") as SheetKey;
  return null;
}


/** answers: in den Einheiten der Vorlage; raw: wie in der App erfasst (ohne Umrechnung). */
export type UnitAnswers = { answers: Map<string, CellValue>; raw: Map<string, CellValue>; approved: number; pending: number; missing: number };

/**
 * Freigegebene Antworten einer Einheit in der Periode, nach Referenz der Vorlage („0.1.1“, „PAI 5.2“).
 * Firmenname, Kennung, Land und NACE (0.1.1–0.1.6) ergänzt aus den Stammdaten, wo keine
 * freigegebene Antwort vorliegt — wie die Vorbelegung im Fragebogen.
 */
export async function ieAnswers(
  unit: OrgUnitRow,
  periodId: string,
  opts: {
    source?: "approved" | "own";
    submittedOnly?: boolean;
    /**
     * Fassung der Vorlage, nach deren Fragen gelesen wird. Ohne Angabe die der Periode.
     * Die Vorperiode wird in der Fassung der aktuellen gelesen — Werte hängen an der
     * Metrik, die Referenzen müssen zum Blatt passen, das gerade befüllt wird.
     */
    version?: IeVersion;
  } = {},
): Promise<UnitAnswers | null> {
  const key = FRAMEWORK_FOR[unit.kind as keyof typeof FRAMEWORK_FOR];
  if (!key) return null;
  const fw = (await ieFrameworkIds(opts.version ?? (await ieVersionForPeriod(periodId)))).get(key);
  if (!fw) return null;
  // collectTemplateAnswers liest nur Rahmenwerk, Einheit und Periode.
  const res = await collectTemplateAnswers({ framework_id: fw, org_unit_id: unit.id, period_id: periodId } as ReportRow, opts);
  if (res.error) return null;
  for (const [key, raw] of Object.entries(masterPrefill(unit))) {
    const ref = key.replace(/^ie2025_pc_/, "").replace(/_/g, ".");
    if (!res.data.answers.has(ref)) res.data.answers.set(ref, raw);
    if (!res.data.raw.has(ref)) res.data.raw.set(ref, raw);
  }
  return res.data;
}

/** Die Periode, die zuletzt vor dieser endet (Spalte „Previous reporting period“). */
export async function previousPeriod(period: ReportingPeriodRow): Promise<ReportingPeriodRow | null> {
  return (
    ((await listPeriods()).data ?? [])
      .filter((p) => p.ends_on < period.starts_on)
      .sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0] ?? null
  );
}

/**
 * Portfoliofirmen, die ein Fonds in der Periode erhoben hat (laut Kampagne),
 * alphabetisch — Spalten von Blatt 4 und Umfang des Datenexports.
 */
export async function fundCompanies(fundId: string, periodId: string): Promise<OrgUnitRow[]> {
  const db = await esgDb();
  const { data: reqs } = await db.from("data_requests").select("id").eq("scope_org_unit_id", fundId).eq("period_id", periodId);
  const ids = ((reqs ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return [];
  const { data: items } = await db.from("request_items").select("org_unit_id").in("request_id", ids);
  const unitIds = [...new Set(((items ?? []) as { org_unit_id: string }[]).map((i) => i.org_unit_id))];
  if (unitIds.length === 0) return [];
  const { data: units } = await db
    .from("org_units")
    .select("id, parent_id, kind, name, slug, country_code, sector_nace, ownership_pct, core_investment_id, pc_tier, manager_id, id_system, id_number, email_domains, pai_defaults, path, is_active, created_at, updated_at, created_by")
    .in("id", unitIds)
    .eq("kind", "company");
  return ((units ?? []) as OrgUnitRow[]).sort((a, b) => a.name.localeCompare(b.name));
}

/** Dateiname ohne Sonderzeichen. */
export function fileSlug(...parts: string[]): string {
  return parts.join("_").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/-+/g, "-");
}
