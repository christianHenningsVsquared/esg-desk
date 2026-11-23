-- Demo-Daten für die Fondsrechnung / PAI statement (TODO 36, 2026-10-09).
--
-- Antworten der drei Portfoliofirmen für FY2025, von Demo Manager B freigegeben
-- (value_versions v1 + value_reviews), und Fair Value / Unternehmenswert der
-- Beteiligungen von VC Fund III und IV zu allen vier Quartalsenden.
-- PortCo B berichtet in USD (Umrechnung zum EZB-Kurs), PortCo C ohne Scope 3
-- (Abdeckung < 100 %), ohne Menschenrechtsrichtlinie und als Chemiefirma
-- (NACE C.20.20 → Tabelle 2, Indikator 9).
--
-- Idempotent: vorhandene Antworten bleiben unverändert (ON CONFLICT DO NOTHING).
-- Läuft nach seed-demo.sql (setup.sh, „Update & reset“).

DO $$
DECLARE
  v_period uuid := (SELECT id FROM int_esg.reporting_periods WHERE label = 'FY2025');
  v_tenant uuid := (SELECT id FROM int_esg.org_units WHERE kind = 'manager' AND name = 'Demo Manager B GmbH');
  v_user   uuid := (SELECT u.id FROM int_esg.users u WHERE u.tenant_id = v_tenant ORDER BY u.created_at LIMIT 1);
