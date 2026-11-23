// Erzeugt db/fix-invest-europe-choice-types.sql (2026-11-03).
//
//   U=<supabase-url> K=<service-role-key> npx -y tsx --conditions=react-server scripts/gen-fix-choice-types.mts
//
// Die Produktion wurde am 2026-08-21 mit einem älteren Stand des Extraktors aufgesetzt:
// 16 Fragen, die laut Vorlage eine Auswahl sind (Länder, NACE, Währung, GHG-Fragen …),
// stehen dort als Freitext bzw. Ja/Nein. Das Skript liest nur (Metriken und vorhandene
// Werte der angegebenen Datenbank) und schreibt die SQL-Datei: Auswahllisten aus der
// Vorlage, dazu je alter Antwort die Option, auf die sie umgestellt wird — gefunden wie
// beim Upload (matchChoice), sonst über OVERRIDES. Bleibt etwas offen, bricht es ab.
import { writeFileSync } from "node:fs";

import { matchChoice } from "@lib/import/preview";
import { IE_EDITIONS } from "@lib/templates/invest-europe";

/** Alte Antworten, die matchChoice nicht trifft — Zuordnung von Hand, je metrics.key. */
const OVERRIDES: Record<string, Record<string, string>> = {
  // Fremd-Mappe mit älterem Wortlaut („it is" statt „and it is", „but" statt „and").
  ie2025_pc_2_3_2: {
    "Yes, it is Paris-aligned (covering Scope  1, 2, & material Scope 3), but it has not been validated by a third party (e.g., SBTi)":
      "Yes, and it is Paris-aligned (covering Scope 1, 2, & material Scope 3), and it has not been validated by a third party (e.g., SBTi)",
  },
};

