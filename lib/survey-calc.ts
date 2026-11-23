// Berechnete Fragen der Fund & GP survey (TODO 36, 2026-10-09).
//
// Fünf Fragen kommen aus der Fondsrechnung (lib/fund-calc.ts):
// - Fonds 1.2.6.6 / 1.3.6.6 „Target's financed emissions in reporting year“
//   = Carbon footprint des Fonds in der Periode (tCO2e/M€ invested),
// - Fonds 1.2.6.3 / 1.3.6.3 „… in baseline year“ = dasselbe für das Basisjahr
//   (1.2.6.4 / 1.3.6.4), wenn dessen Periode und Werte in der App sind,
// - GP 1.1.6.2 „Thereof % of financed emissions“ = financed emissions aller
//   Fonds des Managers ÷ Scope 3 des GP (1.1.6) × 100.
//
// Standard ist die Rechnung; der VC kann den Wert direkt eingeben (z. B. wenn er
// Fair Value und Unternehmenswert nicht in Portfolio & Scope pflegen will). Eine
// eigene Eingabe bleibt stehen (Quelle ≠ „calculated“), bis er „Back to
// calculation“ wählt.

import "server-only";

import { esgDb } from "@lib/db/client";
import { fundPai } from "@lib/fund-calc";
import { listFunds } from "@lib/db/holdings";
import { getOrgUnit } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import { deleteValue, upsertValue } from "@lib/db/values";
import { setItemStatus } from "@lib/db/requests";
import { loadPortal } from "@lib/db/portal";

export type SurveyCalc = {
  /** Berechneter Wert (2 Nachkommastellen) oder null, wenn nicht berechenbar. */
  value: number | null;
  /** Rechenweg bzw. warum nicht gerechnet wird — englisch wie die Fund & GP survey. */
  explanation: string;
};

const FUND_TARGETS: Record<string, { base: boolean; baseYearKey: string }> = {
  ie2025_fund_1_2_6_6: { base: false, baseYearKey: "ie2025_fund_1_2_6_4" },
  ie2025_fund_1_3_6_6: { base: false, baseYearKey: "ie2025_fund_1_3_6_4" },
  ie2025_fund_1_2_6_3: { base: true, baseYearKey: "ie2025_fund_1_2_6_4" },
  ie2025_fund_1_3_6_3: { base: true, baseYearKey: "ie2025_fund_1_3_6_4" },
};
const GP_SHARE = "ie2025_gp_1_1_6_2";
const GP_SCOPE3 = "ie2025_gp_1_1_6";

/** Schlüssel der Fragen, die aus Portfolio & Scope berechnet werden. */
export const SURVEY_CALC_KEYS = new Set([...Object.keys(FUND_TARGETS), GP_SHARE]);

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number, digits = 2) => n.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Eigener, gespeicherter Wert einer Kennzahl der Einheit (RLS: eigene Fonds/GP). */
async function ownNumber(orgUnitId: string, periodId: string, key: string): Promise<number | null> {
  const db = await esgDb();
  const { data } = await db
    .from("metric_values")
    .select("value_number, metrics!inner(key)")
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId)
    .eq("metrics.key", key)
    .maybeSingle();
  const v = (data as { value_number: number | null } | null)?.value_number;
  return v === null || v === undefined ? null : Number(v);
}

async function carbonFootprint(fundId: string, periodId: string, label: string): Promise<SurveyCalc> {
  const pai = await fundPai(fundId, periodId);
  if (!pai) return { value: null, explanation: `Not calculated: no fair values pushed in Portfolio & Scope for ${label}. Enter the value directly.` };
  const row = pai.rows.find((r) => r.id === "PAI 2");
  if (!row || row.value === null) {
    return { value: null, explanation: `Not calculated: no approved emissions (Scope 1–3) of the portfolio companies for ${label}, or no company value (EVIC) in Portfolio & Scope. Enter the value directly.` };
  }
  return {
    value: round2(row.value),
    explanation:
      `Carbon footprint of the fund for ${label}: Σ (fair value ÷ company value × Scope 1–3 emissions) ÷ value of all investments in M€, ` +
      `${pai.averaged ? `average of ${pai.dates.length} reporting dates (${pai.dates.map(day).join(", ")})` : `as of ${day(pai.dates[0])}`}. ` +
      `Coverage: ${row.coverage.companies} of ${row.coverage.total} companies, ${fmt(row.coverage.valuePct, 0)} % of the fund's value. Source: Portfolio & Scope and approved company answers.`,
  };
}

