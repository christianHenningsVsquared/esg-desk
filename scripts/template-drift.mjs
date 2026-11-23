// Abgleich Vorlage (Code) ↔ Datenbank: was würde ein frischer Import anders
// anlegen als das, was heute in der Datenbank steht? (TODO 38, 2026-10-08)
//
//   npx -y tsx scripts/template-drift.mjs [-v] [--version 2026]
//
// Ohne --version die 2025er Fassung; mit --version 2026 die 2026er (lib/templates/invest-europe-2026.ts).
//
// Ziel ist „eine Quelle": jede Abweichung ist entweder eine Korrektur, die noch
// in die Template-Datei gehört (scripts/extract-invest-europe.py), oder ein
// Altbestand, den ältere Importe migriert (db/fix-invest-europe-2025.sql). Gibt 0 Abweichungen
// aus, wenn eine frische Installation exakt dem Datenbankstand entspricht.
import { PostgrestClient } from "@supabase/postgrest-js";
import { readFileSync } from "node:fs";

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = new PostgrestClient(`${url}/rest/v1`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, schema: "int_esg" });

// Direkt die Vorlagendatei (ohne lib/db/templates.ts, das den Supabase-Client zieht).
const vArg = process.argv.indexOf("--version");
const IE_VERSION = vArg > 0 ? process.argv[vArg + 1] : "2025";
const ieModule = await import(`../lib/templates/invest-europe-${IE_VERSION}.ts`);
const INVEST_EUROPE = IE_VERSION === "2025" ? ieModule.INVEST_EUROPE_2025 : ieModule[`INVEST_EUROPE_${IE_VERSION}`];
const { splitSfdrPai } = await import("../lib/templates/sfdr-pai.ts");
const { SFDR_PAI_ADDITIONAL, SFDR_ADDITIONAL_VERSION } = await import("../lib/templates/sfdr-pai-additional.ts");
const versionOf = new Map(SFDR_PAI_ADDITIONAL.map((l) => [l.frameworkKey, SFDR_ADDITIONAL_VERSION]));
const tpl = { levels: [...splitSfdrPai(INVEST_EUROPE), ...SFDR_PAI_ADDITIONAL], version: IE_VERSION };

// JSON ohne Rücksicht auf die Schlüssel-Reihenfolge vergleichen (jsonb sortiert um).
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a ?? null)) === JSON.stringify(canon(b ?? null));
// Wie der Import: eine Metrik entsteht aus dem ERSTEN Datenpunkt mit ihrem Schlüssel.
const firstByKey = new Map();
for (const level of tpl.levels) for (const d of level.datapoints) if (!firstByKey.has(d.metricKey)) firstByKey.set(d.metricKey, d);
const diffs = [];
const add = (kind, where, field, code, db_) => diffs.push({ kind, where, field, code, db: db_ });

const { data: metrics } = await db.from("metrics").select("key, name, value_type, unit, choices, formula, aggregation, category");
const metricByKey = new Map(metrics.map((m) => [m.key, m]));
const { data: metricIds } = await db.from("metrics").select("id, key");
const keyById = new Map(metricIds.map((m) => [m.id, m.key]));

for (const level of tpl.levels) {
  const { data: fw } = await db.from("frameworks").select("id").eq("key", level.frameworkKey).eq("version", versionOf.get(level.frameworkKey) ?? tpl.version).single();
  const { data: dps } = await db
    .from("framework_datapoints")
    .select("id, code, label, value_type, unit, section_path, sort_order")
    .eq("framework_id", fw.id);
  const dpByCode = new Map(dps.map((d) => [d.code, d]));
  const { data: maps } = await db.from("metric_datapoint_map").select("metric_id, datapoint_id, transform").in("datapoint_id", dps.map((d) => d.id));

  const codes = new Set(level.datapoints.map((d) => d.ref));
  for (const d of dps) if (!codes.has(d.code)) add("only in DB", level.frameworkKey, "datapoint", null, d.code);

  for (const t of level.datapoints) {
    const where = `${level.frameworkKey} ${t.ref}`;
    const d = dpByCode.get(t.ref);
    if (!d) { add("only in code", where, "datapoint", t.ref, null); continue; }
    if (d.label !== t.label) add("datapoint", where, "label", t.label, d.label);
    if (d.value_type !== t.valueType) add("datapoint", where, "value_type", t.valueType, d.value_type);
    if ((d.unit ?? null) !== (t.unit ?? null)) add("datapoint", where, "unit", t.unit, d.unit);
    if (!same(d.section_path, t.section)) add("datapoint", where, "section", t.section, d.section_path);

    const mine = maps.filter((m) => m.datapoint_id === d.id);
    const mappedKeys = mine.map((m) => keyById.get(m.metric_id));
    if (mappedKeys.length !== 1 || mappedKeys[0] !== t.metricKey) add("mapping", where, "metric", t.metricKey, mappedKeys.join(","));
    const scale = mine[0]?.transform?.scale ?? null;
    if ((t.exportScale ?? null) !== scale) add("mapping", where, "exportScale", t.exportScale, scale);

    const m = metricByKey.get(t.metricKey);
    if (!m) { add("only in code", where, "metric", t.metricKey, null); continue; }
    if (firstByKey.get(t.metricKey) !== t) continue; // geteilte Metrik: nur beim ersten Vorkommen prüfen
    if (m.name !== t.label) add("metric", where, "name", t.label, m.name);
    if (m.value_type !== t.valueType) add("metric", where, "value_type", t.valueType, m.value_type);
    const unit = t.valueType === "number" ? (t.unit ?? "count") : t.unit;
    if ((m.unit ?? null) !== (unit ?? null)) add("metric", where, "unit", unit, m.unit);
    if (!same(m.formula, t.formula)) add("metric", where, "formula", t.formula, m.formula);
    if (t.valueType === "choice" && !same(m.choices, t.choices)) add("metric", where, "choices", t.choices, m.choices);
    if (m.aggregation !== t.aggregation) add("metric", where, "aggregation", t.aggregation, m.aggregation);
  }
}

const byKind = {};
for (const d of diffs) byKind[`${d.kind} · ${d.field}`] = (byKind[`${d.kind} · ${d.field}`] ?? 0) + 1;
console.log(`${diffs.length} Abweichungen Code ↔ Datenbank`);
for (const [k, n] of Object.entries(byKind).sort()) console.log(`  ${String(n).padStart(4)}  ${k}`);
const verbose = process.argv.includes("-v");
for (const d of verbose ? diffs : diffs.slice(0, 25)) {
  console.log(`- [${d.kind}] ${d.where} ${d.field}: code=${JSON.stringify(d.code)?.slice(0, 120)} | db=${JSON.stringify(d.db)?.slice(0, 120)}`);
}
if (!verbose && diffs.length > 25) console.log(`  … ${diffs.length - 25} weitere (mit -v alle)`);
