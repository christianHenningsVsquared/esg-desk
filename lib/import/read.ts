// Import (Firmenseite, 2026-10-09): Antworten aus einer bei einem anderen
// Anbieter ausgefüllten Invest-Europe-Mappe (xlsx) oder einer MRF-CSV lesen —
// nach Referenz der Vorlage („0.1.9“, „PAI 5.2“). Umrechnung und Abgleich mit dem
// Fragebogen macht lib/import/preview.ts.
import "server-only";

import ExcelJS from "exceljs";

import { IeTemplateMissingError, loadMrfSpec } from "@lib/templates/ie-files";
import { asExcelBuffer, detectIeVersion, locateColumns, type SheetKey } from "@lib/export/invest-europe-xlsx";
import { IE_EDITIONS, type IeVersion } from "@lib/templates/invest-europe";

/** Ein gelesener Wert. `unit`: Einheit laut Datei (MRF) — für Beträge vs. GWh. */
export type ReadRow = { ref: string; value: string | number; unit: string | null };
export type ReadResult = {
  format: "xlsx" | "mrf";
  /** Blatt (xlsx) bzw. Ebene (MRF), aus dem gelesen wurde. */
  source: string;
  rows: ReadRow[];
  /** In der Datei als „nicht verfügbar / nicht anwendbar“ markiert oder leer. */
  skipped: number;
  /** Von Formeln der Vorlage berechnet (xlsx) — nicht übernommen. */
  formulas?: number;
  /** Fassung der Mappe (xlsx, an den Blattnamen): in ihr gelten die Referenzen. */
  version?: IeVersion;
};

function cellValue(v: ExcelJS.CellValue): string | number | null {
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

/**
 * Invest-Europe-Mappe: Spalte „Answer [Current reporting period]“ des Firmenblatts.
 * Bevorzugt das Blatt der Größenklasse; ist es leer, das Firmenblatt mit den meisten Antworten.
 */
export async function readInvestEuropeWorkbook(buf: Uint8Array, preferred: SheetKey): Promise<ReadResult | { error: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(asExcelBuffer(buf));
  } catch {
    return { error: "The file could not be read as an Excel workbook." };
  }
  // 2025er und 2026er Mappen: Fassung an den Firmenblättern (<15 / <25 FTE) oder den Referenzen.
  const version = detectIeVersion(wb);
  if (!version) return { error: "This doesn't look like the Invest Europe template — no portfolio company sheets of the 2025 or 2026 edition were found." };
  const SHEET_FOR = IE_EDITIONS[version].sheets;
  const candidates: SheetKey[] = [preferred, ...(["minimum", "intermediate", "full"] as SheetKey[]).filter((k) => k !== preferred)];
  let best: ReadResult | null = null;
  for (const key of candidates) {
    const ws = wb.getWorksheet(SHEET_FOR[key]);
    if (!ws) continue;
    const cols = locateColumns(ws);
    if (!cols) continue;
    const rows: ReadRow[] = [];
    let skipped = 0;
    let formulas = 0;
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      if (n <= cols.headerRow) return;
      const ref = String(row.getCell(cols.refCol).value ?? "").trim();
      if (!ref) return;
      const cell = row.getCell(cols.answerCol);
      // Überschriften (zusammengeführte Zellen) und Formeln der Vorlage sind keine Eingaben —
      // ein zwischengespeichertes Formelergebnis kann veraltet sein.
      if (cell.isMerged) return;
      const raw = cell.value;
      if (raw && typeof raw === "object" && ("formula" in raw || "sharedFormula" in raw)) {
        formulas++;
        return;
      }
      const v = cellValue(raw);
      if (v === null) return;
      if (typeof v === "string" && /^n\/?a$/i.test(v)) {
        skipped++;
        return;
      }
      rows.push({ ref, value: v, unit: null });
    });
    if (key === preferred && rows.length > 0) return { format: "xlsx", source: SHEET_FOR[key], rows, skipped, formulas, version };
    if (!best || rows.length > best.rows.length) best = { format: "xlsx", source: SHEET_FOR[key], rows, skipped, formulas, version };
  }
  if (!best) return { error: "This doesn't look like the Invest Europe template — no portfolio company sheet with a “Reference” column was found." };
  return best;
}

/** CSV nach RFC 4180 (Anführungszeichen, Kommas und Zeilenumbrüche in Feldern). */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) out.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) out.push(row);
  return out;
}

/** MRF-CSV (Portfolio-Company-Ebene): COMPOUND_ID → Referenz, Handle → Anzeigetext der Liste. */
export function readMrfCsv(text: string): ReadResult | { error: string } {
  const rows = parseCsv(text);
  const head = (rows[0] ?? []).map((h) => h.trim().toUpperCase());
  const idx = (name: string) => head.indexOf(name);
  if (idx("COMPOUND_ID") < 0 || idx("VALUE") < 0 || idx("STATUS") < 0) {
    return { error: "This doesn't look like a machine-readable (MRF) file — the header needs COMPOUND_ID, REPORTING_PERIOD, UNIT, VALUE, STATUS, COMMENTS." };
  }
  let pcSpec: ReturnType<typeof loadMrfSpec>["levels"]["pc"];
  try {
    pcSpec = loadMrfSpec().levels.pc;
  } catch (e) {
    if (e instanceof IeTemplateMissingError) return { error: e.message };
    throw e;
  }
  const { rows: specRows, lists } = pcSpec;
  const byId = new Map(specRows.map((r) => [r.id, r]));
  const ids = rows.slice(1).map((r) => r[idx("COMPOUND_ID")]?.trim());
  if (!ids.some((id) => id && byId.has(id))) {
    return { error: "No portfolio company metric of the MRF 2025/26 specification was found in this file (fund or GP files can't be imported here)." };
  }
  const out: ReadRow[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const s = byId.get(r[idx("COMPOUND_ID")]?.trim() ?? "");
    if (!s) continue;
    const status = (r[idx("STATUS")] ?? "").trim().toLowerCase();
    const raw = (r[idx("VALUE")] ?? "").trim();
    if (status !== "provided" || raw === "") {
      skipped++;
      continue;
    }
    let value: string | number = raw;
    if (s.list) {
      const item = (lists[s.list] ?? []).find((i) => i.handle === raw);
      value = item ? item.label : raw;
    } else if (!s.unit.startsWith("n/a") && !Number.isNaN(Number(raw))) value = Number(raw);
    out.push({ ref: s.ref, value, unit: s.unit });
  }
  return { format: "mrf", source: "Portfolio company (MRF 2025/26)", rows: out, skipped };
}
