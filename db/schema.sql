-- ═════════════════════════════════════════════════════════════════════════
-- ESG Desk — complete schema, one executable file (comments in German).
-- ═════════════════════════════════════════════════════════════════════════
--
-- ZIEL: eine eigene Supabase-Datenbank nur für ESG Desk. Abschnitt 7 legt ein
-- eigenes `iam`-Schema an; die Datei gehört nicht in eine Datenbank, in der
-- `iam` schon von etwas anderem betrieben wird.
--
-- Setzt ein Supabase-Projekt voraus (Schema `auth`, Rollen anon/authenticated/
-- service_role). Gegen nacktes Postgres bricht Abschnitt 6 mit klarer Meldung ab.
--
-- ABSCHNITTE (Reihenfolge ist bindend, nicht umsortieren):
--   1. Schema
--   2. Enums                — Typen, die Tabellen brauchen
--   3. Tabellen             — 18 Tabellen in FK-Reihenfolge
--   4. Funktionen/Trigger   — 16 Funktionen, 5 Trigger; hängen an den Tabellen aus 3
--   5. RLS-Policies         — 50 Policies, rufen die Helper aus 4
--   6. GRANTs               — ohne die greift RLS gar nicht erst
--   7. IAM                  — Minimalfassung: Zugänge und Rollen der App
--   8. Hinweis zum ersten owner-Zugang (vergibt scripts/self-host-setup.mjs)
--
-- IDEMPOTENZ: alles ist CREATE … IF NOT EXISTS / CREATE OR REPLACE / DO-Block
-- mit Guard bzw. ON CONFLICT. Ein zweiter Durchlauf ist ein No-op — nach einem
-- Fehler also einfach die ganze Datei erneut fahren, kein Aufräumen nötig.
--
-- AUSFÜHREN:
--   psql "$ESG_DB_URL" -v ON_ERROR_STOP=1 -1 -f db/schema.sql
--
-- Das `-1` ist Absicht: alles oder nichts. Im Supabase-SQL-Editor fehlt die
-- umschließende Transaktion — dort kann Teilbestand entstehen, was dank
-- Idempotenz folgenlos bleibt.
--
-- KEINE FACH-SEEDS: Rahmenwerke, Framework-Datenpunkte und die Metrik-
-- Bibliothek stehen absichtlich nicht hier. Die ESRS-/VSME-/SFDR-Datenpunkt-
-- sets müssen aus der offiziellen Taxonomie kommen, nicht aus einer
-- handgeschriebenen Liste — ein erfundener Datenpunkt-Code fällt erst im
-- Testat auf. Anlegen geschieht über die App (Modul 2.7) oder über einen
-- separaten, belegten Import.
-- ═════════════════════════════════════════════════════════════════════════


-- ═══ 1. Schema ═══════════════════════════════════════════════════════════
-- Funktionsrümpfe erst beim Aufruf prüfen (wie pg_dump): SQL-Funktionen verweisen teils auf
-- Funktionen weiter unten. Auf einer leeren Datenbank scheiterte das Einspielen sonst (2026-10-14).
SET check_function_bodies = false;

CREATE SCHEMA IF NOT EXISTS int_esg;

-- ═══ 2. Enums ════════════════════════════════════════════════════════════
--
-- Jeder Block hat einen duplicate_object-Guard, ein zweiter Durchlauf ist ein
-- No-op. In DLP landet dieser Abschnitt in der autocommit-`types`-Sektion von
-- apply.yml, damit CREATE TYPE und ALTER TYPE … ADD VALUE im selben Pass
-- funktionieren.
--
-- Nur tabellenübergreifende Wertelisten sind Enums. Tabellenlokale
-- Einzellisten bleiben inline-CHECK auf ihrer Spalte — ein Enum, dessen Werte
-- nur in einer Spalte vorkommen, bringt nichts und kostet bei jeder Änderung
-- eine autocommit-Migration.

