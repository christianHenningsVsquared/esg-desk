// Invest Europe Machine Readable Format (MRF 2025/26, v2.0) — CSV-Export (TODO 45).
//
// Genau 6 Spalten: COMPOUND_ID, REPORTING_PERIOD, UNIT, VALUE, STATUS, COMMENTS.
// Jede Zeile der Spezifikation steht in der Datei (Auslassen nur ausdrücklich per
// STATUS). Komma als Trenner, Punkt als Dezimalzeichen, keine Tausender, CRLF.
// Auswahlwerte als „Handle“ der Liste (Germany → germany, K.62.10 → K_62_10).
// Beträge ohne Präfix (voller Betrag in der Währung aus 0.1.12) — anders als die
// Excel-Vorlage, die Millionen will; Energie in GWh wie die Vorlage.
// Spezifikation: lib/templates/ie-mrf/spec.json (scripts/mrf-spec.mjs), wird erst beim Export gelesen
// und ist nicht im öffentlichen Quellcode (NOTICE).
import { loadMrfSpec, type MrfListItem as ListItem } from "@lib/templates/ie-files";
import type { CellValue } from "@lib/export/invest-europe-xlsx";
import type { UnitAnswers } from "@lib/export/ie-answers";

export type MrfLevel = "pc" | "fund" | "gp";
/**
 * MRF 2025/26 benennt die Fragen mit den Referenzen der 2025er-Vorlage. Die Antworten
 * werden deshalb in dieser Fassung gelesen (ieAnswers → version) — auch für Perioden
 * mit der 2026er-Vorlage; Werte hängen an der Metrik, nicht an der Referenz.
 */
export const MRF_IE_VERSION = "2025" as const;

const norm = (s: string) => s.toLowerCase().replace(/[\s\-–—_.,()/]+/g, " ").trim();

/** Auswahlwert der App → Handle der MRF-Liste; null, wenn es keine eindeutige Entsprechung gibt. */
function toHandle(value: string, items: ListItem[]): string | null {
  const v = value.trim();
  if (v === "Y") return items.find((i) => i.handle === "yes")?.handle ?? null;
  if (v === "N") return items.find((i) => i.handle === "no")?.handle ?? null;
  const n = norm(v);
  const hit =
    items.find((i) => i.handle === v) ??
    items.find((i) => norm(i.label) === n || norm(i.handle) === n) ??
    // NACE: „K.62.10“ ↔ Handle K_62_10, Label „K.62.10 - …“
    items.find((i) => i.handle === v.replace(/\./g, "_")) ??
    items.find((i) => norm(i.label).startsWith(n + " ")) ??
    // App-Text länger als das Label: „EUID (European Unique Identifier)“ ↔ „EUID“
    items.find((i) => n.startsWith(norm(i.label) + " "));
  return hit?.handle ?? null;
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function numberText(v: number): string {
  // Keine Exponentialschreibweise, keine Tausender, Punkt als Dezimalzeichen.
  return Number.isInteger(v) ? String(v) : v.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
}

export type MrfResult = { csv: string; provided: number; notAvailable: number; unmapped: string[] };

/**
 * CSV einer Einheit. `answers` aus ieAnswers(): `answers` in den Einheiten der Vorlage
 * (Energie GWh), `raw` wie erfasst (Beträge voll).
 */
export function buildMrfCsv(level: MrfLevel, data: Pick<UnitAnswers, "answers" | "raw">, reportingYear: number): MrfResult {
  const { rows, lists } = loadMrfSpec().levels[level]; // throws IeTemplateMissingError without spec.json
  const currency = typeof data.raw.get("0.1.12") === "string" ? String(data.raw.get("0.1.12")) : "";
  const lines = ["COMPOUND_ID,REPORTING_PERIOD,UNIT,VALUE,STATUS,COMMENTS"];
  let provided = 0;
  let notAvailable = 0;
  const unmapped: string[] = [];

  for (const r of rows) {
    const isCurrency = /currency/i.test(r.unit);
    const numeric = !r.unit.startsWith("n/a");
    // Beträge voll (raw), alles andere in den Einheiten der Vorlage (z. B. GWh).
    const v: CellValue | undefined = isCurrency ? data.raw.get(r.ref) : data.answers.get(r.ref);
    const unit = numeric ? (isCurrency ? currency : r.unit) : "";
    let value = "";
    let status = "not_available";
    let comment = "";
    if (v === undefined || v === null || v === "" || v === "N/A") {
      // keine freigegebene Antwort bzw. „Not available“
    } else if (r.list) {
      const handle = toHandle(String(v), lists[r.list] ?? []);
      if (handle) {
        value = handle;
        status = "provided";
      } else {
        comment = `Answer "${String(v)}" has no match in list ${r.list}`;
        unmapped.push(`${r.ref}: ${String(v)}`);
      }
    } else if (typeof v === "number") {
      value = numberText(v);
      status = "provided";
    } else if (numeric && !Number.isNaN(Number(v))) {
      value = numberText(Number(v));
      status = "provided";
    } else if (!numeric) {
      value = String(v);
      status = "provided";
    } else {
      comment = `Answer "${String(v)}" is not a number`;
      unmapped.push(`${r.ref}: ${String(v)}`);
    }
    if (status === "provided") provided++;
    else notAvailable++;
    lines.push([r.id, String(reportingYear), unit, value, status, comment].map(csvField).join(","));
  }
  return { csv: lines.join("\r\n") + "\r\n", provided, notAvailable, unmapped };
}