/** Berechnete Werte der Fragen einer Fonds- oder GP-Einheit in einer Periode. */
export async function surveyCalc(orgUnitId: string, periodId: string): Promise<Map<string, SurveyCalc>> {
  const out = new Map<string, SurveyCalc>();
  // Alles Unabhängige gleichzeitig (Performance, 2026-10-09) — die Fund & GP survey wartet darauf.
  const [unitRes, periodsRes, fundsRes] = await Promise.all([getOrgUnit(orgUnitId), listPeriods(), listFunds()]);
  const unit = unitRes.data;
  if (!unit) return out;
  const periods = periodsRes.data ?? [];
  const period = periods.find((p) => p.id === periodId);
  if (!period) return out;

  if (unit.kind === "fund") {
    const targets = Object.entries(FUND_TARGETS);
    const [current, years] = await Promise.all([
      carbonFootprint(unit.id, periodId, period.label),
      Promise.all(targets.map(([, t]) => (t.base ? ownNumber(unit.id, periodId, t.baseYearKey) : Promise.resolve(null)))),
    ]);
    const results = await Promise.all(
      targets.map(async ([key, t], i): Promise<[string, SurveyCalc]> => {
        if (!t.base) return [key, current];
        const year = years[i];
        if (year === null) {
          return [key, { value: null, explanation: "Not calculated: enter the target's base year first; then the value is calculated if that year is in the app." }];
        }
        const basePeriod = periods.find((p) => p.label === `FY${Math.round(year)}`) ?? periods.find((p) => p.ends_on.startsWith(`${Math.round(year)}-12`));
        return [
          key,
          basePeriod
            ? basePeriod.id === periodId
              ? current
              : await carbonFootprint(unit.id, basePeriod.id, basePeriod.label)
            : { value: null, explanation: `Not calculated: base year ${Math.round(year)} is not a reporting period in the app. Enter the value directly.` },
        ];
      }),
    );
    for (const [key, c] of results) out.set(key, c);
  }

  if (unit.kind === "manager") {
    const funds = (fundsRes.data ?? []).filter((f) => f.manager_id === unit.id);
    const [pais, scope3] = await Promise.all([
      Promise.all(funds.map((f) => fundPai(f.id, periodId))),
      ownNumber(unit.id, periodId, GP_SCOPE3),
    ]);
    const parts: { name: string; t: number }[] = [];
    funds.forEach((f, i) => {
      const t = pais[i]?.financedTotal ?? null;
      if (t !== null) parts.push({ name: f.name, t });
    });
    if (parts.length === 0) {
      out.set(GP_SHARE, { value: null, explanation: `Not calculated: no financed emissions for ${period.label} (fair values and company values in Portfolio & Scope, approved company emissions). Enter the value directly.` });
    } else if (scope3 === null || scope3 <= 0) {
      out.set(GP_SHARE, { value: null, explanation: "Not calculated yet: enter the GP's Scope 3 emissions (1.1.6) and save — then the share is calculated." });
    } else {
      const financed = parts.reduce((a, p) => a + p.t, 0);
      out.set(GP_SHARE, {
        value: round2((financed / scope3) * 100),
        explanation:
          `Financed emissions of the funds (${parts.map((p) => `${p.name} ${fmt(p.t)} tCO2e`).join(", ")}) = ${fmt(financed)} tCO2e ÷ Scope 3 ${fmt(scope3)} tCO2e × 100. ` +
          `Financed emissions = Σ (fair value ÷ company value × Scope 1–3 emissions) from Portfolio & Scope and approved company answers.`,
      });
    }
  }
  return out;
}

/**
 * Nach dem Speichern der Fund & GP survey: berechnete Werte ablegen.
 * - Kein Wert oder Wert aus der Rechnung → aktueller Rechenwert (oder entfernen, wenn nicht berechenbar).
 * - Eigene Eingabe gleich dem Rechenwert → gilt als Rechnung.
 * - Eigene Eingabe abweichend → bleibt (Überschreibung), außer „Back to calculation“ (recalc).
 */
