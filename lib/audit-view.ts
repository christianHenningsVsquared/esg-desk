// Audit log: Einträge mit Filtern laden und in Klartext auflösen — gemeinsam für
// die Seite /audit und den Excel-Export /audit/export.
import "server-only";

import { actionInfo, areaFilter, describe, type AuditArea, type AuditContext } from "@lib/audit-labels";
import { esgDb, classifyDbError, type DbError } from "@lib/db/client";
import { userNames } from "@lib/db/members";
import { listOrgUnits } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import type { AuditLogRow } from "@lib/db/types";

export type AuditFilters = { from?: string; to?: string; area?: AuditArea | ""; actor?: string; unit?: string; q?: string; limit: number };

export type AuditEntry = {
  id: number;
  when: string;
  who: string;
  area: AuditArea;
  what: string;
  where: string;
  details: string;
  action: string;
};

const COLUMNS = "id, actor_id, actor_email, action, entity_type, entity_id, org_unit_id, diff, created_at";

/** Filterwerte aus der Adresse (GET-Formular). */
export function auditFilters(sp: Record<string, string | undefined>, limit: number): AuditFilters {
  const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  return { from: date(sp.from), to: date(sp.to), area: (sp.area as AuditArea) || "", actor: sp.actor || "", unit: sp.unit || "", q: sp.q?.trim() || "", limit };
}

export async function loadAudit(f: AuditFilters): Promise<{ entries: AuditEntry[]; more: boolean; error: DbError | null }> {
  const db = await esgDb();
  let query = db.from("audit_log").select(COLUMNS).order("created_at", { ascending: false });
  if (f.from) query = query.gte("created_at", `${f.from}T00:00:00Z`);
  if (f.to) query = query.lte("created_at", `${f.to}T23:59:59Z`);
  if (f.actor) query = query.eq("actor_id", f.actor);
  if (f.unit) query = query.eq("org_unit_id", f.unit);
  if (f.area) {
    const { actions, prefixes } = areaFilter(f.area);
    const ors = [...actions.map((a) => `action.eq.${a}`), ...prefixes.map((p) => `action.like.${p}*`)];
    if (ors.length) query = query.or(ors.join(","));
  }
  // Mit Suchbegriff wird nach dem Auflösen gefiltert — dafür mehr Zeilen holen.
  const fetch = f.q ? Math.max(2000, f.limit) : f.limit + 1;
  const { data, error } = await query.limit(fetch);
  if (error) return { entries: [], more: false, error: classifyDbError(error) };
  const rows = (data ?? []) as AuditLogRow[];

  const ctx = await context(rows);
  let entries = rows.map((e) => entry(e, ctx));
  if (f.q) {
    const needle = f.q.toLowerCase();
    entries = entries.filter((x) => [x.who, x.what, x.where, x.details, x.action].some((s) => s.toLowerCase().includes(needle)));
  }
  return { entries: entries.slice(0, f.limit), more: entries.length > f.limit, error: null };
}

function entry(e: AuditLogRow, ctx: AuditContext): AuditEntry {
  const info = actionInfo(e.action);
  return {
    id: e.id,
    when: e.created_at,
    who: (e.actor_id && ctx.people.get(e.actor_id)) || e.actor_email || "—",
    area: info.area,
    what: info.label,
    where: e.org_unit_id ? ctx.units.get(e.org_unit_id) ?? "—" : "",
    details: describe(e, ctx),
    action: e.action,
  };
}

/** Namen für Personen, Einheiten, Perioden und Antworten der geladenen Einträge. */
async function context(rows: AuditLogRow[]): Promise<AuditContext> {
  // Nur echte IDs — ältere Sammelfreigaben trugen Text („11 Werte“) als entity_id.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const valueIds = [...new Set(rows.filter((r) => r.entity_type === "metric_value" && r.entity_id && UUID.test(r.entity_id)).map((r) => r.entity_id!))];
  const db = await esgDb();
  const [units, periods, people, values] = await Promise.all([
    listOrgUnits({ includeInactive: true }),
    listPeriods(),
    userNames(rows.map((r) => r.actor_id ?? "")),
    valueIds.length
      ? db.from("metric_values").select("id, period_id, metric_id").in("id", valueIds.slice(0, 500))
      : Promise.resolve({ data: [] as unknown[] }),
  ]);
  const periodMap = new Map((periods.data ?? []).map((p) => [p.id, p.label]));
  const vals = (values.data ?? []) as { id: string; period_id: string; metric_id: string }[];
  const metricIds = [...new Set(vals.map((v) => v.metric_id))];
  const { data: metrics } = metricIds.length
    ? await db.from("metrics").select("id, key, name").in("id", metricIds)
    : { data: [] as unknown[] };
  const metricById = new Map(((metrics ?? []) as { id: string; key: string; name: string }[]).map((m) => [m.id, m]));
  const answers = new Map<string, string>();
  for (const v of vals) {
    const m = metricById.get(v.metric_id);
    if (!m) continue;
    // Invest-Europe-Schlüssel tragen den Code („ie2025_pc_0_1_9“ → 0.1.9).
    const code = m.key.match(/^ie\d{4}_(?:pc|fund|gp)_(.+)$/)?.[1]?.replace(/_/g, ".");
    answers.set(v.id, `${code ? `${code} ` : ""}${m.name} · ${periodMap.get(v.period_id) ?? ""}`.trim());
  }
  return {
    units: new Map((units.data ?? []).map((u) => [u.id, u.name])),
    periods: periodMap,
    answers,
    people,
  };
}

/** Personen, die im sichtbaren Protokoll vorkommen (Filter „Person“). */
export async function auditActors(): Promise<{ id: string; name: string }[]> {
  const db = await esgDb();
  const { data } = await db.from("audit_log").select("actor_id").not("actor_id", "is", null).order("created_at", { ascending: false }).limit(3000);
  const ids = [...new Set(((data ?? []) as { actor_id: string }[]).map((r) => r.actor_id))];
  const names = await userNames(ids);
  return ids.map((id) => ({ id, name: names.get(id) ?? id })).sort((a, b) => a.name.localeCompare(b.name));
}
