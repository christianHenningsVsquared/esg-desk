-- Leert alle fachlichen Tabellen der lokalen Demo. Konten (auth.users,
-- iam.user_app_access, int_esg.users) bleiben, damit niemand neu einloggen
-- muss. Danach spielt die App Vorlage und seed-demo.sql neu ein.
\set ON_ERROR_STOP on
TRUNCATE
  int_esg.org_units,
  int_esg.metrics,
  int_esg.frameworks,
  int_esg.reporting_periods,
  int_esg.audit_log,
  int_esg.value_history
CASCADE;
