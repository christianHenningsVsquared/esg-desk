// Datenexport ohne Sonderformat (Reports, 2026-10-09): eine saubere
// Excel-Tabelle — eine Zeile je Firma und Frage, Zahlen als Zahlen. Gelesen wird,
// was der eigene Mandant freigegeben hat (inkl. Korrekturen); wahlweise auch
// erhaltene, noch nicht geprüfte Antworten. Entwürfe der Firmen nie (RLS).
import "server-only";

import ExcelJS from "exceljs";

import { BRAND_CONFIG } from "@lib/branding/brand-config";

import { masterPrefill } from "@lib/company-id";
import { CURRENCY_METRIC, CURRENCY_TOKEN } from "@lib/currency";
import { loadPortal, type PortalQuestion } from "@lib/db/portal";
import { approvedVersionsForUnit, correctedValue, formatValue, listReviewsForUnit, tenantValuesFor, type TenantValue, type TypedValue } from "@lib/db/values";
import { ieVersionForPeriod } from "@lib/ie-version";
import { templateMetrics } from "@lib/import/tenant-import";
import type { MetricRow } from "@lib/db/types";
import { isNotAvailable } from "@lib/not-available";
import type { OrgUnitRow, ReportingPeriodRow, ValueReviewRow } from "@lib/db/types";

export type DataScope = "all" | "ie" | "pai" | "extra" | "custom";
export const DATA_SCOPES: { key: DataScope; label: string }[] = [
  { key: "all", label: "All questions" },
  { key: "ie", label: "Invest Europe" },
  { key: "pai", label: "SFDR PAI" },
  { key: "extra", label: "Additional KPIs" },
  { key: "custom", label: "Selected KPIs" },
];

type Row = {
  company: string;
  period: string;
  section: string;
  code: string;
  question: string;
  value: string | number | null;
  unit: string;
  status: string;
  askedBy: string;
  companyComment: string;
  reviewComment: string;
};

function scopeOf(q: PortalQuestion, extra: boolean): DataScope {
  if (extra) return "extra";
  if ((q.code ?? "").startsWith("PAI") || q.section.some((s) => /PAI|SFDR/i.test(s))) return "pai";
  return "ie";
}

/** Zellwert: Zahlen bleiben Zahlen, Ja/Nein als Yes/No, sonst lesbarer Text. */
function cell(v: TypedValue): string | number | null {
  if (isNotAvailable(v)) return "Not available";
  if (v.value_number !== null && v.value_number !== undefined) return Number(v.value_number);
  const s = formatValue(v, undefined, "en");
  return s === "—" ? null : s.replace(/^yes$/, "Yes").replace(/^no$/, "No");
}

async function rowsForCompany(
  company: OrgUnitRow,
  period: ReportingPeriodRow,
  opts: {
    fundId: string | null; scope: DataScope; includeReceived: boolean; kpis: Set<string> | null;
    /** Mandanteneigene Werte dieser Firma (Import durch den VC), nach Kennzahl. */
    own: Map<string, TenantValue>;
    /** Kennzahl → Referenz der Vorlage, für importierte Werte ohne offene Kampagne. */
    tpl: Map<string, { ref: string; metric: MetricRow }>;
  },
): Promise<Row[]> {
  const [portal, approved, reviewsRes] = await Promise.all([
    loadPortal(company.id),
    approvedVersionsForUnit(company.id, period.id),
    listReviewsForUnit(company.id, period.id),
  ]);
  const pp = portal.data?.find((p) => p.periodId === period.id);
  const done = new Set<string>();
  if (!pp) return importedRows(company, period, opts, done);
  const reviews: ValueReviewRow[] = reviewsRes.data ?? [];
  const versions = approved.data ?? new Map();
  const all = pp.sections.flatMap((s) => s.questions);
  const currencyQ = all.find((q) => q.metric.key === CURRENCY_METRIC);
  const currency = typeof currencyQ?.value?.value_json === "string" ? currencyQ.value.value_json : null;

  // Firmenname, Kennung, Land, NACE aus den Stammdaten, solange nichts freigegeben ist.
  const master = masterPrefill(company);
  const out: Row[] = [];
  for (const sec of pp.sections) {
    const sectionTitle = sec.extraFramework ?? sec.path.join(" › ");
    for (const q of sec.questions) {
      if (opts.fundId && !q.askedBy.some((f) => f.id === opts.fundId)) continue;
      // Freie Auswahl: nur die gewählten Kennzahlen, unabhängig vom Rahmenwerk.
      if (opts.kpis) {
        if (!opts.kpis.has(q.metric.key)) continue;
      } else {
        const scope = scopeOf(q, Boolean(sec.extraFramework));
        if (opts.scope !== "all" && opts.scope !== scope) continue;
      }

      done.add(q.metric.id);
      const v = q.value && q.value.status !== "draft" ? q.value : null;
      const imported = opts.own.get(q.metric.id);
      const mine = v ? reviews.filter((r) => r.value_id === v.id) : [];
      const onCurrent = mine.find((r) => r.current_version_no !== null && r.version_no === r.current_version_no);
      const ver = v ? versions.get(v.id) : undefined;
      // Freigabe, aus der der Wert stammt (neueste freigegebene Version) — für „mit Korrektur“.
      const approvedReview = ver ? mine.find((r) => r.decision === "approved" && r.version_no === ver.version_no) : undefined;

      let value: string | number | null = null;
      let status: string;
      let reviewComment = "";
      if (q.notApplicable) {
        status = "Not applicable";
      } else if (!ver && imported) {
        value = cell(imported);
        status = "Imported (your data only)";
      } else if (ver) {
        value = cell(ver);
        const corr = approvedReview ? correctedValue(approvedReview) : null;
        status = corr ? "Approved with correction" : "Approved";
        if (corr) reviewComment = approvedReview?.comment ?? "";
        // Neuere Version seit der Freigabe: Hinweis, der Export nutzt weiter die freigegebene.
        if (onCurrent === undefined && v && mine.length > 0 && v.current_version_id) status += " (newer version pending review)";
      } else if (v) {
        if (onCurrent?.decision === "rejected") {
          status = "Returned";
          reviewComment = onCurrent.comment ?? "";
        } else status = "Received, not yet approved";
        if (opts.includeReceived) value = cell(v);
      } else if (master[q.metric.key]) {
        value = master[q.metric.key];
        status = "From master data";
      } else {
        status = "Not received";
      }

      out.push({
        company: company.name,
        period: period.label,
        section: sectionTitle,
        code: q.code ?? "",
        question: q.metric.name,
        value,
        unit: q.metric.unit ? q.metric.unit.replace(CURRENCY_TOKEN, currency ?? "currency") : "",
        status,
        askedBy: q.askedBy.map((f) => f.name).join(", "),
        companyComment: (ver ? ver.note : v?.note) ?? "",
        reviewComment,
      });
    }
  }
  return [...out, ...importedRows(company, period, opts, done)];
}

