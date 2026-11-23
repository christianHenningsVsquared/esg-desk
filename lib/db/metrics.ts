// Modul 2.3 — Metrik-Bibliothek & Custom Metrics. Datenzugriff.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type {
  AggregationMethod,
  EsgCategory,
  MetricInsert,
  MetricRow,
  ValueType,
} from "./types";

const COLUMNS =
  "id, key, name, description, category, value_type, unit, aggregation, formula, is_custom, is_active, choices, owner_org_unit_id, created_at, updated_at, created_by";

export async function listMetrics(opts?: {
  includeInactive?: boolean;
  category?: EsgCategory;
}): Promise<Loaded<MetricRow[]>> {
  const db = await esgDb();
  let q = db.from("metrics").select(COLUMNS);
  if (!opts?.includeInactive) q = q.eq("is_active", true);
  if (opts?.category) q = q.eq("category", opts.category);

  const { data, error } = await q.order("category").order("name");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as MetricRow[], error: null };
}

export async function getMetric(id: string): Promise<Loaded<MetricRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("metrics").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as MetricRow | null) ?? null, error: null };
}

export type CreateMetricInput = {
  key: string;
  name: string;
  description?: string;
  category: EsgCategory;
  valueType: ValueType;
  unit?: string;
  aggregation: AggregationMethod;
  isCustom: boolean;
  choices?: string[];
  /** Fondseigene Zusatz-KPI. */
  ownerOrgUnitId?: string | null;
};

/**
 * Prüft die drei CHECK-Constraints aus Abschnitt 3 vorab, damit das Formular
 * einen Satz statt einer Constraint-Meldung zurückgibt. Die DB bleibt die
 * Instanz, die es erzwingt.
 */
export function validateMetric(input: CreateMetricInput): string | null {
  if (!/^[a-z][a-z0-9_]*$/.test(input.key)) {
    return "Der Schlüssel darf nur Kleinbuchstaben, Ziffern und Unterstriche enthalten und muss mit einem Buchstaben beginnen.";
  }
  if (input.valueType === "number" && !input.unit?.trim()) {
    return "Eine Zahl-Metrik braucht eine Einheit — ohne Einheit ist sie nicht aggregierbar.";
  }
  if (input.valueType !== "number" && !["latest", "none"].includes(input.aggregation)) {
    return `Aggregation „${input.aggregation}“ gibt es nur für Zahl-Metriken. Für ${input.valueType} bleibt „latest“ oder „none“.`;
  }
  if (input.valueType === "choice" && (!input.choices || input.choices.length === 0)) {
    return "Eine Auswahl-Metrik braucht mindestens eine Option.";
  }
  return null;
}

export async function createMetric(
  input: CreateMetricInput,
  createdBy: string | null,
): Promise<Loaded<MetricRow>> {
  const invalid = validateMetric(input);
  if (invalid) return { data: null, error: { kind: "conflict", message: invalid } };

  const payload: MetricInsert = {
    key: input.key,
    name: input.name,
    description: input.description || null,
    category: input.category,
    value_type: input.valueType,
    unit: input.unit?.trim() || null,
    aggregation: input.aggregation,
    is_custom: input.isCustom,
    choices: input.valueType === "choice" ? input.choices : null,
    owner_org_unit_id: input.ownerOrgUnitId ?? null,
    created_by: createdBy,
  };

  const db = await esgDb();
  const { data, error } = await db.from("metrics").insert(payload).select(COLUMNS).single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as MetricRow, error: null };
}

export async function setMetricActive(id: string, isActive: boolean): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("metrics").update({ is_active: isActive }).eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/**
 * Wie viele Framework-Datenpunkte je Metrik bedient werden. Das ist die Zahl,
 * die „Collect Once, Report Many“ messbar macht: eine Metrik ohne Mapping wird
 * erhoben und in keinem Bericht ausgegeben.
 *
 * Ein Query, nicht eins pro Metrik — bei ~1.100 ESRS-Datenpunkten wäre das
 * sonst die erste Stelle, die umkippt.
 */
export async function countMappingsByMetric(): Promise<Loaded<Record<string, number>>> {
  const db = await esgDb();
  const { data, error } = await db.from("metric_datapoint_map").select("metric_id");
  if (error) return { data: null, error: classifyDbError(error) };

  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as { metric_id: string }[]) {
    counts[row.metric_id] = (counts[row.metric_id] ?? 0) + 1;
  }
  return { data: counts, error: null };
}

/**
 * Eigene Metrik endgültig löschen — nur solange nichts an ihr hängt.
 * Vorlagen-Metriken (is_custom = false) bleiben: die gehören zum Import.
 * Antworten und offene Fragen verhindert die DB selbst (RESTRICT); dann
 * bleibt „deaktivieren".
 */
export async function deleteMetric(id: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { data: m, error: getErr } = await db.from("metrics").select("id, is_custom").eq("id", id).maybeSingle();
  if (getErr) return { data: null, error: classifyDbError(getErr) };
  if (!m) return { data: null, error: { kind: "conflict", message: "Metric not found." } };
  if (!(m as { is_custom: boolean }).is_custom) {
    return { data: null, error: { kind: "conflict", message: "Metrics from a template can only be deactivated." } };
  }
  const { error } = await db.from("metrics").delete().eq("id", id);
  if (error) {
    const c = classifyDbError(error);
    if (c.code === "23503") {
      return { data: null, error: { ...c, message: "This metric already has answers or open questions — please deactivate it instead." } };
    }
    return { data: null, error: c };
  }
  return { data: true, error: null };
}

/** Je Metrik die Fragen (Datenpunkte), die sie beantwortet — für „Frameworks & metrics". */
export type MetricUsage = Record<string, { code: string; frameworkId: string; frameworkName: string; frameworkShort: string }[]>;

export async function listMetricUsage(): Promise<Loaded<MetricUsage>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("metric_datapoint_map")
    .select("metric_id, framework_datapoints!inner(code, sort_order, framework_id, frameworks!inner(name, key))");
  if (error) return { data: null, error: classifyDbError(error) };
  type Row = {
    metric_id: string;
    framework_datapoints: { code: string; sort_order: number; framework_id: string; frameworks: { name: string; key: string } };
  };
  const out: MetricUsage = {};
  for (const r of (data ?? []) as unknown as Row[]) {
    const dp = r.framework_datapoints;
    // Kurzform für die Chips: „IE PC" / „IE Fund" / „IE GP", sonst der Name.
    const ie = /^invest_europe_(pc|fund|gp)/.exec(dp.frameworks.key);
    const short = ie ? `IE ${ie[1] === "pc" ? "PC" : ie[1] === "gp" ? "GP" : "Fund"}` : dp.frameworks.name;
    (out[r.metric_id] ??= []).push({ code: dp.code, frameworkId: dp.framework_id, frameworkName: dp.frameworks.name, frameworkShort: short });
  }
  return { data: out, error: null };
}
