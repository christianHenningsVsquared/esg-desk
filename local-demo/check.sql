-- Konsistenzprüfung vor einer Testabfrage. Nur lesend.
--   bash local-demo/check.sh
\pset footer off
\pset border 1
WITH
funds AS (SELECT o.*, to_jsonb(o)->>'manager_id' AS mgr FROM int_esg.org_units o WHERE kind = 'fund' AND is_active),
mgrs  AS (SELECT * FROM int_esg.org_units WHERE kind::text = 'manager' AND is_active),
cos   AS (SELECT * FROM int_esg.org_units WHERE kind = 'company' AND is_active AND parent_id IS NULL),
held  AS (SELECT DISTINCT company_id FROM int_esg.fund_holdings WHERE is_active),
ie    AS (SELECT f.key, count(d.*) n FROM int_esg.frameworks f LEFT JOIN int_esg.framework_datapoints d ON d.framework_id = f.id
          WHERE f.key LIKE 'invest_europe_%' GROUP BY 1),
checks(ord, ok, pruefung, details) AS (
  SELECT 1, (SELECT count(*) FROM funds) > 0, 'Fonds angelegt',
         (SELECT count(*) || ': ' || coalesce(string_agg(name, ', ' ORDER BY name), '') FROM funds)
  UNION ALL
  SELECT 1.1, (SELECT count(*) FROM mgrs) > 0, 'Manager (GP) angelegt',
         coalesce((SELECT count(*) || ': ' || string_agg(m.name || ' → ' || coalesce((SELECT string_agg(f.name, ', ' ORDER BY f.name) FROM funds f WHERE f.mgr = m.id::text), 'keine Fonds'), ' | ' ORDER BY m.name) FROM mgrs m HAVING count(*) > 0),
                  'keiner — unter Organisation → Neu anlegen → Manager (GP)')
  UNION ALL
  SELECT 1.2, NOT EXISTS (SELECT 1 FROM funds WHERE mgr IS NULL), 'Jeder Fonds hat einen Manager',
         coalesce((SELECT 'ohne Manager: ' || string_agg(name, ', ' ORDER BY name) FROM funds WHERE mgr IS NULL), 'ok')
  UNION ALL
  SELECT 2, (SELECT count(*) FROM cos) > 0, 'Portfoliounternehmen angelegt',
         (SELECT count(*) || ': ' || coalesce(string_agg(name, ', ' ORDER BY name), '') FROM cos)
  UNION ALL
  SELECT 3, NOT EXISTS (SELECT 1 FROM cos WHERE id NOT IN (SELECT company_id FROM held)),
         'Jede Firma hat mind. einen Gesellschafter-Fonds',
         coalesce((SELECT 'ohne Fonds: ' || string_agg(name, ', ') FROM cos WHERE id NOT IN (SELECT company_id FROM held)), 'ok')
  UNION ALL
  SELECT 4, NOT EXISTS (SELECT 1 FROM funds f WHERE NOT EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.fund_id = f.id AND h.is_active)),
         'Jeder Fonds hält mind. eine Firma',
         coalesce((SELECT 'ohne Firma: ' || string_agg(name, ', ') FROM funds f WHERE NOT EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.fund_id = f.id AND h.is_active)), 'ok')
  UNION ALL
  SELECT 5, NOT EXISTS (SELECT 1 FROM cos WHERE pc_tier IS NULL), 'Größenklasse bei allen Firmen gesetzt',
         coalesce((SELECT 'fehlt (zählt dann als Minimum): ' || string_agg(name, ', ') FROM cos WHERE pc_tier IS NULL), 'ok')
  UNION ALL
  SELECT 6, true, 'Gesellschafterstruktur',
         coalesce((SELECT string_agg(c.name || ' ← ' || coalesce(x.fs, '—'), ' | ' ORDER BY c.name) FROM cos c
                   JOIN LATERAL (SELECT string_agg(fu.name || coalesce(' ' || h.ownership_pct::numeric(6,2) || '%', ''), ', ' ORDER BY fu.name) fs
                                   FROM int_esg.fund_holdings h JOIN int_esg.org_units fu ON fu.id = h.fund_id
                                  WHERE h.company_id = c.id AND h.is_active) x ON true), '—')
  UNION ALL
  SELECT 7, (SELECT count(*) FROM ie) = 3 AND (SELECT min(n) FROM ie) > 0, 'Invest-Europe-Vorlage importiert',
         (SELECT coalesce(string_agg(key || ' ' || n, ', '), 'fehlt') FROM ie)
  UNION ALL
  SELECT 8, NOT EXISTS (SELECT 1 FROM int_esg.metrics WHERE key IN ('ie2025_pc_0_1_9','ie2025_pc_2_4_1') AND value_type <> 'number')
            AND NOT EXISTS (SELECT 1 FROM int_esg.metrics WHERE key = 'ie2025_pc_pai_5_1'),
         'Vorlage auf korrigiertem Stand (Zahlenfelder, PAI-Dubletten)',
         'sonst: Lokale Demo → „Datenbank aktualisieren“'
  UNION ALL
  SELECT 9, EXISTS (SELECT 1 FROM int_esg.reporting_periods WHERE NOT is_locked), 'Offene Berichtsperiode vorhanden',
         coalesce((SELECT string_agg(label || CASE WHEN is_locked THEN ' (gesperrt)' ELSE '' END, ', ' ORDER BY starts_on) FROM int_esg.reporting_periods),
                  'keine — wird im Wizard Schritt 1 angelegt')
  UNION ALL
  SELECT 10, NOT EXISTS (SELECT 1 FROM int_esg.frameworks f WHERE f.key NOT LIKE 'invest_europe%'
                         AND NOT EXISTS (SELECT 1 FROM int_esg.framework_datapoints d WHERE d.framework_id = f.id)),
         'Eigene Rahmenwerke haben KPIs',
         coalesce((SELECT string_agg(f.name || ' (' || coalesce(o.name, 'alle Fonds') || '): ' || (SELECT count(*) FROM int_esg.framework_datapoints d WHERE d.framework_id = f.id) || ' KPIs', ' | ' ORDER BY f.name)
                     FROM int_esg.frameworks f LEFT JOIN int_esg.org_units o ON o.id = f.owner_org_unit_id WHERE f.key NOT LIKE 'invest_europe%'), 'keine eigenen Rahmenwerke angelegt')
  UNION ALL
  SELECT 11, NOT EXISTS (SELECT 1 FROM int_esg.framework_datapoints d WHERE NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x WHERE x.datapoint_id = d.id)),
         'Jeder Datenpunkt hat eine Metrik',
         coalesce((SELECT count(*) || ' ohne Metrik' FROM int_esg.framework_datapoints d WHERE NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x WHERE x.datapoint_id = d.id) HAVING count(*) > 0), 'ok')
  UNION ALL
  SELECT 12, NOT EXISTS (SELECT 1 FROM int_esg.metrics m WHERE m.is_active AND NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x WHERE x.metric_id = m.id)),
         'Keine aktive Metrik ohne Zuordnung',
         coalesce((SELECT string_agg(name || ' [' || key || ']', ', ') FROM int_esg.metrics m WHERE m.is_active AND NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x WHERE x.metric_id = m.id)), 'ok')
  UNION ALL
  SELECT 13, NOT EXISTS (SELECT 1 FROM int_esg.metrics m WHERE m.is_custom AND m.owner_org_unit_id IS NULL AND m.is_active
                         AND NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x JOIN int_esg.framework_datapoints d ON d.id = x.datapoint_id
                                          JOIN int_esg.frameworks f ON f.id = d.framework_id WHERE x.metric_id = m.id)),
         'Eigene KPIs stecken in einem Rahmenwerk',
         coalesce((SELECT 'ohne Rahmenwerk: ' || string_agg(name, ', ') FROM int_esg.metrics m WHERE m.is_custom AND m.owner_org_unit_id IS NULL AND m.is_active
                     AND NOT EXISTS (SELECT 1 FROM int_esg.metric_datapoint_map x WHERE x.metric_id = m.id)), 'ok')
  UNION ALL
  SELECT 14, true, 'Bereits laufende Erhebungen',
         coalesce((SELECT string_agg(r.title || ' [' || r.status || ', ' || (SELECT count(*) FROM int_esg.request_items i WHERE i.request_id = r.id) || ' Fragen]', ' | ' ORDER BY r.title)
                     FROM int_esg.data_requests r WHERE r.status IN ('draft','open')), 'keine — sauberer Start')
  UNION ALL
  SELECT 15, NOT EXISTS (SELECT 1 FROM int_esg.data_requests r WHERE r.status IN ('draft','open')
                         GROUP BY r.period_id, r.framework_id, r.scope_org_unit_id HAVING count(*) > 1),
         'Keine doppelten Erhebungen', 'je Fonds × Rahmenwerk × Periode höchstens eine offene'
  UNION ALL
  SELECT 16, EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'portal_requests')
             AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'delete_org_unit')
             AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'guard_request_item_update'),
         'Datenbank-Schema aktuell', 'sonst: Lokale Demo → „Datenbank aktualisieren“'
  UNION ALL
  SELECT 17, EXISTS (SELECT 1 FROM iam.user_app_access a JOIN auth.users u ON u.id = a.user_id
                     WHERE a.app_key = 'esg' AND a.role_key IN ('owner','admin')),
         'Admin-Zugang vorhanden',
         (SELECT string_agg(u.email || ' (' || a.role_key || ')', ', ') FROM iam.user_app_access a JOIN auth.users u ON u.id = a.user_id
           WHERE a.app_key = 'esg' AND a.role_key IN ('owner','admin'))
  UNION ALL
  SELECT 18, NOT EXISTS (SELECT 1 FROM cos c WHERE NOT EXISTS (SELECT 1 FROM int_esg.org_unit_members m WHERE m.org_unit_id = c.id)),
         'Jede Firma hat einen Zugang',
         coalesce((SELECT string_agg(c.name || ': ' || coalesce((SELECT string_agg(u.email, ', ') FROM int_esg.org_unit_members m JOIN int_esg.users u ON u.id = m.user_id WHERE m.org_unit_id = c.id), '—'), ' | ' ORDER BY c.name) FROM cos c), '—')
  UNION ALL
  SELECT 19, NOT EXISTS (SELECT 1 FROM iam.user_app_access a WHERE a.app_key = 'esg' AND a.role_key = 'external_contributor'
                         AND NOT EXISTS (SELECT 1 FROM int_esg.org_unit_members m WHERE m.user_id = a.user_id)),
         'Keine Firmen-Zugänge ohne Firma',
         coalesce((SELECT 'ohne Firma (sehen nichts): ' || string_agg(u.email, ', ') FROM iam.user_app_access a JOIN auth.users u ON u.id = a.user_id
                    WHERE a.app_key = 'esg' AND a.role_key = 'external_contributor'
                      AND NOT EXISTS (SELECT 1 FROM int_esg.org_unit_members m WHERE m.user_id = a.user_id)), 'ok')
)
SELECT CASE WHEN ok THEN '✔' ELSE '⚠' END AS " ", pruefung AS "Prüfung", details AS "Details"
  FROM checks ORDER BY ord;

