-- GENERIERT von scripts/gen-fix-choice-types.mts — nicht von Hand bearbeiten.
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
  ('ie2025_gp_1_1_1', '["Yes (ISO 14001 certified)","Yes (other EMS certification)","Yes (without certification)","No, not in place"]'::jsonb),
  ('ie2025_gp_2_3_1', '["Yes (aligned with the EU Whistleblower Directive)","Yes (not aligned with the EU Whistleblower Directive)","No","No but plan to in the next 12 months"]'::jsonb),
  ('ie2025_pc_0_1_12', '["AED","AFN","ALL","AMD","AOA","ARS","AUD","AWG","AZN","BAM","BBD","BDT","BGN","BHD","BIF","BMD","BND","BOB","BOV","BRL","BSD","BTN","BWP","BYN","BZD","CAD","CDF","CHE","CHF","CHW","CLF","CLP","CNY","COP","COU","CRC","CUP","CVE","CZK","DJF","DKK","DOP","DZD","EGP","ERN","ETB","EUR","FJD","FKP","GBP","GEL","GHS","GIP","GMD","GNF","GTQ","GYD","HKD","HNL","HTG","HUF","IDR","ILS","INR","IQD","IRR","ISK","JMD","JOD","JPY","KES","KGS","KHR","KMF","KPW","KRW","KWD","KYD","KZT","LAK","LBP","LKR","LRD","LSL","LYD","MAD","MDL","MGA","MKD","MMK","MNT","MOP","MRU","MUR","MVR","MWK","MXN","MXV","MYR","MZN","NAD","NGN","NIO","NOK","NPR","NZD","OMR","PAB","PEN","PGK","PHP","PKR","PLN","PYG","QAR","RON","RSD","RUB","RWF","SAR","SBD","SCR","SDG","SEK","SGD","SHP","SLE","SOS","SRD","SSP","STN","SVC","SYP","SZL","THB","TJS","TMT","TND","TOP","TRY","TTD","TWD","TZS","UAH","UGX","USD","USN","UYI","UYU","UYW","UZS","VED","VES","VND","VUV","WST","XAD","XAF","XCD","XCG","XDR","XOF","XPF","XSU","XUA","YER","ZAR","ZMW","ZWG"]'::jsonb),
  ('ie2025_pc_0_1_2_1', '["Legal Entity Identifier (LEI)","Bureau van Dijk","D-U-N-S Number (Data Universal Numbering System)","EUID (European Unique Identifier)","PermID (Permanent Identifier)","Other"]'::jsonb),
  ('ie2025_pc_0_1_3', '["Argentina","Australia","Austria","Belgium","Brazil","Brunei Darussalam","Bulgaria","Cambodia","Canada","Chile","China","Colombia","Costa Rica","Croatia","Cyprus","Czech Republic","Denmark","Estonia","Finland","France","Germany","Greece","Hong Kong","Hungary","Iceland","India","Indonesia","Ireland","Israel","Italy","Japan","Kazakhstan","Korea, Rep.","Latvia","Liechtenstein","Lithuania","Luxembourg","Malaysia","Malta","Mexico","Morocco","Netherlands","New Zealand","Norway","Peru","Philippines","Poland","Portugal","Romania","Russian Federation","Saudi Arabia","Singapore","Slovak Republic","Slovenia","South Africa","Spain","Sweden","Switzerland","Taiwan","Thailand","Tunisia","Turkey","United Kingdom","United States","Vietnam","Rest of World"]'::jsonb),
  ('ie2025_pc_0_1_4', '["Argentina","Australia","Austria","Belgium","Brazil","Brunei Darussalam","Bulgaria","Cambodia","Canada","Chile","China","Colombia","Costa Rica","Croatia","Cyprus","Czech Republic","Denmark","Estonia","Finland","France","Germany","Greece","Hong Kong","Hungary","Iceland","India","Indonesia","Ireland","Israel","Italy","Japan","Kazakhstan","Korea, Rep.","Latvia","Liechtenstein","Lithuania","Luxembourg","Malaysia","Malta","Mexico","Morocco","Netherlands","New Zealand","Norway","Peru","Philippines","Poland","Portugal","Romania","Russian Federation","Saudi Arabia","Singapore","Slovak Republic","Slovenia","South Africa","Spain","Sweden","Switzerland","Taiwan","Thailand","Tunisia","Turkey","United Kingdom","United States","Vietnam","Rest of World"]'::jsonb),
  ('ie2025_pc_0_1_5', '["Austria","Belgium","Bulgaria","Croatia","Cyprus","Czech Republic","Denmark","Estonia","Finland","France","Germany","Greece","Hungary","Ireland","Italy","Latvia","Lithuania","Luxembourg","Malta","Netherlands","Poland","Portugal","Romania","Slovak Republic","Slovenia","Spain","Sweden"]'::jsonb),
  ('ie2025_pc_0_1_5_1', '["Austria","Belgium","Bulgaria","Croatia","Cyprus","Czech Republic","Denmark","Estonia","Finland","France","Germany","Greece","Hungary","Ireland","Italy","Latvia","Lithuania","Luxembourg","Malta","Netherlands","Poland","Portugal","Romania","Slovak Republic","Slovenia","Spain","Sweden"]'::jsonb),
  ('ie2025_pc_0_1_6', '["A.01.11","A.01.12","A.01.13","A.01.14","A.01.15","A.01.16","A.01.19","A.01.21","A.01.22","A.01.23","A.01.24","A.01.25","A.01.26","A.01.27","A.01.28","A.01.29","A.01.30","A.01.41","A.01.42","A.01.43","A.01.44","A.01.45","A.01.46","A.01.47","A.01.48","A.01.50","A.01.61","A.01.62","A.01.63","A.01.70","A.02.10","A.02.20","A.02.30","A.02.40","A.03.11","A.03.12","A.03.21","A.03.22","A.03.30","B.05.10","B.05.20","B.06.10","B.06.20","B.07.10","B.07.21","B.07.29","B.08.11","B.08.12","B.08.91","B.08.92","B.08.93","B.08.99","B.09.10","B.09.90","C.10.11","C.10.12","C.10.13","C.10.20","C.10.31","C.10.32","C.10.39","C.10.41","C.10.42","C.10.51","C.10.52","C.10.61","C.10.62","C.10.71","C.10.72","C.10.73","C.10.81","C.10.82","C.10.83","C.10.84","C.10.85","C.10.86","C.10.89","C.10.91","C.10.92","C.11.01","C.11.02","C.11.03","C.11.04","C.11.05","C.11.06","C.11.07","C.12.00","C.13.10","C.13.20","C.13.30","C.13.91","C.13.92","C.13.93","C.13.94","C.13.95","C.13.96","C.13.99","C.14.10","C.14.21","C.14.22","C.14.23","C.14.24","C.14.29","C.15.11","C.15.12","C.15.20","C.16.11","C.16.12","C.16.21","C.16.22","C.16.23","C.16.24","C.16.25","C.16.26","C.16.27","C.16.28","C.17.11","C.17.12","C.17.21","C.17.22","C.17.23","C.17.24","C.17.25","C.18.11","C.18.12","C.18.13","C.18.14","C.18.20","C.19.10","C.19.20","C.20.11","C.20.12","C.20.13","C.20.14","C.20.15","C.20.16","C.20.17","C.20.20","C.20.30","C.20.41","C.20.42","C.20.51","C.20.59","C.20.60","C.21.10","C.21.20","C.22.11","C.22.12","C.22.21","C.22.22","C.22.23","C.22.24","C.22.25","C.22.26","C.23.11","C.23.12","C.23.13","C.23.14","C.23.15","C.23.20","C.23.31","C.23.32","C.23.41","C.23.42","C.23.43","C.23.44","C.23.45","C.23.51","C.23.52","C.23.61","C.23.62","C.23.63","C.23.64","C.23.65","C.23.66","C.23.70","C.23.91","C.23.99","C.24.10","C.24.20","C.24.31","C.24.32","C.24.33","C.24.34","C.24.41","C.24.42","C.24.43","C.24.44","C.24.45","C.24.46","C.24.51","C.24.52","C.24.53","C.24.54","C.25.11","C.25.12","C.25.21","C.25.22","C.25.30","C.25.40","C.25.51","C.25.52","C.25.53","C.25.61","C.25.62","C.25.63","C.25.91","C.25.92","C.25.93","C.25.94","C.25.99","C.26.11","C.26.12","C.26.20","C.26.30","C.26.40","C.26.51","C.26.52","C.26.60","C.26.70","C.27.11","C.27.12","C.27.20","C.27.31","C.27.32","C.27.33","C.27.40","C.27.51","C.27.52","C.27.90","C.28.11","C.28.12","C.28.13","C.28.14","C.28.15","C.28.21","C.28.22","C.28.23","C.28.24","C.28.25","C.28.29","C.28.30","C.28.41","C.28.42","C.28.91","C.28.92","C.28.93","C.28.94","C.28.95","C.28.96","C.28.97","C.28.99","C.29.10","C.29.20","C.29.31","C.29.32","C.30.11","C.30.12","C.30.13","C.30.20","C.30.31","C.30.32","C.30.40","C.30.91","C.30.92","C.30.99","C.31.00","C.32.11","C.32.12","C.32.13","C.32.20","C.32.30","C.32.40","C.32.50","C.32.91","C.32.99","C.33.11","C.33.12","C.33.13","C.33.14","C.33.15","C.33.16","C.33.17","C.33.18","C.33.19","C.33.20","D.35.11","D.35.12","D.35.13","D.35.14","D.35.15","D.35.16","D.35.21","D.35.22","D.35.23","D.35.24","D.35.30","D.35.40","E.36.00","E.37.00","E.38.11","E.38.12","E.38.21","E.38.22","E.38.23","E.38.31","E.38.32","E.38.33","E.39.00","F.41.00","F.42.11","F.42.12","F.42.13","F.42.21","F.42.22","F.42.91","F.42.99","F.43.11","F.43.12","F.43.13","F.43.21","F.43.22","F.43.23","F.43.24","F.43.31","F.43.32","F.43.33","F.43.34","F.43.35","F.43.41","F.43.42","F.43.50","F.43.60","F.43.91","F.43.99","G.46.11","G.46.12","G.46.13","G.46.14","G.46.15","G.46.16","G.46.17","G.46.18","G.46.19","G.46.21","G.46.22","G.46.23","G.46.24","G.46.31","G.46.32","G.46.33","G.46.34","G.46.35","G.46.36","G.46.37","G.46.38","G.46.39","G.46.41","G.46.42","G.46.43","G.46.44","G.46.45","G.46.46","G.46.47","G.46.48","G.46.49","G.46.50","G.46.61","G.46.62","G.46.63","G.46.64","G.46.71","G.46.72","G.46.73","G.46.81","G.46.82","G.46.83","G.46.84","G.46.85","G.46.86","G.46.87","G.46.89","G.46.90","G.47.11","G.47.12","G.47.21","G.47.22","G.47.23","G.47.24","G.47.25","G.47.26","G.47.27","G.47.30","G.47.40","G.47.51","G.47.52","G.47.53","G.47.54","G.47.55","G.47.61","G.47.62","G.47.63","G.47.64","G.47.69","G.47.71","G.47.72","G.47.73","G.47.74","G.47.75","G.47.76","G.47.77","G.47.78","G.47.79","G.47.81","G.47.82","G.47.83","G.47.91","G.47.92","H.49.11","H.49.12","H.49.20","H.49.31","H.49.32","H.49.33","H.49.34","H.49.39","H.49.41","H.49.42","H.49.50","H.50.10","H.50.20","H.50.30","H.50.40","H.51.10","H.51.21","H.51.22","H.52.10","H.52.21","H.52.22","H.52.23","H.52.24","H.52.25","H.52.26","H.52.31","H.52.32","H.53.10","H.53.20","H.53.30","I.55.10","I.55.20","I.55.30","I.55.40","I.55.90","I.56.11","I.56.12","I.56.21","I.56.22","I.56.30","I.56.40","J.58.11","J.58.12","J.58.13","J.58.19","J.58.21","J.58.29","J.59.11","J.59.12","J.59.13","J.59.14","J.59.20","J.60.10","J.60.20","J.60.31","J.60.39","K.61.10","K.61.20","K.61.90","K.62.10","K.62.20","K.62.90","K.63.10","K.63.91","K.63.92","L.64.11","L.64.19","L.64.21","L.64.22","L.64.31","L.64.32","L.64.91","L.64.92","L.64.99","L.65.11","L.65.12","L.65.20","L.65.30","L.66.11","L.66.12","L.66.19","L.66.21","L.66.22","L.66.29","L.66.30","M.68.11","M.68.12","M.68.20","M.68.31","M.68.32","N.69.10","N.69.20","N.70.10","N.70.20","N.71.11","N.71.12","N.71.20","N.72.10","N.72.20","N.73.11","N.73.12","N.73.20","N.73.30","N.74.11","N.74.12","N.74.13","N.74.14","N.74.20","N.74.30","N.74.91","N.74.99","N.75.00","O.77.11","O.77.12","O.77.21","O.77.22","O.77.31","O.77.32","O.77.33","O.77.34","O.77.35","O.77.39","O.77.40","O.77.51","O.77.52","O.78.10","O.78.20","O.79.11","O.79.12","O.79.90","O.80.01","O.80.09","O.81.10","O.81.21","O.81.22","O.81.23","O.81.30","O.82.10","O.82.20","O.82.30","O.82.40","O.82.91","O.82.92","O.82.99","P.84.11","P.84.12","P.84.13","P.84.21","P.84.22","P.84.23","P.84.24","P.84.25","P.84.30","Q.85.10","Q.85.20","Q.85.31","Q.85.32","Q.85.33","Q.85.40","Q.85.51","Q.85.52","Q.85.53","Q.85.59","Q.85.61","Q.85.69","R.86.10","R.86.21","R.86.22","R.86.23","R.86.91","R.86.92","R.86.93","R.86.94","R.86.95","R.86.96","R.86.97","R.86.99","R.87.10","R.87.20","R.87.30","R.87.91","R.87.99","R.88.10","R.88.91","R.88.99","S.90.11","S.90.12","S.90.13","S.90.20","S.90.31","S.90.39","S.91.11","S.91.12","S.91.21","S.91.22","S.91.30","S.91.41","S.91.42","S.92.00","S.93.11","S.93.12","S.93.13","S.93.19","S.93.21","S.93.29","T.94.11","T.94.12","T.94.20","T.94.91","T.94.92","T.94.99","T.95.10","T.95.21","T.95.22","T.95.23","T.95.24","T.95.25","T.95.29","T.95.31","T.95.32","T.95.40","T.96.10","T.96.21","T.96.22","T.96.23","T.96.30","T.96.40","T.96.91","T.96.99","U.97.00","U.98.10","U.98.20","V.99.00"]'::jsonb),
  ('ie2025_pc_2_1_1', '["Yes (ISO 14001 certified)","Yes (other EMS certification)","Yes (without certification)","No, not in place"]'::jsonb),
  ('ie2025_pc_2_2_5_17', '["Scope 3.1 Purchased goods and services","Scope 3.2 Capital goods","Scope 3.3 Fuel- and energy-related activities (not included in scope 1 or scope 2)","Scope 3.4 Upstream transportation and distribution","Scope 3.5 Waste generated in operations","Scope 3.6 Business travel","Scope 3.7 Employee commuting","Scope 3.8 Upstream leased assets","Scope 3.9 Downstream transportation and distribution","Scope 3.10 Processing of sold products","Scope 3.11 Use of sold products","Scope 3.12 End-of-life treatment of sold products","Scope 3.13 Downstream leased assets","Scope 3.14 Franchises","Scope 3.15 Investments"]'::jsonb),
  ('ie2025_pc_2_2_5_19', '["Scope 3.1 Purchased goods and services","Scope 3.2 Capital goods","Scope 3.3 Fuel- and energy-related activities (not included in scope 1 or scope 2)","Scope 3.4 Upstream transportation and distribution","Scope 3.5 Waste generated in operations","Scope 3.6 Business travel","Scope 3.7 Employee commuting","Scope 3.8 Upstream leased assets","Scope 3.9 Downstream transportation and distribution","Scope 3.10 Processing of sold products","Scope 3.11 Use of sold products","Scope 3.12 End-of-life treatment of sold products","Scope 3.13 Downstream leased assets","Scope 3.14 Franchises","Scope 3.15 Investments"]'::jsonb),
  ('ie2025_pc_2_3_2', '["No","Yes, but it is not Paris-aligned","Yes, and it is Paris-aligned (covering Scope 1, 2, & material Scope 3), and it has not been validated by a third party (e.g., SBTi)","Yes, and it is Paris-aligned, and it has been validated by a third party (e.g., SBTi)"]'::jsonb),
  ('ie2025_pc_2_3_3', '["No - and no plan to set one (e.g. lack of viable pathway)","No - but we plan to establish this in the near term (<2 years)","No - we have a long-term goal but not fully aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)","Yes - aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)"]'::jsonb),
  ('ie2025_pc_2_3_5', '["Yes - Decarbonisation Enabler (>50% revenue)","Yes - Emerging Enabler (>10% revenue)","No"]'::jsonb),
  ('ie2025_pc_3_4_3', '["Yes (aligned with the EU Whistleblower Directive)","Yes (not aligned with the EU Whistleblower Directive)","No","No but plan to in the next 12 months"]'::jsonb);

