// Modul 2.7 — Rahmenwerk-Bibliothek, und das n:m-Mapping aus 2.3.
//
// Das Mapping ist der technische Kern des Produktversprechens: eine interne
// Metrik speist beliebig viele Framework-Datenpunkte, ein Datenpunkt kann sich
// aus mehreren Metriken zusammensetzen.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type {
  FrameworkDatapointInsert,
  FrameworkDatapointRow,
  FrameworkInsert,
  FrameworkRow,
  MetricRow,
  ValueType,
} from "./types";

const FW_COLUMNS = "id, key, name, version, effective_from, is_active, owner_org_unit_id, created_at, updated_at";
const DP_COLUMNS =
  "id, framework_id, code, label, guidance, help, section_path, value_type, unit, is_required, sort_order, created_at, updated_at";

export async function listFrameworks(opts?: {
  includeInactive?: boolean;
}): Promise<Loaded<FrameworkRow[]>> {
  const db = await esgDb();
  let q = db.from("frameworks").select(FW_COLUMNS);
  if (!opts?.includeInactive) q = q.eq("is_active", true);

  const { data, error } = await q.order("key").order("version", { ascending: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as FrameworkRow[], error: null };
}

export async function getFramework(id: string): Promise<Loaded<FrameworkRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("frameworks").select(FW_COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as FrameworkRow | null) ?? null, error: null };
}

export async function createFramework(input: {
  key: string;
  name: string;
  version: string;
  effectiveFrom?: string;
  /** Fondseigenes Rahmenwerk — nur dieser Fonds kann es erheben. */
  ownerOrgUnitId?: string | null;
}): Promise<Loaded<FrameworkRow>> {
  if (!/^[a-z][a-z0-9_]*$/.test(input.key)) {
    return {
      data: null,
      error: { kind: "conflict", message: "The key may only contain lowercase letters, digits and underscores." },
    };
  }
  if (!input.version.trim()) {
    return {
      data: null,
      error: {
        kind: "conflict",
        message: "A version is required — a report always references a framework version so it stays reproducible.",
      },
    };
  }

  const payload: FrameworkInsert = {
    key: input.key,
    name: input.name,
    version: input.version.trim(),
    effective_from: input.effectiveFrom || null,
    owner_org_unit_id: input.ownerOrgUnitId ?? null,
  };

  const db = await esgDb();
  const { data, error } = await db.from("frameworks").insert(payload).select(FW_COLUMNS).single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as FrameworkRow, error: null };
}

// ─── Datenpunkte ─────────────────────────────────────────────────────────

export async function listDatapoints(frameworkId: string): Promise<Loaded<FrameworkDatapointRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("framework_datapoints")
    .select(DP_COLUMNS)
    .eq("framework_id", frameworkId)
    .order("sort_order")
    .order("code");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as FrameworkDatapointRow[], error: null };
}

export async function createDatapoint(input: {
  frameworkId: string;
  code: string;
  label: string;
  guidance?: string;
  /** Definition und „How to answer“ wie bei Invest Europe (framework_datapoints.help). */
  help?: { definition: string | null; guidance: string | null };
  sectionPath?: string;
  valueType: ValueType;
  unit?: string;
  isRequired: boolean;
  sortOrder?: number;
}): Promise<Loaded<FrameworkDatapointRow>> {
  if (!input.code.trim()) {
    return { data: null, error: { kind: "conflict", message: "The question code is required." } };
  }

  const payload: FrameworkDatapointInsert = {
    framework_id: input.frameworkId,
    code: input.code.trim(),
    label: input.label,
    guidance: input.guidance || null,
    help: input.help && (input.help.definition || input.help.guidance) ? { ...input.help, links: [] } : null,
    // Freitext „ESRS E1 › E1-6“ → text[]. Die Struktur des Rahmenwerks bleibt
    // damit Daten, nicht Code — sonst wird jedes neue Framework ein Deployment.
    section_path: input.sectionPath
      ? input.sectionPath.split("›").map((s) => s.trim()).filter(Boolean)
      : [],
    value_type: input.valueType,
    unit: input.unit?.trim() || null,
    is_required: input.isRequired,
    sort_order: input.sortOrder ?? 0,
  };

  const db = await esgDb();
  const { data, error } = await db
    .from("framework_datapoints")
    .insert(payload)
    .select(DP_COLUMNS)
    .single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as FrameworkDatapointRow, error: null };
}

// ─── Mapping (n:m) ───────────────────────────────────────────────────────

export type DatapointMapping = {
  mapId: string;
  metric: Pick<MetricRow, "id" | "key" | "name" | "unit" | "value_type" | "category">;
  note: string | null;
  /** Umrechnung für den Export, z. B. {"scale": 1e-6} für kWh → GWh. */
  transform: unknown | null;
};

/**
 * Mappings für alle Datenpunkte eines Rahmenwerks, gruppiert nach
 * datapoint_id. Ein Query mit Embed statt eins pro Datenpunkt — bei einem
 * vollständigen ESRS-Set wären das sonst über tausend Roundtrips.
 */