const url = process.env.U;
const key = process.env.K;
if (!url || !key) throw new Error("U (Supabase-URL) und K (Service-Role-Key) setzen.");
const get = async (p: string) => {
  const r = await fetch(`${url}/rest/v1/${p}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, "Accept-Profile": "int_esg" } });
  if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
  return (await r.json()) as Record<string, unknown>[];
};

// Definition je Metrik: neueste Fassung zuerst (0.1.2.1 bekommt so „Other" aus 2026).
const tpl = new Map<string, { valueType: string; choices: string[] | null }>();
for (const v of ["2026", "2025"] as const) for (const l of IE_EDITIONS[v].levels) for (const d of l.datapoints) if (!tpl.has(d.metricKey)) tpl.set(d.metricKey, d);

const metrics = (await get("metrics?select=id,key,value_type&key=like.ie20*")) as { id: string; key: string; value_type: string }[];
const targets = metrics
  .filter((m) => tpl.get(m.key)?.valueType === "choice" && m.value_type !== "choice")
  .sort((a, b) => a.key.localeCompare(b.key));
if (targets.length === 0) throw new Error("Nichts zu tun: alle Auswahlfragen sind schon Auswahl.");

// Alte Antworten aus allen Tabellen mit Werten (Text bzw. Ja/Nein).
const ids = targets.map((m) => m.id).join(",");
const old = new Map<string, Set<string>>();
const pick = (r: Record<string, unknown>) => (r.value_text ?? (r.value_bool === null || r.value_bool === undefined ? null : String(r.value_bool))) as string | null;
for (const t of ["metric_values", "value_versions", "tenant_values"]) {
  for (const r of await get(`${t}?select=metric_id,value_text,value_bool&metric_id=in.(${ids})`)) {
    const v = pick(r);
    if (v === null) continue;
    const k = targets.find((m) => m.id === r.metric_id)!.key;
    old.set(k, (old.get(k) ?? new Set()).add(v));
  }
}

const pairs: [string, string, string][] = [];
const open: string[] = [];
for (const m of targets) {
  const choices = tpl.get(m.key)!.choices!;
  for (const v of old.get(m.key) ?? []) {
    const asked = v === "true" ? "Yes" : v === "false" ? "No" : v;
    const hit =
      OVERRIDES[m.key]?.[v] ??
      matchChoice(asked, choices) ??
      // „Purchased goods and services" ↔ „Scope 3.1 Purchased goods and services"
      choices.find((c) => c.toLowerCase().endsWith(" " + asked.toLowerCase())) ??
      null;
    if (hit) pairs.push([m.key, v, hit]);
    else open.push(`${m.key}: "${v}"`);
  }
}
if (open.length) throw new Error("Ohne Zuordnung (OVERRIDES ergänzen):\n  " + open.join("\n  "));

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const json = (x: unknown) => `${lit(JSON.stringify(x))}::jsonb`;

const sql = `-- GENERIERT von scripts/gen-fix-choice-types.mts — nicht von Hand bearbeiten.
-- (2026-11-03) Auswahlfragen, die in der Produktion als Freitext bzw. Ja/Nein angelegt
-- sind (Aufsetzen am 2026-08-21 mit älterem Extraktor), auf „Auswahl" umstellen:
--
--   1. metrics: value_type 'choice', Auswahlliste aus der Vorlage, keine Einheit.
--   2. framework_datapoints dieser Metriken (2025 und 2026): ebenso 'choice'.
--   3. Vorhandene Antworten (metric_values, value_versions, tenant_values,
--      Korrekturen in value_reviews): Text bzw. Ja/Nein → die passende Option als
--      value_json — wie die App eine Auswahl speichert. Zuordnung unten, je Metrik.
--
-- Eine Transaktion. Bleibt eine Antwort ohne Option, bricht die Datei ab und ändert
-- nichts. Idempotent: ein zweiter Lauf findet nichts mehr.
--
--   supabase db query --linked -f db/fix-invest-europe-choice-types.sql
--   psql "$DB_URL" -1 -f db/fix-invest-europe-choice-types.sql
BEGIN;

CREATE TEMP TABLE fix_choice_metric(key text PRIMARY KEY, choices jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO fix_choice_metric VALUES
${targets.map((m) => `  (${lit(m.key)}, ${json(tpl.get(m.key)!.choices)})`).join(",\n")};

-- Alte Antwort → Option (Ja/Nein als 'true' / 'false').
CREATE TEMP TABLE fix_choice_value(key text, old text, choice text, PRIMARY KEY (key, old)) ON COMMIT DROP;
${pairs.length ? `INSERT INTO fix_choice_value VALUES\n${pairs.map(([k, o, c]) => `  (${lit(k)}, ${lit(o)}, ${lit(c)})`).join(",\n")};` : "-- keine vorhandenen Antworten"}

CREATE TEMP TABLE fix_choice_ids ON COMMIT DROP AS
  SELECT m.id, f.key, f.choices
    FROM int_esg.metrics m JOIN fix_choice_metric f USING (key)
   WHERE m.value_type <> 'choice';

-- 3. Antworten zuerst (die Metrik ist dann schon Auswahl, die Werte noch nicht).
UPDATE int_esg.metric_values v SET value_json = to_jsonb(x.choice), value_text = NULL, value_bool = NULL
  FROM fix_choice_ids i JOIN fix_choice_value x ON x.key = i.key
 WHERE v.metric_id = i.id AND COALESCE(v.value_text, v.value_bool::text) = x.old;
UPDATE int_esg.value_versions v SET value_json = to_jsonb(x.choice), value_text = NULL, value_bool = NULL
  FROM fix_choice_ids i JOIN fix_choice_value x ON x.key = i.key
 WHERE v.metric_id = i.id AND COALESCE(v.value_text, v.value_bool::text) = x.old;
UPDATE int_esg.tenant_values v SET value_json = to_jsonb(x.choice), value_text = NULL, value_bool = NULL
  FROM fix_choice_ids i JOIN fix_choice_value x ON x.key = i.key
 WHERE v.metric_id = i.id AND COALESCE(v.value_text, v.value_bool::text) = x.old;
UPDATE int_esg.value_reviews r SET corrected_json = to_jsonb(x.choice), corrected_text = NULL, corrected_bool = NULL
  FROM int_esg.value_versions vv, fix_choice_ids i, fix_choice_value x
 WHERE r.version_id = vv.id AND vv.metric_id = i.id AND x.key = i.key AND r.corrected
   AND COALESCE(r.corrected_text, r.corrected_bool::text) = x.old;

-- Nichts darf als Text / Ja-Nein übrig bleiben.
DO $$
DECLARE
  n int;
BEGIN
  SELECT (SELECT count(*) FROM int_esg.metric_values v JOIN fix_choice_ids i ON i.id = v.metric_id WHERE v.value_text IS NOT NULL OR v.value_bool IS NOT NULL)
       + (SELECT count(*) FROM int_esg.value_versions v JOIN fix_choice_ids i ON i.id = v.metric_id WHERE v.value_text IS NOT NULL OR v.value_bool IS NOT NULL)
       + (SELECT count(*) FROM int_esg.tenant_values v JOIN fix_choice_ids i ON i.id = v.metric_id WHERE v.value_text IS NOT NULL OR v.value_bool IS NOT NULL)
       + (SELECT count(*) FROM int_esg.value_reviews r JOIN int_esg.value_versions vv ON vv.id = r.version_id JOIN fix_choice_ids i ON i.id = vv.metric_id
           WHERE r.corrected AND (r.corrected_text IS NOT NULL OR r.corrected_bool IS NOT NULL))
    INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION '% Antwort(en) ohne passende Option — Zuordnung in scripts/gen-fix-choice-types.mts ergänzen, Datei neu erzeugen', n;
  END IF;
END $$;

-- 1. Metriken
UPDATE int_esg.metrics m SET value_type = 'choice', choices = i.choices, unit = NULL, updated_at = now()
  FROM fix_choice_ids i WHERE m.id = i.id;

-- 2. Datenpunkte dieser Metriken (alle Rahmenwerke, 2025 und 2026)
UPDATE int_esg.framework_datapoints d SET value_type = 'choice', unit = NULL, updated_at = now()
  FROM int_esg.metric_datapoint_map mp, fix_choice_ids i
 WHERE mp.datapoint_id = d.id AND mp.metric_id = i.id AND d.value_type <> 'choice';

-- Bericht
SELECT m.key, m.value_type, jsonb_array_length(m.choices) AS options,
       (SELECT count(*) FROM int_esg.tenant_values v WHERE v.metric_id = m.id) AS tenant_values
  FROM int_esg.metrics m JOIN fix_choice_metric f USING (key)
 ORDER BY m.key;

COMMIT;
`;
// OUT: anderer Zielpfad (Test gegen eine andere Datenbank, ohne die eingecheckte Datei zu überschreiben).
const out = process.env.OUT ?? "db/fix-invest-europe-choice-types.sql";
writeFileSync(out, sql);
console.log(`${out}: ${targets.length} Metriken, ${pairs.length} Antwort-Zuordnungen`);
for (const [k, o, c] of pairs) if (o !== c) console.log(`  ${k}: "${o}" → "${c}"`);
