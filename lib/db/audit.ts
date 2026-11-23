// Audit-Trail (SPEC §2.17), Lesezugriff plus der einzige erlaubte Schreibweg.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type { AuditLogRow, ValueHistoryRow } from "./types";

/**
 * Audit-Eintrag schreiben. Geht über die SECURITY-DEFINER-Funktion
 * int_esg.log_audit(), weil audit_log absichtlich keine INSERT-Policy hat: ein
 * Client, der selbst schreiben darf, kann auch fälschen. Der Actor kommt in
 * der Funktion aus auth.uid() und ist kein Parameter.
 *
 * Schlägt bewusst leise fehl: ein fehlgeschlagenes Protokoll darf die fachliche
 * Aktion nicht zurückrollen, die es protokolliert. Der Fehler wird geloggt.
 */
export async function logAudit(input: {
  action: string;
  entityType: string;
  entityId?: string;
  orgUnitId?: string;
  diff?: Record<string, unknown>;
}): Promise<void> {
  const db = await esgDb();
  const { error } = await db.rpc("log_audit", {
    p_action: input.action,
    p_entity_type: input.entityType,
    p_entity_id: input.entityId ?? null,
    p_org_unit_id: input.orgUnitId ?? null,
    p_diff: input.diff ?? null,
  });
  if (error) console.error("[audit] Eintrag nicht geschrieben", input.action, error.message);
}

export async function listAuditLog(limit = 200): Promise<Loaded<AuditLogRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("audit_log")
    .select("id, actor_id, actor_email, action, entity_type, entity_id, org_unit_id, diff, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as AuditLogRow[], error: null };
}

/** Änderungshistorie eines Werts — die fachliche Hälfte des Audit-Trails. */
export async function listValueHistory(valueId: string): Promise<Loaded<ValueHistoryRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("value_history")
    .select("id, value_id, org_unit_id, metric_id, period_id, action, old_value, new_value, changed_by, changed_at, reason")
    .eq("value_id", valueId)
    .order("changed_at", { ascending: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as ValueHistoryRow[], error: null };
}

/**
 * Welche Felder sich zwischen zwei Historienständen geändert haben. Die
 * Historie speichert ganze Zeilen; für die Anzeige interessiert nur, was
 * anders wurde — und Rauschen wie updated_at gehört nicht dazu.
 */
const NOISE = new Set(["updated_at", "updated_by", "created_at"]);

export function diffHistory(row: ValueHistoryRow): { field: string; from: unknown; to: unknown }[] {
  const before = row.old_value ?? {};
  const after = row.new_value ?? {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: { field: string; from: unknown; to: unknown }[] = [];
  for (const k of keys) {
    if (NOISE.has(k)) continue;
    const a = (before as Record<string, unknown>)[k];
    const b = (after as Record<string, unknown>)[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: k, from: a, to: b });
  }
  return out;
}