/** Importierte Werte ohne passende Frage im Fragebogen (z. B. Kampagne geschlossen). */
function importedRows(
  company: OrgUnitRow,
  period: ReportingPeriodRow,
  opts: { scope: DataScope; kpis: Set<string> | null; own: Map<string, TenantValue>; tpl: Map<string, { ref: string; metric: MetricRow }> },
  done: Set<string>,
): Row[] {
  const out: Row[] = [];
  for (const [metricId, tv] of opts.own) {
    if (done.has(metricId)) continue;
    const t = opts.tpl.get(metricId);
    if (!t) continue;
    if (opts.kpis ? !opts.kpis.has(t.metric.key) : opts.scope === "extra" || (opts.scope === "pai" && !t.ref.startsWith("PAI")) || (opts.scope === "ie" && t.ref.startsWith("PAI"))) continue;
    out.push({
      company: company.name,
      period: period.label,
      section: "Imported",
      code: t.ref,
      question: t.metric.name,
      value: cell(tv),
      unit: tv.unit ?? t.metric.unit?.replace(CURRENCY_TOKEN, "currency") ?? "",
      status: "Imported (your data only)",
      askedBy: "",
      companyComment: tv.note ?? "",
      reviewComment: "",
    });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

const COLUMNS: { key: keyof Row; header: string; width: number }[] = [
  { key: "company", header: "Company", width: 26 },
  { key: "period", header: "Period", width: 10 },
  { key: "section", header: "Section", width: 34 },
  { key: "code", header: "Code", width: 11 },
  { key: "question", header: "Question", width: 60 },
  { key: "value", header: "Value", width: 22 },
  { key: "unit", header: "Unit", width: 14 },
  { key: "status", header: "Status", width: 26 },
  { key: "askedBy", header: "Asked by", width: 22 },
  { key: "companyComment", header: "Company comment", width: 40 },
  { key: "reviewComment", header: "Your review comment", width: 40 },
];

/** Excel-Mappe: Blatt „Data“ (Tabelle mit Filter) und „About“ (was exportiert wurde). */
export async function buildDataExport(input: {
  companies: OrgUnitRow[];
  period: ReportingPeriodRow;
  fund: OrgUnitRow | null;
  scope: DataScope;
  /** Bei scope „custom“: die gewählten Kennzahlen (metrics.key). */
  kpis?: string[];
  includeReceived: boolean;
  exportedBy: string;
}): Promise<{ buffer: Buffer; rows: number }> {
  const kpis = input.scope === "custom" ? new Set(input.kpis ?? []) : null;
  const [ownByUnit, tplRes] = await Promise.all([
    tenantValuesFor(input.companies.map((c) => c.id), input.period.id),
    ieVersionForPeriod(input.period.id).then((v) => templateMetrics("pc", v)),
  ]);
  const tpl = new Map([...tplRes.byRef].map(([ref, metric]) => [metric.id, { ref, metric }]));
  const perCompany = await Promise.all(
    input.companies.map((c) => rowsForCompany(c, input.period, { fundId: input.fund?.id ?? null, scope: input.scope, includeReceived: input.includeReceived, kpis, own: ownByUnit.get(c.id) ?? new Map(), tpl })),
  );
  const rows = perCompany.flat();

  const wb = new ExcelJS.Workbook();
  wb.creator = BRAND_CONFIG.name;
  const ws = wb.addWorksheet("Data", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = COLUMNS.map((c) => ({ key: c.key, header: c.header, width: c.width }));
  for (const r of rows) ws.addRow(r);
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: COLUMNS.length } };
  ws.getColumn("question").alignment = { wrapText: true, vertical: "top" };
  ws.getColumn("value").numFmt = "#,##0.####";

  const about = wb.addWorksheet("About");
  about.columns = [{ width: 22 }, { width: 70 }];
  const scopeLabel = kpis ? `${kpis.size} selected KPIs` : (DATA_SCOPES.find((s) => s.key === input.scope)?.label ?? input.scope);
  for (const [k, v] of [
    ["Fund", input.fund?.name ?? "All my funds"],
    ["Companies", input.companies.map((c) => c.name).join(", ")],
    ["Period", input.period.label],
    ["Questions", scopeLabel],
    ["Values", input.includeReceived ? "Approved, plus received answers not yet approved" : "Approved only (incl. your corrections)"],
    ["Rows", String(rows.length)],
    ["Exported", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by ${input.exportedBy}`],
  ]) about.addRow([k, v]);
  about.getColumn(1).font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  return { buffer: Buffer.from(buf as unknown as Uint8Array), rows: rows.length };
}
