// Audit log in Klartext: Bereich, Bezeichnung und lesbare
// Details je Aktion statt technischer Codes und rohem JSON.
import { ROLE_LABELS } from "@lib/auth/session";
import type { AppRole, AuditLogRow } from "@lib/db/types";

export type AuditArea = "platform" | "reviews" | "answers" | "surveys" | "frameworks" | "structure" | "access" | "periods" | "exports" | "pai" | "other";

export const AUDIT_AREAS: { key: AuditArea; label: string }[] = [
  { key: "platform", label: "Platform (investors, platform team)" },
  { key: "reviews", label: "Reviews" },
  { key: "answers", label: "Company submissions" },
  { key: "surveys", label: "Surveys & campaigns" },
  { key: "frameworks", label: "Frameworks & metrics" },
  { key: "structure", label: "Structure & portfolio" },
  { key: "access", label: "Team & access" },
  { key: "periods", label: "Reporting periods" },
  { key: "exports", label: "Exports" },
  { key: "pai", label: "PAI statement" },
];

/** Aktion → Bereich und Bezeichnung. Unbekannte Aktionen: Bereich nach Präfix, Code als Bezeichnung. */
const ACTIONS: Record<string, { area: AuditArea; label: string }> = {
  "investor.create": { area: "platform", label: "Investor created" },
  "investor.invite_admin": { area: "platform", label: "Investor admin invited" },
  "investor.update_domains": { area: "platform", label: "Investor email domains changed" },
  "operator.invite": { area: "platform", label: "Platform admin invited" },
  "operator.remove": { area: "platform", label: "Platform admin removed" },
  "value.approved": { area: "reviews", label: "Answer approved" },
  "value.rejected": { area: "reviews", label: "Answer returned" },
  "value.corrected": { area: "reviews", label: "Answer approved with correction" },
  "value.bulk_approved": { area: "reviews", label: "Answers approved" },
  "value.bulk_rejected": { area: "reviews", label: "Answers returned" },
  "values.submitted": { area: "answers", label: "Answers submitted by the company" },
  "wizard.launch": { area: "surveys", label: "Survey started" },
  "request.closed": { area: "surveys", label: "Campaign closed" },
  "request.open": { area: "surveys", label: "Campaign reopened" },
  "request.draft": { area: "surveys", label: "Campaign set to draft" },
  "data_request.close": { area: "surveys", label: "Survey closed" },
  "request.remind": { area: "surveys", label: "Reminder sent" },
  "request.deadline": { area: "surveys", label: "Campaign deadline changed" },
  "fund.sfdr_class": { area: "structure", label: "SFDR classification set" },
  "data_request.delete": { area: "surveys", label: "Campaign deleted" },
  "report.create": { area: "exports", label: "Report created (legacy)" },
  "report.export_xlsx": { area: "exports", label: "Report exported (legacy)" },
  "export.invest_europe_unit": { area: "exports", label: "Invest Europe workbook exported" },
  "export.invest_europe_fund": { area: "exports", label: "Invest Europe fund workbook exported" },
  "export.invest_europe_fund_zip": { area: "exports", label: "Invest Europe fund workbook + company workbooks exported" },
  "export.invest_europe_mrf": { area: "exports", label: "Invest Europe machine-readable file exported" },
  "export.company_workbook": { area: "exports", label: "Company exported its Invest Europe workbook" },
  "export.company_mrf": { area: "exports", label: "Company exported its machine-readable file" },
  "export.invest_europe_mrf_fund": { area: "exports", label: "Invest Europe machine-readable files exported (fund)" },
  "export.data": { area: "exports", label: "Data exported" },
  "pai_statement.export_xlsx": { area: "pai", label: "PAI statement exported" },
  "pai_statement.save_texts": { area: "pai", label: "PAI statement texts saved" },
  "pai_defaults.set": { area: "pai", label: "Default PAI indicators set" },
  "always_ask.set": { area: "frameworks", label: "Questions asked of every company set" },
  "template.import": { area: "frameworks", label: "Framework template imported" },
  "framework.delete": { area: "frameworks", label: "Framework deleted" },
  "metric.delete": { area: "frameworks", label: "Metric deleted" },
  "org_unit.create": { area: "structure", label: "Unit created" },
  "org_unit.update": { area: "structure", label: "Unit updated" },
  "org_unit.delete": { area: "structure", label: "Unit deleted" },
  "org_unit.set_tier_from_fte": { area: "structure", label: "Size class set from FTE" },
  "fund.manager": { area: "structure", label: "Fund assigned to manager" },
  "fund_holding.add": { area: "structure", label: "Portfolio company added" },
  "fund_holding.add_existing_company": { area: "structure", label: "Existing company added to funds" },
  "fund_holding.remove": { area: "structure", label: "Portfolio company removed" },
  "fund_holding.update_stakes": { area: "structure", label: "Shareholdings changed" },
  "fund_holding.push_stakes": { area: "structure", label: "Shareholdings and values pushed" },
  "member.add": { area: "access", label: "Member added" },
  "member.remove": { area: "access", label: "Member removed" },
  "member.unit_role": { area: "access", label: "Company role changed" },
  "member.login": { area: "access", label: "Login created" },
  "team.invite_colleague": { area: "access", label: "Colleague invited" },
  "team.remove_colleague": { area: "access", label: "Colleague removed" },
  "team.change_role": { area: "access", label: "Colleague role changed" },
  "team.invite": { area: "access", label: "Company team member invited" },
  "team.update": { area: "access", label: "Company team member updated" },
  "team.remove": { area: "access", label: "Company team member removed" },
  "contact.invite": { area: "access", label: "Company contact invited" },
  "contact.update": { area: "access", label: "Company contact updated" },
  "period.create": { area: "periods", label: "Period created" },
  "period.lock": { area: "periods", label: "Period locked" },
  "period.unlock": { area: "periods", label: "Period unlocked" },
};

