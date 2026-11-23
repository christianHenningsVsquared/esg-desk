// Import durch den VC: eine ausgefüllte Invest-Europe-Mappe
// des ganzen Fonds — Blatt 4 „Aggregated PC level" (je Firma eine Spalte), Blatt 5
// (Fonds) und 6 (GP) — als mandanteneigene Werte (int_esg.tenant_values). Sie gelten
// nur für den eigenen Mandanten; die Firma und andere VCs sehen sie nicht.
// Umrechnung wie beim Firmen-Import (lib/import/preview.ts): Vorlage in ihren
// Einheiten (Millionen, GWh) → Einheit der App, Auswahltexte → Auswahl der App.
import "server-only";

import ExcelJS from "exceljs";

import { MASTER_KEYS } from "@lib/company-id";
import { esgDb } from "@lib/db/client";
import { listDatapoints, listMappingsByDatapoint } from "@lib/db/frameworks";
import { listMetrics } from "@lib/db/metrics";
import { approvedVersionsForUnit, formatValue, parseValue, type TypedValue } from "@lib/db/values";
import type { MetricRow, OrgUnitRow } from "@lib/db/types";
import { asExcelBuffer, detectIeVersion, locateColumns } from "@lib/export/invest-europe-xlsx";
import { IE_EDITIONS, IE_LATEST, type IeVersion } from "@lib/templates/invest-europe";
import { parseFormula } from "@lib/formula";
import { matchChoice } from "@lib/import/preview";

export type Level = "pc" | "fund" | "gp";
const FRAMEWORKS: Record<Level, string[]> = {
  pc: ["invest_europe_pc", "sfdr_pai"],
  fund: ["invest_europe_fund"],
  gp: ["invest_europe_gp"],
};
const AGGREGATED = "4. Aggregated PC level";
const MASTER = new Set<string>(Object.values(MASTER_KEYS));

type Cell = string | number;
/** Eine Spalte aus Blatt 4 bzw. die Antwortspalte von Blatt 5/6. */
export type ReadBlock = { label: string; name: string | null; identifier: string | null; rows: { ref: string; value: Cell }[] };
/** version: Fassung der Mappe laut Blattnamen — die Referenzen gelten in ihr. */
export type FundWorkbook = { version: IeVersion; companies: (ReadBlock & { col: number })[]; fund: ReadBlock | null; gp: ReadBlock | null };

function cellValue(v: ExcelJS.CellValue): Cell | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("").trim() || null;
    if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text).trim() || null;
  }
  return null;
}
const isNa = (v: Cell) => typeof v === "string" && /^n\/?a$/i.test(v);
/** Anleitungszeilen der Vorlage („Please select Y/N for each policy:“) sind keine Antworten. */
const isInstruction = (v: Cell) => typeof v === "string" && /^please (select|specify|indicate)\b.*:\s*$/i.test(v);

/** Blatt 4: Kopfzeile mit „Reference“ und „PC #1 …“; je Spalte eine Firma (0.1.1 Name, 0.1.2 Kennung). */
function readAggregated(ws: ExcelJS.Worksheet): (ReadBlock & { col: number })[] {
  let headerRow = 0;
  let refCol = 0;
  const pcCols: { col: number; label: string }[] = [];
  for (let r = 1; r <= 12 && !headerRow; r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const t = String(cellValue(cell.value) ?? "");
      if (t === "Reference") refCol = col;
      if (/^PC #\d+$/.test(t)) pcCols.push({ col, label: t });
    });
    if (refCol && pcCols.length) headerRow = r;
    else pcCols.length = 0;
  }
  if (!headerRow) return [];
  const blocks = pcCols.map(({ col, label }) => ({ col, label, name: null as string | null, identifier: null as string | null, rows: [] as { ref: string; value: Cell }[] }));
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n <= headerRow) return;
    const ref = String(cellValue(row.getCell(refCol).value) ?? "").trim();
    if (!/^(\d+(\.\d+)+|PAI .+)$/.test(ref)) return;
    for (const b of blocks) {
      const cell = row.getCell(b.col);
      if (cell.isMerged) continue;
      const v = cellValue(cell.value);
      if (v === null || isNa(v) || isInstruction(v)) continue;
      if (ref === "0.1.1") b.name = String(v);
      if (ref === "0.1.2") b.identifier = String(v);
      b.rows.push({ ref, value: v });
    }
  });
  return blocks.filter((b) => b.rows.length > 0);
}

/** Blatt 5/6: Spalte „Answer [Current reporting period]“. */
function readAnswerSheet(ws: ExcelJS.Worksheet, label: string): ReadBlock | null {
  const cols = locateColumns(ws);
  if (!cols) return null;
  const rows: { ref: string; value: Cell }[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n <= cols.headerRow) return;
    const ref = String(cellValue(row.getCell(cols.refCol).value) ?? "").trim();
    if (!/^\d+(\.\d+)+$/.test(ref)) return;
    const cell = row.getCell(cols.answerCol);
    if (cell.isMerged) return;
    const v = cellValue(cell.value);
    if (v === null || isNa(v) || isInstruction(v)) return;
    rows.push({ ref, value: v });
  });
  return rows.length ? { label, name: null, identifier: null, rows } : null;
}

