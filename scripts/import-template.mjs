// Vorlage über die Datenschicht der App importieren — dieselbe Funktion, die
// auch die Oberfläche aufruft, nur mit Service-Role-Client statt Session.
//
//   node --experimental-strip-types scripts/import-template.mjs invest_europe_2025
//
// Zweck ist doppelt: ein CLI-Weg für Umgebungen ohne angemeldeten Admin, und
// eine Möglichkeit, den Import gegen eine echte Datenbank zu prüfen, ohne eine
// Server Action über HTTP nachbauen zu müssen.
// PostgrestClient direkt statt createClient(): der volle Supabase-Client zieht
// Realtime mit, und das braucht auf Node 20 ein WebSocket-Polyfill. Wir wollen
// hier ohnehin nur PostgREST — dasselbe Objekt, das `.schema()` zurückgibt.
import { PostgrestClient } from "@supabase/postgrest-js";
import { readFileSync } from "node:fs";

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY fehlen.");
  process.exit(1);
}

const { importTemplate } = await import("../lib/db/templates.ts");
const db = new PostgrestClient(`${url}/rest/v1`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
  schema: "int_esg",
});

const templateId = process.argv[2] ?? "invest_europe_2025";
const userId = process.argv[3] ?? null;

const t0 = Date.now();
const res = await importTemplate(templateId, userId, db);
if (res.error) {
  console.error("FEHLER:", res.error.kind, res.error.message);
  process.exit(1);
}
console.log(`Import ${templateId} in ${Date.now() - t0} ms`);
for (const f of res.data.frameworks) console.log(`  ${f.key.padEnd(22)} ${String(f.datapoints).padStart(4)} Datenpunkte`);
console.log(`  Metriken neu: ${res.data.metricsCreated}, vorhanden: ${res.data.metricsExisting}`);
console.log(`  Zuordnungen : ${res.data.mappingsCreated}`);