const PREFIX_AREA: [string, AuditArea][] = [
  ["investor.", "platform"], ["operator.", "platform"],
  ["value.", "reviews"], ["values.", "answers"], ["wizard.", "surveys"], ["request.", "surveys"], ["data_request.", "surveys"],
  ["assignment.", "surveys"], ["export.", "exports"], ["report.", "exports"], ["pai_", "pai"], ["template.", "frameworks"],
  ["framework.", "frameworks"], ["metric.", "frameworks"], ["org_unit.", "structure"], ["fund", "structure"],
  ["member.", "access"], ["team.", "access"], ["contact.", "access"], ["period.", "periods"],
];

export function actionInfo(action: string): { area: AuditArea; label: string } {
  const known = ACTIONS[action];
  if (known) return known;
  const area = PREFIX_AREA.find(([p]) => action.startsWith(p))?.[1] ?? "other";
  return { area, label: action };
}

/** Aktionscodes eines Bereichs (für den Filter): bekannte plus Präfixe. */
export function areaFilter(area: AuditArea): { actions: string[]; prefixes: string[] } {
  return {
    actions: Object.entries(ACTIONS).filter(([, v]) => v.area === area).map(([k]) => k),
    prefixes: PREFIX_AREA.filter(([, a]) => a === area).map(([p]) => p),
  };
}

export type AuditContext = {
  units: Map<string, string>;
  periods: Map<string, string>;
  /** Antworten (metric_values.id) → „0.1.9 Annual gross revenue · FY2025“. */
  answers: Map<string, string>;
  people: Map<string, string>;
};

const SKIP = new Set(["version_id", "holding_id", "stakes", "unknown_refs"]);
const FIELD: Record<string, string> = {
  period: "period", period_id: "period", due_on: "deadline", answers: "answers", new_versions: "new versions", corrections: "corrections",
  count: "answers", items: "questions", funds: "funds", companies: "companies", requests: "campaigns", rows: "rows",
  written: "cells filled", pending: "not yet approved", missing: "not answered", sheet: "sheet", anonymised: "anonymised",
  scope: "questions", values: "values", level: "level", provided: "provided", not_available: "not available", unmapped: "not mapped",
  email: "email", full_name: "name", role: "role", unit_role: "company role", department: "department", name: "name",
  pc_tier: "size class", changed: "changed", as_of: "as of", added: "added", filled: "texts", section: "section", title: "title",
  company_id: "company", fund_ids: "funds", comment: "reason", corrected: "corrected value", email_domains: "email domains",
  emails: "emails", to: "to", from: "from", already_today: "already reminded today", without_admin: "without company admin",
};

function fmt(key: string, v: unknown, ctx: AuditContext): string {
  if (v === null || v === undefined || v === "") return "";
  if (key === "period_id") return ctx.periods.get(String(v)) ?? "—";
  if (key === "company_id") return ctx.units.get(String(v)) ?? "—";
  if (key === "fund_ids" && Array.isArray(v)) return v.map((x) => ctx.units.get(String(x)) ?? "—").join(", ");
  if (key === "role") return ROLE_LABELS[v as AppRole] ?? String(v);
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return v.toLocaleString("en-GB");
  if (Array.isArray(v)) return String(v.length);
  if (typeof v === "object") return "";
  return String(v);
}

/** Details eines Eintrags in Klartext. */
export function describe(e: AuditLogRow, ctx: AuditContext): string {
  const d = (e.diff ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (e.entity_type === "metric_value" && e.entity_id && ctx.answers.has(e.entity_id)) parts.push(ctx.answers.get(e.entity_id)!);
  if (e.entity_type === "reporting_period" && e.entity_id && ctx.periods.has(e.entity_id)) parts.push(ctx.periods.get(e.entity_id)!);
  if (e.action === "fund_holding.push_stakes" && Array.isArray(d.stakes)) parts.push(`${d.stakes.length} shareholdings`);
  for (const [k, v] of Object.entries(d)) {
    if (SKIP.has(k)) continue;
    const s = fmt(k, v, ctx);
    if (!s) continue;
    parts.push(k === "comment" ? `Reason: ${s}` : k === "corrected" ? `→ ${s}` : `${FIELD[k] ?? k.replace(/_/g, " ")}: ${s}`);
  }
  return parts.join(" · ");
}