-- ─── App role ────────────────────────────────────────────────────────────
-- Mirrors the iam.app_roles catalog seeded for app_key='esg' (see
-- Abschnitt 6 dieser Datei). IAM is the source of truth; this enum exists so
-- int_esg.users.app_role and the RLS helpers can compare ranks in SQL.
--
-- external_contributor is the portfolio-company/supplier tier from SPEC §2.2:
-- it exists so an outside data provider can be granted app access without a
-- separate tenancy concept — RLS confines it to its own org_unit subtree.
DO $$ BEGIN
  CREATE TYPE int_esg.app_role AS ENUM (
    'owner',
    'admin',
    'analyst',
    'contributor',
    'external_contributor',
    'auditor',
    'viewer'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Org tree ────────────────────────────────────────────────────────────
-- SPEC §2.1. fund > company > business_unit > site. The permitted nesting is
-- enforced by a trigger (section 4), not by convention.
DO $$ BEGIN
  CREATE TYPE int_esg.org_unit_kind AS ENUM (
    'fund',
    'company',
    'business_unit',
    'site',
    'manager'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Manager (GP / Verwaltungsgesellschaft): verwaltet einen oder mehrere Fonds
-- und berichtet im Invest-Europe-Template auf dem Blatt „GP level“. Früher als
-- Wurzel-„company“ geführt und damit von Portfoliounternehmen nicht zu
-- unterscheiden. Nachziehen auf bestehenden Datenbanken.
--
-- Achtung: ein per ADD VALUE ergänzter Wert darf in derselben Transaktion nicht
-- benutzt werden. Deshalb vergleichen Constraints unten über kind::text, und die
-- Datenübernahme fängt den Fall ab (läuft dann beim nächsten Lauf).
ALTER TYPE int_esg.org_unit_kind ADD VALUE IF NOT EXISTS 'manager';

-- ─── Metrics ─────────────────────────────────────────────────────────────
-- Which value_* column on metric_values carries the payload. SPEC §2.3.
DO $$ BEGIN
  CREATE TYPE int_esg.value_type AS ENUM (
    'number',
    'text',
    'boolean',
    'date',
    'choice',      -- single/multi select → value_json
    'file'         -- the answer *is* the evidence → value_json holds the ref
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- How a metric rolls up the org tree. `none` = not aggregatable (free text,
-- policy statements); the report renderer must then read the exact org_unit.
-- `weighted_avg` weights by org_units.ownership_pct — the PCAF attribution
-- case from SPEC §2.6.
DO $$ BEGIN
  CREATE TYPE int_esg.aggregation_method AS ENUM (
    'sum',
    'avg',
    'weighted_avg',
    'max',
    'min',
    'latest',
    'none'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE int_esg.esg_category AS ENUM (
    'environment',
    'social',
    'governance',
    'general'      -- entity-level disclosures (ESRS 2 general, VSME basic)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Periods ─────────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE int_esg.period_type AS ENUM ('year', 'half_year', 'quarter', 'month');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Workflow ────────────────────────────────────────────────────────────
-- Lifecycle of a single value. Shared by metric_values.status and
-- request_items.status, hence an enum rather than two CHECK lists.
-- Only 'approved' values are eligible for a published report.
DO $$ BEGIN
  CREATE TYPE int_esg.value_status AS ENUM (
    'draft',
    'submitted',
    'in_review',
    'approved',
    'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Lifecycle of a whole data request (SPEC §2.2).
DO $$ BEGIN
  CREATE TYPE int_esg.request_status AS ENUM (
    'draft',
    'open',
    'closed',
    'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Lifecycle of a report (SPEC §2.8). The draft → published transition writes
-- the reproducibility snapshot; see report_snapshots.
DO $$ BEGIN
  CREATE TYPE int_esg.report_status AS ENUM (
    'draft',
    'in_review',
    'approved',
    'published',
    'superseded'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ─── Provenance ──────────────────────────────────────────────────────────
-- Where a value came from. Drives the audit view and the "is this estimated?"
-- disclosure that ESRS asks for on Scope 3.
DO $$ BEGIN
  CREATE TYPE int_esg.value_source AS ENUM (
    'manual',          -- typed into the app
    'questionnaire',   -- submitted via a request_item
    'import',          -- CSV/Excel upload (SPEC §2.18)
    'calculated',      -- derived from other metrics via metrics.formula
    'estimated',       -- proxy / extrapolation — must be disclosed
    'carried_forward', -- copied from a prior period (SPEC §2.2 smart mapping)
    'api'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- ═══ 3. Tabellen ═════════════════════════════════════════════════════════
--
-- 18 Tabellen. Die `-- ─── n. <tabelle> ───`-Marker stehen in
-- FK-Abhängigkeitsreihenfolge und sind gleichzeitig die Schnittkanten für die
-- Aufteilung nach DLP (eine Datei pro Tabelle).
--
-- Model rationale, and why several of these choices are not the obvious ones,
-- is in docs/DATA_MODEL.md. Section references (§) point at docs/SPEC.md.
--
-- Conventions followed from the other int_* schemas:
--   • uuid PKs, gen_random_uuid() (pgcrypto, enabled instance-wide)
--   • created_at/updated_at timestamptz, updated_at via int_esg.set_updated_at()
--   • created_by/updated_by → int_esg.users(id), ON DELETE SET NULL
--   • RLS is enabled here, policies live in section 5
-- ═════════════════════════════════════════════════════════════════════════


-- ─── 1. users ────────────────────────────────────────────────────────────
-- App-local mirror of auth.users, same pattern as int_vito_reporting.users.
-- Exists so app tables can FK to a user and so RLS helpers can read the role
-- without a cross-schema join to iam on every row.
--
-- app_role is a CACHE of iam.user_app_access, not the source of truth. It is
-- refreshed on sign-in. Anything security-critical re-reads IAM — per
-- AUTH_STANDARD.md §5 revokes must take effect immediately, and a cached role
-- cannot deliver that on its own.
CREATE TABLE IF NOT EXISTS int_esg.users (
  id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email       text NOT NULL,
  full_name   text,
  app_role    int_esg.app_role NOT NULL DEFAULT 'viewer',
  is_active   boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key
  ON int_esg.users (lower(email));

ALTER TABLE int_esg.users ENABLE ROW LEVEL SECURITY;


-- ─── 2. org_units ────────────────────────────────────────────────────────
-- §2.1. Adjacency tree (parent_id) plus a materialised ancestor path.
--
-- `path` holds this unit's id preceded by every ancestor's id, so
--   WHERE path @> ARRAY[$1]::uuid[]
-- returns the whole subtree in one GIN index hit. Every RLS policy and every
-- aggregation asks exactly that question, which is why it is denormalised
-- rather than answered by a recursive CTE per query. Maintained by trigger
-- (section 4); never write it by hand.
--
-- ownership_pct is the parent's stake in this unit. It lives in the tree, not
-- in the carbon module, because PCAF financed emissions (§2.6) are attributed
-- pro rata and the same quota governs any weighted_avg rollup.
--
-- core_investment_id references core.fund_investments *without* an FK on
-- purpose — portfolio companies are mirrored by a sync function (see
-- int_reporting.sync_companies_from_core for the pattern) and a hard
-- cross-schema constraint would break the sync whenever an investment row is
-- re-parented. See db/README.md.
CREATE TABLE IF NOT EXISTS int_esg.org_units (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id     uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT,
  kind          int_esg.org_unit_kind NOT NULL,
  name          text NOT NULL,
  slug          text NOT NULL,
  country_code  char(2),                    -- ISO 3166-1 alpha-2
  sector_nace   text,                       -- NACE code; SFDR/EU-taxonomy needs it
  ownership_pct numeric(7,4)
                  CHECK (ownership_pct IS NULL
                         OR (ownership_pct >= 0 AND ownership_pct <= 100)),
  core_investment_id uuid,                  -- loose ref → core.fund_investments
  -- Größenklasse für das Invest-Europe-Reporting: sie entscheidet, welche
  -- Datenpunkte ein Portfoliounternehmen überhaupt beantworten muß (29 / 87 /
  -- 151). Am Unternehmen und nicht an der Kampagne, weil sie periodenübergreifend
  -- gilt und sich nur ändert, wenn das Unternehmen wächst.
  --
  -- Als CHECK statt Enum: die Liste kommt in genau einer Spalte vor, und ein
  -- Enum kostete bei jeder Änderung eine autocommit-Migration.
  pc_tier       text CHECK (pc_tier IS NULL OR pc_tier IN ('minimum', 'intermediate', 'full')),
  -- Nur bei Fonds: der Manager (GP), der den Fonds verwaltet. Eigene Spalte
  -- statt Baumkante — sonst flösse der Fonds in Aggregationen des Managers und
  -- Berechtigungen am Manager erbten sich ungewollt auf die Fonds.
  manager_id    uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL,
  path          uuid[] NOT NULL DEFAULT '{}',   -- trigger-maintained
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  -- Wurzeln sind Fonds **oder** Unternehmen; ein Fonds ist immer Wurzel.
  --
  -- Die zweite Wurzelart trägt den GP: die Management-Gesellschaft berichtet im
  -- Invest-Europe-Template auf einem eigenen Blatt („Additional - GP level") und
  -- darf gerade NICHT unter dem Fonds hängen — sonst flösse sie in jede
  -- Fondsaggregation ein und verfälschte das Portfolio-Ergebnis. Ein eigener
  -- Baum hält sie sauber getrennt.
  CONSTRAINT org_units_root_kind
    CHECK (
      (parent_id IS NULL     AND kind::text IN ('fund', 'company', 'manager'))
      OR (parent_id IS NOT NULL AND kind::text NOT IN ('fund', 'manager'))
    )
);

-- Nachziehen auf bestehenden Datenbanken: CREATE TABLE IF NOT EXISTS ändert
-- eine vorhandene Tabelle nicht, die Constraint muß explizit ersetzt werden.
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS pc_tier text;

-- ─── Mandant (Schritt 1 Mandanten-Umbau) ─────────────────
-- Mandant = Manager (GP). Jeder interne Nutzer gehört zu genau einem Manager
-- und sieht nur dessen Fonds, deren Beteiligungen und deren Kampagnen. NULL bei
-- Portfoliokontakten (sie gehören zu ihrer Firma, nicht zu einem VC) und beim
-- Betreiber (app_role 'owner' ohne Mandant: verwaltet Manager, Perioden und
-- Nutzer, sieht keine ESG-Daten). Quelle im Betrieb: iam.user_app_access.scope_id
-- (ensure_user spiegelt es), lokal add-user.sh / „Zugang anlegen".
ALTER TABLE int_esg.users ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS users_tenant_idx ON int_esg.users (tenant_id);
ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_pc_tier_check;
ALTER TABLE int_esg.org_units ADD  CONSTRAINT org_units_pc_tier_check
  CHECK (pc_tier IS NULL OR pc_tier IN ('minimum', 'intermediate', 'full'));

ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_root_is_fund;
ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_root_kind;
ALTER TABLE int_esg.org_units ADD  CONSTRAINT org_units_root_kind
  CHECK (
    (parent_id IS NULL     AND kind::text IN ('fund', 'company', 'manager'))
    OR (parent_id IS NOT NULL AND kind::text NOT IN ('fund', 'manager'))
  );

ALTER TABLE int_esg.org_units
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL;
ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_manager_only_fund;
ALTER TABLE int_esg.org_units ADD  CONSTRAINT org_units_manager_only_fund
  CHECK (manager_id IS NULL OR kind::text = 'fund');
CREATE INDEX IF NOT EXISTS org_units_manager_idx ON int_esg.org_units (manager_id);

-- Bisherige GP-Gesellschaften (Wurzel-Unternehmen, an die eine GP-Kampagne
-- ging, ohne Beteiligung und ohne Untereinheiten) zu Managern machen. Fonds,
-- die zur selben Periode eine Kampagne hatten, bekommen den Manager, wenn er
-- eindeutig ist. Idempotent; schlägt der frisch ergänzte Enum-Wert in dieser
-- Transaktion noch fehl, passiert nichts und der nächste Lauf holt es nach.
DO $$
BEGIN
  IF to_regclass('int_esg.data_requests') IS NULL OR to_regclass('int_esg.frameworks') IS NULL THEN
    RETURN;
  END IF;
  UPDATE int_esg.org_units c
     SET kind = 'manager'
   WHERE c.kind::text = 'company'
     AND c.parent_id IS NULL
     AND EXISTS (SELECT 1 FROM int_esg.data_requests r JOIN int_esg.frameworks f ON f.id = r.framework_id
                  WHERE r.scope_org_unit_id = c.id AND f.key = 'invest_europe_gp')
     AND NOT EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.company_id = c.id)
     AND NOT EXISTS (SELECT 1 FROM int_esg.org_units k WHERE k.parent_id = c.id);
EXCEPTION WHEN unsafe_new_enum_value_usage OR undefined_table THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS org_units_slug_key ON int_esg.org_units (slug);
CREATE INDEX IF NOT EXISTS org_units_parent_idx ON int_esg.org_units (parent_id);
CREATE INDEX IF NOT EXISTS org_units_path_gin ON int_esg.org_units USING gin (path);
-- Partial unique: at most one org_unit per mirrored investment.
CREATE UNIQUE INDEX IF NOT EXISTS org_units_core_investment_key
  ON int_esg.org_units (core_investment_id)
  WHERE core_investment_id IS NOT NULL;

ALTER TABLE int_esg.org_units ENABLE ROW LEVEL SECURITY;


-- ─── 3. org_unit_members ─────────────────────────────────────────────────
-- §2.19. Scopes a user to a subtree. Membership on a unit implies access to
-- everything beneath it (path prefix match), so a fund-level analyst gets one
-- row, not one per portfolio company.
--
-- `role` may narrow the user's IAM app_role for this subtree but never widens
-- it: the effective role is the lower rank of the two. Enforced in
-- int_esg.effective_role(), not by constraint, because IAM can change without
-- touching this table.
CREATE TABLE IF NOT EXISTS int_esg.org_unit_members (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES int_esg.users(id) ON DELETE CASCADE,
  role        int_esg.app_role NOT NULL DEFAULT 'contributor',
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  UNIQUE (org_unit_id, user_id)
);

CREATE INDEX IF NOT EXISTS org_unit_members_user_idx
  ON int_esg.org_unit_members (user_id);

-- Rolle innerhalb der Firma — nur für Portfoliokontakte (external_contributor)
-- von Bedeutung: „admin" sieht den ganzen Fragebogen und
-- verwaltet das Team (Team-Reiter), „editor" nur, was ihm zugewiesen ist (die
-- Datensperre kommt mit der Zuweisung). Bestehende Kontakte bleiben admin.
-- department: Abteilung aus der Liste in lib/team.ts oder frei („Other").
ALTER TABLE int_esg.org_unit_members ADD COLUMN IF NOT EXISTS unit_role text NOT NULL DEFAULT 'admin';
ALTER TABLE int_esg.org_unit_members ADD COLUMN IF NOT EXISTS department text;
DO $$ BEGIN
  ALTER TABLE int_esg.org_unit_members
    ADD CONSTRAINT org_unit_members_unit_role_check CHECK (unit_role IN ('admin', 'editor'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE int_esg.org_unit_members
    ADD CONSTRAINT org_unit_members_department_check CHECK (department IS NULL OR length(department) BETWEEN 1 AND 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE int_esg.org_unit_members ENABLE ROW LEVEL SECURITY;


-- ─── 3b. fund_holdings ───────────────────────────────────────────────────
-- Beteiligung eines Fonds an einem Portfoliounternehmen. n:m.
--
-- WARUM NICHT DER BAUM: Ursprünglich hing ein Unternehmen als Kind unter
-- seinem Fonds. Das trägt genau so lange, wie jedes Unternehmen einem einzigen
-- Fonds gehört. Sobald zwei Fonds dieselbe Firma halten, gäbe es sie zweimal
-- im Baum — mit zwei org_unit_ids, zwei Fragebögen und zwei Datensätzen für
-- dieselbe Realität.
--
-- Und damit fiele die eigentliche Anforderung: „einmal eintragen, mit mehreren
-- Fonds teilen". Die fällt nämlich von selbst heraus, sobald ein Unternehmen
-- genau EINE Einheit ist — der Unique-Index auf
-- metric_values(org_unit_id, metric_id, period_id) lässt dann gar keinen
-- zweiten Wert zu. Das Teilen ist keine Funktion, die man baut, sondern eine,
-- die man sich durch das richtige Schlüsseldesign schenkt.
--
-- Die Beteiligungsquote wandert hierher: sie ist eine Eigenschaft des Paars
-- Fonds×Unternehmen, keine des Unternehmens. Zwei Fonds halten unterschiedliche
-- Anteile an derselben Firma.
CREATE TABLE IF NOT EXISTS int_esg.fund_holdings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id       uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  ownership_pct numeric(7,4)
                  CHECK (ownership_pct IS NULL
                         OR (ownership_pct >= 0 AND ownership_pct <= 100)),
  held_since    date,
  exited_on     date,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  -- Ein Fonds hält eine Firma einmal. Eine zweite Runde ist eine geänderte
  -- Quote, keine zweite Beteiligung.
  UNIQUE (fund_id, company_id),
  CONSTRAINT fund_holdings_exit_after_entry
    CHECK (exited_on IS NULL OR held_since IS NULL OR exited_on >= held_since)
);

-- Arbeitsstand für SFDR-PAI auf Fondsebene: Fair Value der
-- Beteiligung und Unternehmenswert (EVIC) der Firma, beide in EUR. Getrennt vom
-- Shareholding, weil Fair Value / Unternehmenswert wegen Liquidationspräferenzen
-- nicht der Beteiligungsquote entspricht. Eingefroren je Stichtag: holding_valuations.
ALTER TABLE int_esg.fund_holdings ADD COLUMN IF NOT EXISTS fair_value_eur numeric(18,2) CHECK (fair_value_eur IS NULL OR fair_value_eur >= 0);
ALTER TABLE int_esg.fund_holdings ADD COLUMN IF NOT EXISTS company_value_eur numeric(18,2) CHECK (company_value_eur IS NULL OR company_value_eur >= 0);

CREATE INDEX IF NOT EXISTS fund_holdings_fund_idx ON int_esg.fund_holdings (fund_id, is_active);
CREATE INDEX IF NOT EXISTS fund_holdings_company_idx ON int_esg.fund_holdings (company_id, is_active);

ALTER TABLE int_esg.fund_holdings ENABLE ROW LEVEL SECURITY;

-- Bestehende Baumkanten Fonds→Unternehmen in Beteiligungen überführen und die
-- Kante kappen. Steht bewußt HINTER der Tabelle: davor gäbe es sie beim ersten
-- Lauf noch nicht, der Guard würde greifen und die Migration liefe nie.
--
-- Idempotent gleich doppelt: ON CONFLICT fängt bereits übernommene Paare ab,
-- und die UPDATE-Bedingung findet nach dem ersten Lauf keine Kante mehr.
DO $$
BEGIN
  INSERT INTO int_esg.fund_holdings (fund_id, company_id, ownership_pct, created_by)
  SELECT c.parent_id, c.id, c.ownership_pct, c.created_by
    FROM int_esg.org_units c
    JOIN int_esg.org_units f ON f.id = c.parent_id AND f.kind = 'fund'
   WHERE c.kind = 'company'
  ON CONFLICT (fund_id, company_id) DO NOTHING;

  UPDATE int_esg.org_units c
     SET parent_id = NULL, path = ARRAY[c.id]
   WHERE c.kind = 'company'
     AND c.parent_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM int_esg.org_units f
                  WHERE f.id = c.parent_id AND f.kind = 'fund');
END $$;



-- ─── 4. reporting_periods ────────────────────────────────────────────────
-- §3. Periods are global (FY2026 is FY2026 for everyone) rather than per
-- org_unit: a fund-level report must line up its portfolio companies on one
-- period, and per-unit periods make that a join on date ranges instead of an
-- equality.
--
-- Companies with a divergent fiscal year are handled at the value level
-- (metric_values.note) rather than by forking the period — verify against the
-- live tool before hardening this (docs/OPEN_QUESTIONS.md).
CREATE TABLE IF NOT EXISTS int_esg.reporting_periods (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label       text NOT NULL,                     -- 'FY2026', 'Q1 2026'
  period_type int_esg.period_type NOT NULL,
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  is_locked   boolean NOT NULL DEFAULT false,    -- locked → no value writes
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reporting_periods_range CHECK (ends_on > starts_on)
);

-- Perioden je Mandant: reporting_periods ist nur noch der
-- gemeinsame Katalog — ein Geschäftsjahr gibt es genau einmal, damit eine Firma
-- für alle Investoren einmal antwortet. Eindeutig über die Daten, nicht über die
-- Bezeichnung; Bezeichnung und Sperre trägt jeder Mandant selbst (tenant_periods).
DROP INDEX IF EXISTS int_esg.reporting_periods_label_key;
CREATE UNIQUE INDEX IF NOT EXISTS reporting_periods_range_key
  ON int_esg.reporting_periods (period_type, starts_on, ends_on);

ALTER TABLE int_esg.reporting_periods ENABLE ROW LEVEL SECURITY;

-- Die Perioden eines Mandanten (Manager-Einheit): eigene Bezeichnung, eigene Sperre.
-- Sperrt ein VC „FY2025“, gilt das nur für diesen VC; andere VCs erheben weiter.
CREATE TABLE IF NOT EXISTS int_esg.tenant_periods (
  tenant_id  uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  period_id  uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE CASCADE,
  label      text NOT NULL,
  is_locked  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  PRIMARY KEY (tenant_id, period_id),
  UNIQUE (tenant_id, label)
);
CREATE INDEX IF NOT EXISTS tenant_periods_period_idx ON int_esg.tenant_periods (period_id);
ALTER TABLE int_esg.tenant_periods ENABLE ROW LEVEL SECURITY;

-- Einmalige Übernahme: die bisher globalen Perioden bekommt jeder Manager,
-- mit ihrer Sperre; danach sperrt nur noch der Mandant (der Katalog bleibt offen).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM int_esg.tenant_periods) THEN
    INSERT INTO int_esg.tenant_periods (tenant_id, period_id, label, is_locked)
    SELECT m.id, p.id, p.label, p.is_locked
      FROM int_esg.org_units m CROSS JOIN int_esg.reporting_periods p
     WHERE m.kind = 'manager';
    UPDATE int_esg.reporting_periods SET is_locked = false WHERE is_locked;
  END IF;
END $$;


-- ─── 5. metrics ──────────────────────────────────────────────────────────
-- §2.3. The internal metric definition — deliberately independent of any
-- framework. Framework datapoints attach via metric_datapoint_map, which is
-- what makes "collect once, report many" a mapping problem rather than a
-- migration problem.
--
-- `formula` holds the definition of a calculated metric (references other
-- metric keys). Kept as jsonb and interpreted by the app rather than as a
-- generated column: the inputs live in other rows of metric_values, which a
-- generated column cannot see.
CREATE TABLE IF NOT EXISTS int_esg.metrics (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text NOT NULL,                    -- 'ghg_scope1', stable
  name         text NOT NULL,
  description  text,
  category     int_esg.esg_category NOT NULL,
  value_type   int_esg.value_type NOT NULL,
  unit         text,                             -- 'tCO2e', 'MWh', 'headcount'
  aggregation  int_esg.aggregation_method NOT NULL DEFAULT 'sum',
  formula      jsonb,                            -- calculated metrics only
  is_custom    boolean NOT NULL DEFAULT false,   -- §2.3 custom metrics
  is_active    boolean NOT NULL DEFAULT true,
  choices      jsonb,                            -- value_type='choice' options
  -- Fondseigene Zusatz-KPI: nur für diesen Fonds (und die Firmen, die er
  -- danach fragt) sichtbar. NULL = gemeinsame Definition, z. B. Invest Europe.
  owner_org_unit_id uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  -- A number metric without a unit is unaggregatable in practice.
  CONSTRAINT metrics_number_has_unit
    CHECK (value_type <> 'number' OR unit IS NOT NULL),
  -- Only numbers roll up arithmetically.
  CONSTRAINT metrics_aggregation_fits_type
    CHECK (value_type = 'number' OR aggregation IN ('latest', 'none')),
  CONSTRAINT metrics_choice_has_choices
    CHECK (value_type <> 'choice' OR choices IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS metrics_key_key ON int_esg.metrics (key);

-- Nachrüsten auf Datenbanken, die vor dem Mehrfonds-Katalog angelegt wurden.
ALTER TABLE int_esg.metrics
  ADD COLUMN IF NOT EXISTS owner_org_unit_id uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS metrics_owner_idx ON int_esg.metrics (owner_org_unit_id);

ALTER TABLE int_esg.metrics ENABLE ROW LEVEL SECURITY;


-- ─── 6. frameworks ───────────────────────────────────────────────────────
-- §2.7. Versioned: regulation moves, and an FY2025 report must stay
-- reproducible against the datapoint set that applied then. A superseded
-- version is never deleted — reports reference framework_id, not framework key.
CREATE TABLE IF NOT EXISTS int_esg.frameworks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key            text NOT NULL,                  -- 'esrs', 'vsme', 'sfdr', 'pcaf'
  name           text NOT NULL,
  version        text NOT NULL,                  -- '2024', 'v1.1'
  effective_from date,
  is_active      boolean NOT NULL DEFAULT true,
  -- Fondseigenes Rahmenwerk („Fonds 3 — Zusatz-KPIs"). NULL = gemeinsam
  -- (Invest Europe, VSME, …), von jedem Fonds verwendbar.
  owner_org_unit_id uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (key, version)
);

ALTER TABLE int_esg.frameworks
  ADD COLUMN IF NOT EXISTS owner_org_unit_id uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS frameworks_owner_idx ON int_esg.frameworks (owner_org_unit_id);

ALTER TABLE int_esg.frameworks ENABLE ROW LEVEL SECURITY;


-- ─── 7. framework_datapoints ─────────────────────────────────────────────
-- §2.7. One disclosure requirement of one framework version. `section_path`
-- carries the framework's own structure ('ESRS E1 › E1-6 › §44a') so a report
-- can be rendered in the order the standard prescribes without hard-coding it.
--
-- `is_required` is the framework's baseline. For ESRS the *effective*
-- requirement also depends on the DMA outcome (§2.5) — that overlay lands
-- with the DMA module and does not overwrite this column.
CREATE TABLE IF NOT EXISTS int_esg.framework_datapoints (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id  uuid NOT NULL REFERENCES int_esg.frameworks(id) ON DELETE CASCADE,
  code          text NOT NULL,                   -- 'E1-6_01'
  label         text NOT NULL,
  guidance      text,
  section_path  text[] NOT NULL DEFAULT '{}',
  value_type    int_esg.value_type NOT NULL,
  unit          text,
  is_required   boolean NOT NULL DEFAULT true,
  sort_order    integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (framework_id, code)
);

-- Ausfüllhilfe je Datenpunkt, wie sie die Vorlage auf ihren Definitionsblättern
-- führt: {definition, guidance, links}. Getrennt von `guidance`, das die
-- Größenklassen-Steuerung trägt (lib/db/templates.ts → tierGuidance).
ALTER TABLE int_esg.framework_datapoints ADD COLUMN IF NOT EXISTS help jsonb;

CREATE INDEX IF NOT EXISTS framework_datapoints_framework_idx
  ON int_esg.framework_datapoints (framework_id, sort_order);

ALTER TABLE int_esg.framework_datapoints ENABLE ROW LEVEL SECURITY;


-- ─── 8. metric_datapoint_map ─────────────────────────────────────────────
-- §2.3 / §2.7. The n:m join that IS the product promise: one internal metric
-- feeds many framework datapoints, and one datapoint may be composed of
-- several metrics.
--
-- `transform` is the data-driven conversion hint (unit factor, subset filter,
-- sign flip) as jsonb. Deliberately data rather than code: per-framework
-- transform logic in TypeScript makes every new framework a deployment.
CREATE TABLE IF NOT EXISTS int_esg.metric_datapoint_map (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric_id    uuid NOT NULL REFERENCES int_esg.metrics(id) ON DELETE CASCADE,
  datapoint_id uuid NOT NULL REFERENCES int_esg.framework_datapoints(id) ON DELETE CASCADE,
  transform    jsonb,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  UNIQUE (metric_id, datapoint_id)
);

CREATE INDEX IF NOT EXISTS metric_datapoint_map_datapoint_idx
  ON int_esg.metric_datapoint_map (datapoint_id);

ALTER TABLE int_esg.metric_datapoint_map ENABLE ROW LEVEL SECURITY;


-- ─── 9. metric_values ────────────────────────────────────────────────────
-- The centre of the model: exactly one value per (org_unit × metric × period).
-- The unique index is load-bearing — with two rows for the same triple no
-- aggregation and no report is well-defined. Corrections UPDATE in place and
-- land in value_history; they do not append.
--
-- Separate typed columns rather than one jsonb payload so that SUM/AVG over a
-- subtree is an index scan instead of a per-row cast. num_nonnulls enforces
-- that exactly one is populated; the app is responsible for it matching
-- metrics.value_type (a cross-table CHECK is not possible in Postgres).
CREATE TABLE IF NOT EXISTS int_esg.metric_values (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id  uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  metric_id    uuid NOT NULL REFERENCES int_esg.metrics(id) ON DELETE RESTRICT,
  period_id    uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE RESTRICT,
  value_number numeric,
  value_text   text,
  value_bool   boolean,
  value_date   date,
  value_json   jsonb,
  unit         text,                             -- as entered; may differ from metrics.unit
  source       int_esg.value_source NOT NULL DEFAULT 'manual',
  status       int_esg.value_status NOT NULL DEFAULT 'draft',
  note         text,                             -- methodology / divergent FY / caveat
  submitted_at timestamptz,
  submitted_by uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  approved_at  timestamptz,
  approved_by  uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  updated_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  CONSTRAINT metric_values_exactly_one_value CHECK (
    num_nonnulls(value_number, value_text, value_bool, value_date, value_json) = 1
  ),
  CONSTRAINT metric_values_approved_has_approver CHECK (
    status <> 'approved' OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS metric_values_triple_key
  ON int_esg.metric_values (org_unit_id, metric_id, period_id);
-- Rollup path: "all approved values for metric M in period P under subtree S"
-- resolves via org_units.path, so the value side is indexed metric-first.
CREATE INDEX IF NOT EXISTS metric_values_metric_period_idx
  ON int_esg.metric_values (metric_id, period_id, status);
CREATE INDEX IF NOT EXISTS metric_values_org_unit_idx
  ON int_esg.metric_values (org_unit_id, period_id);

ALTER TABLE int_esg.metric_values ENABLE ROW LEVEL SECURITY;


-- ─── 10. value_history ───────────────────────────────────────────────────
-- §2.17, domain-facing half of the audit trail: every change to a
-- metric_values row, shown in the UI at the datapoint. Append-only (no UPDATE
-- or DELETE policy). Written by trigger so it cannot be bypassed by a route
-- that forgets to log.
--
-- Kept even when the value row is deleted (ON DELETE SET NULL, not CASCADE) —
-- deletion is itself the thing an auditor asks about.
CREATE TABLE IF NOT EXISTS int_esg.value_history (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  value_id     uuid REFERENCES int_esg.metric_values(id) ON DELETE SET NULL,
  org_unit_id  uuid NOT NULL,                    -- denormalised: survives deletes
  metric_id    uuid NOT NULL,
  period_id    uuid NOT NULL,
  action       text NOT NULL CHECK (action IN ('insert', 'update', 'delete')),
  old_value    jsonb,
  new_value    jsonb,
  changed_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  changed_at   timestamptz NOT NULL DEFAULT now(),
  reason       text
);

CREATE INDEX IF NOT EXISTS value_history_value_idx
  ON int_esg.value_history (value_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS value_history_triple_idx
  ON int_esg.value_history (org_unit_id, metric_id, period_id);

ALTER TABLE int_esg.value_history ENABLE ROW LEVEL SECURITY;


-- ─── 10b. value_versions / value_reviews (Mandanten-Umbau Schritt 2, 2026-10-08) ─
-- Ein Wert bleibt einer (Firma × Kennzahl × Periode, metric_values). Jedes
-- Einreichen friert ihn als VERSION ein; jeder VC (Mandant) prüft eine Version
-- für sich. Damit gibt es keine gegenseitig überschreibende Freigabe mehr und
-- keine Sperre: die Firma korrigiert jederzeit → neue Version → alle VCs prüfen
-- erneut; wer v1 freigegeben hat, nutzt bis dahin v1 (Entscheidung).
CREATE TABLE IF NOT EXISTS int_esg.value_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  value_id     uuid NOT NULL REFERENCES int_esg.metric_values(id) ON DELETE CASCADE,
  org_unit_id  uuid NOT NULL,
  metric_id    uuid NOT NULL,
  period_id    uuid NOT NULL,
  version_no   integer NOT NULL CHECK (version_no >= 1),
  value_number numeric,
  value_text   text,
  value_bool   boolean,
  value_date   date,
  value_json   jsonb,
  unit         text,
  note         text,
  source       int_esg.value_source NOT NULL DEFAULT 'manual',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  UNIQUE (value_id, version_no)
);
CREATE INDEX IF NOT EXISTS value_versions_value_idx ON int_esg.value_versions (value_id, version_no DESC);
ALTER TABLE int_esg.value_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE int_esg.metric_values
  ADD COLUMN IF NOT EXISTS current_version_id uuid REFERENCES int_esg.value_versions(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS int_esg.value_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  uuid NOT NULL REFERENCES int_esg.value_versions(id) ON DELETE CASCADE,
  tenant_id   uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  decision    text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  comment     text,
  reviewed_by uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, tenant_id),
  CONSTRAINT value_reviews_rejected_has_comment CHECK (decision <> 'rejected' OR length(btrim(comment)) > 0)
);
CREATE INDEX IF NOT EXISTS value_reviews_tenant_idx ON int_esg.value_reviews (tenant_id, reviewed_at DESC);
ALTER TABLE int_esg.value_reviews ENABLE ROW LEVEL SECURITY;

-- Freigeben mit Korrektur: Der VC übernimmt die Antwort mit
-- eigenem Wert — nur für sich (Berichte, PAI, Export des Mandanten). Die Antwort
-- der Firma und die anderen VCs bleiben unberührt; die Firma sieht die Korrektur
-- mit Begründung. Genau eine der corrected_*-Spalten ist gesetzt (wie bei Werten).
ALTER TABLE int_esg.value_reviews
  ADD COLUMN IF NOT EXISTS corrected        boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS corrected_number numeric,
  ADD COLUMN IF NOT EXISTS corrected_text   text,
  ADD COLUMN IF NOT EXISTS corrected_bool   boolean,
  ADD COLUMN IF NOT EXISTS corrected_date   date,
  ADD COLUMN IF NOT EXISTS corrected_json   jsonb;
ALTER TABLE int_esg.value_reviews DROP CONSTRAINT IF EXISTS value_reviews_correction_ok;
ALTER TABLE int_esg.value_reviews ADD CONSTRAINT value_reviews_correction_ok CHECK (
  NOT corrected
  OR (decision = 'approved' AND length(btrim(COALESCE(comment, ''))) > 0
      AND num_nonnulls(corrected_number, corrected_text, corrected_bool, corrected_date, corrected_json) = 1)
);


-- ─── 10c. tenant_values ─────────────────────────────
-- Mandanteneigene Werte: vom VC importierte Antworten (z. B. aus einer alten
-- Invest-Europe-Mappe), die NUR für diesen Mandanten gelten. Die Firma und
-- andere VCs sehen sie nicht; die Antworten der Firma (metric_values) bleiben
-- unberührt. Berichte, PAI und Export des Mandanten nehmen sie dort, wo es keine
-- vom Mandanten freigegebene Antwort der Firma gibt.
CREATE TABLE IF NOT EXISTS int_esg.tenant_values (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  org_unit_id  uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  metric_id    uuid NOT NULL REFERENCES int_esg.metrics(id) ON DELETE CASCADE,
  period_id    uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE CASCADE,
  value_number numeric,
  value_text   text,
  value_bool   boolean,
  value_date   date,
  value_json   jsonb,
  unit         text,
  note         text,
  source       text NOT NULL DEFAULT 'import',
  source_file  text,
  created_by   uuid DEFAULT auth.uid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, org_unit_id, metric_id, period_id),
  CONSTRAINT tenant_values_one_value CHECK (num_nonnulls(value_number, value_text, value_bool, value_date, value_json) = 1)
);
CREATE INDEX IF NOT EXISTS tenant_values_unit_period_idx ON int_esg.tenant_values (tenant_id, org_unit_id, period_id);
ALTER TABLE int_esg.tenant_values ENABLE ROW LEVEL SECURITY;

-- ─── 11. evidence ────────────────────────────────────────────────────────
-- §2.17. Supporting document for a value. storage_path points into the
-- Supabase Storage bucket 'esg-evidence'; bucket and policies: see the
-- storage block at the end of this file (db/2026-10-14-evidence-storage.sql).
--
-- sha256 lets an auditor confirm the file behind an approved value has not
-- been swapped since sign-off.
CREATE TABLE IF NOT EXISTS int_esg.evidence (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  value_id     uuid NOT NULL REFERENCES int_esg.metric_values(id) ON DELETE CASCADE,
  file_name    text NOT NULL,
  mime_type    text,
  byte_size    bigint CHECK (byte_size IS NULL OR byte_size >= 0),
  storage_path text NOT NULL,
  sha256       char(64),
  description  text,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  uploaded_by  uuid REFERENCES int_esg.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS evidence_value_idx ON int_esg.evidence (value_id);

ALTER TABLE int_esg.evidence ENABLE ROW LEVEL SECURITY;


-- ─── 12. data_requests ───────────────────────────────────────────────────
-- §2.2. One collection campaign: "FY2026 VSME questionnaire, due 31 March".
-- The framework scope is optional — an ad-hoc LP request has no framework.
CREATE TABLE IF NOT EXISTS int_esg.data_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL,
  description  text,
  period_id    uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE RESTRICT,
  framework_id uuid REFERENCES int_esg.frameworks(id) ON DELETE SET NULL,
  -- Root of the campaign: items may target this unit or anything beneath it.
  scope_org_unit_id uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  status       int_esg.request_status NOT NULL DEFAULT 'draft',
  due_on       date,
  opened_at    timestamptz,
  closed_at    timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS data_requests_scope_idx
  ON int_esg.data_requests (scope_org_unit_id, status);

ALTER TABLE int_esg.data_requests ENABLE ROW LEVEL SECURITY;


-- ─── 13. request_items ───────────────────────────────────────────────────
-- §2.2 + §2.15. The unit of work: one datapoint, one org_unit, one assignee.
-- This IS the task object — there is no separate tasks table, because in this
-- product every task hangs off a datapoint. A dedicated task table would
-- duplicate status and assignee with nothing to add.
--
-- `suggested_value` carries the smart-mapping/carry-forward proposal (§2.2)
-- so the reuse feature is a query over the prior period, not a module.
-- `value_id` links to the value once submitted.
CREATE TABLE IF NOT EXISTS int_esg.request_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id      uuid NOT NULL REFERENCES int_esg.data_requests(id) ON DELETE CASCADE,
  org_unit_id     uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  metric_id       uuid NOT NULL REFERENCES int_esg.metrics(id) ON DELETE RESTRICT,
  assignee_id     uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  status          int_esg.value_status NOT NULL DEFAULT 'draft',
  due_on          date,
  suggested_value jsonb,
  value_id        uuid REFERENCES int_esg.metric_values(id) ON DELETE SET NULL,
  submitted_at    timestamptz,
  reviewed_at     timestamptz,
  reviewed_by     uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- One ask per datapoint per campaign; re-asking means reopening the item.
  UNIQUE (request_id, org_unit_id, metric_id)
);

CREATE INDEX IF NOT EXISTS request_items_assignee_idx
  ON int_esg.request_items (assignee_id, status, due_on);
CREATE INDEX IF NOT EXISTS request_items_org_unit_idx
  ON int_esg.request_items (org_unit_id, status);

-- Zuweisung an eine Abteilung der Firma (Zuweisungs-Reiter, 2026-10-08):
-- alle Editoren mit dieser Abteilung (org_unit_members.department) sehen die
-- Frage. Alternativ assignee_id für eine Person.
ALTER TABLE int_esg.request_items ADD COLUMN IF NOT EXISTS assignee_department text;
DO $$ BEGIN
  ALTER TABLE int_esg.request_items
    ADD CONSTRAINT request_items_assignee_department_check
    CHECK (assignee_department IS NULL OR length(assignee_department) BETWEEN 1 AND 80);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- „Mark as done" im Reiter „My tasks": ein Firmenkontakt
-- meldet seinen zugewiesenen Teil einer Periode fertig; der Firmen-Admin sieht
-- den Stand je Person unter „Assignments". Ändert die Person danach eine
-- Antwort, fällt der Eintrag weg (wieder offen). Gelesen und geschrieben nur
-- serverseitig mit der Service-Rolle nach Prüfung — daher RLS ohne Policies.
CREATE TABLE IF NOT EXISTS int_esg.task_done (
  org_unit_id uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  period_id   uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES int_esg.users(id) ON DELETE CASCADE,
  done_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_unit_id, period_id, user_id)
);
ALTER TABLE int_esg.task_done ENABLE ROW LEVEL SECURITY;

ALTER TABLE int_esg.request_items ENABLE ROW LEVEL SECURITY;


-- ─── 14. comments ────────────────────────────────────────────────────────
-- §2.15. Thread on a request_item — the review conversation between the
-- internal analyst and the (often external) contributor. Attached to the item
-- rather than the value so a rejected submission keeps its discussion.
CREATE TABLE IF NOT EXISTS int_esg.comments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_item_id uuid NOT NULL REFERENCES int_esg.request_items(id) ON DELETE CASCADE,
  body            text NOT NULL CHECK (length(btrim(body)) > 0),
  author_id       uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS comments_item_idx
  ON int_esg.comments (request_item_id, created_at);

ALTER TABLE int_esg.comments ENABLE ROW LEVEL SECURITY;


-- ─── 15. reports ─────────────────────────────────────────────────────────
-- §2.8. (framework version × period × org_unit × version). Values are pulled
-- through metric_datapoint_map at render time while the report is a draft;
-- publishing freezes them into report_snapshots.
CREATE TABLE IF NOT EXISTS int_esg.reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id uuid NOT NULL REFERENCES int_esg.frameworks(id) ON DELETE RESTRICT,
  period_id    uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE RESTRICT,
  org_unit_id  uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  title        text NOT NULL,
  version      integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  status       int_esg.report_status NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  approved_by  uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  UNIQUE (framework_id, period_id, org_unit_id, version),
  CONSTRAINT reports_published_has_timestamp
    CHECK (status <> 'published' OR published_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS reports_org_unit_idx
  ON int_esg.reports (org_unit_id, period_id, status);

-- Ein Bericht gehört dem VC, der ihn erstellt (Mandanten-Umbau 2026-10-08):
-- zwei VCs derselben Firma sehen gegenseitig keine Berichte.
ALTER TABLE int_esg.reports ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS reports_tenant_idx ON int_esg.reports (tenant_id);

ALTER TABLE int_esg.reports ENABLE ROW LEVEL SECURITY;


-- ─── 16. report_narratives ───────────────────────────────────────────────
-- §2.8. The qualitative half — "data-backed narrative". Attached to a
-- datapoint where the framework asks for prose, or to a section_key for
-- free-standing chapters (management statement, methodology note).
CREATE TABLE IF NOT EXISTS int_esg.report_narratives (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id    uuid NOT NULL REFERENCES int_esg.reports(id) ON DELETE CASCADE,
  datapoint_id uuid REFERENCES int_esg.framework_datapoints(id) ON DELETE SET NULL,
  section_key  text,
  body         text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  -- Anchored to exactly one of the two.
  CONSTRAINT report_narratives_one_anchor
    CHECK (num_nonnulls(datapoint_id, section_key) = 1)
);

CREATE INDEX IF NOT EXISTS report_narratives_report_idx
  ON int_esg.report_narratives (report_id, sort_order);

ALTER TABLE int_esg.report_narratives ENABLE ROW LEVEL SECURITY;


-- ─── 17. report_snapshots ────────────────────────────────────────────────
-- §2.8. Reproducibility. Written once when a report goes to 'published':
-- every rendered datapoint value, narrative and evidence reference as at
-- sign-off.
--
-- Without this, a later value correction retroactively changes an audited
-- report — precisely what an auditor objects to. One snapshot per report
-- version; a further correction means a new report version, not a rewrite.
CREATE TABLE IF NOT EXISTS int_esg.report_snapshots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id   uuid NOT NULL REFERENCES int_esg.reports(id) ON DELETE CASCADE,
  payload     jsonb NOT NULL,
  sha256      char(64),
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  UNIQUE (report_id)
);

ALTER TABLE int_esg.report_snapshots ENABLE ROW LEVEL SECURITY;


-- ─── 18. audit_log ───────────────────────────────────────────────────────
-- §2.17, generic half: approvals, permission changes, framework versions,
-- publishing, exports. Append-only — no UPDATE/DELETE policy anywhere.
-- Deliberately separate from value_history: that one is a domain feature shown
-- in the UI, this one is a compliance record nobody edits.
CREATE TABLE IF NOT EXISTS int_esg.audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  actor_email text,                              -- denormalised: survives deletes
  action      text NOT NULL,                     -- 'report.publish', 'grant.revoke'
  entity_type text NOT NULL,                     -- 'report', 'org_unit_member'
  entity_id   text,
  org_unit_id uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL,
  diff        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_entity_idx
  ON int_esg.audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx
  ON int_esg.audit_log (actor_id, created_at DESC);

ALTER TABLE int_esg.audit_log ENABLE ROW LEVEL SECURITY;
-- ═══ 4. Funktionen & Trigger ═════════════════════════════════════════════
--
-- Muss nach Abschnitt 3 laufen (die Trigger hängen an den Tabellen) und vor
-- Abschnitt 5 (die Policies rufen role_rank(), current_app_role() und
-- visible_org_units()).
--
-- SECURITY DEFINER is used where a helper reads a table that is itself under
-- RLS (users, org_unit_members, org_units). Without it the policy on
-- metric_values would need to read org_unit_members, whose own policy reads
-- the same helper — infinite recursion, which Postgres reports as a policy
-- error rather than a hang. Every DEFINER function below has an empty
-- search_path pin so it cannot be hijacked by a caller-set search_path.
-- ═════════════════════════════════════════════════════════════════════════


-- ─── updated_at ──────────────────────────────────────────────────────────
-- Schema-lokal statt public.set_updated_at() aus DLPs shared.sql.
--
-- Ursprünglich hatte diese Datei die geteilte Funktion vorausgesetzt und ist
-- beim ersten Lauf daran gescheitert (42883, function does not exist). Eine
-- eigene Kopie ist hier die richtige Antwort und nicht nur die schnellere:
-- die Datei wird gegen eine Datenbank gefahren, deren Bestand an public-
-- Funktionen wir nicht kontrollieren, und ein CREATE in `public` würde auf
-- einer geteilten Instanz eine fremde Definition überschreiben.
CREATE OR REPLACE FUNCTION int_esg.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


-- ─── Org tree: materialised path ─────────────────────────────────────────
-- path = parent.path || own id. See docs/DATA_MODEL.md for why it is
-- denormalised rather than resolved by recursive CTE per query.
CREATE OR REPLACE FUNCTION int_esg.set_org_unit_path()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_path uuid[];
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.path := ARRAY[NEW.id];
  ELSE
    SELECT o.path INTO parent_path
      FROM int_esg.org_units o
     WHERE o.id = NEW.parent_id;

    IF parent_path IS NULL THEN
      RAISE EXCEPTION 'parent org_unit % has no path', NEW.parent_id;
    END IF;

    -- A unit cannot sit beneath itself; without this a re-parent can build a
    -- cycle that makes every subtree query non-terminating.
    IF NEW.id = ANY (parent_path) THEN
      RAISE EXCEPTION 'org_unit % cannot be its own ancestor', NEW.id;
    END IF;

    NEW.path := parent_path || NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

-- Re-parenting moves a whole subtree, so every descendant path must be
-- rewritten. Fires only on parent_id changes; the UPDATE it issues touches
-- `path` alone and therefore does not re-enter this trigger (both triggers are
-- declared UPDATE OF parent_id).
CREATE OR REPLACE FUNCTION int_esg.reparent_org_unit_subtree()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE int_esg.org_units d
     SET path = NEW.path || d.path[(array_position(d.path, NEW.id) + 1):]
   WHERE d.path @> ARRAY[NEW.id]
     AND d.id <> NEW.id;
  RETURN NULL;
END;
$$;

-- Permitted nesting: fund > company > business_unit > site. Enforced rather
-- than left to convention, because aggregation and the report renderer both
-- assume a company is never the child of a site.
CREATE OR REPLACE FUNCTION int_esg.check_org_unit_nesting()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_kind int_esg.org_unit_kind;
BEGIN
  -- Fonds → Manager: das Ziel muß ein Manager sein.
  IF NEW.manager_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM int_esg.org_units m WHERE m.id = NEW.manager_id AND m.kind::text = 'manager') THEN
    RAISE EXCEPTION 'manager_id must reference an org_unit of kind manager';
  END IF;

  IF NEW.parent_id IS NULL THEN
    RETURN NEW;   -- Wurzel; die Constraint org_units_root_kind deckt das ab
  END IF;

  SELECT o.kind INTO parent_kind
    FROM int_esg.org_units o
   WHERE o.id = NEW.parent_id;

  IF NOT (
       -- Seit fund_holdings ist die Beteiligung eines Fonds keine Baumkante
       -- mehr. Ein Unternehmen unter einem Fonds wäre ein zweiter, stiller Weg
       -- für dieselbe Beziehung — und damit die Frage, welcher gilt.
       (NEW.kind = 'company'       AND parent_kind = 'company')
    OR (NEW.kind = 'business_unit' AND parent_kind IN ('company', 'business_unit'))
    OR (NEW.kind = 'site'          AND parent_kind IN ('company', 'business_unit'))
  ) THEN
    RAISE EXCEPTION 'org_unit kind % may not be nested under kind %',
      NEW.kind, parent_kind;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_org_units_nesting ON int_esg.org_units;
CREATE TRIGGER trg_org_units_nesting
  BEFORE INSERT OR UPDATE OF parent_id, kind, manager_id ON int_esg.org_units
  FOR EACH ROW EXECUTE FUNCTION int_esg.check_org_unit_nesting();

DROP TRIGGER IF EXISTS trg_org_units_path ON int_esg.org_units;
CREATE TRIGGER trg_org_units_path
  BEFORE INSERT OR UPDATE OF parent_id ON int_esg.org_units
  FOR EACH ROW EXECUTE FUNCTION int_esg.set_org_unit_path();

DROP TRIGGER IF EXISTS trg_org_units_reparent ON int_esg.org_units;
CREATE TRIGGER trg_org_units_reparent
  AFTER UPDATE OF parent_id ON int_esg.org_units
  FOR EACH ROW EXECUTE FUNCTION int_esg.reparent_org_unit_subtree();


-- ─── Roles ───────────────────────────────────────────────────────────────
-- Numeric rank so policies can express "at least analyst" without listing
-- every role above it. Mirrors the ranks seeded in iam.app_roles
-- (Abschnitt 6 dieser Datei) — keep the two in step.
CREATE OR REPLACE FUNCTION int_esg.role_rank(p_role int_esg.app_role)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_role
           WHEN 'owner'                THEN 60
           WHEN 'admin'                THEN 50
           WHEN 'analyst'              THEN 35
           WHEN 'contributor'          THEN 20
           WHEN 'external_contributor' THEN 15
           WHEN 'auditor'              THEN 12
           WHEN 'viewer'               THEN 10
           -- Keine Rolle = 0, nicht NULL: sonst greift keine Prüfung
           -- der Form „IF role_rank(...) < role_rank('analyst') THEN RAISE" — NULL < x
           -- ist nicht wahr, die Funktion lief für Nutzer ohne Rolle einfach weiter.
           ELSE 0
         END;
$$;

-- The signed-in user's app-level role, from the local mirror.
--
-- This is the CACHED role (int_esg.users.app_role). AUTH_STANDARD.md §5
-- requires revokes to take effect immediately, which a cache cannot deliver:
-- the app re-reads iam.user_app_access per request in middleware, and this
-- helper only governs in-database row filtering. An inactive user resolves to
-- NULL and therefore sees nothing.
CREATE OR REPLACE FUNCTION int_esg.current_app_role()
RETURNS int_esg.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.app_role
    FROM int_esg.users u
   WHERE u.id = auth.uid()
     AND u.is_active
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION int_esg.has_min_role(p_min int_esg.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    int_esg.role_rank(int_esg.current_app_role()) >= int_esg.role_rank(p_min),
    false
  );
$$;

-- Mandant des Aufrufers (Manager-Einheit); NULL bei Portfoliokontakten und Betreiber.
CREATE OR REPLACE FUNCTION int_esg.current_tenant()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.tenant_id FROM int_esg.users u WHERE u.id = auth.uid() AND u.is_active LIMIT 1;
$$;

-- ─── Mehrere GPs je Mandant (2026-11-22) ────────────────
-- Ein Haus (Mandant) kann mehrere Management-Gesellschaften (GP1, GP2 …) haben,
-- die ein Team gemeinsam steuert. Der Mandant bleibt der Wurzel-Manager
-- (users.tenant_id); weitere GPs des Hauses zeigen mit parent_manager_id auf ihn.
-- Genau eine Ebene: ein GP mit Dach kann selbst kein Dach sein. Fonds hängen wie
-- bisher per manager_id an „ihrem“ GP; Perioden-Sperren, Prüfungen und Berichte
-- gelten weiter je Mandant (Wurzel). Auch in db/2026-11-22-house-gps.sql.
ALTER TABLE int_esg.org_units
  ADD COLUMN IF NOT EXISTS parent_manager_id uuid REFERENCES int_esg.org_units(id) ON DELETE RESTRICT;
ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_parent_manager_kind;
ALTER TABLE int_esg.org_units ADD  CONSTRAINT org_units_parent_manager_kind
  CHECK (parent_manager_id IS NULL OR (kind::text = 'manager' AND parent_manager_id <> id));
CREATE INDEX IF NOT EXISTS org_units_parent_manager_idx ON int_esg.org_units (parent_manager_id);
COMMENT ON COLUMN int_esg.org_units.parent_manager_id IS
  'Only on managers: the tenant (root manager) this additional GP belongs to. NULL = the manager is a tenant itself.';

CREATE OR REPLACE FUNCTION int_esg.check_parent_manager()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.parent_manager_id IS NULL THEN
    -- Wird ein GP zur Wurzel, darf er keine Kinder haben, die selbst Dach sind — trivial erfüllt.
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM int_esg.org_units m
                  WHERE m.id = NEW.parent_manager_id AND m.kind::text = 'manager' AND m.parent_manager_id IS NULL) THEN
    RAISE EXCEPTION 'parent_manager_id must reference a tenant manager (a manager without parent)';
  END IF;
  IF EXISTS (SELECT 1 FROM int_esg.org_units c WHERE c.parent_manager_id = NEW.id) THEN
    RAISE EXCEPTION 'a manager with additional GPs cannot itself belong to another tenant';
  END IF;
  IF EXISTS (SELECT 1 FROM int_esg.users u WHERE u.tenant_id = NEW.id) THEN
    RAISE EXCEPTION 'this manager is a tenant with own users and cannot become an additional GP';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_org_units_parent_manager ON int_esg.org_units;
CREATE TRIGGER trg_org_units_parent_manager
  BEFORE INSERT OR UPDATE OF parent_manager_id, kind ON int_esg.org_units
  FOR EACH ROW EXECUTE FUNCTION int_esg.check_parent_manager();

-- Alle Manager (GPs) des eigenen Mandanten: die Wurzel und ihre weiteren GPs.
CREATE OR REPLACE FUNCTION int_esg.tenant_managers()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH t AS (SELECT int_esg.current_tenant() AS id)
  SELECT id FROM t WHERE id IS NOT NULL
  UNION
  SELECT o.id FROM int_esg.org_units o, t WHERE o.kind = 'manager' AND o.parent_manager_id = t.id;
$$;

-- Mandant (Wurzel) eines Managers: er selbst oder sein Dach.
CREATE OR REPLACE FUNCTION int_esg.tenant_of(p_manager uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(o.parent_manager_id, o.id) FROM int_esg.org_units o WHERE o.id = p_manager;
$$;

-- Betreiber: 'owner' ohne Mandant. Verwaltet Manager, Perioden, Nutzer — keine ESG-Daten.
CREATE OR REPLACE FUNCTION int_esg.is_operator()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(int_esg.current_app_role() = 'owner', false) AND int_esg.current_tenant() IS NULL;
$$;

-- Mandanten-Admin: admin/owner MIT Mandant. Gilt nur im eigenen Mandanten
-- (tenant_units) — vorher „sieht alles".
CREATE OR REPLACE FUNCTION int_esg.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT int_esg.has_min_role('admin') AND int_esg.current_tenant() IS NOT NULL;
$$;

-- VC-Team: jede interne Rolle MIT Mandant (Admin, Editor = contributor, Auditor …).
-- Die Rolle gilt auf Manager-Ebene für den ganzen Mandanten — sehen dürfen alle
-- seine Einheiten, schreiben je nach Rang (Rollen 2026-10-09; vorher sahen
-- Nicht-Admins nur die Manager-Einheit selbst, weil Fonds nicht unter ihr hängen).
CREATE OR REPLACE FUNCTION int_esg.is_team()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(int_esg.current_app_role() <> 'external_contributor', false) AND int_esg.current_tenant() IS NOT NULL;
$$;

-- Alle Einheiten des eigenen Mandanten: der Manager, seine Fonds, deren
-- aktive Beteiligungen und die Untereinheiten dieser Firmen.
CREATE OR REPLACE FUNCTION int_esg.tenant_units()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Seit 2026-11-22: alle GPs des Hauses (tenant_managers) und deren Fonds.
  WITH mgrs AS (SELECT int_esg.tenant_managers() AS id),
  funds AS (
    SELECT o.id FROM int_esg.org_units o WHERE o.kind = 'fund' AND o.manager_id IN (SELECT id FROM mgrs)
  ),
  companies AS (
    SELECT h.company_id AS id FROM int_esg.fund_holdings h WHERE h.is_active AND h.fund_id IN (SELECT id FROM funds)
  )
  SELECT id FROM mgrs
  UNION SELECT id FROM funds
  UNION SELECT id FROM companies
  UNION SELECT sub.id FROM int_esg.org_units sub WHERE sub.path && (SELECT COALESCE(array_agg(id), '{}'::uuid[]) FROM companies);
$$;


-- ─── Org-unit scoping ────────────────────────────────────────────────────
-- Every org_unit the caller may see: the units they are a member of, plus
-- everything beneath them. Admins see the whole tree.
--
-- Returns a set so policies can write `org_unit_id IN (SELECT …)`, which the
-- planner turns into a semi-join rather than materialising an array per row.
CREATE OR REPLACE FUNCTION int_esg.visible_org_units()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Das VC-Team sieht seinen Mandanten (vorher nur Admins; Rollen 2026-10-09).
  SELECT t FROM int_esg.tenant_units() AS t WHERE int_esg.is_team()
  UNION
  -- Alle anderen: Mitgliedschaften — interne Nutzer nur innerhalb ihres
  -- Mandanten, Portfoliokontakte (ohne Mandant) wie bisher ihre Firma.
  -- Als Portfoliokontakt zählen nur Kontakt-Mitgliedschaften — wer zusätzlich
  -- im Team eines VC ist (Kontowechsel 2026-11-03), sieht dort nur seine Firma.
  SELECT id FROM (
  SELECT o.id
    FROM int_esg.org_units o
    JOIN int_esg.org_unit_members m
      ON m.org_unit_id = ANY (o.path)
   WHERE m.user_id = auth.uid()
     AND (m.role = 'external_contributor' OR int_esg.current_app_role() <> 'external_contributor')
  UNION
  -- Portfoliounternehmen der Fonds, auf denen man Mitglied ist. Seit die
  -- Beteiligung keine Baumkante mehr ist, erreicht der Pfad-Vergleich diese
  -- Firmen nicht mehr — ohne diesen Zweig sähe ein Fondsmitglied sein eigenes
  -- Portfolio nicht.
  SELECT h.company_id
    FROM int_esg.fund_holdings h
    JOIN int_esg.org_units fo ON fo.id = h.fund_id
    JOIN int_esg.org_unit_members m ON m.org_unit_id = ANY (fo.path)
   WHERE m.user_id = auth.uid()
     AND h.is_active
     AND (m.role = 'external_contributor' OR int_esg.current_app_role() <> 'external_contributor')
  UNION
  -- Untereinheiten dieser Firmen (Geschäftseinheiten, Standorte).
  SELECT sub.id
    FROM int_esg.fund_holdings h
    JOIN int_esg.org_units fo ON fo.id = h.fund_id
    JOIN int_esg.org_unit_members m ON m.org_unit_id = ANY (fo.path)
    JOIN int_esg.org_units sub ON sub.path @> ARRAY[h.company_id]
   WHERE m.user_id = auth.uid()
     AND h.is_active
     AND (m.role = 'external_contributor' OR int_esg.current_app_role() <> 'external_contributor')
  ) members
  WHERE int_esg.current_app_role() = 'external_contributor'
     OR id IN (SELECT int_esg.tenant_units());
$$;

-- ─── Firmen-Editoren (Zuweisungs-Reiter, 2026-10-08) ──────────────
-- Ein Portfoliokontakt mit Firmenrolle „editor" (und keiner Admin-
-- Mitgliedschaft auf der Einheit oder darüber) sieht und schreibt nur Fragen,
-- die ihm zugewiesen sind — persönlich (assignee_id) oder über seine
-- Abteilung (assignee_department = org_unit_members.department). Echte
-- Datensperre per RLS, nicht nur Oberfläche.
CREATE OR REPLACE FUNCTION int_esg.is_restricted_editor(p_org_unit_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(int_esg.current_app_role() = 'external_contributor', false)
     AND NOT EXISTS (
       SELECT 1
         FROM int_esg.org_units o
         JOIN int_esg.org_unit_members m ON m.org_unit_id = ANY (o.path)
        WHERE o.id = p_org_unit_id
          AND m.user_id = auth.uid()
          AND m.unit_role = 'admin'
     );
$$;

CREATE OR REPLACE FUNCTION int_esg.item_assigned_to_me(p_org_unit_id uuid, p_assignee uuid, p_department text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(p_assignee = auth.uid(), false)
      OR (p_department IS NOT NULL AND EXISTS (
            SELECT 1
              FROM int_esg.org_units o
              JOIN int_esg.org_unit_members m ON m.org_unit_id = ANY (o.path)
             WHERE o.id = p_org_unit_id
               AND m.user_id = auth.uid()
               AND m.department = p_department
          ));
$$;

-- Darf der Aufrufer diese Kennzahl der Einheit in der Periode sehen/schreiben?
-- Alle außer eingeschränkten Editoren: ja (die übrigen Regeln greifen
-- unverändert). Editoren: nur bei einer ihnen zugewiesenen Frage.
CREATE OR REPLACE FUNCTION int_esg.editor_may_access(p_org_unit_id uuid, p_metric_id uuid, p_period_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT int_esg.is_restricted_editor(p_org_unit_id)
      OR EXISTS (
        SELECT 1
          FROM int_esg.request_items i
          JOIN int_esg.data_requests r ON r.id = i.request_id
         WHERE i.org_unit_id = p_org_unit_id
           AND i.metric_id = p_metric_id
           AND r.period_id = p_period_id
           AND int_esg.item_assigned_to_me(i.org_unit_id, i.assignee_id, i.assignee_department)
      );
$$;

-- Kampagne sichtbar? Intern: ihr Fonds/Manager gehört zum eigenen Mandanten.
-- Portfoliokontakte: alle Kampagnen ihrer Firma (sie kennen ihre Investoren).
CREATE OR REPLACE FUNCTION int_esg.request_visible(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT int_esg.current_app_role() = 'external_contributor'
      OR EXISTS (
        SELECT 1 FROM int_esg.data_requests r
         WHERE r.id = p_request_id
           AND r.scope_org_unit_id IN (SELECT int_esg.visible_org_units())
      );
$$;

-- ─── Sichtbarkeit als Mengen (Performance, 2026-10-09) ────────────
-- Die Regeln auf request_items, metric_values und value_history riefen
-- request_visible(), metric_data_visible(), effective_role() und
-- is_restricted_editor() PRO ZEILE auf; jede dieser SECURITY-DEFINER-Funktionen
-- rechnet visible_org_units()/tenant_units() neu aus (wird nicht inline
-- aufgelöst). 743 Positionen zählen kostete so 3,2 s. Die Funktionen unten
-- liefern dieselbe Entscheidung als Menge; in einer Regel als
-- `x IN (SELECT …)` wertet Postgres sie EINMAL je Abfrage aus. Inhaltlich
-- identisch zu den Einzelfunktionen (diese bleiben für Aufrufe aus Funktionen).

-- Kampagnen, die request_visible() zulässt.
CREATE OR REPLACE FUNCTION int_esg.visible_request_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM int_esg.data_requests r
   WHERE int_esg.current_app_role() = 'external_contributor'
      OR r.scope_org_unit_id IN (SELECT int_esg.visible_org_units());
$$;

-- Kennzahlen, deren Werte metric_data_visible() zulässt.
CREATE OR REPLACE FUNCTION int_esg.visible_metric_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Gleiche Bedingung wie metric_data_visible(), als Menge (Unterabfragen einmal je Aufruf).
  SELECT m.id FROM int_esg.metrics m
   WHERE m.owner_org_unit_id IS NULL
      OR m.owner_org_unit_id IN (SELECT int_esg.visible_org_units())
      OR (
        int_esg.current_app_role() = 'external_contributor'
        AND m.id IN (
          SELECT i.metric_id FROM int_esg.request_items i
           WHERE i.org_unit_id IN (SELECT int_esg.visible_org_units())
        )
      );
$$;

-- Einheiten, auf denen die effektive Rolle des Aufrufers mindestens p_min ist
-- (= role_rank(effective_role(id)) >= role_rank(p_min)).
CREATE OR REPLACE FUNCTION int_esg.units_with_min_role(p_min int_esg.app_role)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id FROM int_esg.org_units o
   WHERE int_esg.role_rank(int_esg.effective_role(o.id)) >= int_esg.role_rank(p_min);
$$;

-- Einheiten, auf denen der Aufrufer eingeschränkter Firmen-Editor ist (is_restricted_editor()).
CREATE OR REPLACE FUNCTION int_esg.restricted_editor_units()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id FROM int_esg.org_units o
   WHERE int_esg.current_app_role() = 'external_contributor'
     AND int_esg.is_restricted_editor(o.id);
$$;

-- Einheiten, auf denen der Aufrufer Antworten schreiben darf (Sicherheitsprüfung
-- 2026-10-10, H1): Firmenwerte nur die Firma selbst (Portfoliokontakte), das
-- VC-Team nur die eigenen Fonds-/GP-Antworten. Vorher konnte ein Editor von VC A
-- über eine gemeinsame Firma deren Antworten ändern, einreichen und löschen.
CREATE OR REPLACE FUNCTION int_esg.value_writable_units()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id FROM int_esg.org_units o
   WHERE int_esg.role_rank(int_esg.effective_role(o.id)) >= int_esg.role_rank('external_contributor')
     AND CASE WHEN int_esg.current_app_role() = 'external_contributor'
              THEN o.kind NOT IN ('fund', 'manager')
              ELSE o.kind IN ('fund', 'manager') END;
$$;

-- Werte einer Kennzahl sichtbar? Gemeinsame Definitionen (Invest Europe) für
-- alle; fondseigene Zusatz-KPIs nur für den Mandanten des Fonds — und für die
-- Firma, die danach gefragt wird. Verhindert, dass VC B über eine gemeinsame
-- Firma die Zusatz-KPIs von VC A liest.
CREATE OR REPLACE FUNCTION int_esg.metric_data_visible(p_metric_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM int_esg.metrics m
     WHERE m.id = p_metric_id
       AND (
         m.owner_org_unit_id IS NULL
         OR m.owner_org_unit_id IN (SELECT int_esg.visible_org_units())
         OR (
           int_esg.current_app_role() = 'external_contributor'
           AND EXISTS (
             SELECT 1 FROM int_esg.request_items i
              WHERE i.metric_id = m.id
                AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
           )
         )
       )
  );
$$;

-- Kontaktpersonen der sichtbaren Firmen (für das Nutzerverzeichnis).
CREATE OR REPLACE FUNCTION int_esg.contact_user_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.user_id
    FROM int_esg.org_unit_members m
    JOIN int_esg.users u ON u.id = m.user_id
   WHERE m.org_unit_id IN (SELECT int_esg.visible_org_units())
     AND u.app_role = 'external_contributor';
$$;

-- Portfoliounternehmen anlegen und den eigenen Fonds als Beteiligung zuordnen —
-- in einem Schritt, weil eine Firma ohne Beteiligung für den anlegenden VC
-- sofort unsichtbar wäre (Sichtbarkeit läuft über die Beteiligung).
-- ─── Firmenkennung, Duplikatprüfung, Stammdaten-Historie (Schritt 3) ─────
-- Eine Firma ist ein Objekt für alle VCs. Kennung wie in der IE-Vorlage
-- (0.1.2.1 System, 0.1.2 Nummer), plattformweit eindeutig je System —
-- verglichen ohne Leerzeichen/Punkte/Bindestriche, groß geschrieben.
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS id_system text;
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS id_number text;
-- Nur Manager: E-Mail-Domains, in die der Mandanten-Admin Kollegen einladen darf
-- (leer = keine Beschränkung). Pflegt der Betreiber.
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS email_domains text[];
-- Nur Manager: SFDR-PAI-Zusatzindikatoren (Tabelle 2/3), die der VC standardmäßig
-- abfragt, z. B. {T2.4,T3.9} — Vorbelegung im Kampagnen-Assistenten.
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS pai_defaults text[];
-- Nur Manager: Invest-Europe-Fragen (Codes, z. B. {2.2.3,4.1.1}), die der VC jeder Firma
-- stellt, unabhängig von der Größenklasse; Folgefragen inklusive (TODO 33, 2026-10-09).
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS always_ask text[];
-- Fonds-Kürzel: eigenes Kürzel je Fonds („Fund II“), steht in den Listen des
-- eigenen Teams statt des langen Firmennamens. Fonds-Zeilen sieht nur der eigene Mandant (RLS).
ALTER TABLE int_esg.org_units ADD COLUMN IF NOT EXISTS short_name text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_units_short_name_check') THEN
    ALTER TABLE int_esg.org_units ADD CONSTRAINT org_units_short_name_check
      CHECK (short_name IS NULL OR (kind = 'fund' AND length(short_name) BETWEEN 1 AND 20));
  END IF;
END $$;
ALTER TABLE int_esg.org_units DROP CONSTRAINT IF EXISTS org_units_id_system_check;
ALTER TABLE int_esg.org_units ADD CONSTRAINT org_units_id_system_check
  CHECK (id_system IS NULL OR id_system IN ('LEI', 'EUID', 'DUNS', 'BVD', 'PERMID', 'OTHER'));

CREATE OR REPLACE FUNCTION int_esg.norm_company_id(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

CREATE UNIQUE INDEX IF NOT EXISTS org_units_company_identifier
  ON int_esg.org_units (id_system, int_esg.norm_company_id(id_number))
  WHERE kind = 'company' AND id_number IS NOT NULL;

-- Firmenname für den Abgleich: klein, ohne Satzzeichen und
-- ohne Rechtsform am Ende — „Beta Systems Kft.“ = „Beta Systems“, „Acme
-- Biosciences, UAB“ = „Acme Biosciences“. Nur für den Vorschlag „dieselbe
-- Firma?“; zugeordnet wird erst nach Bestätigung durch den Nutzer.
CREATE OR REPLACE FUNCTION int_esg.norm_company_name(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(btrim(regexp_replace(
           regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9äöüßéèáàíóúñçøåæ]+', ' ', 'g'), '\s+', ' ', 'g'),
           '(\s+(gmbh co kg|gmbh co kgaa|gmbh|ug haftungsbeschränkt|ug|ag|kg|se|sa|sas|sasu|sarl|srl|spa|bv|nv|ab|as|aps|oy|oyj|uab|kft|zrt|sp z o o|ltd|limited|llc|inc|corp|plc|lp))+\s*$', '', 'g')), '');
$$;

-- Historie der Stammdaten (wer, wann, alt → neu). changed_by_tenant: Mandant
-- des Ändernden — die Oberfläche zeigt Änderungen anderer VCs nur als
-- „anderer Investor" (kein VC sieht einen anderen). source: 'app' | 'survey'.
CREATE TABLE IF NOT EXISTS int_esg.org_unit_history (
  id                bigserial PRIMARY KEY,
  org_unit_id       uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  field             text NOT NULL,
  old_value         text,
  new_value         text,
  changed_by        uuid,
  changed_by_tenant uuid,
  source            text NOT NULL DEFAULT 'app',
  changed_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS org_unit_history_unit_idx ON int_esg.org_unit_history (org_unit_id, changed_at DESC);
ALTER TABLE int_esg.org_unit_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS org_unit_history_select ON int_esg.org_unit_history;
CREATE POLICY org_unit_history_select ON int_esg.org_unit_history
  FOR SELECT USING (org_unit_id IN (SELECT int_esg.visible_org_units()));

-- Lesen nur hierüber (Tabellenrechte in 6b entzogen, M4 2026-10-10): Änderungen
-- eines anderen VC kommen ohne Person und ohne dessen Mandanten-ID — nur als
-- „anderer Investor" (Platzhalter-UUID), damit kein VC einen anderen identifiziert.
CREATE OR REPLACE FUNCTION int_esg.org_unit_history_for(p_org_unit_id uuid)
RETURNS TABLE (id bigint, org_unit_id uuid, field text, old_value text, new_value text,
               changed_by uuid, changed_by_tenant uuid, source text, changed_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT h.id, h.org_unit_id, h.field, h.old_value, h.new_value,
         CASE WHEN h.changed_by_tenant IS NOT NULL AND h.changed_by_tenant IS DISTINCT FROM int_esg.current_tenant()
              THEN NULL ELSE h.changed_by END,
         CASE WHEN h.changed_by_tenant IS NOT NULL AND h.changed_by_tenant IS DISTINCT FROM int_esg.current_tenant()
              THEN '00000000-0000-0000-0000-000000000000'::uuid ELSE h.changed_by_tenant END,
         h.source, h.changed_at
    FROM int_esg.org_unit_history h
   WHERE h.org_unit_id = p_org_unit_id
     AND p_org_unit_id IN (SELECT int_esg.visible_org_units())
   ORDER BY h.changed_at DESC
   LIMIT 100;
$$;

CREATE OR REPLACE FUNCTION int_esg.log_org_unit_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_src text := coalesce(nullif(current_setting('int_esg.change_source', true), ''), 'app');
BEGIN
  IF NEW.kind <> 'company' THEN RETURN NEW; END IF;
  INSERT INTO int_esg.org_unit_history (org_unit_id, field, old_value, new_value, changed_by, changed_by_tenant, source)
  SELECT NEW.id, x.f, x.o, x.n, auth.uid(), int_esg.current_tenant(), v_src
    FROM (VALUES
      ('name', OLD.name, NEW.name),
      ('country_code', OLD.country_code::text, NEW.country_code::text),
      ('id_system', OLD.id_system, NEW.id_system),
      ('id_number', OLD.id_number, NEW.id_number),
      ('sector_nace', OLD.sector_nace, NEW.sector_nace),
      ('pc_tier', OLD.pc_tier, NEW.pc_tier)
    ) AS x(f, o, n)
   WHERE x.o IS DISTINCT FROM x.n;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_org_unit_history ON int_esg.org_units;
CREATE TRIGGER trg_org_unit_history AFTER UPDATE ON int_esg.org_units
  FOR EACH ROW EXECUTE FUNCTION int_esg.log_org_unit_change();

-- Gibt es die Firma schon? Für das Anlegen: Treffer über die Kennung (hart)
-- oder gleicher Name + Land (weicher Hinweis). Heraus kommen nur Name und
-- Land — weder Investoren noch Antworten.
CREATE OR REPLACE FUNCTION int_esg.company_lookup(p_id_system text, p_id_number text, p_name text, p_country text)
RETURNS TABLE (id uuid, name text, country_code text, match text, mine boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id, o.name, o.country_code::text,
         CASE WHEN o.id_system = p_id_system
                   AND int_esg.norm_company_id(o.id_number) = int_esg.norm_company_id(p_id_number)
              THEN 'identifier' ELSE 'name' END,
         o.id IN (SELECT int_esg.visible_org_units())
    FROM int_esg.org_units o
   WHERE o.kind = 'company' AND o.parent_id IS NULL
     AND int_esg.is_admin()
     AND (
       (o.id_system = p_id_system AND int_esg.norm_company_id(o.id_number) = int_esg.norm_company_id(p_id_number))
       -- Name ohne Rechtsform; Land nur, wenn beide eins haben (fehlendes Land verhindert den Treffer nicht).
       OR (int_esg.norm_company_name(o.name) = int_esg.norm_company_name(p_name)
           AND (o.country_code IS NULL OR nullif(btrim(p_country), '') IS NULL
                OR o.country_code::text = upper(btrim(p_country))))
     )
   ORDER BY 4, 2;
$$;

-- Portfoliounternehmen anlegen und den eigenen Fonds als Beteiligung zuordnen —
-- in einem Schritt, weil eine Firma ohne Beteiligung für den anlegenden VC
-- sofort unsichtbar wäre. Kennung ist Pflicht (Schritt 3); belegter Slug
-- bekommt ein Suffix, damit nichts über fremde Firmen verraten wird.
DROP FUNCTION IF EXISTS int_esg.create_company(text, text, char, text, text, uuid[], numeric);
CREATE OR REPLACE FUNCTION int_esg.create_company(
  p_name text, p_slug text, p_country char(2), p_nace text, p_tier text,
  p_fund_ids uuid[], p_pct numeric, p_id_system text, p_id_number text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id   uuid;
  v_fund uuid;
  v_slug text := p_slug;
  v_n    integer := 1;
BEGIN
  IF NOT int_esg.is_admin() THEN
    RAISE EXCEPTION 'Only admins can create units' USING ERRCODE = '42501';
  END IF;
  IF p_id_system IS NULL OR int_esg.norm_company_id(p_id_number) IS NULL THEN
    RAISE EXCEPTION 'Identifier (system and number) is required' USING ERRCODE = '22023';
  END IF;
  IF p_fund_ids IS NULL OR array_length(p_fund_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Select at least one of your funds as shareholder' USING ERRCODE = '22023';
  END IF;
  FOREACH v_fund IN ARRAY p_fund_ids LOOP
    IF NOT EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.id = v_fund AND o.kind = 'fund' AND o.manager_id IN (SELECT int_esg.tenant_managers())) THEN
      RAISE EXCEPTION 'Fund does not belong to your manager' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  WHILE EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.slug = v_slug) LOOP
    v_n := v_n + 1;
    v_slug := p_slug || '-' || v_n;
  END LOOP;
  INSERT INTO int_esg.org_units (kind, name, slug, country_code, sector_nace, pc_tier, id_system, id_number, created_by)
  VALUES ('company', p_name, v_slug, p_country, p_nace, p_tier, p_id_system, btrim(p_id_number), auth.uid())
  RETURNING id INTO v_id;
  FOREACH v_fund IN ARRAY p_fund_ids LOOP
    INSERT INTO int_esg.fund_holdings (fund_id, company_id, ownership_pct, created_by)
    VALUES (v_fund, v_id, p_pct, auth.uid());
  END LOOP;
  RETURN v_id;
END $$;

-- „Firma existiert bereits → Beteiligung hinzufügen": eigene Fonds an eine
-- vorhandene Firma hängen, die der VC bis dahin nicht sieht.
CREATE OR REPLACE FUNCTION int_esg.add_company_holding(p_company_id uuid, p_fund_ids uuid[], p_pct numeric)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_fund uuid;
  v_n    integer := 0;
  v_rows integer;
BEGIN
  IF NOT int_esg.is_admin() THEN
    RAISE EXCEPTION 'Only admins can add holdings' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.id = p_company_id AND o.kind = 'company' AND o.parent_id IS NULL) THEN
    RAISE EXCEPTION 'Company not found' USING ERRCODE = '22023';
  END IF;
  IF p_fund_ids IS NULL OR array_length(p_fund_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Select at least one of your funds as shareholder' USING ERRCODE = '22023';
  END IF;
  FOREACH v_fund IN ARRAY p_fund_ids LOOP
    IF NOT EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.id = v_fund AND o.kind = 'fund' AND o.manager_id IN (SELECT int_esg.tenant_managers())) THEN
      RAISE EXCEPTION 'Fund does not belong to your manager' USING ERRCODE = '42501';
    END IF;
    INSERT INTO int_esg.fund_holdings (fund_id, company_id, ownership_pct, created_by)
    VALUES (v_fund, p_company_id, p_pct, auth.uid())
    ON CONFLICT (fund_id, company_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_n := v_n + v_rows;
  END LOOP;
  RETURN v_n;
END $$;

-- Korrektur der Stammdaten aus dem ESG survey (Fragen 0.1.1–0.1.3 beim
-- Einreichen): Firmenkontakte ihrer Firma, interne Admins mit Sichtrecht.
-- Leere Werte überschreiben nichts. Belegte Kennung → Unique-Fehler.
DROP FUNCTION IF EXISTS int_esg.update_company_master(uuid, text, text, text, text);
CREATE OR REPLACE FUNCTION int_esg.update_company_master(
  p_org_unit_id uuid, p_name text, p_country text, p_id_system text, p_id_number text, p_nace text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Firmenseite nur der Firmen-Admin, nicht jeder Editor (M1, 2026-10-10).
  IF NOT EXISTS (SELECT 1 FROM int_esg.org_unit_members m
                  WHERE m.org_unit_id = p_org_unit_id AND m.user_id = auth.uid() AND m.unit_role = 'admin')
     AND int_esg.role_rank(int_esg.effective_role(p_org_unit_id)) < int_esg.role_rank('admin') THEN
    RAISE EXCEPTION 'No permission for this master data' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('int_esg.change_source', 'survey', true);
  UPDATE int_esg.org_units o
     SET name = coalesce(nullif(btrim(p_name), ''), o.name),
         country_code = coalesce(nullif(upper(btrim(p_country)), ''), o.country_code),
         id_system = coalesce(nullif(p_id_system, ''), o.id_system),
         id_number = coalesce(nullif(btrim(p_id_number), ''), o.id_number),
         sector_nace = coalesce(nullif(btrim(p_nace), ''), o.sector_nace)
   WHERE o.id = p_org_unit_id AND o.kind = 'company';
  PERFORM set_config('int_esg.change_source', '', true);
END $$;

-- Bericht beim Anlegen dem Mandanten des Erstellers zuordnen.
CREATE OR REPLACE FUNCTION int_esg.set_report_tenant()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.tenant_id IS NULL THEN NEW.tenant_id := int_esg.current_tenant(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_reports_tenant ON int_esg.reports;
CREATE TRIGGER trg_reports_tenant BEFORE INSERT ON int_esg.reports
  FOR EACH ROW EXECUTE FUNCTION int_esg.set_report_tenant();

-- The caller's effective role on one unit: the lower of their app-level role
-- and the role granted on the nearest ancestor they are a member of. A
-- subtree grant may narrow but never widen — otherwise a contributor row on
-- one company would hand out analyst rights across the fund.
CREATE OR REPLACE FUNCTION int_esg.effective_role(p_org_unit_id uuid)
RETURNS int_esg.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH app AS (
    SELECT int_esg.current_app_role() AS role
  ),
  scoped AS (
    SELECT m.role
      FROM int_esg.org_units o
      JOIN int_esg.org_unit_members m
        ON m.org_unit_id = ANY (o.path)
     WHERE o.id = p_org_unit_id
       AND m.user_id = auth.uid()
     ORDER BY int_esg.role_rank(m.role) DESC
     LIMIT 1
  )
  SELECT CASE
           -- VC-Team: im eigenen Mandanten gilt die App-Rolle, außerhalb nichts (DORA).
           WHEN int_esg.is_team() AND p_org_unit_id IN (SELECT int_esg.tenant_units()) THEN (SELECT role FROM app)
           WHEN int_esg.is_team() THEN NULL
           WHEN (SELECT role FROM scoped) IS NULL THEN NULL
           WHEN int_esg.role_rank((SELECT role FROM scoped))
                < int_esg.role_rank((SELECT role FROM app))
             THEN (SELECT role FROM scoped)
           ELSE (SELECT role FROM app)
         END;
$$;


-- ─── Sichtbarkeit fondseigener Definitionen ──────────────────────────────
-- Ein Rahmenwerk bzw. eine Metrik mit Besitzer-Fonds sieht, wer den Fonds
-- sieht — und wer als Firma danach gefragt wird. Ohne den zweiten Zweig
-- könnte Firma A die Zusatz-KPIs von Fonds 3 nicht beantworten, weil sie den
-- Fonds selbst nicht sieht.
CREATE OR REPLACE FUNCTION int_esg.framework_visible(p_framework_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM int_esg.frameworks f
     WHERE f.id = p_framework_id
       AND (
         f.owner_org_unit_id IS NULL
         OR f.owner_org_unit_id IN (SELECT int_esg.visible_org_units())
         OR EXISTS (
           SELECT 1
             FROM int_esg.data_requests r
             JOIN int_esg.request_items i ON i.request_id = r.id
            WHERE r.framework_id = f.id
              AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
              AND int_esg.request_visible(r.id)
         )
       )
  );
$$;

-- Wird eine Metrik in einer Erhebung für eine sichtbare Einheit abgefragt?
CREATE OR REPLACE FUNCTION int_esg.metric_asked(p_metric_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM int_esg.request_items i
     WHERE i.metric_id = p_metric_id
       AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
       AND int_esg.request_visible(i.request_id)
  );
$$;

CREATE OR REPLACE FUNCTION int_esg.framework_asked(p_framework_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM int_esg.data_requests r
      JOIN int_esg.request_items i ON i.request_id = r.id
     WHERE r.framework_id = p_framework_id
       AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
       AND int_esg.request_visible(r.id)
  );
$$;

CREATE OR REPLACE FUNCTION int_esg.metric_visible(p_metric_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM int_esg.metrics m
     WHERE m.id = p_metric_id
       AND (
         m.owner_org_unit_id IS NULL
         OR m.owner_org_unit_id IN (SELECT int_esg.visible_org_units())
         OR EXISTS (
           SELECT 1 FROM int_esg.request_items i
            WHERE i.metric_id = m.id
              AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
              AND int_esg.request_visible(i.request_id)
         )
       )
  );
$$;


-- Offene Erhebungen, die eine Einheit betreffen, samt anfragendem Fonds.
--
-- Für das Firmenportal. Eine Kontaktperson des Portfoliounternehmens sieht
-- über RLS nur ihre eigene Einheit — nicht den Fonds und damit auch nicht
-- dessen Kampagnen (data_requests_select geht über scope_org_unit_id). Um zu
-- sagen „diese Frage stellt nur Fonds 3", braucht das Portal aber genau das:
-- Kampagne, Periode, Rahmenwerk und Name des Fonds. Mehr gibt die Funktion
-- nicht heraus, und nur für Einheiten, die der Aufrufer ohnehin sieht.
-- manager_name: Manager des Fonds (Trenner über dessen Zusatz-KPIs, „Example Capital").
-- DROP, weil sich die Rückgabespalten geändert haben (CREATE OR REPLACE kann das nicht).
DROP FUNCTION IF EXISTS int_esg.portal_requests(uuid);
CREATE FUNCTION int_esg.portal_requests(p_org_unit_id uuid)
RETURNS TABLE (
  request_id   uuid,
  title        text,
  period_id    uuid,
  period_label text,
  framework_id uuid,
  fund_id      uuid,
  fund_name    text,
  manager_name text,
  due_on       date,
  manager_id   uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, r.title, r.period_id, p.label, r.framework_id,
         f.id, f.name, mg.name, r.due_on, mg.id
    FROM int_esg.data_requests r
    JOIN int_esg.reporting_periods p ON p.id = r.period_id
    JOIN int_esg.org_units f ON f.id = r.scope_org_unit_id
    LEFT JOIN int_esg.org_units mg ON mg.id = f.manager_id
   WHERE r.status = 'open'
     AND p_org_unit_id IN (SELECT int_esg.visible_org_units())
     AND int_esg.request_visible(r.id)
     AND EXISTS (
       SELECT 1 FROM int_esg.request_items i
        WHERE i.request_id = r.id AND i.org_unit_id = p_org_unit_id
     )
   ORDER BY p.starts_on DESC, f.name;
$$;


-- ─── Löschen ─────────────────────────────────────────────────────────────
-- Endgültiges Löschen von Erhebungen, Firmen und Fonds. Als Funktionen, weil
-- die Reihenfolge zählt (RESTRICT-Kanten auf metrics/frameworks) und alles in
-- einer Transaktion laufen muss — halb gelöscht ist schlimmer als gar nicht.
--
-- Werte in gesperrten Perioden schützt trg_metric_values_period_open auch
-- hier: eine Firma mit Werten in einer gesperrten Periode lässt sich erst
-- löschen, wenn die Periode entsperrt ist. Das ist gewollt.
--
-- value_history und audit_log bleiben stehen (Fremdschlüssel SET NULL) —
-- das Löschen selbst ist damit nachvollziehbar.

-- Eine Erhebung samt Positionen. Die Werte bleiben: sie gehören zur Firma
-- (Einheit × Metrik × Periode) und können von anderen Fonds geteilt sein.
CREATE OR REPLACE FUNCTION int_esg.delete_data_request(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_scope uuid;
  v_items integer;
BEGIN
  SELECT scope_org_unit_id INTO v_scope FROM int_esg.data_requests WHERE id = p_request_id;
  IF v_scope IS NULL THEN
    RAISE EXCEPTION 'Erhebung nicht gefunden' USING ERRCODE = 'P0002';
  END IF;
  IF int_esg.role_rank(int_esg.effective_role(v_scope)) < int_esg.role_rank('admin') THEN
    RAISE EXCEPTION 'Erhebungen löschen braucht mindestens analyst auf dem Fonds' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_items FROM int_esg.request_items WHERE request_id = p_request_id;
  DELETE FROM int_esg.data_requests WHERE id = p_request_id;
  RETURN jsonb_build_object('items', v_items);
END $$;

-- Eine Einheit samt Teilbaum. Für einen Fonds zusätzlich: seine Erhebungen
-- (per FK-Kaskade) und seine Zusatz-KPIs mit allen Werten dazu. Für eine
-- Firma: Beteiligungen, Positionen, Werte, Berichte (per FK-Kaskade).
CREATE OR REPLACE FUNCTION int_esg.delete_org_unit(p_org_unit_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind     int_esg.org_unit_kind;
  v_units    uuid[];
  v_values   integer;
  v_requests integer;
  v_depth    integer;
BEGIN
  IF NOT int_esg.is_admin() THEN
    RAISE EXCEPTION 'Einheiten löschen ist Admin-Sache' USING ERRCODE = '42501';
  END IF;
  IF p_org_unit_id NOT IN (SELECT int_esg.tenant_units()) THEN
    RAISE EXCEPTION 'Einheit gehört nicht zum eigenen Mandanten' USING ERRCODE = '42501';
  END IF;
  SELECT kind INTO v_kind FROM int_esg.org_units WHERE id = p_org_unit_id;
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'Einheit nicht gefunden' USING ERRCODE = 'P0002';
  END IF;

  SELECT array_agg(id) INTO v_units FROM int_esg.org_units WHERE path @> ARRAY[p_org_unit_id];

  SELECT count(*) INTO v_values FROM int_esg.metric_values WHERE org_unit_id = ANY (v_units);
  SELECT count(*) INTO v_requests FROM int_esg.data_requests WHERE scope_org_unit_id = ANY (v_units);

  -- Fondseigene Definitionen: erst was darauf zeigt, dann die Definition.
  DELETE FROM int_esg.reports
   WHERE framework_id IN (SELECT id FROM int_esg.frameworks WHERE owner_org_unit_id = ANY (v_units));
  DELETE FROM int_esg.data_requests WHERE scope_org_unit_id = ANY (v_units);
  DELETE FROM int_esg.request_items
   WHERE metric_id IN (SELECT id FROM int_esg.metrics WHERE owner_org_unit_id = ANY (v_units));
  WITH d AS (
    DELETE FROM int_esg.metric_values
     WHERE metric_id IN (SELECT id FROM int_esg.metrics WHERE owner_org_unit_id = ANY (v_units))
    RETURNING 1
  ) SELECT v_values + count(*) INTO v_values FROM d;
  DELETE FROM int_esg.frameworks WHERE owner_org_unit_id = ANY (v_units);
  DELETE FROM int_esg.metrics WHERE owner_org_unit_id = ANY (v_units);

  -- Teilbaum von unten nach oben (parent_id ist RESTRICT).
  FOR v_depth IN
    SELECT DISTINCT cardinality(path) FROM int_esg.org_units WHERE id = ANY (v_units) ORDER BY 1 DESC
  LOOP
    DELETE FROM int_esg.org_units WHERE id = ANY (v_units) AND cardinality(path) = v_depth;
  END LOOP;

  RETURN jsonb_build_object('kind', v_kind, 'units', cardinality(v_units), 'values', v_values, 'requests', v_requests);
END $$;


-- ─── Value audit trail ───────────────────────────────────────────────────
-- SPEC §2.17. Written by trigger, not by the application: a route that forgets
-- to log leaves a gap nobody notices until an audit asks for the history.
CREATE OR REPLACE FUNCTION int_esg.log_value_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_action text;
  v_row    int_esg.metric_values;
BEGIN
  v_action := lower(TG_OP);
  v_row    := COALESCE(NEW, OLD);

  INSERT INTO int_esg.value_history (
    value_id, org_unit_id, metric_id, period_id,
    action, old_value, new_value, changed_by
  ) VALUES (
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.id END,
    v_row.org_unit_id, v_row.metric_id, v_row.period_id,
    v_action,
    -- approved_by ohne Mandanten-Bezug (Freigaben je VC stehen in value_reviews):
    -- nicht mitschreiben, sonst sähe VC B, wer bei VC A freigegeben hat (M4).
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) - 'approved_by' END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) - 'approved_by' END,
    auth.uid()
  );

  RETURN NULL;
END;
$$;

-- Altbestand bereinigen (idempotent).
UPDATE int_esg.value_history
   SET old_value = old_value - 'approved_by', new_value = new_value - 'approved_by'
 WHERE old_value ? 'approved_by' OR new_value ? 'approved_by';

DROP TRIGGER IF EXISTS trg_metric_values_history ON int_esg.metric_values;
CREATE TRIGGER trg_metric_values_history
  AFTER INSERT OR UPDATE OR DELETE ON int_esg.metric_values
  FOR EACH ROW EXECUTE FUNCTION int_esg.log_value_change();


-- ─── Period lock ─────────────────────────────────────────────────────────
-- A locked period is closed for value writes. Enforced here rather than in the
-- app because the CSV import (SPEC §2.18) and any future API route would each
-- need to remember the check otherwise.
-- Sperre je Mandant (2026-10-09): das VC-Team schreibt in einer selbst gesperrten
-- Periode nichts mehr; eine Firma ist gesperrt, sobald ALLE Mandanten, die sie in
-- der Periode fragen, die Periode gesperrt haben — fragt ein anderer VC noch,
-- antwortet sie für ihn weiter. Katalog-Sperre (Betreiber) sperrt für alle.
CREATE OR REPLACE FUNCTION int_esg.assert_period_open()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period uuid := COALESCE(NEW.period_id, OLD.period_id);
  v_unit   uuid := COALESCE(NEW.org_unit_id, OLD.org_unit_id);
  v_t      uuid := int_esg.current_tenant();
  v_closed boolean;
BEGIN
  IF (SELECT p.is_locked FROM int_esg.reporting_periods p WHERE p.id = v_period) THEN
    RAISE EXCEPTION 'reporting period % is locked', v_period;
  END IF;

  IF v_t IS NOT NULL AND EXISTS (
    SELECT 1 FROM int_esg.tenant_periods tp
     WHERE tp.tenant_id = v_t AND tp.period_id = v_period AND tp.is_locked
  ) THEN
    RAISE EXCEPTION 'reporting period % is locked', v_period;
  END IF;

  WITH asking AS (
    SELECT DISTINCT int_esg.tenant_of(CASE WHEN f.kind = 'manager' THEN f.id ELSE f.manager_id END) AS tenant_id
      FROM int_esg.data_requests r
      JOIN int_esg.org_units f ON f.id = r.scope_org_unit_id
     WHERE r.period_id = v_period
       AND EXISTS (SELECT 1 FROM int_esg.request_items i WHERE i.request_id = r.id AND i.org_unit_id = v_unit)
  )
  SELECT true INTO v_closed
   WHERE EXISTS (SELECT 1 FROM asking)
     AND NOT EXISTS (
       SELECT 1 FROM asking a
        WHERE NOT COALESCE((SELECT tp.is_locked FROM int_esg.tenant_periods tp
                             WHERE tp.tenant_id = a.tenant_id AND tp.period_id = v_period), false)
     );
  IF v_closed THEN
    RAISE EXCEPTION 'reporting period % is locked', v_period;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_metric_values_period_open ON int_esg.metric_values;
CREATE TRIGGER trg_metric_values_period_open
  BEFORE INSERT OR UPDATE OR DELETE ON int_esg.metric_values
  FOR EACH ROW EXECUTE FUNCTION int_esg.assert_period_open();


-- ─── updated_at ──────────────────────────────────────────────────────────
-- Hängt int_esg.set_updated_at() (oben in diesem Abschnitt) an jede Tabelle
-- mit einer updated_at-Spalte.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'org_units', 'reporting_periods', 'metrics', 'frameworks',
    'framework_datapoints', 'metric_values', 'data_requests', 'request_items',
    'comments', 'reports', 'report_narratives', 'fund_holdings'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%1$s_updated_at ON int_esg.%1$I;
       CREATE TRIGGER trg_%1$s_updated_at
         BEFORE UPDATE ON int_esg.%1$I
         FOR EACH ROW EXECUTE FUNCTION int_esg.set_updated_at();', t);
  END LOOP;
END $$;
-- ─── IAM-Spiegel: int_esg.users befüllen ─────────────────────────────────
-- Ohne diese Funktion bleibt jede Anmeldung rollenlos: int_esg.users hat
-- keine INSERT-Policy für authenticated (Selbstvergabe einer Rolle wäre
-- Rechteausweitung), und niemand legt den Satz sonst an.
--
-- SECURITY DEFINER, weil sie auth.users und iam.user_app_access liest — beides
-- für den Aufrufer nicht zugänglich. Die Funktion vergibt keine Rechte, sie
-- spiegelt nur, was IAM ohnehin schon entschieden hat: ohne aktiven Grant
-- wird der vorhandene Satz deaktiviert und NULL zurückgegeben.
--
-- Mehrfachrollen sind in IAM erlaubt (eine Zeile je Rolle). Hat jemand mehrere
-- (Kontowechsel 2026-11-03, z. B. Platform admin und Admin eines VC), gilt der
-- Zugang, in dem die Person gerade ist (users.app_role, gewechselt über
-- int_esg.switch_access); ist der weg, der höchstrangige laut iam.app_roles.rank.
CREATE OR REPLACE FUNCTION int_esg.ensure_user()
RETURNS int_esg.app_role
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_email    text;
  v_name     text;
  v_role_key text;
  v_role     int_esg.app_role;
  v_scope    uuid;
  v_grants   int;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT u.email, u.raw_user_meta_data ->> 'full_name'
    INTO v_email, v_name
    FROM auth.users u
   WHERE u.id = v_uid;

  IF v_email IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT a.role_key, a.scope_id
    INTO v_role_key, v_scope
    FROM iam.user_app_access a
    JOIN iam.app_roles r
      ON r.app_key = a.app_key AND r.role_key = a.role_key
   WHERE a.user_id = v_uid
     AND a.app_key = 'esg'
     AND a.status  = 'active'
     AND (a.expires_at IS NULL OR a.expires_at > now())
   ORDER BY a.role_key = (SELECT u.app_role::text FROM int_esg.users u WHERE u.id = v_uid) DESC NULLS LAST,
            r.rank DESC
   LIMIT 1;

  SELECT count(*) INTO v_grants
    FROM iam.user_app_access a
   WHERE a.user_id = v_uid
     AND a.app_key = 'esg'
     AND a.status  = 'active'
     AND (a.expires_at IS NULL OR a.expires_at > now());

  IF v_role_key IS NULL THEN
    -- Grant entzogen oder abgelaufen: Zugang sofort schließen. Der Satz bleibt
    -- stehen, damit created_by/assignee-Verweise nicht ins Leere zeigen.
    UPDATE int_esg.users SET is_active = false WHERE id = v_uid;
    RETURN NULL;
  END IF;

  -- Ein Rollenschlüssel aus IAM, den dieses Schema nicht kennt, darf nicht
  -- zum Fehler führen — dann lieber die niedrigste Stufe.
  BEGIN
    v_role := v_role_key::int_esg.app_role;
  EXCEPTION WHEN invalid_text_representation THEN
    v_role := 'viewer';
  END;

  -- Mandant (scope_id in IAM): gesetzt übernimmt er, sonst bleibt der bisherige.
  -- Bei mehreren Zugängen gilt der des aktiven genau — Platform admin (ohne
  -- Mandant) darf den Mandanten des VC-Zugangs nicht behalten.
  INSERT INTO int_esg.users (id, email, full_name, app_role, is_active, last_seen_at, tenant_id)
  VALUES (v_uid, v_email, v_name, v_role, true, now(), v_scope)
  ON CONFLICT (id) DO UPDATE
     SET email        = EXCLUDED.email,
         full_name    = COALESCE(EXCLUDED.full_name, int_esg.users.full_name),
         app_role     = EXCLUDED.app_role,
         is_active    = true,
         last_seen_at = now(),
         tenant_id    = CASE WHEN v_grants > 1 THEN EXCLUDED.tenant_id
                             ELSE COALESCE(EXCLUDED.tenant_id, int_esg.users.tenant_id) END;

  RETURN v_role;
END;
$$;

-- ─── Kontowechsel (2026-11-03) ───────────────────────────────────────────
-- Wer mehrere Zugänge hat (Platform admin, Team eines VC, Kontakt einer Firma),
-- arbeitet immer in genau einem: users.app_role / tenant_id sind der aktive.
-- Alle RLS-Helfer lesen nur diese Zeile — ein Platform admin sieht also auch
-- mit zusätzlichem VC-Zugang keine ESG-Daten, solange er Platform admin ist.
--
-- Die Zugänge des Aufrufers fürs Menü (Bezeichnung: Mandant bzw. Firma).
CREATE OR REPLACE FUNCTION int_esg.my_accesses()
RETURNS TABLE (role int_esg.app_role, scope_id uuid, scope_name text, active boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.role_key::int_esg.app_role,
         a.scope_id,
         CASE WHEN a.role_key = 'external_contributor' THEN
           (SELECT o.name FROM int_esg.org_unit_members m JOIN int_esg.org_units o ON o.id = m.org_unit_id
             WHERE m.user_id = a.user_id AND m.role = 'external_contributor' ORDER BY m.created_at LIMIT 1)
         ELSE (SELECT o.name FROM int_esg.org_units o WHERE o.id = a.scope_id) END,
         a.role_key = u.app_role::text
    FROM iam.user_app_access a
    JOIN iam.app_roles r ON r.app_key = a.app_key AND r.role_key = a.role_key
    LEFT JOIN int_esg.users u ON u.id = a.user_id
   WHERE a.user_id = auth.uid()
     AND a.app_key = 'esg'
     AND a.status  = 'active'
     AND (a.expires_at IS NULL OR a.expires_at > now())
     AND a.role_key IN (SELECT e::text FROM unnest(enum_range(NULL::int_esg.app_role)) e)
   ORDER BY r.rank DESC;
$$;

-- In einen anderen eigenen Zugang wechseln. Vergibt nichts: ohne aktiven Grant
-- dieser Rolle bricht sie ab; ensure_user() spiegelt danach Rolle und Mandant.
CREATE OR REPLACE FUNCTION int_esg.switch_access(p_role int_esg.app_role)
RETURNS int_esg.app_role
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM int_esg.my_accesses() x WHERE x.role = p_role) THEN
    RAISE EXCEPTION 'No access with this role' USING ERRCODE = '42501';
  END IF;
  UPDATE int_esg.users SET app_role = p_role WHERE id = auth.uid();
  RETURN int_esg.ensure_user();
END;
$$;

-- Nutzer mit Zugang zum eigenen Mandanten — auch die, die gerade in einem
-- anderen ihrer Zugänge sind (Kontowechsel), bleiben fürs Team sichtbar.
CREATE OR REPLACE FUNCTION int_esg.tenant_user_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.user_id
    FROM iam.user_app_access a
   WHERE int_esg.current_tenant() IS NOT NULL
     AND a.scope_id = int_esg.current_tenant()
     AND a.app_key = 'esg'
     AND a.status  = 'active';
$$;


-- ─── Aggregation über den Org-Baum ───────────────────────────────────────
-- SPEC §2.1: „Kennzahlen rollen von Standort/Einheit → Entität → Konzern/Fonds
-- auf." Das ist der Kern des Reportings — ein Fondsbericht liest nie einen
-- einzelnen Wert, sondern immer diese Funktion.
--
-- Absichtlich in SQL und nicht in der App: es ist eine rekursive Baum-
-- aggregation über potenziell hunderte Einheiten. In TypeScript wäre das ein
-- Query pro Ebene.
--
-- `w` ist die kumulierte Beteiligungsquote entlang des Pfads (Produkt, nicht
-- die Quote der einzelnen Einheit) — bei einer 50-%-Beteiligung, die ihrerseits
-- 40 % an einer Tochter hält, sind das 20 %. Genau die Attribution, die PCAF
-- für finanzierte Emissionen verlangt (§2.6).
--
-- Nur `approved`-Werte zählen. Ein Entwurf darf keinen Bericht bewegen.
-- Zuletzt vom EIGENEN Mandanten freigegebene Version eines Werts (NULL = keine).
-- Export, Berichte und Aggregation lesen genau diese — bis der Mandant eine
-- neuere Version prüft, bleibt es die alte.
CREATE OR REPLACE FUNCTION int_esg.approved_version_id(p_value_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT vv.id
    FROM int_esg.value_versions vv
    JOIN int_esg.value_reviews r ON r.version_id = vv.id
   WHERE vv.value_id = p_value_id
     AND r.tenant_id = int_esg.current_tenant()
     AND r.decision = 'approved'
   ORDER BY vv.version_no DESC
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION int_esg.rollup_metric(
  p_org_unit uuid,
  p_metric   uuid,
  p_period   uuid
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_agg    int_esg.aggregation_method;
  v_result numeric;
BEGIN
  SELECT m.aggregation INTO v_agg FROM int_esg.metrics m WHERE m.id = p_metric;

  -- 'none' heißt: nicht aggregierbar (Freitext, Policy-Aussagen). Der Renderer
  -- muss dann den Wert der konkreten Einheit lesen, nicht diese Funktion.
  IF v_agg IS NULL OR v_agg = 'none' THEN
    RETURN NULL;
  END IF;

  -- Zwei Wege nach unten: der Baum (Firma → Geschäftseinheit → Standort) und
  -- die Beteiligung (Fonds → Firma). Seit Fonds und Firmen nicht mehr im selben
  -- Baum hängen, erreicht eine reine Baumrekursion vom Fonds aus gar nichts.
  --
  -- Beide Wege werden vorher zu einer Kantenliste vereinigt: eine rekursive CTE
  -- darf genau einen rekursiven Zweig haben, zwei UNION-Zweige mit Selbstbezug
  -- lehnt Postgres ab (42P19).
  --
  -- `w` trägt die kumulierte Beteiligungsquote mit. Ausgewertet wird sie nur
  -- von `weighted_avg` — `sum` summiert bewußt ungewichtet, weil eine
  -- Kopfzahl über das Portfolio die volle Kopfzahl ist und nicht 40 % davon.
  --
  -- OFFEN: PCAF-finanzierte Emissionen brauchen eine gewichtete SUMME
  -- (sum(n*w)), die es als Aggregationsart noch nicht gibt. Solange sie fehlt,
  -- liefert eine Emissions-Metrik auf Fondsebene die volle Emission der
  -- Beteiligung statt des finanzierten Anteils — und bei mehreren Fonds an
  -- derselben Firma zählt jeder sie voll. Siehe docs/OPEN_QUESTIONS.md.
  WITH RECURSIVE edges AS (
    SELECT o.parent_id AS parent, o.id AS child,
           COALESCE(o.ownership_pct, 100) / 100.0 AS w
      FROM int_esg.org_units o
     WHERE o.parent_id IS NOT NULL AND o.is_active
    UNION ALL
    -- Quote zum Stichtag der Periode (Shareholdings → Push), sonst der Arbeitsstand.
    SELECT h.fund_id, h.company_id,
           COALESCE((SELECT s.ownership_pct FROM int_esg.holding_stakes s
                      WHERE s.holding_id = h.id AND s.period_id = p_period),
                    h.ownership_pct, 100) / 100.0
      FROM int_esg.fund_holdings h
      JOIN int_esg.org_units c ON c.id = h.company_id AND c.is_active
     WHERE h.is_active
  ),
  subtree AS (
    SELECT p_org_unit AS id, 1.0::numeric AS w
    UNION ALL
    SELECT e.child, s.w * e.w
      FROM edges e
      JOIN subtree s ON e.parent = s.id
  ),
  vals AS (
    -- Je Wert die vom eigenen Mandanten freigegebene Version (Schritt 2).
    SELECT vv.value_number AS n, s.w, vv.submitted_at AS updated_at
      FROM int_esg.metric_values v
      JOIN subtree s ON s.id = v.org_unit_id
      JOIN int_esg.value_versions vv ON vv.id = int_esg.approved_version_id(v.id)
     WHERE v.metric_id  = p_metric
       AND v.period_id  = p_period
       AND vv.value_number IS NOT NULL
  )
  SELECT CASE v_agg
           WHEN 'sum'          THEN (SELECT sum(n) FROM vals)
           WHEN 'avg'          THEN (SELECT avg(n) FROM vals)
           WHEN 'weighted_avg' THEN (SELECT CASE WHEN sum(w) = 0 THEN NULL
                                                 ELSE sum(n * w) / sum(w) END FROM vals)
           WHEN 'max'          THEN (SELECT max(n) FROM vals)
           WHEN 'min'          THEN (SELECT min(n) FROM vals)
           WHEN 'latest'       THEN (SELECT n FROM vals ORDER BY updated_at DESC LIMIT 1)
           ELSE NULL
         END
    INTO v_result;

  RETURN v_result;
END;
$$;

-- Wie viele Werte hinter einer Aggregation stehen und wie viele davon noch
-- nicht freigegeben sind. Ein Bericht, der „0" zeigt, weil nichts freigegeben
-- ist, sieht sonst aus wie ein Bericht, der ehrlich 0 misst.
CREATE OR REPLACE FUNCTION int_esg.rollup_coverage(
  p_org_unit uuid,
  p_metric   uuid,
  p_period   uuid
)
RETURNS TABLE (approved integer, pending integer, units integer)
LANGUAGE sql
STABLE
AS $$
  -- Kanten wie in rollup_metric zusammenführen; ein rekursiver Zweig genügt.
  WITH RECURSIVE edges AS (
    SELECT o.parent_id AS parent, o.id AS child
      FROM int_esg.org_units o
     WHERE o.parent_id IS NOT NULL AND o.is_active
    UNION ALL
    SELECT h.fund_id, h.company_id
      FROM int_esg.fund_holdings h
      JOIN int_esg.org_units c ON c.id = h.company_id AND c.is_active
     WHERE h.is_active
  ),
  subtree AS (
    SELECT p_org_unit AS id
    UNION ALL
    SELECT e.child FROM edges e JOIN subtree s ON e.parent = s.id
  )
  SELECT
    count(*) FILTER (WHERE int_esg.approved_version_id(v.id) IS NOT NULL)::integer,
    count(*) FILTER (WHERE v.id IS NOT NULL AND int_esg.approved_version_id(v.id) IS NULL)::integer,
    (SELECT count(*) FROM subtree)::integer
  FROM subtree s
  LEFT JOIN int_esg.metric_values v
    ON v.org_unit_id = s.id AND v.metric_id = p_metric AND v.period_id = p_period;
$$;


-- ─── Versionen und Prüfung je Mandant (Schritt 2) ────────────────────────
-- Einreichen: friert den Stand als Version ein (nur wenn er sich gegenüber der
-- letzten Version geändert hat) und setzt den Wert auf „eingereicht". Rechte
-- wie beim Schreiben des Werts (ab external_contributor, Editor-Sperre).
CREATE OR REPLACE FUNCTION int_esg.submit_values(p_value_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v     int_esg.metric_values%ROWTYPE;
  last  int_esg.value_versions%ROWTYPE;
  n_new integer := 0;
  v_vid uuid;
  n_corr integer := 0;
  u record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'submit_values ohne Session' USING ERRCODE = '42501'; END IF;
  FOR v IN SELECT * FROM int_esg.metric_values WHERE id = ANY (p_value_ids) LOOP
    IF int_esg.role_rank(int_esg.effective_role(v.org_unit_id)) < int_esg.role_rank('external_contributor')
       OR NOT int_esg.editor_may_access(v.org_unit_id, v.metric_id, v.period_id) THEN
      RAISE EXCEPTION 'Keine Berechtigung zum Einreichen' USING ERRCODE = '42501';
    END IF;
    last := NULL;
    SELECT * INTO last FROM int_esg.value_versions WHERE value_id = v.id ORDER BY version_no DESC LIMIT 1;
    IF last.id IS NULL
       OR last.value_number IS DISTINCT FROM v.value_number OR last.value_text IS DISTINCT FROM v.value_text
       OR last.value_bool IS DISTINCT FROM v.value_bool OR last.value_date IS DISTINCT FROM v.value_date
       OR last.value_json IS DISTINCT FROM v.value_json OR last.note IS DISTINCT FROM v.note THEN
      INSERT INTO int_esg.value_versions (value_id, org_unit_id, metric_id, period_id, version_no,
        value_number, value_text, value_bool, value_date, value_json, unit, note, source, submitted_by)
      VALUES (v.id, v.org_unit_id, v.metric_id, v.period_id, COALESCE(last.version_no, 0) + 1,
        v.value_number, v.value_text, v.value_bool, v.value_date, v.value_json, v.unit, v.note, v.source, auth.uid())
      RETURNING id INTO v_vid;
      n_new := n_new + 1;
      IF last.id IS NOT NULL THEN n_corr := n_corr + 1; END IF;
      -- Neue Version: die Positionen aller fragenden Mandanten gehen wieder in
      -- deren Prüfliste (ein VC, der v1 freigegeben hat, behält v1 im Export,
      -- bis er v2 geprüft hat — approved_version_id).
      UPDATE int_esg.request_items i
         SET status = 'submitted', value_id = v.id, submitted_at = now()
        FROM int_esg.data_requests r
       WHERE r.id = i.request_id AND i.org_unit_id = v.org_unit_id AND i.metric_id = v.metric_id
         AND r.period_id = v.period_id AND i.status <> 'submitted';
    ELSE
      v_vid := last.id;
    END IF;
    UPDATE int_esg.metric_values
       SET status = 'submitted', current_version_id = v_vid,
           submitted_at = now(), submitted_by = auth.uid(), updated_by = auth.uid(), updated_at = now()
     WHERE id = v.id AND (status <> 'submitted' OR current_version_id IS DISTINCT FROM v_vid);
  END LOOP;
  -- Audit log (2026-10-09): ein Eintrag je Einheit und Periode, nur wenn etwas Neues eingereicht wurde.
  IF n_new > 0 THEN
    FOR u IN SELECT m.org_unit_id, m.period_id, count(*) AS n FROM int_esg.metric_values m
              WHERE m.id = ANY (p_value_ids) GROUP BY 1, 2 LOOP
      PERFORM int_esg.log_audit('values.submitted', 'org_unit', u.org_unit_id::text, u.org_unit_id,
        jsonb_build_object('period_id', u.period_id, 'answers', u.n, 'new_versions', n_new, 'corrections', n_corr));
    END LOOP;
  END IF;
  RETURN n_new;
END $$;

-- Prüfen (Admin des eigenen Mandanten, der die Frage stellt — Rollen 2026-10-09): Entscheidung
-- an der aktuellen Version, Ablehnung nur mit Begründung; die Positionen des
-- eigenen Mandanten spiegeln die Entscheidung. metric_values.status bleibt
-- „eingereicht" — es gibt keine mandantenübergreifende Freigabe mehr.
CREATE OR REPLACE FUNCTION int_esg.review_version(p_value_id uuid, p_decision text, p_comment text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v      int_esg.metric_values%ROWTYPE;
  v_t    uuid := int_esg.current_tenant();
BEGIN
  IF v_t IS NULL THEN RAISE EXCEPTION 'Prüfen ist dem VC-Team vorbehalten' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'Unbekannte Entscheidung' USING ERRCODE = '22023'; END IF;
  IF p_decision = 'rejected' AND length(btrim(COALESCE(p_comment, ''))) = 0 THEN
    RAISE EXCEPTION 'Ablehnen nur mit Begründung' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM int_esg.metric_values WHERE id = p_value_id;
  IF v.id IS NULL THEN RAISE EXCEPTION 'Wert nicht gefunden' USING ERRCODE = 'P0002'; END IF;
  -- Freigeben und zurückgeben nur Admins (Rollen 2026-10-09: Admin gibt frei, Editor
  -- beantwortet, Auditor sieht) — Firmenantworten wie die eigene Fund & GP survey;
  -- dieselbe Person, die eingereicht hat, darf freigeben.
  IF int_esg.role_rank(int_esg.effective_role(v.org_unit_id)) < int_esg.role_rank('admin') THEN
    RAISE EXCEPTION 'Only admins approve or return answers' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM int_esg.tenant_periods tp WHERE tp.tenant_id = v_t AND tp.period_id = v.period_id AND tp.is_locked) THEN
    RAISE EXCEPTION 'The reporting period is locked' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM int_esg.request_items i JOIN int_esg.data_requests r ON r.id = i.request_id
     WHERE i.org_unit_id = v.org_unit_id AND i.metric_id = v.metric_id AND r.period_id = v.period_id
       AND r.scope_org_unit_id IN (SELECT int_esg.tenant_units())
  ) THEN
    RAISE EXCEPTION 'Diese Frage stellt keine eigene Kampagne' USING ERRCODE = '42501';
  END IF;
  IF v.current_version_id IS NULL THEN RAISE EXCEPTION 'Wert ist nicht eingereicht' USING ERRCODE = '22023'; END IF;

  INSERT INTO int_esg.value_reviews (version_id, tenant_id, decision, comment, reviewed_by, reviewed_at)
  VALUES (v.current_version_id, v_t, p_decision, NULLIF(btrim(COALESCE(p_comment, '')), ''), auth.uid(), now())
  ON CONFLICT (version_id, tenant_id) DO UPDATE
     SET decision = EXCLUDED.decision, comment = EXCLUDED.comment, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = now(),
         corrected = false, corrected_number = NULL, corrected_text = NULL, corrected_bool = NULL,
         corrected_date = NULL, corrected_json = NULL;

  UPDATE int_esg.request_items i
     SET status = p_decision::int_esg.value_status, reviewed_by = auth.uid(), reviewed_at = now(), value_id = v.id
    FROM int_esg.data_requests r
   WHERE r.id = i.request_id AND i.org_unit_id = v.org_unit_id AND i.metric_id = v.metric_id
     AND r.period_id = v.period_id AND r.scope_org_unit_id IN (SELECT int_esg.tenant_units());

  PERFORM int_esg.log_audit('value.' || p_decision, 'metric_value', v.id::text, v.org_unit_id,
    jsonb_build_object('version_id', v.current_version_id, 'comment', p_comment));
END $$;

-- Prüfungen zu den Werten einer Einheit und Periode, mit Mandantenname:
-- Portfoliokontakte sehen alle ihrer Investoren („VC A: approved · VC xy:
-- rejected"), interne nur die des eigenen Mandanten (kein VC sieht einen anderen).
-- Rückgabetyp erweitert (Korrektur, 2026-10-09) → vorher löschen.
DROP FUNCTION IF EXISTS int_esg.value_reviews_for_unit(uuid, uuid);
CREATE FUNCTION int_esg.value_reviews_for_unit(p_org_unit_id uuid, p_period_id uuid)
RETURNS TABLE (value_id uuid, version_no integer, current_version_no integer, tenant_id uuid, tenant_name text,
               decision text, comment text, reviewed_at timestamptz,
               corrected boolean, corrected_number numeric, corrected_text text, corrected_bool boolean,
               corrected_date date, corrected_json jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT vv.value_id, vv.version_no,
         (SELECT c.version_no FROM int_esg.value_versions c WHERE c.id = v.current_version_id),
         r.tenant_id, t.name, r.decision, r.comment, r.reviewed_at,
         r.corrected, r.corrected_number, r.corrected_text, r.corrected_bool, r.corrected_date, r.corrected_json
    FROM int_esg.value_reviews r
    JOIN int_esg.value_versions vv ON vv.id = r.version_id
    JOIN int_esg.metric_values v ON v.id = vv.value_id
    JOIN int_esg.org_units t ON t.id = r.tenant_id
   WHERE vv.org_unit_id = p_org_unit_id AND vv.period_id = p_period_id
     AND p_org_unit_id IN (SELECT int_esg.visible_org_units())
     AND int_esg.metric_data_visible(vv.metric_id)
     AND (int_esg.current_app_role() = 'external_contributor' OR r.tenant_id = int_esg.current_tenant())
   ORDER BY vv.value_id, vv.version_no DESC, t.name;
$$;

-- Freigeben mit Korrektur: dieselben Prüfungen wie review_version (Admin, eigene
-- Kampagne, Periode offen), dann den eigenen Wert an der Freigabe ablegen.
CREATE OR REPLACE FUNCTION int_esg.correct_value(
  p_value_id uuid, p_number numeric, p_text text, p_bool boolean, p_date date, p_json jsonb, p_comment text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v int_esg.metric_values%ROWTYPE;
BEGIN
  IF length(btrim(COALESCE(p_comment, ''))) = 0 THEN
    RAISE EXCEPTION 'A correction needs a reason — the company sees it at the question' USING ERRCODE = '22023';
  END IF;
  IF num_nonnulls(p_number, p_text, p_bool, p_date, p_json) <> 1 THEN
    RAISE EXCEPTION 'Exactly one corrected value expected' USING ERRCODE = '22023';
  END IF;
  PERFORM int_esg.review_version(p_value_id, 'approved', p_comment);
  SELECT * INTO v FROM int_esg.metric_values WHERE id = p_value_id;
  UPDATE int_esg.value_reviews r
     SET corrected = true, corrected_number = p_number, corrected_text = p_text, corrected_bool = p_bool,
         corrected_date = p_date, corrected_json = p_json
   WHERE r.version_id = v.current_version_id AND r.tenant_id = int_esg.current_tenant();
  PERFORM int_esg.log_audit('value.corrected', 'metric_value', v.id::text, v.org_unit_id,
    jsonb_build_object('version_id', v.current_version_id, 'comment', p_comment,
      'corrected', COALESCE(to_jsonb(p_number), to_jsonb(p_text), to_jsonb(p_bool), to_jsonb(p_date), p_json)));
END $$;

-- Reiter „Review" der Firma: Antworten, deren aktuelle Version mindestens ein
-- Investor zurückgewiesen hat (in offenen Kampagnen) — Zähler im Menü.
CREATE OR REPLACE FUNCTION int_esg.returned_count(p_org_unit_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(DISTINCT v.id)::integer
    FROM int_esg.metric_values v
    JOIN int_esg.value_reviews r ON r.version_id = v.current_version_id AND r.decision = 'rejected'
   WHERE v.org_unit_id = p_org_unit_id
     AND p_org_unit_id IN (SELECT int_esg.visible_org_units())
     AND EXISTS (
       SELECT 1 FROM int_esg.request_items i JOIN int_esg.data_requests d ON d.id = i.request_id
        WHERE i.org_unit_id = v.org_unit_id AND i.metric_id = v.metric_id
          AND d.period_id = v.period_id AND d.status = 'open'
     );
$$;
GRANT EXECUTE ON FUNCTION int_esg.returned_count(uuid) TO authenticated;

-- Status vieler Positionen in einem Aufruf setzen (TODO 31, 2026-10-09): „Submit
-- survey" schrieb jede Position einzeln (~180 Aufrufe). SECURITY INVOKER — RLS
-- und der Prüf-Trigger guard_request_item_update gelten wie beim Einzel-Update.
-- p_value_ids[i] gehört zu p_item_ids[i]. Gibt die Zahl der geänderten Zeilen zurück.
CREATE OR REPLACE FUNCTION int_esg.set_items_status(p_item_ids uuid[], p_value_ids uuid[], p_status int_esg.value_status)
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH x AS (SELECT * FROM unnest(p_item_ids, p_value_ids) AS t(item_id, value_id)),
  u AS (
    UPDATE int_esg.request_items i
       SET status = p_status,
           value_id = x.value_id,
           submitted_at = CASE WHEN p_status = 'submitted' THEN now() ELSE i.submitted_at END
      FROM x
     WHERE i.id = x.item_id
    RETURNING 1
  )
  SELECT count(*)::integer FROM u;
$$;
GRANT EXECUTE ON FUNCTION int_esg.set_items_status(uuid[], uuid[], int_esg.value_status) TO authenticated;

-- Späte Kampagne: legt ein VC seine Kampagne an, wenn die
-- Firma für einen anderen schon geantwortet hat, hängen die Positionen sofort an
-- den vorhandenen Werten — eingereichte landen direkt in der Prüfliste, nichts
-- wird doppelt beantwortet.
CREATE OR REPLACE FUNCTION int_esg.link_existing_values(p_request_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE n integer; r int_esg.data_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM int_esg.data_requests WHERE id = p_request_id;
  IF r.id IS NULL OR int_esg.role_rank(int_esg.effective_role(r.scope_org_unit_id)) < int_esg.role_rank('admin') THEN
    RAISE EXCEPTION 'Keine Berechtigung' USING ERRCODE = '42501';
  END IF;
  UPDATE int_esg.request_items i
     SET value_id = v.id,
         status = CASE WHEN v.status = 'submitted' THEN 'submitted'::int_esg.value_status ELSE i.status END,
         submitted_at = CASE WHEN v.status = 'submitted' THEN v.submitted_at ELSE i.submitted_at END
    FROM int_esg.metric_values v
   WHERE i.request_id = p_request_id AND i.value_id IS NULL
     AND v.org_unit_id = i.org_unit_id AND v.metric_id = i.metric_id AND v.period_id = r.period_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Bestand nachziehen (idempotent): eingereichte/freigegebene Werte ohne Version
-- bekommen Version 1; eine alte Freigabe wird zur Prüfung des Mandanten des
-- Freigebenden (sonst des fragenden Fonds); der globale Status wird „eingereicht".
INSERT INTO int_esg.value_versions (value_id, org_unit_id, metric_id, period_id, version_no,
  value_number, value_text, value_bool, value_date, value_json, unit, note, source, submitted_at, submitted_by)
SELECT v.id, v.org_unit_id, v.metric_id, v.period_id, 1,
       v.value_number, v.value_text, v.value_bool, v.value_date, v.value_json, v.unit, v.note, v.source,
       COALESCE(v.submitted_at, v.updated_at), v.submitted_by
  FROM int_esg.metric_values v
 WHERE v.status IN ('submitted', 'in_review', 'approved', 'rejected')
   AND NOT EXISTS (SELECT 1 FROM int_esg.value_versions x WHERE x.value_id = v.id);
UPDATE int_esg.metric_values v SET current_version_id = x.id
  FROM int_esg.value_versions x
 WHERE x.value_id = v.id AND x.version_no = 1 AND v.current_version_id IS NULL;
INSERT INTO int_esg.value_reviews (version_id, tenant_id, decision, comment, reviewed_by, reviewed_at)
SELECT v.current_version_id, t.tenant_id, v.status,
       CASE WHEN v.status = 'rejected' THEN 'zurückgewiesen (vor dem Umbau)' END, v.approved_by,
       COALESCE(v.approved_at, v.updated_at)
  FROM int_esg.metric_values v
  CROSS JOIN LATERAL (
    SELECT COALESCE((SELECT u.tenant_id FROM int_esg.users u WHERE u.id = v.approved_by),
                    (SELECT COALESCE(f.manager_id, f.id) FROM int_esg.request_items i
                       JOIN int_esg.data_requests r ON r.id = i.request_id
                       JOIN int_esg.org_units f ON f.id = r.scope_org_unit_id
                      WHERE i.org_unit_id = v.org_unit_id AND i.metric_id = v.metric_id AND r.period_id = v.period_id
                      LIMIT 1)) AS tenant_id
  ) t
 WHERE v.status IN ('approved', 'rejected') AND v.current_version_id IS NOT NULL AND t.tenant_id IS NOT NULL
ON CONFLICT (version_id, tenant_id) DO NOTHING;
UPDATE int_esg.metric_values SET status = 'submitted', approved_at = NULL, approved_by = NULL
 WHERE status IN ('approved', 'rejected', 'in_review');


-- ─── Audit-Log schreiben ─────────────────────────────────────────────────
-- audit_log hat bewusst keine INSERT-Policy: ein Client, der selbst
-- Audit-Zeilen schreiben darf, kann sie auch fälschen. Diese Funktion ist der
-- einzige Weg hinein, der nicht über den Service-Role-Key läuft.
--
-- SECURITY DEFINER, aber ohne Parameter für den Actor — der kommt aus
-- auth.uid(). Der Aufrufer kann also nicht im Namen einer anderen Person
-- protokollieren.
CREATE OR REPLACE FUNCTION int_esg.log_audit(
  p_action      text,
  p_entity_type text,
  p_entity_id   text    DEFAULT NULL,
  p_org_unit_id uuid    DEFAULT NULL,
  p_diff        jsonb   DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_email text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'log_audit ohne Session';
  END IF;
  -- Nur für Einheiten, die der Aufrufer sieht (M3, 2026-10-10): sonst konnte ein
  -- Firmenkontakt Einträge auf Einheiten fremder Mandanten schreiben, die deren
  -- Admins dann im Audit-Log sahen. Eine eben gelöschte Einheit gibt es nicht mehr.
  IF p_org_unit_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.id = p_org_unit_id)
     AND p_org_unit_id NOT IN (SELECT int_esg.visible_org_units())
     AND NOT (int_esg.is_operator()
              AND EXISTS (SELECT 1 FROM int_esg.org_units o WHERE o.id = p_org_unit_id AND o.kind = 'manager')) THEN
    RAISE EXCEPTION 'log_audit: unit not visible' USING ERRCODE = '42501';
  END IF;

  SELECT u.email INTO v_email FROM int_esg.users u WHERE u.id = v_uid;

  INSERT INTO int_esg.audit_log (
    actor_id, actor_email, action, entity_type, entity_id, org_unit_id, diff
  ) VALUES (
    v_uid, v_email, p_action, p_entity_type, p_entity_id, p_org_unit_id, p_diff
  );
END;
$$;


-- ═══ 5. RLS-Policies ═════════════════════════════════════════════════════
--
-- Muss nach Abschnitt 4 laufen — jede Policy hier ruft einen Helper von dort.
--
-- The model in one line: a row is visible if its org_unit is in
-- int_esg.visible_org_units(); it is writable if the caller's effective_role()
-- on that org_unit is high enough. Definition tables (metrics, frameworks) are
-- readable org-wide and writable by admins only.
--
-- The service-role key bypasses RLS entirely, so anything reached through
-- lib/supabase/admin.ts is NOT protected by these policies. Per
-- AUTH_STANDARD.md §6 that client is server-only and API routes must do their
-- own authorisation — these policies are the safety net for the anon/SSR
-- client, not a substitute for route-level checks.
--
-- Append-only tables (value_history, audit_log) deliberately have SELECT and
-- INSERT policies but no UPDATE or DELETE policy: with RLS enabled, an absent
-- policy denies the command outright.
-- ═════════════════════════════════════════════════════════════════════════


-- ─── users ───────────────────────────────────────────────────────────────
-- The internal team sees the directory (needed to pick an assignee); only
-- admins write it. A user may update their own profile row but not their
-- own app_role — that would be self-escalation, so the role column is left to
-- the IAM sync running under the service role.
-- Portfoliokontakte (external_contributor) sehen nur sich selbst und die
-- Mitglieder der Einheiten, die sie sehen — vorher lag das ganze Verzeichnis
-- offen, also auch Namen und E-Mails anderer Portfoliofirmen und des
-- VC-Teams.
DROP POLICY IF EXISTS users_select ON int_esg.users;
-- Mandanten-Umbau: intern das eigene Team (gleicher Mandant) plus die
-- Kontaktpersonen der sichtbaren Firmen; Betreiber alle; Portfoliokontakte
-- sich selbst und ihr Firmenteam.
CREATE POLICY users_select ON int_esg.users
  FOR SELECT USING (
    int_esg.current_app_role() IS NOT NULL
    AND (
      id = auth.uid()
      OR int_esg.is_operator()
      OR (int_esg.current_tenant() IS NOT NULL AND tenant_id = int_esg.current_tenant())
      OR id IN (SELECT int_esg.tenant_user_ids())
      -- Kontaktpersonen sichtbarer Firmen — für Portfoliokontakte ihr Firmenteam
      -- (über eine SECURITY-DEFINER-Funktion, sonst Rekursion users ↔ org_unit_members).
      OR id IN (SELECT int_esg.contact_user_ids())
    )
  );

DROP POLICY IF EXISTS users_update_self ON int_esg.users;
-- Welche Spalten: regelt das Spalten-GRANT in 6b (nur full_name). Die frühere
-- Unterabfrage auf users (app_role unverändert) lief in eine Policy-Rekursion
-- und deckte tenant_id ohnehin nicht ab (C1, 2026-10-10).
CREATE POLICY users_update_self ON int_esg.users
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS users_admin_all ON int_esg.users;
CREATE POLICY users_admin_all ON int_esg.users
  FOR ALL USING (int_esg.is_operator() OR (int_esg.is_admin() AND tenant_id = int_esg.current_tenant()))
  WITH CHECK (int_esg.is_operator() OR (int_esg.is_admin() AND tenant_id = int_esg.current_tenant()));


-- ─── org_units ───────────────────────────────────────────────────────────
DROP POLICY IF EXISTS org_units_select ON int_esg.org_units;
CREATE POLICY org_units_select ON int_esg.org_units
  FOR SELECT USING (
    id IN (SELECT int_esg.visible_org_units())
    OR (int_esg.is_operator() AND kind = 'manager')
  );

-- Mandanten-Admin: Einheiten des eigenen Mandanten; neue Fonds nur mit dem
-- eigenen Manager, Untereinheiten nur unter eigenen Firmen. Portfoliofirmen
-- entstehen über create_company() (mit Beteiligung). Mandanten legt der Betreiber an;
-- weitere GPs des eigenen Hauses (parent_manager_id = Mandant) der Mandanten-Admin
-- (2026-11-22). Die Wurzel darf nie selbst ein Dach bekommen — sonst hängte sich
-- ein Mandant in ein fremdes Haus und dessen Team sähe seine Daten.
DROP POLICY IF EXISTS org_units_admin_all ON int_esg.org_units;
CREATE POLICY org_units_admin_all ON int_esg.org_units
  FOR ALL USING (int_esg.is_admin() AND id IN (SELECT int_esg.tenant_units()))
  WITH CHECK (
    int_esg.is_admin()
    AND (
      (kind = 'manager' AND id = int_esg.current_tenant() AND parent_manager_id IS NULL)
      OR (kind = 'manager' AND parent_manager_id = int_esg.current_tenant())
      OR (kind = 'fund' AND manager_id IN (SELECT int_esg.tenant_managers()))
      OR (kind = 'company' AND parent_id IS NULL AND id IN (SELECT int_esg.tenant_units()))
      OR (parent_id IN (SELECT int_esg.tenant_units()))
    )
  );
DROP POLICY IF EXISTS org_units_operator ON int_esg.org_units;
CREATE POLICY org_units_operator ON int_esg.org_units
  FOR ALL USING (int_esg.is_operator() AND kind = 'manager')
  WITH CHECK (int_esg.is_operator() AND kind = 'manager');


-- ─── org_unit_members ────────────────────────────────────────────────────
-- A user always sees their own grants (so the app can render "you have access
-- to X"); otherwise membership is visible within the subtrees you can see.
-- Writes are admin-only: granting access is the one action that must not be
-- delegable by an analyst who happens to own a subtree.
DROP POLICY IF EXISTS org_unit_members_select ON int_esg.org_unit_members;
CREATE POLICY org_unit_members_select ON int_esg.org_unit_members
  FOR SELECT USING (
    user_id = auth.uid()
    OR (
      org_unit_id IN (SELECT int_esg.visible_org_units())
      -- Mitglieder fremder Mandanten auf einer gemeinsamen Firma bleiben verborgen.
      AND EXISTS (SELECT 1 FROM int_esg.users u WHERE u.id = org_unit_members.user_id)
    )
  );

DROP POLICY IF EXISTS org_unit_members_admin_all ON int_esg.org_unit_members;
-- Auf Firmen (gemeinsam gehalten) nur Zugänge, die der eigene Mandant vergeben
-- hat — Kontakte eines anderen VC oder der Firma selbst fasst ein Mandanten-Admin
-- nicht an (M1, 2026-10-10). Fonds/Manager: wie bisher.
CREATE POLICY org_unit_members_admin_all ON int_esg.org_unit_members
  FOR ALL USING (
    int_esg.is_admin() AND org_unit_id IN (SELECT int_esg.tenant_units())
    AND (org_unit_id IN (SELECT o.id FROM int_esg.org_units o WHERE o.kind IN ('fund', 'manager'))
         OR created_by IN (SELECT u.id FROM int_esg.users u WHERE u.tenant_id = int_esg.current_tenant()))
  )
  WITH CHECK (
    int_esg.is_admin() AND org_unit_id IN (SELECT int_esg.tenant_units())
    AND (org_unit_id IN (SELECT o.id FROM int_esg.org_units o WHERE o.kind IN ('fund', 'manager'))
         OR created_by = auth.uid())
  );


-- ─── fund_holdings ───────────────────────────────────────────────────────
-- Sichtbar, wenn man die Firma sieht — also über den eigenen Fonds. Ein Fonds
-- sieht damit die eigene Beteiligung; ob dieselbe Firma noch bei anderen Fonds
-- liegt, ist aus seiner Sicht nicht ablesbar, weil deren Zeilen nicht sichtbar
-- sind. Das ist beabsichtigt: die Beteiligungsstruktur eines Wettbewerbers
-- gehört ihm, nicht dem Mitgesellschafter.
DROP POLICY IF EXISTS fund_holdings_select ON int_esg.fund_holdings;
CREATE POLICY fund_holdings_select ON int_esg.fund_holdings
  FOR SELECT USING (fund_id IN (SELECT int_esg.visible_org_units()));

DROP POLICY IF EXISTS fund_holdings_write ON int_esg.fund_holdings;
CREATE POLICY fund_holdings_write ON int_esg.fund_holdings
  FOR ALL USING (
    int_esg.role_rank(int_esg.effective_role(fund_id)) >= int_esg.role_rank('admin')
  )
  WITH CHECK (
    int_esg.role_rank(int_esg.effective_role(fund_id)) >= int_esg.role_rank('admin')
  );

-- ─── holding_stakes: Beteiligungsquote zum Jahresstichtag (Reiter „Shareholdings") ───
-- fund_holdings.ownership_pct = zuletzt eingegebener Wert (Arbeitsstand). „Push"
-- friert ihn je Beteiligung auf eine Berichtsperiode ein; Aggregationen dieser
-- Periode (rollup_metric, später PCAF) nehmen diesen Wert.
CREATE TABLE IF NOT EXISTS int_esg.holding_stakes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id    uuid NOT NULL REFERENCES int_esg.fund_holdings(id) ON DELETE CASCADE,
  period_id     uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE CASCADE,
  ownership_pct numeric(7,4) CHECK (ownership_pct IS NULL OR (ownership_pct >= 0 AND ownership_pct <= 100)),
  pushed_at     timestamptz NOT NULL DEFAULT now(),
  pushed_by     uuid DEFAULT auth.uid(),
  UNIQUE (holding_id, period_id)
);
ALTER TABLE int_esg.holding_stakes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS holding_stakes_select ON int_esg.holding_stakes;
CREATE POLICY holding_stakes_select ON int_esg.holding_stakes
  FOR SELECT USING (EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_stakes.holding_id));
DROP POLICY IF EXISTS holding_stakes_write ON int_esg.holding_stakes;
CREATE POLICY holding_stakes_write ON int_esg.holding_stakes
  FOR ALL USING (
    EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_stakes.holding_id
             AND int_esg.role_rank(int_esg.effective_role(h.fund_id)) >= int_esg.role_rank('admin'))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_stakes.holding_id
             AND int_esg.role_rank(int_esg.effective_role(h.fund_id)) >= int_esg.role_rank('admin'))
  );


-- ─── holding_valuations: Fair Value + Unternehmenswert je Stichtag ───────
-- Anders als holding_stakes nicht an die Berichtsperiode, sondern an ein Datum
-- gebunden: die SFDR-PAI-Erklärung mittelt über die Quartalsenden (31.3., 30.6.,
-- 30.9., 31.12.). Ein erneuter Push auf dasselbe Datum überschreibt.
CREATE TABLE IF NOT EXISTS int_esg.holding_valuations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holding_id        uuid NOT NULL REFERENCES int_esg.fund_holdings(id) ON DELETE CASCADE,
  as_of             date NOT NULL,
  fair_value_eur    numeric(18,2) CHECK (fair_value_eur IS NULL OR fair_value_eur >= 0),
  company_value_eur numeric(18,2) CHECK (company_value_eur IS NULL OR company_value_eur >= 0),
  pushed_at         timestamptz NOT NULL DEFAULT now(),
  pushed_by         uuid DEFAULT auth.uid(),
  UNIQUE (holding_id, as_of)
);
ALTER TABLE int_esg.holding_valuations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS holding_valuations_select ON int_esg.holding_valuations;
CREATE POLICY holding_valuations_select ON int_esg.holding_valuations
  FOR SELECT USING (EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_valuations.holding_id));
DROP POLICY IF EXISTS holding_valuations_write ON int_esg.holding_valuations;
CREATE POLICY holding_valuations_write ON int_esg.holding_valuations
  FOR ALL USING (
    EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_valuations.holding_id
             AND int_esg.role_rank(int_esg.effective_role(h.fund_id)) >= int_esg.role_rank('admin'))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM int_esg.fund_holdings h WHERE h.id = holding_valuations.holding_id
             AND int_esg.role_rank(int_esg.effective_role(h.fund_id)) >= int_esg.role_rank('admin'))
  );


-- ─── fx_rates: EZB-Referenzkurse (TODO 36, 2026-10-09) ───────────
-- Umrechnung von Firmenbeträgen (Umsatz, Strafen) in EUR für die PAI-Rechnung
-- auf Fondsebene. Quelle: EZB-Referenzkurse (data-api.ecb.europa.eu), je
-- Währung und Bankarbeitstag; per_eur = Einheiten der Währung je 1 EUR
-- (USD 1,175 = 1 EUR kostet 1,175 USD). Wird bei Bedarf von der App aus der
-- EZB-Schnittstelle nachgeladen (Service-Rolle), lesen dürfen alle.
CREATE TABLE IF NOT EXISTS int_esg.fx_rates (
  currency   text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  rate_date  date NOT NULL,
  per_eur    numeric(18,8) NOT NULL CHECK (per_eur > 0),
  source     text NOT NULL DEFAULT 'ECB',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, rate_date)
);
ALTER TABLE int_esg.fx_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fx_rates_select ON int_esg.fx_rates;
CREATE POLICY fx_rates_select ON int_esg.fx_rates
  FOR SELECT USING (int_esg.current_app_role() IS NOT NULL);

-- ─── pai_statement_texts: Freitext der PAI-Erklärung (TODO 43, 2026-10-09) ─
-- Je Fonds und Periode: zu jedem Indikator „Explanation“ und „Actions taken,
-- and actions planned and targets set for the next reference period“
-- (item_key = „PAI 2“, „T2.4“ …) sowie die Textabschnitte der RTS-Vorlage
-- (item_key = „section:policies“, „section:engagement“, „section:standards“,
-- „section:history“; Text in explanation). Die Zahlen rechnet lib/fund-calc.ts.
CREATE TABLE IF NOT EXISTS int_esg.pai_statement_texts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id     uuid NOT NULL REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  period_id   uuid NOT NULL REFERENCES int_esg.reporting_periods(id) ON DELETE CASCADE,
  item_key    text NOT NULL CHECK (length(item_key) BETWEEN 1 AND 60),
  explanation text,
  actions     text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid DEFAULT auth.uid(),
  UNIQUE (fund_id, period_id, item_key)
);
ALTER TABLE int_esg.pai_statement_texts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pai_statement_texts_select ON int_esg.pai_statement_texts;
CREATE POLICY pai_statement_texts_select ON int_esg.pai_statement_texts
  FOR SELECT USING (fund_id IN (SELECT int_esg.visible_org_units()));
DROP POLICY IF EXISTS pai_statement_texts_write ON int_esg.pai_statement_texts;
CREATE POLICY pai_statement_texts_write ON int_esg.pai_statement_texts
  FOR ALL USING (fund_id IN (SELECT int_esg.units_with_min_role('admin')))
  WITH CHECK (fund_id IN (SELECT int_esg.units_with_min_role('admin')));

-- ─── reporting_periods / tenant_periods (Perioden je Mandant, 2026-10-09) ─
-- Sichtbar: dem VC-Team die Perioden seines Mandanten, Portfoliokontakten die
-- Perioden der Kampagnen, die ihre Firma fragen, dem Betreiber alle. Andere VCs
-- sieht man nicht (DORA). Anlegen nur über add_tenant_period(); den Katalog
-- ändert direkt nur der Betreiber.
CREATE OR REPLACE FUNCTION int_esg.visible_period_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT tp.period_id FROM int_esg.tenant_periods tp WHERE tp.tenant_id = int_esg.current_tenant()
  UNION
  SELECT p.id FROM int_esg.reporting_periods p WHERE int_esg.is_operator()
  UNION
  SELECT r.period_id FROM int_esg.data_requests r
   WHERE int_esg.current_app_role() = 'external_contributor'
     AND EXISTS (
       SELECT 1 FROM int_esg.request_items i
        WHERE i.request_id = r.id AND i.org_unit_id IN (SELECT int_esg.visible_org_units())
     );
$$;

DROP POLICY IF EXISTS reporting_periods_select ON int_esg.reporting_periods;
CREATE POLICY reporting_periods_select ON int_esg.reporting_periods
  FOR SELECT USING (id IN (SELECT int_esg.visible_period_ids()));

DROP POLICY IF EXISTS reporting_periods_admin_all ON int_esg.reporting_periods;
DROP POLICY IF EXISTS reporting_periods_operator_all ON int_esg.reporting_periods;
CREATE POLICY reporting_periods_operator_all ON int_esg.reporting_periods
  FOR ALL USING (int_esg.is_operator())
  WITH CHECK (int_esg.is_operator());

DROP POLICY IF EXISTS tenant_periods_select ON int_esg.tenant_periods;
CREATE POLICY tenant_periods_select ON int_esg.tenant_periods
  FOR SELECT USING (tenant_id = int_esg.current_tenant());
-- Umbenennen und Sperren: Admins des Mandanten.
DROP POLICY IF EXISTS tenant_periods_update ON int_esg.tenant_periods;
CREATE POLICY tenant_periods_update ON int_esg.tenant_periods
  FOR UPDATE USING (int_esg.is_admin() AND tenant_id = int_esg.current_tenant())
  WITH CHECK (int_esg.is_admin() AND tenant_id = int_esg.current_tenant());

-- Die Perioden so, wie der Aufrufer sie sieht: Bezeichnung und Sperre des eigenen
-- Mandanten (sonst die des Katalogs). security_invoker → es gelten die Policies oben.
CREATE OR REPLACE VIEW int_esg.periods_v WITH (security_invoker = true) AS
SELECT p.id,
       COALESCE(tp.label, p.label) AS label,
       p.period_type, p.starts_on, p.ends_on,
       (p.is_locked OR COALESCE(tp.is_locked, false)) AS is_locked,
       p.created_at, p.updated_at
  FROM int_esg.reporting_periods p
  LEFT JOIN int_esg.tenant_periods tp
    ON tp.period_id = p.id AND tp.tenant_id = int_esg.current_tenant();

-- Periode anlegen — immer ein Kalenderjahr, 1.1.–31.12.: gibt es das Jahr im Katalog schon
-- (anderer VC), wird derselbe Datensatz übernommen — nur Bezeichnung und Sperre
-- sind eigene. Admins eines Mandanten.
CREATE OR REPLACE FUNCTION int_esg.add_tenant_period(p_label text, p_starts_on date)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_t     uuid := int_esg.current_tenant();
  v_label text := btrim(COALESCE(p_label, ''));
  v_end   date := (p_starts_on + interval '1 year' - interval '1 day')::date;
  v_id    uuid;
BEGIN
  IF v_t IS NULL OR NOT int_esg.is_admin() THEN
    RAISE EXCEPTION 'Only admins of a manager can create periods' USING ERRCODE = '42501';
  END IF;
  IF v_label = '' OR p_starts_on IS NULL THEN
    RAISE EXCEPTION 'Label and first day are required' USING ERRCODE = '22023';
  END IF;
  IF extract(month FROM p_starts_on) <> 1 OR extract(day FROM p_starts_on) <> 1 THEN
    RAISE EXCEPTION 'Periods are calendar years and start on 1 January' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO v_id FROM int_esg.reporting_periods
   WHERE period_type = 'year' AND starts_on = p_starts_on AND ends_on = v_end;
  IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM int_esg.tenant_periods WHERE tenant_id = v_t AND period_id = v_id) THEN
    RAISE EXCEPTION 'This fiscal year already exists' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM int_esg.tenant_periods WHERE tenant_id = v_t AND label = v_label) THEN
    RAISE EXCEPTION 'A period with this label already exists' USING ERRCODE = '23505';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO int_esg.reporting_periods (label, period_type, starts_on, ends_on)
    VALUES (v_label, 'year', p_starts_on, v_end)
    RETURNING id INTO v_id;
  END IF;
  INSERT INTO int_esg.tenant_periods (tenant_id, period_id, label) VALUES (v_t, v_id, v_label);
  RETURN v_id;
END $$;


-- ─── Wer darf Definitionen schreiben? ────────────────
-- Plattformweite Definitionen (owner_org_unit_id IS NULL: Invest Europe, SFDR
-- PAI, weitere Standards) nur der Betreiber — sonst änderte der Analyst eines
-- VCs die Fragen aller VCs. Eigene Definitionen nur der eigene Mandant
-- (Besitzer = eigener Manager oder eigener Fonds).
CREATE OR REPLACE FUNCTION int_esg.definition_writable(p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_owner IS NULL THEN int_esg.is_operator()
    ELSE EXISTS (
      SELECT 1 FROM int_esg.org_units o
       WHERE o.id = p_owner AND o.kind IN ('manager', 'fund')
         AND o.id IN (SELECT int_esg.tenant_units())
    )
  END;
$$;

CREATE OR REPLACE FUNCTION int_esg.framework_writable(p_framework_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT int_esg.definition_writable(f.owner_org_unit_id) FROM int_esg.frameworks f WHERE f.id = p_framework_id),
    false
  );
$$;

-- ─── Definition tables: metrics, frameworks, datapoints, mapping ─────────
-- Readable by everyone with app access — an external contributor must be able
-- to read the definition and unit of the metric they are asked to fill in.
-- Ausnahme: fondseigene Definitionen (owner_org_unit_id gesetzt) nur für den
-- Fonds und die Firmen, die er danach fragt — framework_visible() /
-- metric_visible().
-- Writable by analysts and above: defining a custom metric or a mapping
-- changes what every report emits, so it sits above the contributor tier.
-- Schreibrechte getrennt nach INSERT/UPDATE/DELETE: eine FOR-ALL-Policy gälte
-- auch für SELECT und höbe die Sichtbarkeitsregel oben wieder auf.
DO $$
DECLARE
  t text;
  vis text;
  own text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'metrics', 'frameworks', 'framework_datapoints', 'metric_datapoint_map'
  ]
  LOOP
    own := CASE t
      WHEN 'metrics'              THEN 'int_esg.definition_writable(owner_org_unit_id)'
      WHEN 'frameworks'           THEN 'int_esg.definition_writable(owner_org_unit_id)'
      WHEN 'framework_datapoints' THEN 'int_esg.framework_writable(framework_id)'
      WHEN 'metric_datapoint_map' THEN 'int_esg.framework_writable((SELECT d.framework_id FROM int_esg.framework_datapoints d WHERE d.id = datapoint_id))'
    END;
    vis := CASE t
      -- Die eigene Zeile über ihre Spalten prüfen, nicht per Lookup: bei
      -- INSERT … RETURNING sieht eine STABLE-Funktion die neue Zeile noch nicht.
      WHEN 'metrics'              THEN '(owner_org_unit_id IS NULL OR owner_org_unit_id IN (SELECT int_esg.visible_org_units()) OR int_esg.metric_asked(id))'
      WHEN 'frameworks'           THEN '(owner_org_unit_id IS NULL OR owner_org_unit_id IN (SELECT int_esg.visible_org_units()) OR int_esg.framework_asked(id))'
      WHEN 'framework_datapoints' THEN 'int_esg.framework_visible(framework_id)'
      WHEN 'metric_datapoint_map' THEN 'int_esg.framework_visible((SELECT d.framework_id FROM int_esg.framework_datapoints d WHERE d.id = datapoint_id))'
    END;
    EXECUTE format(
      'DROP POLICY IF EXISTS %1$s_select ON int_esg.%1$I;
       CREATE POLICY %1$s_select ON int_esg.%1$I
         FOR SELECT USING (int_esg.current_app_role() IS NOT NULL AND %2$s);
       DROP POLICY IF EXISTS %1$s_write ON int_esg.%1$I;
       DROP POLICY IF EXISTS %1$s_insert ON int_esg.%1$I;
       CREATE POLICY %1$s_insert ON int_esg.%1$I
         FOR INSERT WITH CHECK (int_esg.has_min_role(''admin'') AND %3$s);
       DROP POLICY IF EXISTS %1$s_update ON int_esg.%1$I;
       CREATE POLICY %1$s_update ON int_esg.%1$I
         FOR UPDATE USING (int_esg.has_min_role(''admin'') AND %2$s AND %3$s)
         WITH CHECK (int_esg.has_min_role(''admin'') AND %3$s);
       DROP POLICY IF EXISTS %1$s_delete ON int_esg.%1$I;
       CREATE POLICY %1$s_delete ON int_esg.%1$I
         FOR DELETE USING (int_esg.has_min_role(''admin'') AND %2$s AND %3$s);', t, vis, own);
  END LOOP;
END $$;


-- ─── metric_values ───────────────────────────────────────────────────────
-- Read: any visible org_unit. Write: external_contributor or above on that
-- unit — die Kontaktperson des Portfoliounternehmens ist genau der Fall, für
-- den die Erhebung existiert (vorher 'contributor', womit externe Datengeber
-- gar nicht speichern konnten).
-- Approval is narrower — flipping a value to 'approved' makes it eligible for
-- a published report, so it needs analyst. Expressed as a WITH CHECK on the
-- status rather than a separate policy, because a policy cannot see the
-- transition, only the resulting row.
-- Entwürfe der Firmen sieht das VC-Team nicht: was die Firma
-- zwischenspeichert, ist ihre Arbeitsfassung — sichtbar erst ab „eingereicht“.
-- Eigene Fonds-/GP-Antworten (Fund & GP survey) sieht das Team auch als Entwurf.
DROP POLICY IF EXISTS metric_values_select ON int_esg.metric_values;
CREATE POLICY metric_values_select ON int_esg.metric_values
  FOR SELECT USING (
    org_unit_id IN (SELECT int_esg.visible_org_units())
    AND metric_id IN (SELECT int_esg.visible_metric_ids())
    AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
    AND (status <> 'draft'
         OR int_esg.current_app_role() = 'external_contributor'
         OR org_unit_id IN (SELECT o.id FROM int_esg.org_units o WHERE o.kind IN ('fund', 'manager')))
  );

-- Company preview: dass die Firma an einer Frage arbeitet („In progress“), ohne den Entwurf zu zeigen.
CREATE OR REPLACE FUNCTION int_esg.draft_metric_ids(p_org_unit_id uuid, p_period_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT v.metric_id FROM int_esg.metric_values v
   WHERE v.org_unit_id = p_org_unit_id AND v.period_id = p_period_id AND v.status = 'draft'
     AND p_org_unit_id IN (SELECT int_esg.visible_org_units())
     AND v.metric_id IN (SELECT int_esg.visible_metric_ids());
$$;

DROP POLICY IF EXISTS metric_values_insert ON int_esg.metric_values;
CREATE POLICY metric_values_insert ON int_esg.metric_values
  FOR INSERT WITH CHECK (
    org_unit_id IN (SELECT int_esg.value_writable_units())
    AND metric_id IN (SELECT int_esg.visible_metric_ids())
    AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
    AND (
      status <> 'approved'
      OR org_unit_id IN (SELECT int_esg.units_with_min_role('admin'))
    )
  );

DROP POLICY IF EXISTS metric_values_update ON int_esg.metric_values;
CREATE POLICY metric_values_update ON int_esg.metric_values
  FOR UPDATE USING (
    org_unit_id IN (SELECT int_esg.value_writable_units())
    AND metric_id IN (SELECT int_esg.visible_metric_ids())
    AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
  )
  WITH CHECK (
    org_unit_id IN (SELECT int_esg.value_writable_units())
    AND metric_id IN (SELECT int_esg.visible_metric_ids())
    AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
    AND (
      status <> 'approved'
      OR org_unit_id IN (SELECT int_esg.units_with_min_role('admin'))
    )
  );

-- Deleting a value is an analyst act; the history row survives it.
DROP POLICY IF EXISTS metric_values_delete ON int_esg.metric_values;
-- Prüfer dürfen alles löschen; Datengeber (auch Portfoliounternehmen) nur
-- eigene Entwürfe bzw. zurückgegebene Antworten — damit „Feld leeren" oder
-- „N/A abwählen" eine Antwort wirklich entfernt.
CREATE POLICY metric_values_delete ON int_esg.metric_values
  FOR DELETE USING (
    -- Admins löschen nur eigene Fonds-/GP-Antworten (H1); Firmenwerte nicht.
    (org_unit_id IN (SELECT int_esg.units_with_min_role('admin'))
     AND org_unit_id IN (SELECT int_esg.value_writable_units()))
    OR (
      status IN ('draft', 'rejected')
      AND org_unit_id IN (SELECT int_esg.value_writable_units())
      AND metric_id IN (SELECT int_esg.visible_metric_ids())
      AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
    )
  );


-- ─── value_history — append-only ─────────────────────────────────────────
-- No INSERT policy either: rows are written by the SECURITY DEFINER trigger
-- int_esg.log_value_change(), which is not subject to RLS. Granting INSERT
-- here would let a client forge history entries.
DROP POLICY IF EXISTS value_history_select ON int_esg.value_history;
CREATE POLICY value_history_select ON int_esg.value_history
  FOR SELECT USING (
    org_unit_id IN (SELECT int_esg.visible_org_units())
    AND metric_id IN (SELECT int_esg.visible_metric_ids())
    AND (org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
         OR int_esg.editor_may_access(org_unit_id, metric_id, period_id))
    -- Wie metric_values: Entwurfsstände der Firmen nicht fürs VC-Team (2026-10-09).
    AND (COALESCE(new_value, old_value) ->> 'status' IS DISTINCT FROM 'draft'
         OR int_esg.current_app_role() = 'external_contributor'
         OR org_unit_id IN (SELECT o.id FROM int_esg.org_units o WHERE o.kind IN ('fund', 'manager')))
  );


-- ─── value_versions / value_reviews ──────────────────────────────────────
-- Versionen folgen dem Wert (RLS von metric_values gilt in der Unterabfrage);
-- geschrieben nur über submit_values(). Prüfungen: der eigene Mandant seine,
-- die Firma alle ihrer Investoren; geschrieben nur über review_version().
DROP POLICY IF EXISTS value_versions_select ON int_esg.value_versions;
CREATE POLICY value_versions_select ON int_esg.value_versions
  FOR SELECT USING (EXISTS (SELECT 1 FROM int_esg.metric_values v WHERE v.id = value_versions.value_id));

DROP POLICY IF EXISTS value_reviews_select ON int_esg.value_reviews;
CREATE POLICY value_reviews_select ON int_esg.value_reviews
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM int_esg.value_versions vv WHERE vv.id = value_reviews.version_id)
    AND (
      int_esg.current_app_role() = 'external_contributor'
      OR (int_esg.current_tenant() IS NOT NULL AND tenant_id = int_esg.current_tenant())
    )
  );


-- tenant_values: nur der eigene Mandant — lesen das VC-Team, schreiben Admins,
-- und nur für Einheiten des eigenen Mandanten (eigene Fonds und deren Firmen).
DROP POLICY IF EXISTS tenant_values_select ON int_esg.tenant_values;
CREATE POLICY tenant_values_select ON int_esg.tenant_values
  FOR SELECT USING (int_esg.is_team() AND tenant_id = int_esg.current_tenant());
DROP POLICY IF EXISTS tenant_values_write ON int_esg.tenant_values;
CREATE POLICY tenant_values_write ON int_esg.tenant_values
  FOR ALL USING (int_esg.is_admin() AND tenant_id = int_esg.current_tenant())
  WITH CHECK (
    int_esg.is_admin() AND tenant_id = int_esg.current_tenant()
    AND org_unit_id IN (SELECT int_esg.tenant_units())
  );


-- ─── evidence ────────────────────────────────────────────────────────────
-- Scoped through the parent value. Upload needs contributor (that is the point
-- of the contributor tier); deletion needs analyst, because removing the
-- evidence behind an approved value is a reporting-integrity act.
DROP POLICY IF EXISTS evidence_select ON int_esg.evidence;
CREATE POLICY evidence_select ON int_esg.evidence
  -- Folgt dem Wert: die RLS von metric_values gilt in der Unterabfrage (fondseigene
  -- KPIs, Entwürfe, Editor-Sperre) — vorher reichte die sichtbare Einheit (M2, 2026-10-10).
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM int_esg.metric_values v WHERE v.id = evidence.value_id)
  );

DROP POLICY IF EXISTS evidence_insert ON int_esg.evidence;
CREATE POLICY evidence_insert ON int_esg.evidence
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM int_esg.metric_values v
       WHERE v.id = evidence.value_id
         AND v.org_unit_id IN (SELECT int_esg.value_writable_units())
    )
  );

DROP POLICY IF EXISTS evidence_delete ON int_esg.evidence;
CREATE POLICY evidence_delete ON int_esg.evidence
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM int_esg.metric_values v
       WHERE v.id = evidence.value_id
         AND v.org_unit_id IN (SELECT int_esg.value_writable_units())
         AND (v.status IN ('draft', 'rejected')
              OR v.org_unit_id IN (SELECT int_esg.units_with_min_role('admin')))
    )
  );


-- ─── data_requests ───────────────────────────────────────────────────────
-- Visible if the campaign's scope unit is visible. Creating a campaign is an
-- analyst act — it puts deadlines on other people, including external parties.
DROP POLICY IF EXISTS data_requests_select ON int_esg.data_requests;
CREATE POLICY data_requests_select ON int_esg.data_requests
  FOR SELECT USING (scope_org_unit_id IN (SELECT int_esg.visible_org_units()));

DROP POLICY IF EXISTS data_requests_write ON int_esg.data_requests;
CREATE POLICY data_requests_write ON int_esg.data_requests
  FOR ALL USING (
    int_esg.role_rank(int_esg.effective_role(scope_org_unit_id))
      >= int_esg.role_rank('admin')
  )
  WITH CHECK (
    int_esg.role_rank(int_esg.effective_role(scope_org_unit_id))
      >= int_esg.role_rank('admin')
  );


-- ─── request_items ───────────────────────────────────────────────────────
-- The assignee always sees their own items — including an external
-- contributor, whose visible_org_units() is just their own company subtree.
-- Contributors may update the item they are assigned (submit an answer);
-- reassigning or reviewing needs analyst.
DROP POLICY IF EXISTS request_items_select ON int_esg.request_items;
CREATE POLICY request_items_select ON int_esg.request_items
  FOR SELECT USING (
    assignee_id = auth.uid()
    OR (
      org_unit_id IN (SELECT int_esg.visible_org_units())
      AND request_id IN (SELECT int_esg.visible_request_ids())
      AND (
        org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
        OR int_esg.item_assigned_to_me(org_unit_id, assignee_id, assignee_department)
      )
    )
  );

DROP POLICY IF EXISTS request_items_update ON int_esg.request_items;
-- Wer Werte der Einheit schreiben darf (ab external_contributor, wie bei
-- metric_values), darf auch den Status der Position nachziehen — sonst wird
-- der Wert gespeichert, die Position bleibt aber „offen“, sobald sie
-- niemandem zugewiesen ist. Was nur Prüfer dürfen (freigeben, ablehnen,
-- zuweisen), erzwingt der Trigger guard_request_item_update darunter.
CREATE POLICY request_items_update ON int_esg.request_items
  FOR UPDATE USING (
    assignee_id = auth.uid()
    OR (
      org_unit_id IN (SELECT int_esg.units_with_min_role('external_contributor'))
      AND request_id IN (SELECT int_esg.visible_request_ids())
      AND (
        org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
        OR int_esg.item_assigned_to_me(org_unit_id, assignee_id, assignee_department)
      )
    )
  )
  WITH CHECK (
    assignee_id = auth.uid()
    OR (
      org_unit_id IN (SELECT int_esg.units_with_min_role('external_contributor'))
      AND request_id IN (SELECT int_esg.visible_request_ids())
      AND (
        org_unit_id NOT IN (SELECT int_esg.restricted_editor_units())
        OR int_esg.item_assigned_to_me(org_unit_id, assignee_id, assignee_department)
      )
    )
  );

CREATE OR REPLACE FUNCTION int_esg.guard_request_item_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Ohne Benutzer (psql, Service-Rolle, Migration) gilt keine Einschränkung.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF int_esg.role_rank(int_esg.effective_role(NEW.org_unit_id)) >= int_esg.role_rank('admin') THEN
    RETURN NEW;
  END IF;
  -- Datengeber: nur Status entwurf/eingereicht und die Verknüpfung zum Wert.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft', 'submitted') THEN
    RAISE EXCEPTION 'Freigeben und Ablehnen ist Prüfern vorbehalten' USING ERRCODE = '42501';
  END IF;
  -- Keine Sperre nach Freigabe mehr (Schritt 2): die Freigabe hängt an der
  -- Version; eine Korrektur öffnet die Position wieder und erzeugt beim
  -- Einreichen eine neue Version, die alle Mandanten erneut prüfen.
  IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
     OR NEW.assignee_department IS DISTINCT FROM OLD.assignee_department
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.org_unit_id IS DISTINCT FROM OLD.org_unit_id
     OR NEW.metric_id IS DISTINCT FROM OLD.metric_id
     OR NEW.due_on IS DISTINCT FROM OLD.due_on
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
    RAISE EXCEPTION 'Diese Felder ändert nur das Kampagnen-Team' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_request_items_guard ON int_esg.request_items;
CREATE TRIGGER trg_request_items_guard
  BEFORE UPDATE ON int_esg.request_items
  FOR EACH ROW EXECUTE FUNCTION int_esg.guard_request_item_update();

-- Reparatur für Antworten, die vor dieser Änderung gespeichert wurden: Wert
-- vorhanden und eingereicht, Position aber noch „offen“. Idempotent.
UPDATE int_esg.request_items i
   SET status = v.status, value_id = v.id, submitted_at = COALESCE(i.submitted_at, v.updated_at)
  FROM int_esg.data_requests r, int_esg.metric_values v
 WHERE r.id = i.request_id
   AND v.org_unit_id = i.org_unit_id
   AND v.metric_id = i.metric_id
   AND v.period_id = r.period_id
   AND i.status = 'draft'
   AND v.status IN ('submitted', 'in_review', 'approved');

DROP POLICY IF EXISTS request_items_write ON int_esg.request_items;
CREATE POLICY request_items_write ON int_esg.request_items
  FOR ALL USING (
    org_unit_id IN (SELECT int_esg.units_with_min_role('admin'))
    AND request_id IN (SELECT int_esg.visible_request_ids())
  )
  WITH CHECK (
    org_unit_id IN (SELECT int_esg.units_with_min_role('admin'))
    AND request_id IN (SELECT int_esg.visible_request_ids())
  );


-- ─── comments ────────────────────────────────────────────────────────────
-- Follows the item. Anyone who can see the item can read the thread and post;
-- editing is limited to your own comment.
DROP POLICY IF EXISTS comments_select ON int_esg.comments;
-- Folgt der Position: die RLS von request_items gilt in der Unterabfrage,
-- damit auch die Mandanten-Logik (Mandanten-Umbau 2026-10-08).
CREATE POLICY comments_select ON int_esg.comments
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM int_esg.request_items i WHERE i.id = comments.request_item_id)
  );

DROP POLICY IF EXISTS comments_insert ON int_esg.comments;
CREATE POLICY comments_insert ON int_esg.comments
  FOR INSERT WITH CHECK (
    author_id = auth.uid()
    AND EXISTS (SELECT 1 FROM int_esg.request_items i WHERE i.id = comments.request_item_id)
  );

DROP POLICY IF EXISTS comments_update_own ON int_esg.comments;
CREATE POLICY comments_update_own ON int_esg.comments
  FOR UPDATE USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());


-- ─── reports ─────────────────────────────────────────────────────────────
-- Read within the visible subtree. Building and publishing is analyst-and-above
-- — an auditor (rank 12) can read reports and evidence but changes nothing,
-- which is exactly the access an external assurance provider should get.
DROP POLICY IF EXISTS reports_select ON int_esg.reports;
-- Altbestand ohne Mandant dem Mandanten des Erstellers bzw. der Einheit zuordnen;
-- danach sieht jeder nur Berichte seines Mandanten (L4, 2026-10-10).
UPDATE int_esg.reports r
   SET tenant_id = COALESCE(
         (SELECT u.tenant_id FROM int_esg.users u WHERE u.id = r.created_by),
         (SELECT int_esg.tenant_of(CASE o.kind WHEN 'manager' THEN o.id WHEN 'fund' THEN o.manager_id END)
            FROM int_esg.org_units o WHERE o.id = r.org_unit_id))
 WHERE r.tenant_id IS NULL;
CREATE POLICY reports_select ON int_esg.reports
  FOR SELECT USING (
    org_unit_id IN (SELECT int_esg.visible_org_units())
    AND tenant_id = int_esg.current_tenant()
  );

DROP POLICY IF EXISTS reports_write ON int_esg.reports;
CREATE POLICY reports_write ON int_esg.reports
  FOR ALL USING (
    int_esg.role_rank(int_esg.effective_role(org_unit_id))
      >= int_esg.role_rank('admin')
    AND tenant_id = int_esg.current_tenant()
  )
  WITH CHECK (
    int_esg.role_rank(int_esg.effective_role(org_unit_id))
      >= int_esg.role_rank('admin')
    AND tenant_id = int_esg.current_tenant()
  );


-- ─── report_narratives / report_snapshots ────────────────────────────────
-- Both scoped through the parent report. Snapshots get SELECT and INSERT only:
-- a frozen snapshot that can be updated is not a snapshot.
DROP POLICY IF EXISTS report_narratives_select ON int_esg.report_narratives;
CREATE POLICY report_narratives_select ON int_esg.report_narratives
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM int_esg.reports r
       WHERE r.id = report_narratives.report_id
    )
  );

DROP POLICY IF EXISTS report_narratives_write ON int_esg.report_narratives;
CREATE POLICY report_narratives_write ON int_esg.report_narratives
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM int_esg.reports r
       WHERE r.id = report_narratives.report_id
         AND int_esg.role_rank(int_esg.effective_role(r.org_unit_id))
               >= int_esg.role_rank('admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM int_esg.reports r
       WHERE r.id = report_narratives.report_id
         AND int_esg.role_rank(int_esg.effective_role(r.org_unit_id))
               >= int_esg.role_rank('admin')
    )
  );

DROP POLICY IF EXISTS report_snapshots_select ON int_esg.report_snapshots;
CREATE POLICY report_snapshots_select ON int_esg.report_snapshots
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM int_esg.reports r
       WHERE r.id = report_snapshots.report_id
    )
  );

DROP POLICY IF EXISTS report_snapshots_insert ON int_esg.report_snapshots;
CREATE POLICY report_snapshots_insert ON int_esg.report_snapshots
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM int_esg.reports r
       WHERE r.id = report_snapshots.report_id
         AND int_esg.role_rank(int_esg.effective_role(r.org_unit_id))
               >= int_esg.role_rank('admin')
    )
  );


-- ─── audit_log — append-only ─────────────────────────────────────────────
-- Reading the compliance log is an admin/auditor concern, not a contributor
-- one: it spans org units and reveals who did what across the whole tenant.
-- Rows with no org_unit are global events and stay admin-only.
DROP POLICY IF EXISTS audit_log_select ON int_esg.audit_log;
-- Je Mandant: eigene Einheiten oder eigene Leute als Akteur. Betreiber:
-- Einträge ohne Einheit (Perioden, Nutzer) und zu Managern.
-- 2026-10-09: Admins und Auditoren des Mandanten sehen, was ihre eigenen Leute
-- getan haben, plus das Einreichen durch ihre Portfoliofirmen. Vorher reichte
-- „Einheit im eigenen Mandanten“ — bei einer Firma, die zwei VCs halten, sah
-- damit jeder VC auch die Freigaben des anderen (DORA).
CREATE POLICY audit_log_select ON int_esg.audit_log
  FOR SELECT USING (
    (
      (int_esg.is_admin() OR (int_esg.is_team() AND int_esg.current_app_role() = 'auditor'))
      AND (
        actor_id IN (SELECT u.id FROM int_esg.users u WHERE u.tenant_id = int_esg.current_tenant())
        OR (action IN ('values.submitted') AND org_unit_id IN (SELECT int_esg.tenant_units()))
      )
    )
    -- Betreiber: nur, was Betreiber selbst getan haben (Investoren anlegen, Admins
    -- einladen, Rahmenwerke, Betreiber-Team) — nichts aus den Mandanten (2026-10-09).
    OR (
      int_esg.is_operator()
      AND actor_id IN (SELECT u.id FROM int_esg.users u WHERE u.app_role = 'owner' AND u.tenant_id IS NULL)
    )
  );

-- Written by server-side routes under the service role, which bypasses RLS —
-- hence no INSERT policy. If in-database triggers start writing here, add a
-- SECURITY DEFINER writer rather than an INSERT policy for the anon role.

-- ─── email_outbox — E-Mail-Benachrichtigungen (TODO 16, 2026-10-09) ─────
-- Jede Mail der App landet hier (Erhebung gestartet, Erinnerung, eingereicht,
-- zurückgegeben, Einladung) und geht von hier an den Mail-Anbieter (Resend,
-- sobald RESEND_API_KEY gesetzt ist). Ohne Anbieter bleibt sie „queued“ – sichtbar
-- im Email log. Geschrieben nur serverseitig mit der Service-Rolle (kein INSERT-
-- Policy). Lesen: Admins des Mandanten, dem die Mail zugeordnet ist (visible_to),
-- der Betreiber nur Plattform-Mails (platform) – kein VC sieht Mails eines anderen.
-- dedupe_key + to_email: dieselbe Mail geht nur einmal (z. B. eine Erinnerung je
-- Firma und Tag, Start-Mail je Firma und Periode).
CREATE TABLE IF NOT EXISTS int_esg.email_outbox (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('survey_launched', 'reminder', 'submitted', 'returned', 'invite')),
  visible_to    uuid REFERENCES int_esg.org_units(id) ON DELETE CASCADE,
  platform      boolean NOT NULL DEFAULT false,
  org_unit_id   uuid REFERENCES int_esg.org_units(id) ON DELETE SET NULL,
  period_id     uuid REFERENCES int_esg.reporting_periods(id) ON DELETE SET NULL,
  request_id    uuid REFERENCES int_esg.data_requests(id) ON DELETE SET NULL,
  to_email      text NOT NULL,
  to_name       text,
  subject       text NOT NULL,
  body_text     text NOT NULL,
  action_url    text,
  action_label  text,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts      int NOT NULL DEFAULT 0,
  last_error    text,
  dedupe_key    text,
  created_by    uuid REFERENCES int_esg.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  UNIQUE (dedupe_key, to_email)
);
CREATE INDEX IF NOT EXISTS email_outbox_queue_idx ON int_esg.email_outbox (created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS email_outbox_visible_idx ON int_esg.email_outbox (visible_to, created_at DESC);
CREATE INDEX IF NOT EXISTS email_outbox_request_idx ON int_esg.email_outbox (request_id, created_at DESC);
ALTER TABLE int_esg.email_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_outbox_select ON int_esg.email_outbox;
CREATE POLICY email_outbox_select ON int_esg.email_outbox
  FOR SELECT USING (
    ((SELECT int_esg.is_admin()) AND visible_to = (SELECT int_esg.current_tenant()))
    OR ((SELECT int_esg.is_operator()) AND platform)
  );

-- ═══ 6. Rechte (GRANTs) ══════════════════════════════════════════════════
--
-- Ohne diesen Abschnitt ist das Schema unbenutzbar: auf einem frisch
-- angelegten Schema hat `authenticated` keinerlei Tabellenrechte, und
-- PostgREST bekommt „permission denied" zurück, bevor eine RLS-Policy
-- überhaupt ausgewertet wird. Der Fehler sieht dann aus wie ein RLS-Problem
-- und ist keins.
--
-- Arbeitsteilung: GRANTs entscheiden, wer eine Tabelle überhaupt anfassen
-- darf; RLS (Abschnitt 5) entscheidet, welche Zeilen. Beides ist nötig.
--
-- `anon` bekommt bewusst nur USAGE auf das Schema und keine Tabellenrechte —
-- es gibt in dieser App keine öffentlichen Daten. (Die Report-Microsite aus
-- SPEC §2.9 wäre die erste Ausnahme und braucht dann eine eigene, explizite
-- Freigabe.)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION
      'Rollen anon/authenticated/service_role fehlen. Diese Datei erwartet ein Supabase-Projekt, kein nacktes Postgres.';
  END IF;
END $$;

GRANT USAGE ON SCHEMA int_esg TO anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA int_esg TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA int_esg TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA int_esg TO authenticated, service_role;

-- Damit später hinzugefügte Tabellen nicht wieder rechtelos sind.
ALTER DEFAULT PRIVILEGES IN SCHEMA int_esg
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA int_esg
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA int_esg
  GRANT USAGE, SELECT ON SEQUENCES TO authenticated, service_role;

-- ─── 6b. Engere Rechte (Sicherheitsprüfung 2026-10-10) ───────────────────
-- Muss nach den Tabellen-GRANTs oben stehen, die bei jedem Lauf alles neu vergeben.

-- C1: Eigene Zeile in users nur im Namen änderbar. Vorher deckte die Policy nur
-- app_role ab — tenant_id ließ sich per PostgREST umschreiben (Mandantenwechsel).
-- Alle anderen Schreibwege laufen über ensure_user() oder die Service-Rolle.
REVOKE UPDATE ON int_esg.users FROM authenticated;
GRANT UPDATE (full_name) ON int_esg.users TO authenticated;

-- L2: Kommentare: Autor ändert nur den Text, nicht die Position (fremde Threads).
REVOKE UPDATE ON int_esg.comments FROM authenticated;
GRANT UPDATE (body) ON int_esg.comments TO authenticated;

-- M4: Stammdaten-Historie nur maskiert über org_unit_history_for() (kein
-- Ändernder/Mandant eines anderen VC).
REVOKE SELECT, INSERT, UPDATE, DELETE ON int_esg.org_unit_history FROM authenticated;

-- H3 (int_esg-Teil): Funktionen nicht für anon. PostgreSQL vergibt EXECUTE
-- standardmäßig an PUBLIC; die Policy-Helfer brauchen nur authenticated.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA int_esg FROM PUBLIC, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA int_esg TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA int_esg REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA int_esg GRANT EXECUTE ON FUNCTIONS TO authenticated, service_role;


-- ═══ 7. IAM — lokale Minimalfassung ══════════════════════════════════════
--
-- NUR gegen die eigene ESG-Datenbank ausführen (siehe Kopf der Datei).
--
-- WARUM: Die Login-Fläche fragt an drei Stellen `iam` ab —
-- /api/auth/magic-link (find_user_id_by_email + user_app_access),
-- /api/auth/check-access (user_app_access) und int_esg.ensure_user().
-- Ohne `iam` ist der Login tot: Magic-Link und Passwort antworten mit dem
-- generischen 403.
--
-- Nicht enthalten sind Audit-Trigger, Ablauf-Cron und Multi-Tenant-Scoping —
-- die braucht diese App nicht. Mandanten und Zugriff auf Firmen regelt die
-- org-unit-scoped RLS-Schicht in int_esg.

CREATE SCHEMA IF NOT EXISTS iam;

DO $$ BEGIN
  CREATE TYPE iam.access_status AS ENUM ('active', 'suspended', 'expired', 'revoked');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS iam.apps (
  app_key         text PRIMARY KEY,
  display_name    text NOT NULL,
  login_url       text,
  is_multi_tenant boolean NOT NULL DEFAULT false,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS iam.app_roles (
  app_key     text NOT NULL REFERENCES iam.apps(app_key) ON DELETE CASCADE,
  role_key    text NOT NULL,
  rank        integer NOT NULL,
  description text,
  PRIMARY KEY (app_key, role_key)
);

-- user_id ohne FK auf auth.users (weiche Kopplung).
CREATE TABLE IF NOT EXISTS iam.user_app_access (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL,
  app_key    text NOT NULL REFERENCES iam.apps(app_key) ON DELETE CASCADE,
  role_key   text NOT NULL,
  scope_id   uuid,
  status     iam.access_status NOT NULL DEFAULT 'active',
  granted_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  notes      text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, app_key, role_key),
  FOREIGN KEY (app_key, role_key) REFERENCES iam.app_roles(app_key, role_key) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS user_app_access_user_idx
  ON iam.user_app_access (user_id, app_key, status);

-- SECURITY-DEFINER-Brücke nach auth.users: /api/auth/magic-link braucht die
-- user_id zu einer E-Mail, ohne dass der Client auth.users lesen darf.
-- Nur anlegen, wenn es sie nicht schon gibt.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'iam' AND p.proname = 'find_user_id_by_email'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION iam.find_user_id_by_email(p_email text)
      RETURNS uuid
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = ''
      AS $body$
        SELECT u.id FROM auth.users u
         WHERE lower(u.email) = lower(p_email)
         LIMIT 1;
      $body$;
    $fn$;
  END IF;
END $$;

ALTER TABLE iam.user_app_access ENABLE ROW LEVEL SECURITY;

-- Eigene Grants darf jeder sehen, fremde niemand. Geschrieben wird
-- ausschließlich mit dem Service-Role-Key (umgeht RLS) — es gibt bewusst
-- keine INSERT/UPDATE-Policy für `authenticated`: wer sich selbst Zugriff
-- eintragen kann, hat keinen.
DROP POLICY IF EXISTS user_app_access_select_own ON iam.user_app_access;
CREATE POLICY user_app_access_select_own ON iam.user_app_access
  FOR SELECT USING (user_id = auth.uid());

GRANT USAGE ON SCHEMA iam TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA iam TO service_role;
GRANT SELECT ON iam.apps, iam.app_roles TO authenticated;
GRANT SELECT ON iam.user_app_access TO authenticated;
-- Nur die Service-Rolle (Magic Link, Einladungen): für anon/authenticated wäre es
-- eine E-Mail-Enumeration samt User-ID (Sicherheitsprüfung 2026-10-10, H3).
REVOKE EXECUTE ON FUNCTION iam.find_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION iam.find_user_id_by_email(text) TO service_role;

-- ─── App-Katalog ─────────────────────────────────────────────────────────
INSERT INTO iam.apps (app_key, display_name, login_url, is_multi_tenant) VALUES
  ('esg', 'ESG Desk', NULL, false)
ON CONFLICT (app_key) DO UPDATE
  SET display_name    = EXCLUDED.display_name,
      login_url       = EXCLUDED.login_url,
      is_multi_tenant = EXCLUDED.is_multi_tenant,
      is_active       = true,
      updated_at      = now();

-- Ranks spiegeln int_esg.role_rank() aus Abschnitt 4 — die beiden werden in
-- RLS gegeneinander verglichen, also gemeinsam ändern.
--
-- auditor liegt auf 12 statt auf viewers 10, damit ein Prüfer von einem
-- gewöhnlichen Lesezugriff unterscheidbar ist: die SELECT-Policy auf
-- audit_log fragt die Rolle explizit ab.
INSERT INTO iam.app_roles (app_key, role_key, rank, description) VALUES
  ('esg', 'owner',                60, 'ESG owner — full admin including framework versions and period locks'),
  ('esg', 'admin',                50, 'Admin — org tree, user grants, metric library, all writes'),
  ('esg', 'contributor',          20, 'Internal data owner — fills assigned datapoints for own org units'),
  ('esg', 'external_contributor', 15, 'Portfolio company / supplier — fills own entity''s datapoints only'),
  ('esg', 'auditor',              12, 'External assurance — read-only across values, evidence and audit log')
ON CONFLICT (app_key, role_key) DO UPDATE
  SET rank        = EXCLUDED.rank,
      description = EXCLUDED.description;

-- analyst und viewer werden nicht mehr vergeben (Rollen 2026-10-09); ein Grant
-- „analyst" öffnete sonst Schreibrechte (L3, 2026-10-10). Aus dem Katalog nehmen,
-- solange niemand sie hat. Die Enum-Werte bleiben (Postgres kann sie nicht löschen).
DELETE FROM iam.app_roles r
 WHERE r.app_key = 'esg' AND r.role_key IN ('analyst', 'viewer')
   AND NOT EXISTS (SELECT 1 FROM iam.user_app_access a WHERE a.app_key = r.app_key AND a.role_key = r.role_key);


-- ═══ 8. Der erste Zugang ════════════════════════════════════════════════
--
-- Zugriff vergibt ein Admin — den ersten owner-Zugang legt `npm run setup`
-- (scripts/self-host-setup.mjs) an: Konto erzeugen, dann die Zeile unten
-- einfügen. Diese Datei vergibt bewusst selbst nichts; ein automatischer
-- "erster Account wird owner" wäre ein Privilegienrisiko, sobald vorher jemand
-- anderes ein Konto in der Datenbank hat.
--
-- Von Hand (E-Mail und Rolle anpassen):
--
--   INSERT INTO iam.user_app_access (user_id, app_key, role_key)
--   SELECT u.id, 'esg', 'owner' FROM auth.users u
--    WHERE lower(u.email) = lower('name@example.com')
--   ON CONFLICT (user_id, app_key, role_key) DO NOTHING;
--
-- Rolle ändern: die Zeile in iam.user_app_access anpassen und die Person neu
-- anmelden lassen — int_esg.ensure_user() zieht sie beim nächsten Aufruf nach.


-- ═════════════════════════════════════════════════════════════════════════
-- Ende. Nach dem Ausführen prüfen:
--
--   SELECT count(*) FROM information_schema.tables WHERE table_schema='int_esg';
--     -- erwartet: 18
--   SELECT count(*) FROM pg_policies WHERE schemaname='int_esg';
--     -- erwartet: 50
--   SELECT count(*) FROM information_schema.routines WHERE routine_schema='int_esg';
--     -- erwartet: 23
--   SELECT u.email, a.role_key FROM iam.user_app_access a
--     JOIN auth.users u ON u.id = a.user_id WHERE a.app_key='esg';
--     -- erwartet: mindestens eine Zeile, sonst greift Abschnitt 8 noch nicht
--
-- Danach in Supabase unter Settings → API → Exposed schemas BEIDE eintragen:
--
--     int_esg, iam
--
-- Ohne das antwortet PostgREST mit PGRST106, obwohl alle Tabellen existieren.
-- =====================================================================

-- PostgREST soll neue Spalten/Funktionen sofort sehen.
NOTIFY pgrst, 'reload schema';

-- ─── Storage: Belege (2026-10-14) ────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('esg-evidence', 'esg-evidence', false, 15728640)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

DROP POLICY IF EXISTS esg_evidence_select ON storage.objects;
-- Lesen: wer den Beleg über int_esg.evidence sieht — oder wer die Antwort schreiben darf
-- (Storage prüft vor dem Löschen das Lesen; ohne diesen Zweig blieb die Datei liegen).
CREATE POLICY esg_evidence_select ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'esg-evidence'
  AND (
    EXISTS (SELECT 1 FROM int_esg.evidence e WHERE e.storage_path = storage.objects.name)
    OR EXISTS (
      SELECT 1 FROM int_esg.metric_values v
       WHERE v.id::text = split_part(storage.objects.name, '/', 2)
         AND v.org_unit_id::text = split_part(storage.objects.name, '/', 1)
         AND v.org_unit_id IN (SELECT int_esg.value_writable_units())
    )
  )
);

DROP POLICY IF EXISTS esg_evidence_insert ON storage.objects;
CREATE POLICY esg_evidence_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'esg-evidence'
  AND EXISTS (
    SELECT 1 FROM int_esg.metric_values v
     WHERE v.id::text = split_part(storage.objects.name, '/', 2)
       AND v.org_unit_id::text = split_part(storage.objects.name, '/', 1)
       AND v.org_unit_id IN (SELECT int_esg.value_writable_units())
  )
);

DROP POLICY IF EXISTS esg_evidence_delete ON storage.objects;
CREATE POLICY esg_evidence_delete ON storage.objects FOR DELETE TO authenticated USING (
  bucket_id = 'esg-evidence'
  AND EXISTS (
    SELECT 1 FROM int_esg.metric_values v
     WHERE v.id::text = split_part(storage.objects.name, '/', 2)
       AND v.org_unit_id::text = split_part(storage.objects.name, '/', 1)
       AND v.org_unit_id IN (SELECT int_esg.value_writable_units())
       AND (v.status IN ('draft', 'rejected') OR v.org_unit_id IN (SELECT int_esg.units_with_min_role('admin')))
  )
);
