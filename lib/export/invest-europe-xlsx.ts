// xlsx-Export (SPEC §2.18): die echte Invest-Europe-Arbeitsmappe, befüllt.
//
// Bewußt die Originalvorlage befüllen statt eine eigene Tabelle zu bauen. Wer
// den Bericht empfängt — LP, Prüfer, Invest Europe selbst — erwartet das
// bekannte Layout mit Definitionsblättern, Quellenangaben und Gliederung. Eine
// nachgebaute Tabelle mit denselben Zahlen wäre formal derselbe Inhalt und
// praktisch ein anderes Dokument.
//
// Geschrieben wird in die Spalte „Answer [Current reporting period]" und —
// seit 2026-10-09 (TODO 28) — in „Answer [Previous reporting period]" mit den
// freigegebenen Antworten der Vorperiode. Alles andere — Formeln, Formatierung,
// Definitionen — bleibt unangetastet.

import { isNotAvailable } from "@lib/not-available";

import ExcelJS from "exceljs";

import { readIeTemplate } from "@lib/templates/ie-files";
import { IE_EDITIONS, IE_VERSIONS, ieVersionOf, type IeVersion, type SheetKey } from "@lib/templates/invest-europe";

// Blatt je Ebene, je Fassung (lib/templates/invest-europe.ts). Bei PC entscheidet
// die Größenklasse, welches gefüllt wird.
export type { SheetKey };

/** Ein Wert, wie ihn Excel aufnehmen soll. */
export type CellValue = string | number | null;

export type FillRequest = {
  sheet: SheetKey;
  /** Datenpunkt-Referenz („0.1.1", „PAI 5.2") → Wert. */
  answers: Map<string, CellValue>;
  /** Dieselben Referenzen für die Vorperiode (Spalte „Answer [Previous reporting period]"). */
  previous?: Map<string, CellValue>;
};

export type FillReport = {
  sheet: string;
  written: number;
  /** Referenzen, die es in der Vorlage nicht gibt — Hinweis auf Versionsdrift. */
  unknownRefs: string[];
  /** Zeilen der Vorlage ohne Wert. */
  blank: number;
  /** In die Vorperioden-Spalte geschriebene Werte. */
  previousWritten: number;
};

/** Arbeitsmappe der Fassung — die 2025er für alte Zyklen, die 2026er ab FY2026. */
function templateFile(version: IeVersion): string {
  return IE_EDITIONS[version].file;
}

/**
 * exceljs deklariert in Zeile 1 seiner index.d.ts global
 * `interface Buffer extends ArrayBuffer {}`. Das verschmilzt mit Nodes Buffer
 * — der ein Uint8Array ist — und macht Nodes Buffer dadurch unzuweisbar an
 * exceljs' eigenen Parametertyp. Ein Fehler in deren Typen, kein
 * Laufzeitproblem: es ist derselbe Puffer.
 *
 * Die Umdeutung steht bewußt hier an einer Stelle und nicht verstreut an jeder
 * Aufrufstelle.
 */
type ExcelBuffer = Parameters<ExcelJS.Xlsx["load"]>[0];
export function asExcelBuffer(b: Uint8Array): ExcelBuffer {
  return b as unknown as ExcelBuffer;
}

/**
 * Kopfzeile finden: die Zeile, die in Spalte A „Reference" trägt. Von dort
 * kommen sowohl die Referenzspalte als auch die Spalte für die aktuelle
 * Periode — sie liegt je Blatt woanders, weil die PC-Blätter je eine
 * Größenklassen-Spalte mehr haben.
 *
 * Zur Laufzeit gesucht statt festgeschrieben: eine neue Fassung der Vorlage
 * darf Spalten verschieben, ohne daß der Export still in die falsche schreibt.
 */
