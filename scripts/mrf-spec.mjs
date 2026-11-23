// Invest Europe Machine Readable Format (MRF 2025/26, v2.0): die drei
// Spezifikationen (lib/templates/ie-mrf/spec-{pc,fund,gp}.xlsx, Quelle: Google
// Sheets, verlinkt auf reframeventure.notion.site/invest-europe-framework-machine-readable-format)
// → lib/templates/ie-mrf/spec.json (Referenz → COMPOUND_ID, Einheit, zulässige Werte, Listen).
//
// Aufruf: node scripts/mrf-spec.mjs   (nach einer neuen Fassung der Spezifikation)
import ExcelJS from "exceljs";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";

const DIR = path.join(process.cwd(), "lib", "templates", "ie-mrf");
const txt = (v) => {
  if (v && typeof v === "object") v = v.richText ? v.richText.map((t) => t.text).join("") : (v.text ?? v.result ?? null);
  return v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim();
};

async function level(name) {
  const wb = new ExcelJS.Workbook();
  const file = path.join(DIR, `spec-${name}.xlsx`);
  if (!existsSync(file)) {
    console.error(`Missing ${file}. The Invest Europe MRF specification sheets are not distributed; download them (see docs/SELF-HOSTING.md) and save them as lib/templates/ie-mrf/spec-{pc,fund,gp}.xlsx.`);
    process.exit(1);
  }
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet("Specification");
  // Kopfzeile: „Metric Number“ … „Compound ID (FIXED)“, „Unit (FIXED)“, „Permissible for 'Value'“.
  let head = 0;
  const col = {};
  for (let r = 1; r <= 6 && !head; r++) {
    ws.getRow(r).eachCell({ includeEmpty: false }, (c, i) => {
      const t = txt(c.value);
      if (t === "Metric Number") col.ref = i;
      if (t === "Metric Name") col.name = i;
      if (t.startsWith("Compound ID")) col.id = i;
      if (t.startsWith("Unit")) col.unit ??= i;
      if (t.startsWith("Permissible")) col.value = i;
      if (t.endsWith("Level Requirements")) col.level = i;
    });
    if (col.ref && col.id) head = r;
  }
  if (!head) throw new Error(`${name}: header row not found`);
  const rows = [];
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const id = txt(row.getCell(col.id).value);
    const ref = txt(row.getCell(col.ref).value);
    if (!id || !ref) continue;
    const value = txt(row.getCell(col.value).value);
    const list = value.match(/from\s+([A-Za-z0-9_]+)/i)?.[1]?.toLowerCase() ?? null;
    rows.push({
      ref,
      id,
      name: txt(row.getCell(col.name).value),
      unit: txt(row.getCell(col.unit).value),
      value,
      list,
      level: col.level ? txt(row.getCell(col.level).value) : "",
    });
  }
  // Auswahllisten: je Blatt Spalte 1 = Handle (Maschinenwert), Spalte 2 = Anzeigetext.
  const lists = {};
  for (const sheet of wb.worksheets) {
    if (["Introduction", "Specification"].includes(sheet.name)) continue;
    const items = [];
    for (let r = 2; r <= sheet.rowCount; r++) {
      const handle = txt(sheet.getRow(r).getCell(1).value);
      const label = txt(sheet.getRow(r).getCell(2).value);
      if (handle) items.push({ handle, label });
    }
    lists[sheet.name.toLowerCase()] = items;
  }
  return { rows, lists };
}

const out = { version: "2.0 (2025/26)", source: "https://reframeventure.notion.site/invest-europe-framework-machine-readable-format", levels: {} };
for (const name of ["pc", "fund", "gp"]) out.levels[name] = await level(name);
await writeFile(path.join(DIR, "spec.json"), JSON.stringify(out, null, 1) + "\n");
for (const [k, v] of Object.entries(out.levels)) console.log(k, v.rows.length, "rows,", Object.keys(v.lists).length, "lists");