export async function listMappingsByDatapoint(
  frameworkId: string,
): Promise<Loaded<Record<string, DatapointMapping[]>>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("metric_datapoint_map")
    .select(
      "id, note, transform, datapoint_id, framework_datapoints!inner(framework_id), metrics!inner(id, key, name, unit, value_type, category)",
    )
    .eq("framework_datapoints.framework_id", frameworkId);

  if (error) return { data: null, error: classifyDbError(error) };

  type Joined = {
    id: string;
    note: string | null;
    transform: unknown | null;
    datapoint_id: string;
    metrics: DatapointMapping["metric"];
  };

  const grouped: Record<string, DatapointMapping[]> = {};
  for (const row of (data ?? []) as unknown as Joined[]) {
    (grouped[row.datapoint_id] ??= []).push({
      mapId: row.id,
      metric: row.metrics,
      note: row.note,
      transform: row.transform,
    });
  }
  return { data: grouped, error: null };
}

export async function addMapping(input: {
  metricId: string;
  datapointId: string;
  note?: string;
}): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("metric_datapoint_map").insert({
    metric_id: input.metricId,
    datapoint_id: input.datapointId,
    note: input.note || null,
  });
  if (error) {
    const classified = classifyDbError(error);
    // 23505 = die Metrik hängt schon an diesem Datenpunkt. Für den Nutzer ist
    // das kein Fehler, sondern ein Doppelklick.
    if (classified.code === "23505") {
      return { data: null, error: { ...classified, message: "This metric is already linked to the question." } };
    }
    return { data: null, error: classified };
  }
  return { data: true, error: null };
}

export async function removeMapping(mapId: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("metric_datapoint_map").delete().eq("id", mapId);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/** Wie viele Datenpunkte eines Rahmenwerks schon gemappt sind — Abdeckungsgrad. */
export async function countCoverage(
  frameworkId: string,
): Promise<Loaded<{ total: number; mapped: number; required: number; requiredMapped: number }>> {
  const dps = await listDatapoints(frameworkId);
  if (dps.error) return { data: null, error: dps.error };
  const maps = await listMappingsByDatapoint(frameworkId);
  if (maps.error) return { data: null, error: maps.error };

  const mappedIds = new Set(Object.keys(maps.data));
  const required = dps.data.filter((d) => d.is_required);

  return {
    data: {
      total: dps.data.length,
      mapped: dps.data.filter((d) => mappedIds.has(d.id)).length,
      required: required.length,
      requiredMapped: required.filter((d) => mappedIds.has(d.id)).length,
    },
    error: null,
  };
}

/**
 * Fondseigenes Rahmenwerk löschen, solange es in keiner Erhebung und keinem
 * Bericht steckt. Datenpunkte und Zuordnungen fallen per Kaskade; die
 * fondseigenen Metriken dazu werden mit entfernt, wenn sie nirgends sonst
 * zugeordnet sind und keine Antworten haben. Gemeinsame Rahmenwerke
 * (Invest Europe) sind nicht löschbar.
 */
export async function deleteOwnedFramework(id: string): Promise<Loaded<{ metrics: number }>> {
  const db = await esgDb();
  const fw = await getFramework(id);
  if (fw.error) return { data: null, error: fw.error };
  if (!fw.data) return { data: null, error: { kind: "conflict", message: "Framework not found." } };
  if (fw.data.key.startsWith("invest_europe") || fw.data.key.startsWith("sfdr_pai")) {
    return { data: null, error: { kind: "conflict", message: "Built-in frameworks cannot be deleted." } };
  }
  const [reqs, reps] = await Promise.all([
    db.from("data_requests").select("id", { count: "exact", head: true }).eq("framework_id", id),
    db.from("reports").select("id", { count: "exact", head: true }).eq("framework_id", id),
  ]);
  if ((reqs.count ?? 0) > 0 || (reps.count ?? 0) > 0) {
    return {
      data: null,
      error: { kind: "conflict", message: "The framework is used in a campaign or report — delete the campaign first." },
    };
  }

  const maps = await listMappingsByDatapoint(id);
  if (maps.error) return { data: null, error: maps.error };
  const metricIds = [...new Set(Object.values(maps.data).flat().map((m) => m.metric.id))];

  const { error } = await db.from("frameworks").delete().eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };

  // Verwaiste fondseigene Metriken mitnehmen; hängen Antworten daran,
  // verweigert die DB (RESTRICT) und die Metrik bleibt stehen.
  let removed = 0;
  for (const mid of metricIds) {
    const still = await db.from("metric_datapoint_map").select("id", { count: "exact", head: true }).eq("metric_id", mid);
    if ((still.count ?? 0) > 0) continue;
    const del = await db.from("metrics").delete().eq("id", mid).eq("is_custom", true);
    if (!del.error) removed++;
  }
  return { data: { metrics: removed }, error: null };
}