export async function readFundWorkbook(buf: Uint8Array): Promise<FundWorkbook | { error: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(asExcelBuffer(buf));
  } catch {
    return { error: "The file could not be read as an Excel workbook." };
  }
  // Fassung an den Firmenblättern (2026: <25 FTE statt <15 FTE), sonst an den Referenzen
  // in Blatt 4–6 (die heißen in beiden gleich); nichts Eindeutiges → die neueste.
  const version = detectIeVersion(wb) ?? IE_LATEST;
  const SHEET_FOR = IE_EDITIONS[version].sheets;
  const agg = wb.getWorksheet(AGGREGATED);
  const fundWs = wb.getWorksheet(SHEET_FOR.fund);
  const gpWs = wb.getWorksheet(SHEET_FOR.gp);
  if (!agg && !fundWs && !gpWs) {
    return { error: `This doesn't look like an Invest Europe workbook — no sheet “${AGGREGATED}”, “${SHEET_FOR.fund}” or “${SHEET_FOR.gp}”.` };
  }
  return {
    version,
    companies: agg ? readAggregated(agg) : [],
    fund: fundWs ? readAnswerSheet(fundWs, "Fund level") : null,
    gp: gpWs ? readAnswerSheet(gpWs, "GP level") : null,
  };
}

// ─── Zuordnung der Firmen ────────────────────────────────────────────────

/** Wie int_esg.norm_company_name: klein, ohne Satzzeichen und Rechtsform am Ende. */
export function normName(p: string | null | undefined): string {
  const x = (p ?? "").toLowerCase().replace(/[^a-z0-9äöüßéèáàíóúñçøåæ]+/g, " ").replace(/\s+/g, " ");
  return x
    .replace(/(\s+(gmbh co kg|gmbh co kgaa|gmbh|ug haftungsbeschränkt|ug|ag|kg|se|sa|sas|sasu|sarl|srl|spa|bv|nv|ab|as|aps|oy|oyj|uab|kft|zrt|sp z o o|ltd|limited|llc|inc|corp|plc|lp))+\s*$/g, "")
    .trim();
}
const normId = (p: string | null | undefined) => (p ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Firma der eigenen Fonds zu einer Spalte: zuerst über die Kennung (auch als Teil, „SIREN: 983 …“), dann über den Namen. */
export function matchCompany(block: ReadBlock, companies: OrgUnitRow[]): { id: string; by: "identifier" | "name" } | null {
  const id = normId(block.identifier);
  if (id.length >= 5) {
    const hit = companies.find((c) => {
      const own = normId(c.id_number);
      return own.length >= 5 && (own === id || id.includes(own) || own.includes(id));
    });
    if (hit) return { id: hit.id, by: "identifier" };
  }
  const n = normName(block.name);
  if (n) {
    const hits = companies.filter((c) => normName(c.name) === n);
    if (hits.length === 1) return { id: hits[0].id, by: "name" };
  }
  return null;
}

// ─── Fragen der Vorlage und Umrechnung ───────────────────────────────────

/**
 * Referenz der Vorlage → Kennzahl, je Ebene (über Datenpunkt und Zuordnung), dazu die
 * Skalierung App → Vorlage (z. B. Betrag → Millionen 1e-6) aus der Zuordnung.
 * Je Fassung: eine 2025er-Mappe liest nach 2025er-Referenzen, eine 2026er nach 2026er —
 * die Kennzahl ist für dieselbe Frage in beiden dieselbe.
 */
export async function templateMetrics(level: Level, version: IeVersion): Promise<{ byRef: Map<string, MetricRow>; scale: Map<string, number> }> {
  const db = await esgDb();
  const { data: fws } = await db.from("frameworks").select("id, key, version").in("key", FRAMEWORKS[level]).eq("version", version);
  const seen = new Set<string>();
  const metrics = new Map(((await listMetrics({ includeInactive: true })).data ?? []).map((m) => [m.id, m]));
  const out = new Map<string, MetricRow>();
  const scale = new Map<string, number>();
  for (const f of (fws ?? []) as { id: string; key: string }[]) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    const [dps, maps] = await Promise.all([listDatapoints(f.id), listMappingsByDatapoint(f.id)]);
    for (const dp of dps.data ?? []) {
      const map = maps.data?.[dp.id]?.[0];
      const full = map ? metrics.get(map.metric.id) : undefined;
      if (full && !out.has(dp.code)) out.set(dp.code, full);
      const sc = (map?.transform as { scale?: unknown } | null | undefined)?.scale;
      if (typeof sc === "number" && sc !== 0 && !scale.has(dp.code)) scale.set(dp.code, sc);
    }
  }
  return { byRef: out, scale };
}

