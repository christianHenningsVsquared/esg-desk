// TypeScript-Spiegel von db/schema.sql. Von Hand gepflegt.
//
// Es gibt (noch) keine generierten Typen: das Schema ist nicht angewendet, also
// kann `supabase gen types` nichts lesen. Heißt: **diese Datei und
// db/schema.sql gemeinsam ändern.** Läuft sie auseinander, kompiliert die App
// gegen ein Schema, das es nicht gibt — und der Fehler fällt erst zur Laufzeit
// auf, weil PostgREST unbekannte Spalten schlicht ignoriert.
//
// Sobald das Schema steht, ist der Ersatz:
//   supabase gen types typescript --schema int_esg > lib/db/generated.ts
// und diese Datei wird zum Re-Export davon.

// ─── Enums (Abschnitt 2) ─────────────────────────────────────────────────

export const APP_ROLES = [
  "owner",
  "admin",
  "analyst",
  "contributor",
  "external_contributor",
  "auditor",
  "viewer",
] as const;
export type AppRole = (typeof APP_ROLES)[number];

/** Muss int_esg.role_rank() spiegeln — die beiden werden in RLS verglichen. */
export const ROLE_RANK: Record<AppRole, number> = {
  owner: 60,
  admin: 50,
  analyst: 35,
  contributor: 20,
  external_contributor: 15,
  auditor: 12,
  viewer: 10,
};

export const ORG_UNIT_KINDS = ["manager", "fund", "company", "business_unit", "site"] as const;
export type OrgUnitKind = (typeof ORG_UNIT_KINDS)[number];

/** Größenklasse eines Portfoliounternehmens — bestimmt den Berichtsumfang. */
export const PC_TIERS = ["minimum", "intermediate", "full"] as const;
export type PcTier = (typeof PC_TIERS)[number];

/**
 * Schwellen aus dem Invest-Europe-Template (FTE), Fassung 2026: Minimum seither
 * unter 25 statt unter 15 FTE (lib/templates/invest-europe.ts → tierRange je Fassung).
 */
export const PC_TIER_LABELS: Record<PcTier, string> = {
  minimum: "Minimum (< 25 FTE)",
  intermediate: "Intermediate (25–250 FTE)",
  full: "Full (> 250 FTE)",
};

/** Badge-Farbe je Größenklasse — überall gleich. Seit 2026-11-04 (the team): Minimum grau, Intermediate gelb, Full hellrot. */
export const PC_TIER_TONES: Record<PcTier, "muted" | "amber" | "red"> = {
  minimum: "muted",
  intermediate: "amber",
  full: "red",
};

export const VALUE_TYPES = ["number", "text", "boolean", "date", "choice", "file"] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const AGGREGATION_METHODS = [
  "sum",
  "avg",
  "weighted_avg",
  "max",
  "min",
  "latest",
  "none",
] as const;
export type AggregationMethod = (typeof AGGREGATION_METHODS)[number];

export const ESG_CATEGORIES = ["environment", "social", "governance", "general"] as const;
export type EsgCategory = (typeof ESG_CATEGORIES)[number];

export const PERIOD_TYPES = ["year", "half_year", "quarter", "month"] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];

export const VALUE_STATUSES = ["draft", "submitted", "in_review", "approved", "rejected"] as const;
export type ValueStatus = (typeof VALUE_STATUSES)[number];