\echo
\echo 'Fragen je Firma bei einer Invest-Europe-Erhebung (nach Größenklasse, Dubletten zusammengelegt):'
SELECT c.name AS "Firma", coalesce(c.pc_tier, 'minimum (nicht gesetzt)') AS "Klasse",
       (SELECT count(DISTINCT x.metric_id) FROM int_esg.framework_datapoints d
          JOIN int_esg.frameworks f ON f.id = d.framework_id AND f.key = 'invest_europe_pc'
          JOIN int_esg.metric_datapoint_map x ON x.datapoint_id = d.id
         WHERE d.guidance LIKE 'SFDR-PAI%' OR d.guidance LIKE '%' || coalesce(c.pc_tier, 'minimum') || '%') AS "IE-Fragen",
       (SELECT count(*) FROM int_esg.fund_holdings h WHERE h.company_id = c.id AND h.is_active) AS "Fonds"
  FROM int_esg.org_units c WHERE c.kind = 'company' AND c.is_active AND c.parent_id IS NULL ORDER BY 1;

\echo
\echo 'Antwortstand je Firma und Periode (Werte in der Datenbank, Positionen je Status):'
SELECT o.name AS "Einheit", p.label AS "Periode",
       (SELECT count(*) FROM int_esg.metric_values v WHERE v.org_unit_id = o.id AND v.period_id = p.id) AS "Werte",
       (SELECT count(*) FROM int_esg.metric_values v WHERE v.org_unit_id = o.id AND v.period_id = p.id AND v.status = 'approved') AS "freigegeben",
       count(i.*) AS "Positionen",
       count(*) FILTER (WHERE i.status IN ('submitted','in_review','approved')) AS "beantwortet",
       count(*) FILTER (WHERE i.status = 'draft') AS "offen"
  FROM int_esg.request_items i
  JOIN int_esg.data_requests r ON r.id = i.request_id
  JOIN int_esg.reporting_periods p ON p.id = r.period_id
  JOIN int_esg.org_units o ON o.id = i.org_unit_id
 GROUP BY o.id, o.name, p.id, p.label
 ORDER BY p.label, o.name;