BEGIN
  IF v_period IS NULL OR v_tenant IS NULL THEN
    RAISE NOTICE 'seed-pai-demo: FY2025 oder Demo Manager B fehlt – übersprungen';
    RETURN;
  END IF;

  CREATE TEMP TABLE pai_seed (company text, key text, n numeric, b boolean, j text) ON COMMIT DROP;
  INSERT INTO pai_seed (company, key, n, b, j) VALUES
    -- PortCo A: EUR, Elektronikfertigung (Section C)
    ('PortCo A', 'ie2025_pc_0_1_6',     NULL, NULL, 'C.26.20'),
    ('PortCo A', 'ie2025_pc_0_1_11',    12000000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_0_1_12',    NULL, NULL, 'EUR'),
    ('PortCo A', 'ie2025_pc_2_2_3',     50, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_1_2',   80, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_1_3',   60, NULL, NULL),
    ('PortCo A', 'ie2025_pc_2_2_5',     900, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_1_5',   1030, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_1_6',   1010, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_4_1',   NULL, false, NULL),
    ('PortCo A', 'ie2025_pc_2_4_1',     400000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_5_2',   250000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_2_4_2',     150000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_6_3',   NULL, true, NULL),
    ('PortCo A', 'ie2025_pc_pai_6_3_1', 300000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_6_3_2', 8000000, NULL, NULL),
    ('PortCo A', 'ie2025_pc_2_6_1',     NULL, false, NULL),
    ('PortCo A', 'ie2025_pc_2_5_1',     0, NULL, NULL),
    ('PortCo A', 'ie2025_pc_2_5_2',     1.2, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_10_1',  NULL, false, NULL),
    ('PortCo A', 'ie2025_pc_pai_11_1',  NULL, true, NULL),
    ('PortCo A', 'ie2025_pc_3_2_1',     8.5, NULL, NULL),
    ('PortCo A', 'ie2025_pc_4_1_1',     5, NULL, NULL),
    ('PortCo A', 'ie2025_pc_4_1_2',     2, NULL, NULL),
    ('PortCo A', 'ie2025_pc_4_1_5',     3, NULL, NULL),
    ('PortCo A', 'ie2025_pc_pai_14_1',  NULL, false, NULL),
    ('PortCo A', 'ie2025_pc_2_3_2',     NULL, NULL, 'Yes, but it is not Paris-aligned'),
    ('PortCo A', 'ie2025_pc_0_2_1_7',   NULL, true, NULL),
    ('PortCo A', 'ie2025_pc_0_2_1_8',   NULL, true, NULL),
    ('PortCo A', 'ie2025_pc_0_2_1_9',   NULL, true, NULL),
    ('PortCo A', 'ie2025_pc_3_4_3',     NULL, NULL, 'Yes (aligned with the EU Whistleblower Directive)'),
    ('PortCo A', 'ie2025_pc_3_7_1',     NULL, NULL, 'No'),
    ('PortCo A', 'ie2025_pc_3_6_1',     2, NULL, NULL),
    ('PortCo A', 'sfdr2022_t3_2_2',     260000, NULL, NULL),
    -- PortCo B: USD, Software
    ('PortCo B', 'ie2025_pc_0_1_6',     NULL, NULL, 'K.62.10'),
    ('PortCo B', 'ie2025_pc_0_1_11',    45000000, NULL, NULL),
    ('PortCo B', 'ie2025_pc_0_1_12',    NULL, NULL, 'USD'),
    ('PortCo B', 'ie2025_pc_2_2_3',     300, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_1_2',   500, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_1_3',   420, NULL, NULL),
    ('PortCo B', 'ie2025_pc_2_2_5',     6000, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_1_5',   6800, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_1_6',   6720, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_4_1',   NULL, false, NULL),
    ('PortCo B', 'ie2025_pc_2_4_1',     2000000, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_5_2',   1200000, NULL, NULL),
    ('PortCo B', 'ie2025_pc_2_4_2',     800000, NULL, NULL),
    ('PortCo B', 'ie2025_pc_2_6_1',     NULL, false, NULL),
    ('PortCo B', 'ie2025_pc_2_5_1',     0.5, NULL, NULL),
    ('PortCo B', 'ie2025_pc_2_5_2',     4, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_10_1',  NULL, false, NULL),
    ('PortCo B', 'ie2025_pc_pai_11_1',  NULL, true, NULL),
    ('PortCo B', 'ie2025_pc_3_2_1',     12, NULL, NULL),
    ('PortCo B', 'ie2025_pc_4_1_1',     7, NULL, NULL),
    ('PortCo B', 'ie2025_pc_4_1_2',     1, NULL, NULL),
    ('PortCo B', 'ie2025_pc_4_1_5',     6, NULL, NULL),
    ('PortCo B', 'ie2025_pc_pai_14_1',  NULL, false, NULL),
    ('PortCo B', 'ie2025_pc_2_3_2',     NULL, NULL, 'Yes, and it is Paris-aligned, and it has been validated by a third party (e.g., SBTi)'),
    ('PortCo B', 'ie2025_pc_0_2_1_7',   NULL, true, NULL),
    ('PortCo B', 'ie2025_pc_0_2_1_8',   NULL, true, NULL),
    ('PortCo B', 'ie2025_pc_0_2_1_9',   NULL, true, NULL),
    ('PortCo B', 'ie2025_pc_3_4_3',     NULL, NULL, 'Yes (aligned with the EU Whistleblower Directive)'),
    ('PortCo B', 'ie2025_pc_3_7_1',     NULL, NULL, 'Yes'),
    ('PortCo B', 'ie2025_pc_3_6_1',     5, NULL, NULL),
    ('PortCo B', 'sfdr2022_t3_2_2',     900000, NULL, NULL),
    -- PortCo C: EUR, Agrochemie (C.20.20), ohne Scope 3, ohne Menschenrechtsrichtlinie
    ('PortCo C', 'ie2025_pc_0_1_6',     NULL, NULL, 'C.20.20'),
    ('PortCo C', 'ie2025_pc_0_1_11',    1500000, NULL, NULL),
    ('PortCo C', 'ie2025_pc_0_1_12',    NULL, NULL, 'EUR'),
    ('PortCo C', 'ie2025_pc_2_2_3',     5, NULL, NULL),
    ('PortCo C', 'ie2025_pc_pai_1_2',   12, NULL, NULL),
    ('PortCo C', 'ie2025_pc_pai_4_1',   NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_2_4_1',     50000, NULL, NULL),
    ('PortCo C', 'ie2025_pc_pai_5_2',   30000, NULL, NULL),
    ('PortCo C', 'ie2025_pc_2_6_1',     NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_pai_10_1',  NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_pai_11_1',  NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_4_1_1',     3, NULL, NULL),
    ('PortCo C', 'ie2025_pc_4_1_2',     0, NULL, NULL),
    ('PortCo C', 'ie2025_pc_4_1_5',     3, NULL, NULL),
    ('PortCo C', 'ie2025_pc_pai_14_1',  NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_0_2_1_7',   NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_0_2_1_8',   NULL, false, NULL),
    ('PortCo C', 'ie2025_pc_0_2_1_9',   NULL, true, NULL);

  -- Antworten (freigegeben), nur wo noch keine existiert.
  INSERT INTO int_esg.metric_values (org_unit_id, metric_id, period_id, value_number, value_bool, value_json, unit, source, status,
                                     submitted_at, submitted_by, approved_at, approved_by, created_by, updated_by)
  SELECT o.id, m.id, v_period, s.n, s.b, CASE WHEN s.j IS NULL THEN NULL ELSE to_jsonb(s.j) END, m.unit, 'questionnaire', 'approved',
         now(), v_user, now(), v_user, v_user, v_user
    FROM pai_seed s
    JOIN int_esg.org_units o ON o.name = s.company AND o.kind = 'company'
    JOIN int_esg.metrics m ON m.key = s.key
  ON CONFLICT (org_unit_id, metric_id, period_id) DO NOTHING;

  -- Version 1 je Antwort ohne Version.
  INSERT INTO int_esg.value_versions (value_id, org_unit_id, metric_id, period_id, version_no, value_number, value_text, value_bool,
                                      value_date, value_json, unit, note, source, submitted_at, submitted_by)
  SELECT v.id, v.org_unit_id, v.metric_id, v.period_id, 1, v.value_number, v.value_text, v.value_bool, v.value_date, v.value_json,
         v.unit, v.note, v.source, now(), v_user
    FROM int_esg.metric_values v
    JOIN int_esg.org_units o ON o.id = v.org_unit_id
    JOIN int_esg.metrics m ON m.id = v.metric_id
    JOIN pai_seed s ON s.company = o.name AND s.key = m.key
   WHERE v.period_id = v_period
     AND NOT EXISTS (SELECT 1 FROM int_esg.value_versions x WHERE x.value_id = v.id);
  UPDATE int_esg.metric_values v SET current_version_id = vv.id
    FROM int_esg.value_versions vv
   WHERE vv.value_id = v.id AND v.current_version_id IS NULL AND v.period_id = v_period;

  -- Freigabe durch Demo Manager B.
  INSERT INTO int_esg.value_reviews (version_id, tenant_id, decision, reviewed_by)
  SELECT vv.id, v_tenant, 'approved', v_user
    FROM int_esg.value_versions vv
    JOIN int_esg.org_units o ON o.id = vv.org_unit_id
    JOIN int_esg.metrics m ON m.id = vv.metric_id
    JOIN pai_seed s ON s.company = o.name AND s.key = m.key
   WHERE vv.period_id = v_period
  ON CONFLICT (version_id, tenant_id) DO NOTHING;

  -- Fair Value / Unternehmenswert (EUR) zu den Quartalsenden 2025.
  CREATE TEMP TABLE val_seed (fund text, company text, as_of date, fv numeric, cv numeric) ON COMMIT DROP;
  INSERT INTO val_seed VALUES
    ('VC Fund III', 'PortCo A', '2025-03-31', 2000000, 32000000),
    ('VC Fund III', 'PortCo A', '2025-06-30', 2200000, 35000000),
    ('VC Fund III', 'PortCo A', '2025-09-30', 2500000, 40000000),
    ('VC Fund III', 'PortCo A', '2025-12-31', 2500000, 40000000),
    ('VC Fund III', 'PortCo C', '2025-03-31', 1000000,  7000000),
    ('VC Fund III', 'PortCo C', '2025-06-30', 1100000,  8000000),
    ('VC Fund III', 'PortCo C', '2025-09-30', 1200000,  8500000),
    ('VC Fund III', 'PortCo C', '2025-12-31', 1200000,  8500000),
    ('VC Fund IV',  'PortCo B', '2025-03-31', 6000000, 120000000),
    ('VC Fund IV',  'PortCo B', '2025-06-30', 6500000, 125000000),
    ('VC Fund IV',  'PortCo B', '2025-09-30', 7000000, 130000000),
    ('VC Fund IV',  'PortCo B', '2025-12-31', 7500000, 140000000),
    ('VC Fund IV',  'PortCo C', '2025-03-31',  800000,  7000000),
    ('VC Fund IV',  'PortCo C', '2025-06-30',  800000,  7500000),
    ('VC Fund IV',  'PortCo C', '2025-09-30',  900000,  8000000),
    ('VC Fund IV',  'PortCo C', '2025-12-31', 1000000,  8500000);
  INSERT INTO int_esg.holding_valuations (holding_id, as_of, fair_value_eur, company_value_eur, pushed_by)
  SELECT h.id, s.as_of, s.fv, s.cv, v_user
    FROM val_seed s
    JOIN int_esg.org_units f ON f.name = s.fund AND f.kind = 'fund'
    JOIN int_esg.org_units c ON c.name = s.company AND c.kind = 'company'
    JOIN int_esg.fund_holdings h ON h.fund_id = f.id AND h.company_id = c.id
  ON CONFLICT (holding_id, as_of) DO NOTHING;
  -- Arbeitsstand in Portfolio & Scope = Jahresendwert.
  UPDATE int_esg.fund_holdings h SET fair_value_eur = s.fv, company_value_eur = s.cv
    FROM val_seed s
    JOIN int_esg.org_units f ON f.name = s.fund AND f.kind = 'fund'
    JOIN int_esg.org_units c ON c.name = s.company AND c.kind = 'company'
   WHERE h.fund_id = f.id AND h.company_id = c.id AND s.as_of = '2025-12-31' AND h.fair_value_eur IS NULL;
END $$;
