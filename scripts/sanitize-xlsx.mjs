#!/usr/bin/env node
// Strips personal metadata from .xlsx files, in place: author and last-modified-by names,
// the company and manager fields, and the absolute path of the original file (x15ac:absPath).
// Cell content and formatting are not touched.
//   node scripts/sanitize-xlsx.mjs file1.xlsx file2.xlsx ...
// Needs jszip (a dependency of this project). Set JSZIP_PATH to a jszip folder if node_modules is absent.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const JSZip = require(process.env.JSZIP_PATH || "jszip");

const strip = {
  "docProps/core.xml": (x) =>
    x.replace(/<(dc:creator|cp:lastModifiedBy)>[^<]*<\/\1>/g, "<$1></$1>"),
  "docProps/app.xml": (x) => x.replace(/<(Company|Manager)>[^<]*<\/\1>/g, "<$1></$1>"),
  "xl/workbook.xml": (x) => x.replace(/<mc:AlternateContent[^>]*>\s*<mc:Choice[^>]*>\s*<x15ac:absPath[^>]*\/>\s*<\/mc:Choice>\s*<\/mc:AlternateContent>/g, "").replace(/<x15ac:absPath[^>]*\/>/g, ""),
};

for (const file of process.argv.slice(2)) {
  const zip = await JSZip.loadAsync(readFileSync(file));
  let changed = 0;
  for (const [name, fn] of Object.entries(strip)) {
    const entry = zip.file(name);
    if (!entry) continue;
    const before = await entry.async("string");
    const after = fn(before);
    if (after !== before) { zip.file(name, after); changed++; }
  }
  if (!changed) { console.log(`${file}: already clean`); continue; }
  writeFileSync(file, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  console.log(`${file}: cleaned ${changed} part(s)`);
}