export const REQUEST_STATUSES = ["draft", "open", "closed", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REPORT_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "published",
  "superseded",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const VALUE_SOURCES = [
  "manual",
  "questionnaire",
  "import",
  "calculated",
  "estimated",
  "carried_forward",
  "api",
] as const;
export type ValueSource = (typeof VALUE_SOURCES)[number];

// ─── Zulässige Verschachtelung im Org-Baum ───────────────────────────────
// Spiegelt int_esg.check_org_unit_nesting(). Hier gehalten, damit das Formular
// nur legale Kombinationen anbietet statt den Trigger auflaufen zu lassen —
// die DB bleibt trotzdem die Instanz, die es erzwingt.
export const ALLOWED_PARENT_KINDS: Record<OrgUnitKind, readonly OrgUnitKind[]> = {
  manager: [], // immer Wurzel; verwaltet Fonds über org_units.manager_id
  fund: [], // immer Wurzel
  // Wurzel oder Tochter eines anderen Unternehmens. **Nicht** unter einem
  // Fonds: diese Beziehung ist seit fund_holdings keine Baumkante mehr, und
  // zwei Wege für dieselbe Sache hieße, die Frage offen zu lassen, welcher gilt.
  company: ["company"],
  business_unit: ["company", "business_unit"],
  site: ["company", "business_unit"],
};

/** Anzeigenamen der Einheitsarten — eine Stelle für alle Seiten. */
export const ORG_UNIT_KIND_LABELS: Record<OrgUnitKind, string> = {
  manager: "Manager (GP)",
  fund: "Fonds",
  company: "Unternehmen",
  business_unit: "Geschäftseinheit",
  site: "Standort",
};

export function canNest(child: OrgUnitKind, parent: OrgUnitKind): boolean {
  return ALLOWED_PARENT_KINDS[child].includes(parent);
}

// ─── Tabellenzeilen (Abschnitt 3) ────────────────────────────────────────

export type UserRow = {
  id: string;
  email: string;
  full_name: string | null;
  app_role: AppRole;
  is_active: boolean;
  /** Mandant (Manager-Einheit); null bei Portfoliokontakten und Betreiber. */
  tenant_id: string | null;
  last_seen_at: string | null;
  created_at: string;
  updated_at: string;
};

export type OrgUnitRow = {
  id: string;
  parent_id: string | null;
  kind: OrgUnitKind;
  name: string;
  slug: string;
  country_code: string | null;
  sector_nace: string | null;
  ownership_pct: number | null;
  core_investment_id: string | null;
  pc_tier: PcTier | null;
  /** Nur bei Fonds: verwaltender Manager (GP). */
  manager_id: string | null;
  /** Nur bei Portfoliofirmen: Kennung wie IE 0.1.2.1/0.1.2 (lib/company-id.ts), plattformweit eindeutig. */
  id_system: string | null;
  id_number: string | null;
  /** Nur Manager: erlaubte E-Mail-Domains für „Invite colleague" (leer = keine Beschränkung). */
  email_domains: string[] | null;
  /** Nur Manager: Vorauswahl SFDR-PAI-Zusatzindikatoren (Tabelle 2/3), z. B. ["T2.4", "T3.9"]. */
  pai_defaults: string[] | null;
  /** Nur Manager: Invest-Europe-Codes, die jede Firma gefragt wird (TODO 33). */
  always_ask?: string[] | null;
  /**
   * Nur noch für Untereinheiten maßgeblich (Geschäftseinheit, Standort). Für
   * Portfoliounternehmen steht die Quote in `fund_holdings` — sie ist je Fonds
   * verschieden und damit keine Eigenschaft der Firma.
   */
  /** Trigger-gepflegt: eigene ID plus alle Vorfahren. Nie schreiben. */
  path: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

/**
 * Beteiligung eines Fonds an einem Portfoliounternehmen.
 *
 * Ersetzt die frühere Baumkante Fonds→Firma. Die Quote hängt hier und nicht am
 * Unternehmen: zwei Fonds halten unterschiedliche Anteile an derselben Firma.
 */
export type FundHoldingRow = {
  id: string;
  fund_id: string;
  company_id: string;
  ownership_pct: number | null;
  /** Arbeitsstand Fair Value der Beteiligung (EUR) — für SFDR-PAI auf Fondsebene. */
  fair_value_eur: number | null;
  /** Arbeitsstand Unternehmenswert inkl. Schulden (EVIC, EUR). */
  company_value_eur: number | null;
  held_since: string | null;
  exited_on: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

/** Beteiligungsquote zum Jahresstichtag (int_esg.holding_stakes, Reiter „Shareholdings"). */
/** Fair Value und Unternehmenswert einer Beteiligung zu einem Stichtag (Push). */
export type HoldingValuationRow = {
  id: string;
  holding_id: string;
  as_of: string;
  fair_value_eur: number | null;
  company_value_eur: number | null;
  pushed_at: string;
  pushed_by: string | null;
};

export type HoldingStakeRow = {
  id: string;
  holding_id: string;
  period_id: string;
  ownership_pct: number | null;
  pushed_at: string;
  pushed_by: string | null;
};

export type OrgUnitMemberRow = {
  id: string;
  org_unit_id: string;
  user_id: string;
  role: AppRole;
  /** Rolle in der Firma (Portfoliokontakte): admin = alles + Team, editor = nur Zugewiesenes. */
  unit_role: "admin" | "editor";
  department: string | null;
  created_at: string;
  created_by: string | null;
};

/** Eingereichter Stand eines Werts (Schritt 2 Mandanten-Umbau): je Einreichen eine Version. */
export type ValueVersionRow = {
  id: string;
  value_id: string;
  org_unit_id: string;
  metric_id: string;
  period_id: string;
  version_no: number;
  value_number: number | null;
  value_text: string | null;
  value_bool: boolean | null;
  value_date: string | null;
  value_json: unknown | null;
  unit: string | null;
  note: string | null;
  source: ValueSource;
  submitted_at: string;
  submitted_by: string | null;
};

/** Prüfung einer Version durch einen Mandanten (int_esg.value_reviews_for_unit). */
export type ValueReviewRow = {
  value_id: string;
  version_no: number;
  current_version_no: number | null;
  tenant_id: string;
  tenant_name: string;
  decision: "approved" | "rejected";
  comment: string | null;
  reviewed_at: string;
  /** Freigeben mit Korrektur (2026-10-09): eigener Wert des Mandanten statt der Antwort der Firma. */
  corrected?: boolean;
  corrected_number?: number | null;
  corrected_text?: string | null;
  corrected_bool?: boolean | null;
  corrected_date?: string | null;
  corrected_json?: unknown;
};

export type ReportingPeriodRow = {
  id: string;
  label: string;
  period_type: PeriodType;
  starts_on: string;
  ends_on: string;
  is_locked: boolean;
  created_at: string;
  updated_at: string;
};

export type MetricRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  category: EsgCategory;
  value_type: ValueType;
  unit: string | null;
  aggregation: AggregationMethod;
  formula: unknown | null;
  is_custom: boolean;
  is_active: boolean;
  choices: unknown | null;
  /** Fondseigene Zusatz-KPI; null = gemeinsame Definition. */
  owner_org_unit_id: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

export type FrameworkRow = {
  id: string;
  key: string;
  name: string;
  version: string;
  effective_from: string | null;
  is_active: boolean;
  /** Fondseigenes Rahmenwerk; null = gemeinsam (Invest Europe, …). */
  owner_org_unit_id: string | null;
  created_at: string;
  updated_at: string;
};

/** Ausfüllhilfe aus den Definitionsblättern der Vorlage (framework_datapoints.help). */
export type DatapointHelp = {
  definition: string | null;
  guidance: string | null;
  links: string[];
};

export type FrameworkDatapointRow = {
  id: string;
  framework_id: string;
  code: string;
  label: string;
  guidance: string | null;
  help: DatapointHelp | null;
  section_path: string[];
  value_type: ValueType;
  unit: string | null;
  is_required: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type MetricDatapointMapRow = {
  id: string;
  metric_id: string;
  datapoint_id: string;
  transform: unknown | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
};

export type MetricValueRow = {
  id: string;
  org_unit_id: string;
  metric_id: string;
  period_id: string;
  value_number: number | null;
  value_text: string | null;
  value_bool: boolean | null;
  value_date: string | null;
  value_json: unknown | null;
  unit: string | null;
  source: ValueSource;
  status: ValueStatus;
  note: string | null;
  submitted_at: string | null;
  submitted_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  /** Zuletzt eingereichte Version (value_versions); null = nie eingereicht. */
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
};

/** Stammdaten-Änderung einer Firma (int_esg.org_unit_history). */
export type OrgUnitHistoryRow = {
  id: number;
  org_unit_id: string;
  field: string;
  old_value: string | null;
  new_value: string | null;
  changed_by: string | null;
  changed_by_tenant: string | null;
  source: "app" | "survey";
  changed_at: string;
};

export type DataRequestRow = {
  id: string;
  title: string;
  description: string | null;
  period_id: string;
  framework_id: string | null;
  scope_org_unit_id: string;
  status: RequestStatus;
  due_on: string | null;
  opened_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

export type RequestItemRow = {
  id: string;
  request_id: string;
  org_unit_id: string;
  metric_id: string;
  assignee_id: string | null;
  /** Zuweisung an eine Abteilung der Firma (org_unit_members.department). */
  assignee_department: string | null;
  status: ValueStatus;
  due_on: string | null;
  suggested_value: unknown | null;
  value_id: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ReportRow = {
  id: string;
  framework_id: string;
  period_id: string;
  org_unit_id: string;
  title: string;
  version: number;
  status: ReportStatus;
  published_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
};

// ─── Insert-Payloads ─────────────────────────────────────────────────────
// Nur für das, was die Module heute schreiben. Trigger-gepflegte Spalten
// (`path`) und Defaults sind bewusst nicht enthalten.

export type OrgUnitInsert = {
  /** Optional vorab vergeben (createOrgUnit liest die Zeile danach getrennt zurück). */
  id?: string;
  parent_id: string | null;
  kind: OrgUnitKind;
  name: string;
  slug: string;
  country_code?: string | null;
  sector_nace?: string | null;
  ownership_pct?: number | null;
  pc_tier?: PcTier | null;
  manager_id?: string | null;
  created_by?: string | null;
};

export type MetricInsert = {
  key: string;
  name: string;
  description?: string | null;
  category: EsgCategory;
  value_type: ValueType;
  unit?: string | null;
  aggregation: AggregationMethod;
  is_custom?: boolean;
  choices?: unknown | null;
  owner_org_unit_id?: string | null;
  created_by?: string | null;
};

export type FrameworkInsert = {
  key: string;
  name: string;
  version: string;
  effective_from?: string | null;
  owner_org_unit_id?: string | null;
};

export type FrameworkDatapointInsert = {
  framework_id: string;
  code: string;
  label: string;
  guidance?: string | null;
  help?: DatapointHelp | null;
  section_path?: string[];
  value_type: ValueType;
  unit?: string | null;
  is_required?: boolean;
  sort_order?: number;
};

// ─── Weitere Tabellenzeilen ──────────────────────────────────────────────

export type CommentRow = {
  id: string;
  request_item_id: string;
  body: string;
  author_id: string | null;
  created_at: string;
  updated_at: string;
};

export type EvidenceRow = {
  id: string;
  value_id: string;
  file_name: string;
  mime_type: string | null;
  byte_size: number | null;
  storage_path: string;
  sha256: string | null;
  description: string | null;
  uploaded_at: string;
  uploaded_by: string | null;
};

export type ValueHistoryRow = {
  id: string;
  value_id: string | null;
  org_unit_id: string;
  metric_id: string;
  period_id: string;
  action: "insert" | "update" | "delete";
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  changed_by: string | null;
  changed_at: string;
  reason: string | null;
};

export type ReportNarrativeRow = {
  id: string;
  report_id: string;
  datapoint_id: string | null;
  section_key: string | null;
  body: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};

export type ReportSnapshotRow = {
  id: string;
  report_id: string;
  payload: ReportSnapshotPayload;
  sha256: string | null;
  created_at: string;
  created_by: string | null;
};

export type AuditLogRow = {
  id: number;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  org_unit_id: string | null;
  diff: Record<string, unknown> | null;
  created_at: string;
};

// ─── Report-Snapshot ─────────────────────────────────────────────────────
// Form des eingefrorenen Berichts (report_snapshots.payload). Bewusst
// selbsttragend: ein Snapshot muss lesbar bleiben, auch wenn die Metrik
// später umbenannt oder der Datenpunkt entfernt wird. Deshalb stehen Labels
// und Einheiten im Snapshot und nicht nur IDs.

export type SnapshotLine = {
  datapoint_code: string;
  datapoint_label: string;
  section_path: string[];
  is_required: boolean;
  unit: string | null;
  /** Aggregierter Zahlwert, falls die gemappten Metriken numerisch sind. */
  value: number | null;
  /** Quelle des Werts: die gemappten Metriken, mit Namen zum Zeitpunkt der Freigabe. */
  metrics: { key: string; name: string; unit: string | null }[];
  approved_count: number;
  pending_count: number;
  narrative: string | null;
};

export type ReportSnapshotPayload = {
  frozen_at: string;
  framework: { key: string; name: string; version: string };
  period: { label: string; starts_on: string; ends_on: string };
  org_unit: { name: string; slug: string; kind: OrgUnitKind };
  lines: SnapshotLine[];
  /** Was zum Freigabezeitpunkt nicht befüllt war — gehört ins Testat, nicht in eine Fußnote. */
  gaps: { required_unmapped: number; required_without_value: number };
};
