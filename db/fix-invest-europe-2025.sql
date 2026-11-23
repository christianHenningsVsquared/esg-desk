-- Korrektur für Datenbanken, in die die Invest-Europe-Vorlage 2025 schon
-- importiert wurde (vor 2026-09-30). Neue Importe brauchen das nicht.
--
-- A. 40 Zahlenfelder waren als Freitext angelegt (Umsatz, Bilanzsumme,
--    Energie, Abfall, Ausfalltage …). Sie werden zu Zahlen mit Einheit.
--    Vorhandene Antworten werden umgewandelt, wenn sie sich als Zahl lesen
--    lassen („1.234,5", „2,5", „1200"). Lässt sich eine Antwort NICHT lesen,
--    bleibt diese Metrik unverändert Text und die Datei meldet sie — dann
--    die Antwort von Hand korrigieren und die Datei erneut ausführen.
-- B. Sieben Fragen, die der SFDR-PAI-Teil wörtlich wiederholt, hängen danach
--    an der Metrik der Hauptfrage. Antworten auf die PAI-Kopie wandern zur
--    Hauptfrage, sofern dort für Einheit und Periode noch keine steht; die
--    PAI-Metrik wird entfernt.
--
-- Idempotent: ein zweiter Lauf ändert nichts mehr. Alles in einer Transaktion.
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE fix_retype(key text PRIMARY KEY, unit text) ON COMMIT DROP;
INSERT INTO fix_retype VALUES
    ('ie2025_pc_0_1_10','Mio. EUR'),
    ('ie2025_pc_0_1_10_1','Mio. EUR'),
    ('ie2025_pc_0_1_10_2','Mio. EUR'),
    ('ie2025_pc_0_1_11','Mio. EUR'),
    ('ie2025_pc_0_1_11_1','Mio. EUR'),
    ('ie2025_pc_0_1_11_2','Mio. EUR'),
    ('ie2025_pc_0_1_9','Mio. EUR'),
    ('ie2025_pc_0_1_9_1','Mio. EUR'),
    ('ie2025_pc_0_1_9_2','Mio. EUR'),
    ('ie2025_pc_2_4_1','kWh'),
    ('ie2025_pc_2_4_2','kWh'),
    ('ie2025_pc_2_5_1','t'),
    ('ie2025_pc_2_5_2','t'),
    ('ie2025_pc_3_6_3','Tage'),
    ('ie2025_pc_pai_5_2','kWh'),
    ('ie2025_pc_pai_5_4','kWh'),
    ('ie2025_pc_pai_5_5','kWh'),
    ('ie2025_pc_pai_5_6','kWh'),
    ('ie2025_pc_pai_6_1_1','GWh'),
    ('ie2025_pc_pai_6_1_2','EUR'),
    ('ie2025_pc_pai_6_2_1','GWh'),
    ('ie2025_pc_pai_6_2_2','EUR'),
    ('ie2025_pc_pai_6_3_1','GWh'),
    ('ie2025_pc_pai_6_3_2','EUR'),
    ('ie2025_pc_pai_6_4_1','GWh'),
    ('ie2025_pc_pai_6_4_2','EUR'),
    ('ie2025_pc_pai_6_5_1','GWh'),
    ('ie2025_pc_pai_6_5_2','EUR'),
    ('ie2025_pc_pai_6_6_1','GWh'),
    ('ie2025_pc_pai_6_6_2','EUR'),
    ('ie2025_pc_pai_6_7_1','GWh'),
    ('ie2025_pc_pai_6_7_2','EUR'),
    ('ie2025_pc_pai_6_8_1','GWh'),
    ('ie2025_pc_pai_6_8_2','EUR'),
    ('ie2025_pc_pai_6_9_1','GWh'),
    ('ie2025_pc_pai_6_9_2','EUR');

CREATE TEMP TABLE fix_merge(dup text PRIMARY KEY, main text) ON COMMIT DROP;
INSERT INTO fix_merge VALUES
    ('ie2025_pc_pai_5_1','ie2025_pc_2_4_1'),
    ('ie2025_pc_pai_5_3','ie2025_pc_2_4_2'),
    ('ie2025_pc_pai_8_1','ie2025_pc_2_5_1'),
    ('ie2025_pc_pai_9_1','ie2025_pc_2_5_2'),
    ('ie2025_pc_pai_13_1','ie2025_pc_4_1_2'),
    ('ie2025_pc_pai_13_2','ie2025_pc_4_1_5'),
    ('ie2025_pc_pai_13_3','ie2025_pc_4_1_1');

-- Deutsche und englische Schreibweise: Tausenderpunkte/-kommas raus, Dezimalkomma zu Punkt.
CREATE OR REPLACE FUNCTION pg_temp.to_num(t text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE s text := regexp_replace(coalesce(t,''), '[\s€]|EUR|kWh|GWh|Mio\.?|t$', '', 'gi');
BEGIN
  IF s ~ '^-?\d{1,3}(\.\d{3})+(,\d+)?$' THEN s := replace(replace(s, '.', ''), ',', '.');   -- 1.234,5
  ELSIF s ~ '^-?\d{1,3}(,\d{3})+(\.\d+)?$' THEN s := replace(s, ',', '');                  -- 1,234.5
  ELSIF s ~ '^-?\d+,\d+$' THEN s := replace(s, ',', '.');                                  -- 2,5
  END IF;
  RETURN s::numeric;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

-- Gesperrte Perioden würden die Umwandlung blockieren (trg_metric_values_period_open).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM int_esg.metric_values v
      JOIN int_esg.metrics m ON m.id = v.metric_id
      JOIN int_esg.reporting_periods p ON p.id = v.period_id
     WHERE p.is_locked AND (m.key IN (SELECT key FROM fix_retype WHERE m.value_type = 'text')
                            OR m.key IN (SELECT dup FROM fix_merge))
  ) THEN
    RAISE EXCEPTION 'Betroffene Antworten liegen in einer gesperrten Periode — Periode entsperren, Datei ausführen, wieder sperren.';
  END IF;
END $$;

-- ── 1. PAI-Wiederholungen auf die Hauptfrage legen ──────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT d.id AS dup_id, m.id AS main_id, f.dup
      FROM fix_merge f
      JOIN int_esg.metrics d ON d.key = f.dup
      JOIN int_esg.metrics m ON m.key = f.main
  LOOP
    -- Antworten: zur Hauptfrage, wenn dort noch keine steht; sonst bleibt die der Hauptfrage.
    UPDATE int_esg.metric_values v SET metric_id = r.main_id
     WHERE v.metric_id = r.dup_id
       AND NOT EXISTS (SELECT 1 FROM int_esg.metric_values w
                        WHERE w.metric_id = r.main_id AND w.org_unit_id = v.org_unit_id AND w.period_id = v.period_id);
    UPDATE int_esg.request_items i SET value_id = NULL
     WHERE i.metric_id = r.dup_id AND i.value_id IN (SELECT id FROM int_esg.metric_values WHERE metric_id = r.dup_id);
    DELETE FROM int_esg.metric_values WHERE metric_id = r.dup_id;
    -- Offene Fragen: doppelte Position in derselben Erhebung entfällt, sonst umhängen.
    DELETE FROM int_esg.request_items i
     WHERE i.metric_id = r.dup_id
       AND EXISTS (SELECT 1 FROM int_esg.request_items j
                    WHERE j.metric_id = r.main_id AND j.request_id = i.request_id AND j.org_unit_id = i.org_unit_id);
    UPDATE int_esg.request_items SET metric_id = r.main_id WHERE metric_id = r.dup_id;
    -- Datenpunkt der PAI-Kopie auf die Hauptmetrik zeigen lassen.
    INSERT INTO int_esg.metric_datapoint_map (metric_id, datapoint_id)
    SELECT r.main_id, x.datapoint_id FROM int_esg.metric_datapoint_map x WHERE x.metric_id = r.dup_id
    ON CONFLICT (metric_id, datapoint_id) DO NOTHING;
    DELETE FROM int_esg.metrics WHERE id = r.dup_id;   -- Zuordnung fällt per Kaskade
    RAISE NOTICE 'zusammengelegt: % → Hauptfrage', r.dup;
  END LOOP;
END $$;

-- ── 2. Text → Zahl (danach, damit umgehängte Antworten mit umgewandelt werden) ──────────────────────────────────────────────────────
DO $$
DECLARE r record; bad integer;
BEGIN
  FOR r IN
    SELECT m.id, m.key, f.unit FROM int_esg.metrics m JOIN fix_retype f ON f.key = m.key
     WHERE m.value_type = 'text'
  LOOP
    SELECT count(*) INTO bad FROM int_esg.metric_values
     WHERE metric_id = r.id AND value_text IS NOT NULL AND pg_temp.to_num(value_text) IS NULL;
    IF bad > 0 THEN
      RAISE NOTICE 'übersprungen: % (% Antwort(en) nicht als Zahl lesbar)', r.key, bad;
      CONTINUE;
    END IF;
    UPDATE int_esg.metric_values
       SET value_number = pg_temp.to_num(value_text), value_text = NULL, unit = r.unit
     WHERE metric_id = r.id AND value_text IS NOT NULL;
    UPDATE int_esg.metrics SET value_type = 'number', unit = r.unit, aggregation = 'none' WHERE id = r.id;
    UPDATE int_esg.framework_datapoints d SET value_type = 'number', unit = r.unit
      FROM int_esg.metric_datapoint_map x WHERE x.metric_id = r.id AND x.datapoint_id = d.id;
  END LOOP;
END $$;

COMMIT;