export function locateColumns(ws: ExcelJS.Worksheet): { headerRow: number; refCol: number; answerCol: number; prevCol: number; unitCol: number } | null {
  for (let r = 1; r <= 12; r++) {
    const row = ws.getRow(r);
    let refCol = 0;
    let answerCol = 0;
    let prevCol = 0;
    let unitCol = 0;
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const text = String(cell.value ?? "").replace(/\s+/g, " ").trim();
      if (text === "Reference") refCol = col;
      if (text === "Unit") unitCol = col;
      if (text.startsWith("Answer [Current")) answerCol = col;
      if (text.startsWith("Answer [Previous")) prevCol = col;
    });
    if (refCol && answerCol) return { headerRow: r, refCol, answerCol, prevCol, unitCol };
  }
  return null;
}

/**
 * Fassung einer geladenen Mappe (Upload): an den Blattnamen, sonst an den Referenzen
 * der Blätter, die in allen Fassungen gleich heißen — als „pc:0.1.14", „gp:0.2.1.9" …
 */
export function detectIeVersion(wb: ExcelJS.Workbook): IeVersion | null {
  const names = wb.worksheets.map((w) => w.name);
  const level: Record<string, "pc" | "fund" | "gp"> = {};
  for (const v of IE_VERSIONS) {
    const s = IE_EDITIONS[v].sheets;
    Object.assign(level, { [s.full]: "pc", [s.fund]: "fund", [s.gp]: "gp", [AGGREGATED_SHEET]: "pc" });
  }
  const refs: string[] = [];
  for (const ws of wb.worksheets) {
    const lv = level[ws.name];
    if (!lv) continue;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const ref = String(row.getCell(1).value ?? "").trim();
      if (ref) refs.push(`${lv}:${ref}`);
    });
  }
  return ieVersionOf(names, refs);
}

/**
 * Alle Antwortspalten leeren, bevor gefüllt wird.
 *
 * Die mitgelieferte Vorlage ist geleert (siehe lib/templates). Geleert wird
 * trotzdem bei jedem Export — eine künftig eingespielte Vorlage könnte
 * **bereits ausgefüllt** sein. Ohne dieses Leerräumen trüge jeder Export
 * fremde und veraltete Antworten mit sich: die Fondsebene wäre mit den Zahlen
 * der letzten Erhebung vorbelegt, obwohl der Export einen anderen Zeitraum
 * behauptet. Ein Bericht, der plausibel aussieht und Zahlen aus einer anderen
 * Periode zeigt, ist schlimmer als einer mit leeren Feldern.
 *
 * Geleert wird die aktuelle **und** die Vorperioden-Spalte; die Vorperiode füllt
 * der Export danach aus unseren eigenen Daten (FillRequest.previous) — sie
 * stehenzulassen, weil sie zufällig schon befüllt ist, wäre falsch.
 */
function clearAnswers(ws: ExcelJS.Worksheet, headerRow: number, answerCol: number, prevCol: number): void {
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRow) return;
    for (const col of [answerCol, prevCol || answerCol + 1]) {
      const cell = row.getCell(col);
      if (cell.value !== null && cell.value !== undefined) cell.value = null;
    }
  });
}

/**
 * Arbeitsmappe erzeugen. Mehrere Blätter in einem Durchgang, damit ein Bericht
 * für ein Portfoliounternehmen und die Fonds-/GP-Ebene in derselben Datei
 * landen können — so liefert es auch das Original.
 */