export async function applySurveyCalc(input: { orgUnitId: string; periodId: string; userId: string; recalc?: string | null }): Promise<{ updated: number; problems: string[] }> {
  const problems: string[] = [];
  const unit = (await getOrgUnit(input.orgUnitId)).data;
  if (!unit || (unit.kind !== "fund" && unit.kind !== "manager")) return { updated: 0, problems };

  const db = await esgDb();
  const { data: itemRows } = await db
    .from("request_items")
    .select("id, metric_id, status, value_id, metrics!inner(key, unit), data_requests!inner(period_id)")
    .eq("org_unit_id", unit.id)
    .eq("data_requests.period_id", input.periodId)
    .in("metrics.key", [...SURVEY_CALC_KEYS]);
  type Row = { id: string; metric_id: string; status: string; value_id: string | null; metrics: { key: string; unit: string | null } };
  const items = (itemRows ?? []) as unknown as Row[];
  if (items.length === 0) return { updated: 0, problems };

  const calc = await surveyCalc(unit.id, input.periodId);
  // Entfallene Fragen (z. B. 1.2.6 = No, oder Art.-9-Block bei einem Art.-8-Fonds) bekommen keinen
  // Rechenwert — dieselbe Regel wie im Fragebogen (loadPortal → notApplicable).
  const portal = await loadPortal(unit.id);
  const notApplicable = new Set(
    (portal.data?.find((pp) => pp.periodId === input.periodId)?.sections ?? [])
      .flatMap((sec) => sec.questions)
      .filter((q) => q.notApplicable)
      .map((q) => q.metric.key),
  );
  const { data: valueRows } = await db
    .from("metric_values")
    .select("id, metric_id, value_number, value_json, source, status")
    .eq("org_unit_id", unit.id)
    .eq("period_id", input.periodId)
    .in("metric_id", [...new Set(items.map((i) => i.metric_id))]);
  type Val = { id: string; metric_id: string; value_number: number | null; value_json: unknown; source: string; status: string };
  const valueByMetric = new Map(((valueRows ?? []) as Val[]).map((v) => [v.metric_id, v]));

  let updated = 0;
  for (const metricId of new Set(items.map((i) => i.metric_id))) {
    const group = items.filter((i) => i.metric_id === metricId);
    const key = group[0].metrics.key;
    const c = calc.get(key);
    if (!c) continue;
    let current = valueByMetric.get(metricId) ?? null;

    // „Back to calculation": eigene Eingabe verwerfen.
    if (input.recalc === key && current && current.source !== "calculated") {
      const del = await deleteValue(current.id);
      if (del.error) {
        problems.push(`${key}: ${del.error.message}`);
        continue;
      }
      for (const it of group) await setItemStatus(it.id, "draft", { valueId: null });
      current = null;
      updated++;
    }

    const currentNum = current && current.value_number !== null ? round2(Number(current.value_number)) : null;
    if (c.value === null || notApplicable.has(key)) {
      // Nicht (mehr) berechenbar: ein früherer Rechenwert gilt nicht mehr; eigene Eingaben bleiben.
      if (current && current.source === "calculated") {
        const del = await deleteValue(current.id);
        if (!del.error) {
          for (const it of group) await setItemStatus(it.id, "draft", { valueId: null });
          updated++;
        }
      }
      continue;
    }
    // Eigene, abweichende Eingabe = Überschreibung — bleibt stehen.
    if (current && current.source !== "calculated" && currentNum !== c.value) continue;
    // Schon aktuell.
    if (current && current.source === "calculated" && currentNum === c.value) continue;

    const saved = await upsertValue({
      orgUnitId: unit.id,
      metricId,
      periodId: input.periodId,
      value: { value_number: c.value, value_text: null, value_bool: null, value_date: null, value_json: null },
      unit: group[0].metrics.unit,
      source: "calculated",
      status: "draft",
      note: null,
      userId: input.userId,
    });
    if (saved.error) {
      problems.push(`${key}: ${saved.error.message}`);
      continue;
    }
    for (const it of group) await setItemStatus(it.id, "draft", { valueId: saved.data.id });
    updated++;
  }
  return { updated, problems };
}
