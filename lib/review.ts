// Review queue des VC-Teams (TODO 32/42, 2026-10-09).
//
// Eine Zeile je Firma und Periode in der Übersicht, eine Prüfseite je Firma.
// Diese Datei stellt die zu prüfenden Antworten zusammen und markiert
// Auffälligkeiten — dieselben Regeln wie im Fragebogen (lib/plausibility.ts),
// hier serverseitig auf die gespeicherten Werte angewendet:
// - Abweichung zum freigegebenen Vorjahreswert > 50 %,
// - %-Werte außerhalb 0–100 (Pay Gap −100…100),
// - Teilwerte größer als der Gesamtwert (SUM_CHECKS),
// - gemeldete FTE passen nicht zur Größenklasse.
// „Not available“ und „geändert seit deiner Freigabe“ sind eigene Kategorien.

import "server-only";

import { esgDb } from "@lib/db/client";
import { listMetrics } from "@lib/db/metrics";
import { listOrgUnits } from "@lib/db/org-units";
import { findPreviousPeriod, listPeriods } from "@lib/db/periods";
import { listItemsForReview, listRequests } from "@lib/db/requests";
import { applyCorrection, CORRECTION_COLUMNS, listReviewsForUnit, listValuesByIds, type Correction } from "@lib/db/values";
import type { MetricRow, MetricValueRow, OrgUnitRow, PcTier, ReportingPeriodRow, ValueReviewRow } from "@lib/db/types";
import { isNotAvailable } from "@lib/not-available";
import { DEVIATION_THRESHOLD, PERCENT_RANGES, SUM_CHECKS } from "@lib/plausibility";
import { FTE_KEY, tierForFte, tierName } from "@lib/size-class";
import { ieVersionForYear, type IeVersion } from "@lib/templates/invest-europe";

export type ReviewFlag = { kind: "deviation" | "range" | "sum" | "fte"; text: string; suggestedTier?: PcTier };

export type ReviewAnswer = {
  valueId: string;
  metric: MetricRow;
  value: MetricValueRow;
  /** Positionen (Fonds), die an dieser Antwort hängen. */
  positions: number;
  previous: number | null;
  notAvailable: boolean;
  /** Eigene frühere Entscheidung zu einer älteren Version (v1 → v2). */
  changedSince: { decision: "approved" | "rejected"; from: number; to: number } | null;
  flags: ReviewFlag[];
};

export type ReviewGroup = {
  unit: OrgUnitRow;
  period: ReportingPeriodRow;
  previousPeriod: ReportingPeriodRow | null;
  /** Fonds bzw. GP, deren Kampagnen hier fragen. */
  askedBy: OrgUnitRow[];
  submittedAt: string | null;
  /** Berichtswährung der Firma (0.1.12) für Beträge; null = unbekannt. */
  currency: string | null;
  answers: ReviewAnswer[];
  withoutValue: number;
};

const fmt = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });

/** Gespeicherte Zahlen einer Firma je Periode für die Summenregeln (nur deren Schlüssel). */
async function numbersFor(unitIds: string[], periodIds: string[]): Promise<Map<string, Map<string, number>>> {
  const keys = [...new Set(SUM_CHECKS.flatMap((c) => [...c.parts, c.total]))];
  const out = new Map<string, Map<string, number>>();
  if (unitIds.length === 0 || periodIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("metric_values")
    .select("org_unit_id, period_id, value_number, metrics!inner(key)")
    .in("org_unit_id", unitIds)
    .in("period_id", periodIds)
    .in("metrics.key", keys);
  for (const r of (data ?? []) as unknown as { org_unit_id: string; period_id: string; value_number: number | null; metrics: { key: string } }[]) {
    if (r.value_number === null) continue;
    const k = `${r.org_unit_id}|${r.period_id}`;
    const m = out.get(k) ?? new Map<string, number>();
    m.set(r.metrics.key, Number(r.value_number));
    out.set(k, m);
  }
  return out;
}

/** Berichtswährung (0.1.12) je Firma|Periode. */
async function currenciesFor(unitIds: string[], periodIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (unitIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("metric_values")
    .select("org_unit_id, period_id, value_json, value_text, metrics!inner(key)")
    .in("org_unit_id", unitIds)
    .in("period_id", periodIds)
    .eq("metrics.key", "ie2025_pc_0_1_12");
  for (const r of (data ?? []) as unknown as { org_unit_id: string; period_id: string; value_json: unknown; value_text: string | null }[]) {
    const c = typeof r.value_json === "string" ? r.value_json : r.value_text;
    if (c) out.set(`${r.org_unit_id}|${r.period_id}`, c);
  }
  return out;
}

/** Vom eigenen Mandanten freigegebene Vorjahreszahlen: Firma|Periode|Metrik → Zahl. */
async function previousNumbers(pairs: { unitId: string; periodId: string }[], metricIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (pairs.length === 0 || metricIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("value_reviews")
    .select(`decision, ${CORRECTION_COLUMNS}, value_versions!inner(org_unit_id, period_id, metric_id, version_no, value_number, value_text, value_bool, value_date, value_json)`)
    .eq("decision", "approved")
    .in("value_versions.org_unit_id", [...new Set(pairs.map((p) => p.unitId))])
    .in("value_versions.period_id", [...new Set(pairs.map((p) => p.periodId))])
    .in("value_versions.metric_id", metricIds);
  const best = new Map<string, { v: number; no: number }>();
  for (const r of (data ?? []) as unknown as ({ value_versions: { org_unit_id: string; period_id: string; metric_id: string; version_no: number; value_number: number | null } } & Correction)[]) {
    const v = applyCorrection(r.value_versions, r);
    if (v.value_number === null) continue;
    const k = `${v.org_unit_id}|${v.period_id}|${v.metric_id}`;
    const cur = best.get(k);
    if (!cur || cur.no < v.version_no) best.set(k, { v: Number(v.value_number), no: v.version_no });
  }
  for (const [k, b] of best) out.set(k, b.v);
  return out;
}

function flagsFor(input: {
  metric: MetricRow;
  value: MetricValueRow;
  previous: number | null;
  previousLabel: string | null;
  numbers: Map<string, number>;
  unit: OrgUnitRow;
  /** Fassung der Vorlage der Periode — FTE-Grenze Minimum/Intermediate (2025: 15, ab 2026: 25). */
  version: IeVersion;
}): ReviewFlag[] {
  const { metric, value, previous } = input;
  const flags: ReviewFlag[] = [];
  const n = value.value_number === null ? null : Number(value.value_number);
  if (n === null) return flags;
  if (previous !== null && previous !== 0) {
    const change = (n - previous) / Math.abs(previous);
    if (Math.abs(change) > DEVIATION_THRESHOLD) {
      const pct = Math.round(change * 100);
      flags.push({ kind: "deviation", text: `${pct > 0 ? "+" : ""}${pct} % vs. ${input.previousLabel ?? "previous period"} (${fmt(previous)})` });
    }
  }
  if (metric.unit === "%") {
    const [min, max] = PERCENT_RANGES[metric.key] ?? [0, 100];
    if (n < min || n > max) flags.push({ kind: "range", text: `outside ${min}–${max} %` });
  }
  for (const c of SUM_CHECKS) {
    if (!c.parts.includes(metric.key) && c.total !== metric.key) continue;
    const total = input.numbers.get(c.total);
    const parts = c.parts.map((k) => input.numbers.get(k)).filter((x): x is number => x !== undefined);
    if (total === undefined || parts.length === 0) continue;
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum > total * c.totalFactor + 1e-9) flags.push({ kind: "sum", text: `parts add up to ${fmt(sum)}, more than the total ${fmt(total * c.totalFactor)}` });
  }
  if (metric.key === FTE_KEY) {
    const t = tierForFte(n, input.version);
    if (t !== input.unit.pc_tier) {
      flags.push({
        kind: "fte",
        text: `${fmt(n)} FTE → ${tierName(t)}, classified as ${input.unit.pc_tier ? tierName(input.unit.pc_tier as PcTier) : "– (no size class)"}`,
        suggestedTier: t,
      });
    }
  }
  return flags;
}

/** Alle zu prüfenden Antworten, je Firma und Periode gebündelt (optional nur eine Firma/Periode). */
export async function loadReviewQueue(filter?: { unitId?: string; periodId?: string }): Promise<ReviewGroup[]> {
  const [review, units, metrics, requests, periods] = await Promise.all([
    listItemsForReview(),
    listOrgUnits(),
    listMetrics(),
    listRequests(),
    listPeriods(),
  ]);
  const unitById = new Map((units.data ?? []).map((u) => [u.id, u]));
  const metricById = new Map((metrics.data ?? []).map((m) => [m.id, m]));
  const reqById = new Map((requests.data ?? []).map((r) => [r.id, r]));
  const periodById = new Map((periods.data ?? []).map((p) => [p.id, p]));

  type Raw = { unitId: string; periodId: string; items: NonNullable<typeof review.data> };
  const raw = new Map<string, Raw>();
  for (const it of review.data ?? []) {
    const periodId = reqById.get(it.request_id)?.period_id ?? "";
    if (filter?.unitId && it.org_unit_id !== filter.unitId) continue;
    if (filter?.periodId && periodId !== filter.periodId) continue;
    const k = `${it.org_unit_id}|${periodId}`;
    const g = raw.get(k) ?? { unitId: it.org_unit_id, periodId, items: [] };
    g.items.push(it);
    raw.set(k, g);
  }
  const groups = [...raw.values()].filter((g) => unitById.has(g.unitId) && periodById.has(g.periodId));
  if (groups.length === 0) return [];

  const valueIds = [...new Set(groups.flatMap((g) => g.items.map((i) => i.value_id).filter((v): v is string => Boolean(v))))];
  const prevOf = new Map(groups.map((g) => [g.periodId, findPreviousPeriod(periods.data ?? [], periodById.get(g.periodId)!)]));
  const [values, numbers, prevNumbers, reviewLists, currencies] = await Promise.all([
    listValuesByIds(valueIds),
    numbersFor([...new Set(groups.map((g) => g.unitId))], [...new Set(groups.map((g) => g.periodId))]),
    previousNumbers(
      groups.flatMap((g) => (prevOf.get(g.periodId) ? [{ unitId: g.unitId, periodId: prevOf.get(g.periodId)!.id }] : [])),
      [...new Set(groups.flatMap((g) => g.items.map((i) => i.metric_id)))],
    ),
    Promise.all(groups.map((g) => listReviewsForUnit(g.unitId, g.periodId))),
    currenciesFor([...new Set(groups.map((g) => g.unitId))], [...new Set(groups.map((g) => g.periodId))]),
  ]);
  const valueById = new Map((values.data ?? []).map((v) => [v.id, v]));
  const myReviews = new Map<string, ValueReviewRow>();
  for (const r of reviewLists) for (const row of r.data ?? []) if (!myReviews.has(row.value_id)) myReviews.set(row.value_id, row);

  return groups
    .map((g) => {
      const unit = unitById.get(g.unitId)!;
      const period = periodById.get(g.periodId)!;
      const previousPeriod = prevOf.get(g.periodId) ?? null;
      const byValue = new Map<string, { metricId: string; positions: number }>();
      let withoutValue = 0;
      for (const it of g.items) {
        if (!it.value_id) {
          withoutValue++;
          continue;
        }
        const a = byValue.get(it.value_id) ?? { metricId: it.metric_id, positions: 0 };
        a.positions++;
        byValue.set(it.value_id, a);
      }
      const answers: ReviewAnswer[] = [];
      for (const [valueId, a] of byValue) {
        const value = valueById.get(valueId);
        const metric = metricById.get(a.metricId);
        if (!value || !metric) continue;
        const previous = previousPeriod ? prevNumbers.get(`${g.unitId}|${previousPeriod.id}|${a.metricId}`) ?? null : null;
        const r = myReviews.get(valueId);
        answers.push({
          valueId,
          metric,
          value,
          positions: a.positions,
          previous,
          notAvailable: isNotAvailable(value),
          changedSince:
            r && r.current_version_no !== null && r.version_no < r.current_version_no
              ? { decision: r.decision, from: r.version_no, to: r.current_version_no }
              : null,
          flags: flagsFor({
            metric,
            value,
            previous,
            previousLabel: previousPeriod?.label ?? null,
            numbers: numbers.get(`${g.unitId}|${g.periodId}`) ?? new Map(),
            unit,
            version: ieVersionForYear(Number(period.ends_on.slice(0, 4))),
          }),
        });
      }
      const askedBy = [
        ...new Set(g.items.map((i) => reqById.get(i.request_id)?.scope_org_unit_id).filter((x): x is string => Boolean(x))),
      ]
        .map((id) => unitById.get(id))
        .filter((u): u is OrgUnitRow => Boolean(u));
      const submittedAt = g.items.map((i) => i.submitted_at).filter((x): x is string => Boolean(x)).sort()[0] ?? null;
      return { unit, period, previousPeriod, askedBy, submittedAt, currency: currencies.get(`${g.unitId}|${g.periodId}`) ?? null, answers, withoutValue };
    })
    .sort((a, b) => (a.submittedAt ?? "9999").localeCompare(b.submittedAt ?? "9999"));
}

/** Kurzzahlen einer Gruppe für die Übersicht. */
export function groupStats(g: ReviewGroup) {
  return {
    total: g.answers.length,
    flagged: g.answers.filter((a) => a.flags.length > 0).length,
    notAvailable: g.answers.filter((a) => a.notAvailable).length,
    changed: g.answers.filter((a) => a.changedSince).length,
  };
}

/**
 * Fonds bzw. GP, deren offene Kampagnen einer Periode vollständig freigegeben
 * sind — Vorschlag „close the survey“ in der Übersicht.
 */
export async function completedSurveys(): Promise<{ scope: OrgUnitRow; period: ReportingPeriodRow; requestIds: string[] }[]> {
  const [requests, units, periods] = await Promise.all([listRequests(), listOrgUnits(), listPeriods()]);
  const open = (requests.data ?? []).filter((r) => r.status === "open");
  if (open.length === 0) return [];
  const db = await esgDb();
  const { data } = await db.from("request_items").select("request_id, status").in("request_id", open.map((r) => r.id));
  const items = (data ?? []) as { request_id: string; status: string }[];
  const unitById = new Map((units.data ?? []).map((u) => [u.id, u]));
  const periodById = new Map((periods.data ?? []).map((p) => [p.id, p]));
  const byScope = new Map<string, { scopeId: string; periodId: string; ids: string[] }>();
  for (const r of open) {
    const k = `${r.scope_org_unit_id}|${r.period_id}`;
    const g = byScope.get(k) ?? { scopeId: r.scope_org_unit_id, periodId: r.period_id, ids: [] };
    g.ids.push(r.id);
    byScope.set(k, g);
  }
  const out: { scope: OrgUnitRow; period: ReportingPeriodRow; requestIds: string[] }[] = [];
  for (const g of byScope.values()) {
    const its = items.filter((i) => g.ids.includes(i.request_id));
    const scope = unitById.get(g.scopeId);
    const period = periodById.get(g.periodId);
    if (its.length > 0 && its.every((i) => i.status === "approved") && scope && period) out.push({ scope, period, requestIds: g.ids });
  }
  return out;
}