export async function buildInvestEuropeWorkbook(
  fills: FillRequest[],
  /**
   * Blatt „4. Aggregated PC level“: je Portfoliofirma eine Spalte (PC #1 …), Kopf =
   * Firmenname oder „PC #n“ (anonymisiert). Mehr Firmen als Spalten in der Vorlage:
   * weitere Spalten im selben Format.
   */
  aggregated: { header: string; answers: Map<string, CellValue> }[] | undefined,
  /** Fassung der Periode (lib/ie-version.ts): bestimmt Mappe und Blattnamen. */
  version: IeVersion,
): Promise<{ buffer: Buffer; reports: FillReport[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(asExcelBuffer(await readIeTemplate(templateFile(version))));
  const SHEET_FOR = IE_EDITIONS[version].sheets;

  const reports: FillReport[] = [];

  // Zuerst **alle** Datenblätter leeren, nicht nur die, in die geschrieben
  // wird: sonst bliebe die Fondsebene in einem Unternehmensexport mit
  // Altdaten stehen.
  for (const name of Object.values(SHEET_FOR)) {
    const ws = wb.getWorksheet(name);
    if (!ws) continue;
    const cols = locateColumns(ws);
    if (cols) clearAnswers(ws, cols.headerRow, cols.answerCol, cols.prevCol);
  }

  if (aggregated) reports.push(fillAggregated(wb, aggregated));

  for (const fill of fills) {
    const sheetName = SHEET_FOR[fill.sheet];
    const ws = wb.getWorksheet(sheetName);
    if (!ws) {
      reports.push({ sheet: sheetName, written: 0, unknownRefs: [...fill.answers.keys()], blank: 0, previousWritten: 0 });
      continue;
    }

    const cols = locateColumns(ws);
    if (!cols) {
      reports.push({ sheet: sheetName, written: 0, unknownRefs: [...fill.answers.keys()], blank: 0, previousWritten: 0 });
      continue;
    }

    // Referenz → Zeilennummer. Einmal aufbauen statt je Datenpunkt zu suchen.
    const rowByRef = new Map<string, number>();
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber <= cols.headerRow) return;
      const ref = String(row.getCell(cols.refCol).value ?? "").trim();
      if (ref) rowByRef.set(ref, rowNumber);
    });

    let written = 0;
    let blank = 0;
    const unknownRefs: string[] = [];

    for (const [ref, value] of fill.answers) {
      const rowNumber = rowByRef.get(ref);
      if (!rowNumber) {
        unknownRefs.push(ref);
        continue;
      }
      if (value === null || value === "") {
        blank++;
        continue;
      }
      const row = ws.getRow(rowNumber);
      row.getCell(cols.answerCol).value = cols.unitCol ? rounded(value, row.getCell(cols.unitCol).value) : value;
      written++;
    }

    // Vorperiode: nur, wo die Vorlage die Spalte hat und ein Wert vorliegt.
    let previousWritten = 0;
    if (fill.previous && cols.prevCol) {
      for (const [ref, value] of fill.previous) {
        const rowNumber = rowByRef.get(ref);
        if (!rowNumber || value === null || value === "") continue;
        const row = ws.getRow(rowNumber);
        row.getCell(cols.prevCol).value = cols.unitCol ? rounded(value, row.getCell(cols.unitCol).value) : value;
        previousWritten++;
      }
    }

    reports.push({ sheet: sheetName, written, unknownRefs, blank, previousWritten });
  }

  const out = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(out as unknown as Uint8Array), reports };
}

/**
 * Genauigkeit laut Spalte „Unit“ der Vorlage (TODO 29, 2026-10-09):
 * „(integer)“ / „(headcount - integer)“ → ganze Zahl, „(1 decimal place)“ → eine
 * Nachkommastelle; „(decimal)“ u. a. bleibt genau. Nur die Excel-Mappe rundet —
 * Datenexport und MRF bleiben exakt.
 */
function decimalsFor(unitText: unknown): number | null {
  // Die Einheiten-Zellen der Vorlage sind teils Rich Text.
  const v = unitText as { richText?: { text: string }[]; result?: unknown } | null;
  const raw = v && typeof v === "object" ? (v.richText ? v.richText.map((r) => r.text).join("") : String(v.result ?? "")) : String(unitText ?? "");
  const t = raw.replace(/\s+/g, " ").toLowerCase();
  if (/\(\s*(headcount\s*-\s*)?integer\s*\)/.test(t)) return 0;
  if (/1 decimal place/.test(t)) return 1;
  return null;
}

function rounded(value: CellValue, unitText: unknown): CellValue {
  if (typeof value !== "number") return value;
  const d = decimalsFor(unitText);
  if (d === null) return value;
  const f = 10 ** d;
  return Math.round(value * f) / f;
}

const AGGREGATED_SHEET = "4. Aggregated PC level";