-- Alte Antwort → Option (Ja/Nein als 'true' / 'false').
CREATE TEMP TABLE fix_choice_value(key text, old text, choice text, PRIMARY KEY (key, old)) ON COMMIT DROP;
INSERT INTO fix_choice_value VALUES
  ('ie2025_gp_1_1_1', 'No, not in place', 'No, not in place'),
  ('ie2025_pc_0_1_12', 'EUR', 'EUR'),
  ('ie2025_pc_0_1_12', 'CHF', 'CHF'),
  ('ie2025_pc_0_1_12', 'USD', 'USD'),
  ('ie2025_pc_0_1_4', 'Denmark', 'Denmark'),
  ('ie2025_pc_0_1_4', 'Switzerland', 'Switzerland'),
  ('ie2025_pc_0_1_4', 'Lithuania', 'Lithuania'),
  ('ie2025_pc_0_1_4', 'Belgium', 'Belgium'),
  ('ie2025_pc_0_1_4', 'France', 'France'),
  ('ie2025_pc_0_1_4', 'Finland', 'Finland'),
  ('ie2025_pc_0_1_4', 'Hungary', 'Hungary'),
  ('ie2025_pc_0_1_4', 'United States', 'United States'),
  ('ie2025_pc_0_1_4', 'Norway', 'Norway'),
  ('ie2025_pc_0_1_4', 'Germany', 'Germany'),
  ('ie2025_pc_0_1_5', 'Netherlands', 'Netherlands'),
  ('ie2025_pc_0_1_5', 'Italy', 'Italy'),
  ('ie2025_pc_0_1_5_1', 'Germany', 'Germany'),
  ('ie2025_pc_0_1_5_1', 'France', 'France'),
  ('ie2025_pc_2_1_1', 'Yes, ISO 14001 certified', 'Yes (ISO 14001 certified)'),
  ('ie2025_pc_2_1_1', 'No, not in place', 'No, not in place'),
  ('ie2025_pc_2_2_5_17', 'Purchased goods and services', 'Scope 3.1 Purchased goods and services'),
  ('ie2025_pc_2_2_5_17', 'Business travel', 'Scope 3.6 Business travel'),
  ('ie2025_pc_2_2_5_19', 'Employee commuting', 'Scope 3.7 Employee commuting'),
  ('ie2025_pc_2_2_5_19', 'Capital goods', 'Scope 3.2 Capital goods'),
  ('ie2025_pc_2_2_5_19', 'Purchased goods and services', 'Scope 3.1 Purchased goods and services'),
  ('ie2025_pc_2_3_2', 'No', 'No'),
  ('ie2025_pc_2_3_2', 'Yes, it is Paris-aligned (covering Scope  1, 2, & material Scope 3), but it has not been validated by a third party (e.g., SBTi)', 'Yes, and it is Paris-aligned (covering Scope 1, 2, & material Scope 3), and it has not been validated by a third party (e.g., SBTi)'),
  ('ie2025_pc_2_3_3', 'No, and no plan to set one (e.g. lack of viable pathway)', 'No - and no plan to set one (e.g. lack of viable pathway)'),
  ('ie2025_pc_2_3_3', 'No, we have a long-term goal but not fully aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)', 'No - we have a long-term goal but not fully aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)'),
  ('ie2025_pc_2_3_3', 'No, but we plan to establish this in the near term (<2 years)', 'No - but we plan to establish this in the near term (<2 years)'),
  ('ie2025_pc_2_3_3', 'Yes, aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)', 'Yes - aligned with a net zero pathway (i.e., NZ emissions by 2050 or sooner)'),
  ('ie2025_pc_2_3_5', 'No', 'No'),
  ('ie2025_pc_2_3_5', 'Yes, decarbonisation enabler (>50% revenue)', 'Yes - Decarbonisation Enabler (>50% revenue)'),
  ('ie2025_pc_2_3_5', 'Yes, emerging enabler (>10% revenue)', 'Yes - Emerging Enabler (>10% revenue)'),
  ('ie2025_pc_3_4_3', 'false', 'No');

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