export type ImportState = "fill" | "same" | "differs" | "covered" | "invalid" | "calculated" | "master" | "unknown" | "duplicate";
export type ImportItem = { ref: string; question: string; metricId: string | null; raw: string; display: string; state: ImportState; reason?: string; old?: string };

const sameValue = (a: TypedValue, b: TypedValue) =>
  JSON.stringify([a.value_number === null ? null : Number(a.value_number), a.value_text, a.value_bool, a.value_date, a.value_json]) ===
  JSON.stringify([b.value_number === null ? null : Number(b.value_number), b.value_text, b.value_bool, b.value_date, b.value_json]);

/** Wert aus der Datei → Eingabe der App („raw", wie man sie tippen würde) oder Grund, warum nicht. */
function toRaw(metric: MetricRow, ref: string, value: Cell, scale: Map<string, number>): { raw: string } | { error: string } {
  if (metric.value_type === "number") {
    const n = typeof value === "number" ? value : Number(String(value).replace(/\s/g, "").replace(",", "."));
    if (Number.isNaN(n)) return { error: "Not a number" };
    const s = scale.get(ref);
    return { raw: String(s ? Number((n / s).toPrecision(12)) : n) };
  }
  if (metric.value_type === "choice") {
    const choices = Array.isArray(metric.choices) ? (metric.choices as string[]) : [];
    const hit = choices.length ? matchChoice(String(value), choices) : String(value);
    return hit ? { raw: hit } : { error: "Not one of the options of this question" };
  }
  if (metric.value_type === "boolean") {
    const t = String(value);
    return { raw: /^(y|yes|true|1|ja)$/i.test(t) ? "yes" : /^(n|no|false|0|nein)$/i.test(t) ? "no" : t };
  }
  return { raw: String(value) };
}

/** Vorschau einer Spalte bzw. eines Blatts für eine Einheit und Periode. */
export async function previewBlock(input: {
  block: ReadBlock;
  unitId: string;
  periodId: string;
  tenantId: string;
  byRef: Map<string, MetricRow>;
  scale: Map<string, number>;
}): Promise<ImportItem[]> {
  const db = await esgDb();
  const [{ data: own }, approved] = await Promise.all([
    db.from("tenant_values").select("metric_id, value_number, value_text, value_bool, value_date, value_json").eq("tenant_id", input.tenantId).eq("org_unit_id", input.unitId).eq("period_id", input.periodId),
    approvedVersionsForUnit(input.unitId, input.periodId),
  ]);
  const ownBy = new Map(((own ?? []) as (TypedValue & { metric_id: string })[]).map((v) => [v.metric_id, v]));
  const approvedMetrics = new Set([...(approved.data?.values() ?? [])].map((v) => v.metric_id));

  const items: ImportItem[] = [];
  const seen = new Map<string, string>(); // Kennzahl → erste Referenz in dieser Spalte
  for (const r of input.block.rows) {
    const metric = input.byRef.get(r.ref);
    if (metric && seen.has(metric.id)) {
      items.push({ ref: r.ref, question: metric.name, metricId: null, raw: String(r.value), display: String(r.value), state: "duplicate", reason: `Same KPI as ${seen.get(metric.id)} — that value is used` });
      continue;
    }
    if (metric) seen.set(metric.id, r.ref);
    const base = { ref: r.ref, question: metric?.name ?? "", metricId: metric?.id ?? null, raw: String(r.value), display: String(r.value) };
    if (!metric) {
      items.push({ ...base, state: "unknown", reason: "No question with this reference" });
      continue;
    }
    if (MASTER.has(metric.key)) {
      items.push({ ...base, state: "master", reason: "Master data — managed under Organisation" });
      continue;
    }
    const f = parseFormula(metric.formula);
    if (f && f.op !== "copy") {
      items.push({ ...base, state: "calculated", reason: "Calculated from other answers" });
      continue;
    }
    const conv = toRaw(metric, r.ref, r.value, input.scale);
    if ("error" in conv) {
      items.push({ ...base, state: "invalid", reason: conv.error });
      continue;
    }
    const choices = Array.isArray(metric.choices) ? (metric.choices as string[]) : undefined;
    const parsed = parseValue(metric.value_type, conv.raw, "en", choices);
    if ("error" in parsed) {
      items.push({ ...base, raw: conv.raw, state: "invalid", reason: parsed.error });
      continue;
    }
    const display = formatValue(parsed.value, { unit: metric.unit }, "en");
    const prev = ownBy.get(metric.id);
    if (approvedMetrics.has(metric.id)) {
      items.push({ ...base, raw: conv.raw, display, state: "covered", reason: "You approved the company's own answer — that one is used" });
    } else if (!prev) {
      items.push({ ...base, raw: conv.raw, display, state: "fill" });
    } else {
      const old = formatValue(prev, { unit: metric.unit }, "en");
      items.push({ ...base, raw: conv.raw, display, old, state: sameValue(parsed.value, prev) ? "same" : "differs" });
    }
  }
  return items;
}