/** Blatt 4 leeren und je Firma eine Spalte füllen. */
function fillAggregated(wb: ExcelJS.Workbook, columns: { header: string; answers: Map<string, CellValue> }[]): FillReport {
  const ws = wb.getWorksheet(AGGREGATED_SHEET);
  const empty: FillReport = { sheet: AGGREGATED_SHEET, written: 0, unknownRefs: [], blank: 0, previousWritten: 0 };
  if (!ws) return empty;
  // Kopfzeile: „Reference“ in Spalte A, die Firmenspalten heißen „PC #1“ …
  let headerRow = 0;
  let unitCol = 0;
  const pcCols: number[] = [];
  for (let r = 1; r <= 12 && !headerRow; r++) {
    const row = ws.getRow(r);
    if (String(row.getCell(1).value ?? "").trim() !== "Reference") continue;
    headerRow = r;
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      if (/^PC #\d+/.test(String(cell.value ?? "").trim())) pcCols.push(col);
      if (String(cell.value ?? "").trim() === "Unit") unitCol = col;
    });
  }
  if (!headerRow || pcCols.length === 0) return empty;
  const first = pcCols[0];
  const last = pcCols[pcCols.length - 1];

  const rowByRef = new Map<string, number>();
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRow) return;
    for (const col of pcCols) {
      const cell = row.getCell(col);
      if (cell.value !== null && cell.value !== undefined) cell.value = null;
    }
    const ref = String(row.getCell(1).value ?? "").trim();
    if (ref) rowByRef.set(ref, rowNumber);
  });

  let written = 0;
  const unknown = new Set<string>();
  columns.forEach((c, i) => {
    const col = first + i;
    const head = ws.getRow(headerRow).getCell(col);
    // Über die Vorlage hinaus: Format der letzten Firmenspalte übernehmen.
    if (col > last) {
      head.style = { ...ws.getRow(headerRow).getCell(last).style };
      ws.getColumn(col).width = ws.getColumn(last).width;
    }
    head.value = c.header;
    for (const [ref, value] of c.answers) {
      const r = rowByRef.get(ref);
      if (!r) {
        unknown.add(ref);
        continue;
      }
      if (value === null || value === "") continue;
      const cell = ws.getRow(r).getCell(col);
      if (col > last) cell.style = { ...ws.getRow(r).getCell(last).style };
      cell.value = unitCol ? rounded(value, ws.getRow(r).getCell(unitCol).value) : value;
      written++;
    }
  });
  return { sheet: AGGREGATED_SHEET, written, unknownRefs: [...unknown], blank: 0, previousWritten: 0 };
}

/**
 * Wert der App → Zelle. Die Vorlage erwartet in den Y/N-Zeilen „Y"/„N" (so
 * steht es auch in anderen Exporten); Zahlen bleiben
 * Zahlen, damit die Formeln der Vorlage damit rechnen können.
 */
export function toCell(
  v: {
    value_number: number | null;
    value_text: string | null;
    value_bool: boolean | null;
    value_date: string | null;
    value_json: unknown | null;
  },
  /** metric_datapoint_map.transform — {"scale": 1e-6}: in kWh erfasst, die Vorlage will GWh. */
  transform?: unknown,
): CellValue {
  // „Not available" / entfallene Folgefrage: in der Mappe als „N/A", nicht als JSON.
  if (isNotAvailable(v)) return "N/A";
  if (v.value_number !== null && v.value_number !== undefined) {
    const scale = (transform as { scale?: unknown } | null | undefined)?.scale;
    // toPrecision: 50000 × 1e-6 ergäbe sonst 0.049999999999999996 in der Zelle.
    return typeof scale === "number" ? Number((Number(v.value_number) * scale).toPrecision(12)) : v.value_number;
  }
  if (v.value_bool !== null && v.value_bool !== undefined) return v.value_bool ? "Y" : "N";
  if (v.value_date) return v.value_date;
  if (v.value_text) return v.value_text;
  if (v.value_json !== null && v.value_json !== undefined) {
    return typeof v.value_json === "string" ? v.value_json : JSON.stringify(v.value_json);
  }
  return null;
}
