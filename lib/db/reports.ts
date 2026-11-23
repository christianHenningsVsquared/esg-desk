// Antworten für die Invest-Europe-Vorlage (Reports, SPEC §2.8/§2.18).
//
// Seit 2026-10-09 gibt es keine Berichtsobjekte mit Snapshot mehr: Reports
// exportiert direkt aus den freigegebenen Antworten (lib/export/ie-answers.ts,
// lib/export/data-export.ts). Die Tabellen reports/report_snapshots/
// report_narratives bleiben im Schema, bis das Abschluss-Audit über sie entscheidet.

import { esgDb, type Loaded } from "./client";
import { getFramework, listDatapoints, listMappingsByDatapoint } from "./frameworks";
import { approvedVersionsForUnit, listValuesForUnit, tenantValuesFor } from "./values";
import { toCell, type CellValue } from "@lib/export/invest-europe-xlsx";
import type { ReportRow } from "./types";

/**
 * Antworten für den xlsx-Export sammeln: Datenpunkt-Referenz → Wert der
 * berichtenden Einheit.
 *
 * Bewußt die **eigenen** Werte der Einheit, nicht die Aggregation über den
 * Teilbaum. Das Invest-Europe-Blatt fragt ein konkretes Unternehmen, und eine
 * aufsummierte Zahl an dieser Stelle wäre eine andere Aussage als die, nach
 * der gefragt wird.
 *
 * Nur freigegebene Werte, gleiche Regel wie im gerenderten Bericht — sonst
 * enthielte die exportierte Mappe Zahlen, die die Bildschirmansicht nicht
 * zeigt.
 */
export async function collectTemplateAnswers(
  report: ReportRow,
  /**
   * approved (Standard): was der eigene Mandant freigegeben hat, plus seine importierten Werte.
   * own: die aktuellen Antworten der Firma selbst – für den Export auf der Firmenseite
   *; submittedOnly lässt Entwürfe weg.
   */
  opts: { source?: "approved" | "own"; submittedOnly?: boolean } = {},
): Promise<Loaded<{ answers: Map<string, CellValue>; raw: Map<string, CellValue>; approved: number; pending: number; missing: number }>> {
  const [dps, maps, values] = await Promise.all([
    listDatapoints(report.framework_id),
    listMappingsByDatapoint(report.framework_id),
    listValuesForUnit(report.org_unit_id, report.period_id),
  ]);
  if (dps.error) return { data: null, error: dps.error };
  if (maps.error) return { data: null, error: maps.error };
  if (values.error) return { data: null, error: values.error };
  // Seit 2026-10-08 steht der PAI-Teil der IE-Mappe im eigenen Rahmenwerk sfdr_pai
  // (lib/templates/sfdr-pai.ts) — für den PC-Export mitlesen.
  const fw = await getFramework(report.framework_id);
  if (fw.data?.key === "invest_europe_pc") {
    const db = await esgDb();
    const { data: pai } = await db.from("frameworks").select("id").eq("key", "sfdr_pai").eq("version", fw.data.version).maybeSingle();
    if (pai) {
      const [pdps, pmaps] = await Promise.all([listDatapoints((pai as { id: string }).id), listMappingsByDatapoint((pai as { id: string }).id)]);
      if (pdps.data) dps.data.push(...pdps.data);
      if (pmaps.data) Object.assign(maps.data, pmaps.data);
    }
  }

  const byMetric = new Map(values.data.map((v) => [v.metric_id, v]));

  if (opts.source === "own") {
    const answers = new Map<string, CellValue>();
    const raw = new Map<string, CellValue>();
    let approved = 0;
    let pending = 0;
    let missing = 0;
    for (const dp of dps.data) {
      const mapped = maps.data[dp.id] ?? [];
      const metric = mapped[0]?.metric;
      const value = metric ? byMetric.get(metric.id) : undefined;
      if (!value) {
        missing++;
        continue;
      }
      if (opts.submittedOnly && value.status === "draft") {
        pending++;
        continue;
      }
      answers.set(dp.code, toCell(value, mapped[0]?.transform));
      raw.set(dp.code, toCell(value));
      approved++;
    }
    return { data: { answers, raw, approved, pending, missing }, error: null };
  }
  // Schritt 2: „freigegeben" = vom eigenen Mandanten freigegebene Version (nicht der aktuelle Stand).
  const approvedVersions = await approvedVersionsForUnit(report.org_unit_id, report.period_id);
  if (approvedVersions.error) return { data: null, error: approvedVersions.error };
  // Mandanteneigene Werte (Import durch den VC) füllen, wo keine freigegebene Antwort der Firma vorliegt.
  const own = (await tenantValuesFor([report.org_unit_id], report.period_id)).get(report.org_unit_id) ?? new Map();
  const answers = new Map<string, CellValue>();
  // Ohne Umrechnung der Vorlage (MRF: Beträge ohne „Millionen“, 2026-10-09).
  const raw = new Map<string, CellValue>();
  let approved = 0;
  let pending = 0;
  let missing = 0;

  for (const dp of dps.data) {
    const mapped = maps.data[dp.id] ?? [];
    // 1:1 aus dem Vorlagen-Import. Sind mehrere Metriken zugeordnet, nimmt der
    // Export die erste — mehrere Werte in eine Zelle zu falten wäre geraten.
    const metric = mapped[0]?.metric;
    const value = metric ? byMetric.get(metric.id) : undefined;
    const ver = value ? approvedVersions.data.get(value.id) : undefined;
    const imported = !ver && metric ? own.get(metric.id) : undefined;
    if (imported) {
      answers.set(dp.code, toCell(imported, mapped[0]?.transform));
      raw.set(dp.code, toCell(imported));
      approved++;
      continue;
    }
    if (!value) {
      missing++;
      continue;
    }
    if (!ver) {
      pending++;
      continue;
    }
    answers.set(dp.code, toCell(ver, mapped[0]?.transform));
    raw.set(dp.code, toCell(ver));
    approved++;
  }

  return { data: { answers, raw, approved, pending, missing }, error: null };
}
