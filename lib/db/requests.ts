// Kampagnen (data_requests) und ihre Positionen (SPEC §2.2 + §2.15).
//
// request_items ist gleichzeitig das Aufgaben-Objekt: eine Zeile = ein
// Datenpunkt, den eine konkrete Person für eine konkrete Einheit liefern soll.
// Kein separates tasks-Konzept, weil in diesem Produkt jede Aufgabe an einem
// Datenpunkt hängt.

import { esgDb, classifyDbError, type Loaded } from "./client";
import { PREVIOUS_PERIOD_SOURCE, carriesForward } from "../carry-forward";
import { applyCorrection, CORRECTION_COLUMNS, type Correction } from "./values";
import type {
  DataRequestRow,
  MetricRow,
  OrgUnitRow,
  RequestItemRow,
  RequestStatus,
  ValueStatus,
} from "./types";

const REQ_COLUMNS =
  "id, title, description, period_id, framework_id, scope_org_unit_id, status, due_on, opened_at, closed_at, created_at, updated_at, created_by";
const ITEM_COLUMNS =
  "id, request_id, org_unit_id, metric_id, assignee_id, assignee_department, status, due_on, suggested_value, value_id, submitted_at, reviewed_at, reviewed_by, created_at, updated_at";

export async function listRequests(): Promise<Loaded<DataRequestRow[]>> {
  const db = await esgDb();
  const { data, error } = await db.from("data_requests").select(REQ_COLUMNS).order("created_at", { ascending: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as DataRequestRow[], error: null };
}

export async function getRequest(id: string): Promise<Loaded<DataRequestRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("data_requests").select(REQ_COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as DataRequestRow | null) ?? null, error: null };
}

export async function createRequest(input: {
  title: string;
  description?: string;
  periodId: string;
  frameworkId?: string | null;
  scopeOrgUnitId: string;
  dueOn?: string | null;
  createdBy: string;
}): Promise<Loaded<DataRequestRow>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("data_requests")
    .insert({
      title: input.title.trim(),
      description: input.description || null,
      period_id: input.periodId,
      framework_id: input.frameworkId || null,
      scope_org_unit_id: input.scopeOrgUnitId,
      due_on: input.dueOn || null,
      status: "draft" satisfies RequestStatus,
      created_by: input.createdBy,
    })
    .select(REQ_COLUMNS)
    .single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as DataRequestRow, error: null };
}

export async function setRequestStatus(id: string, status: RequestStatus): Promise<Loaded<true>> {
  const db = await esgDb();
  const now = new Date().toISOString();
  const { error } = await db
    .from("data_requests")
    .update({
      status,
      opened_at: status === "open" ? now : undefined,
      closed_at: status === "closed" || status === "cancelled" ? now : undefined,
    })
    .eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/**
 * Deadline nachträglich setzen, ändern oder entfernen — für die Kampagnen und
 * alle ihre Positionen (überfällig, Aufgabenliste). Die automatische
 * Erinnerung liest `data_requests.due_on`; ihr Dedupe-Schlüssel enthält das
 * Datum, eine neue Deadline löst also wieder eine Erinnerung aus.
 */
export async function setRequestsDueOn(ids: string[], dueOn: string | null): Promise<Loaded<true>> {
  if (ids.length === 0) return { data: true, error: null };
  const db = await esgDb();
  const req = await db.from("data_requests").update({ due_on: dueOn }).in("id", ids);
  if (req.error) return { data: null, error: classifyDbError(req.error) };
  const items = await db.from("request_items").update({ due_on: dueOn }).in("request_id", ids);
  if (items.error) return { data: null, error: classifyDbError(items.error) };
  return { data: true, error: null };
}

// ─── Positionen ──────────────────────────────────────────────────────────

export async function listItems(requestId: string): Promise<Loaded<RequestItemRow[]>> {
  const db = await esgDb();
  const { data, error } = await db.from("request_items").select(ITEM_COLUMNS).eq("request_id", requestId);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as RequestItemRow[], error: null };
}

export async function getItem(id: string): Promise<Loaded<RequestItemRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("request_items").select(ITEM_COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as RequestItemRow | null) ?? null, error: null };
}

/**
 * Positionen erzeugen: Kreuzprodukt aus ausgewählten Einheiten und Metriken.
 *
 * `ignoreDuplicates` statt Konfliktfehler — die Kampagne um eine Einheit zu
 * erweitern, ist der Normalfall, und dabei sollen die bestehenden Positionen
 * samt Status und Zuweisung unangetastet bleiben.
 */
export async function generateItems(input: {
  requestId: string;
  orgUnitIds: string[];
  metricIds: string[];
  dueOn?: string | null;
}): Promise<Loaded<number>> {
  if (input.orgUnitIds.length === 0) {
    return { data: null, error: { kind: "conflict", message: "Keine Einheit ausgewählt." } };
  }
  if (input.metricIds.length === 0) {
    return { data: null, error: { kind: "conflict", message: "Keine Metrik ausgewählt." } };
  }

  const rows = input.orgUnitIds.flatMap((orgUnitId) =>
    input.metricIds.map((metricId) => ({
      request_id: input.requestId,
      org_unit_id: orgUnitId,
      metric_id: metricId,
      due_on: input.dueOn || null,
      status: "draft" satisfies ValueStatus,
    })),
  );

  // In Blöcken: eine Invest-Europe-Kampagne über zehn Portfoliounternehmen
  // erzeugt vierstellig viele Positionen, und ein einzelnes Insert darüber
  // läuft in Timeouts oder Payload-Grenzen.
  const db = await esgDb();
  let created = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await db
      .from("request_items")
      .upsert(rows.slice(i, i + 500), { onConflict: "request_id,org_unit_id,metric_id", ignoreDuplicates: true })
      .select("id");
    if (error) return { data: null, error: classifyDbError(error) };
    created += (data ?? []).length;
  }
  return { data: created, error: null };
}

export async function setItemStatus(
  itemId: string,
  status: ValueStatus,
  extra?: { valueId?: string | null; reviewedBy?: string },
): Promise<Loaded<true>> {
  const now = new Date().toISOString();
  const db = await esgDb();
  const { data, error } = await db
    .from("request_items")
    .update({
      status,
      value_id: extra?.valueId,
      submitted_at: status === "submitted" ? now : undefined,
      reviewed_at: status === "approved" || status === "rejected" ? now : undefined,
      reviewed_by: extra?.reviewedBy,
    })
    .eq("id", itemId)
    .select("id");
  if (error) return { data: null, error: classifyDbError(error) };
  // RLS filtert ein unerlaubtes UPDATE still auf null Zeilen — das darf nicht
  // als Erfolg durchgehen, sonst steht ein Wert da und die Position bleibt offen.
  if ((data ?? []).length === 0) {
    return { data: null, error: { kind: "denied", message: "Status der Position konnte nicht gesetzt werden (keine Berechtigung)." } };
  }
  return { data: true, error: null };
}

/**
 * Status vieler Positionen in einem Aufruf (TODO 31) — gleiche Regeln wie
 * setItemStatus (RLS, Prüf-Trigger). Fehlt eine Zeile (RLS filtert still),
 * gilt das als verweigert.
 */
export async function setItemsStatus(
  items: { itemId: string; valueId: string | null }[],
  status: ValueStatus,
): Promise<Loaded<number>> {
  if (items.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  const { data, error } = await db.rpc("set_items_status", {
    p_item_ids: items.map((i) => i.itemId),
    p_value_ids: items.map((i) => i.valueId),
    p_status: status,
  });
  if (error) return { data: null, error: classifyDbError(error) };
  const n = Number(data ?? 0);
  if (n < new Set(items.map((i) => i.itemId)).size) {
    return { data: null, error: { kind: "denied", message: "Status einiger Positionen konnte nicht gesetzt werden (keine Berechtigung)." } };
  }
  return { data: n, error: null };
}

/** Offene Positionen der angemeldeten Person — die Aufgabenliste aus §2.15. */
export async function listMyItems(userId: string): Promise<Loaded<RequestItemRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("request_items")
    .select(ITEM_COLUMNS)
    .eq("assignee_id", userId)
    .in("status", ["draft", "submitted", "in_review", "rejected"])
    .order("due_on", { nullsFirst: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as RequestItemRow[], error: null };
}

/**
 * Positionen, die auf Prüfung warten — die Gegenseite der Aufgabenliste.
 * RLS beschränkt das bereits auf sichtbare Einheiten.
 */
export async function listItemsForReview(): Promise<Loaded<RequestItemRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("request_items")
    .select(ITEM_COLUMNS)
    .in("status", ["submitted", "in_review"])
    .order("submitted_at");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as RequestItemRow[], error: null };
}

/**
 * Smart Mapping (§2.2): Vorschlag aus der Vorperiode. Kein eigenes Modul,
 * sondern eine Query — für jede Position mit freigegebenem Vorjahreswert wird
 * dieser als `suggested_value` hinterlegt.
 *
 * Der Vorschlag ersetzt keinen Wert. Er füllt nur das Eingabefeld vor, damit
 * „unverändert gegenüber Vorjahr" ein Klick statt einer Abschrift ist.
 */
export async function seedSuggestionsFromPreviousPeriod(input: {
  requestId: string;
  previousPeriodId: string;
}): Promise<Loaded<number>> {
  const db = await esgDb();

  const items = await listItems(input.requestId);
  if (items.error) return { data: null, error: items.error };
  const open = items.data.filter((i) => i.status === "draft" && i.suggested_value === null);
  if (open.length === 0) return { data: 0, error: null };

  // Schritt 2: Vorjahreswert = die vom eigenen Mandanten freigegebene Version
  // (je Wert die neueste), nicht der Rohwert.
  const { data: prev, error } = await db
    .from("value_reviews")
    .select(`${CORRECTION_COLUMNS}, value_versions!inner(org_unit_id, metric_id, version_no, value_number, value_text, value_bool, value_date, value_json, unit)`)
    .eq("decision", "approved")
    .eq("value_versions.period_id", input.previousPeriodId)
    .in("value_versions.org_unit_id", [...new Set(open.map((i) => i.org_unit_id))]);
  if (error) return { data: null, error: classifyDbError(error) };

  type PrevRow = {
    org_unit_id: string; metric_id: string; version_no: number;
    value_number: number | null; value_text: string | null; value_bool: boolean | null; value_date: string | null; value_json: unknown; unit: string | null;
  };
  const byKey = new Map<string, PrevRow>();
  for (const row of (prev ?? []) as unknown as ({ value_versions: PrevRow } & Correction)[]) {
    const v = applyCorrection(row.value_versions, row);
    const key = `${v.org_unit_id}:${v.metric_id}`;
    const cur = byKey.get(key);
    if (!cur || cur.version_no < v.version_no) byKey.set(key, v);
  }

  // Metrik-IDs für die Umleitungen in PREVIOUS_PERIOD_SOURCE.
  const keys = [...new Set([...Object.keys(PREVIOUS_PERIOD_SOURCE), ...Object.values(PREVIOUS_PERIOD_SOURCE)])];
  const { data: keyed } = await db.from("metrics").select("id, key").in("key", keys);
  const idByKey = new Map((keyed ?? []).map((m) => [(m as { key: string }).key, (m as { id: string }).id]));

  const { data: openMetrics } = await db
    .from("metrics")
    .select("id, key")
    .in("id", [...new Set(open.map((i) => i.metric_id))]);
  const keyOf = new Map(((openMetrics ?? []) as { id: string; key: string }[]).map((m) => [m.id, m.key]));
  const sourceOf = new Map<string, string>();
  for (const [target, source] of Object.entries(PREVIOUS_PERIOD_SOURCE)) {
    const t = idByKey.get(target);
    const s = idByKey.get(source);
    if (t && s) sourceOf.set(t, s);
  }

  let seeded = 0;
  for (const item of open) {
    const metricId = sourceOf.get(item.metric_id) ?? item.metric_id;
    const match = byKey.get(`${item.org_unit_id}:${metricId}`);
    if (!match) continue;
    // Übernahmeregeln (nur „Yes", nie, ganz): lib/carry-forward.ts
    if (!carriesForward(keyOf.get(item.metric_id) ?? "", match as { value_bool: boolean | null; value_json: unknown })) continue;
    const { error: upErr } = await db
      .from("request_items")
      .update({ suggested_value: match })
      .eq("id", item.id);
    if (!upErr) seeded++;
  }
  return { data: seeded, error: null };
}

/** Fortschritt einer Kampagne — was der Kampagnenliste als Balken dient. */
export function itemProgress(items: RequestItemRow[]): {
  total: number;
  approved: number;
  submitted: number;
  open: number;
  overdue: number;
} {
  const today = new Date().toISOString().slice(0, 10);
  return {
    total: items.length,
    approved: items.filter((i) => i.status === "approved").length,
    submitted: items.filter((i) => i.status === "submitted" || i.status === "in_review").length,
    open: items.filter((i) => i.status === "draft" || i.status === "rejected").length,
    overdue: items.filter(
      (i) => i.status !== "approved" && i.due_on !== null && i.due_on < today,
    ).length,
  };
}

/** Nachschlagetabellen für die Anzeige — spart N+1-Queries in den Listen. */
export function indexById<T extends { id: string }>(rows: T[]): Map<string, T> {
  return new Map(rows.map((r) => [r.id, r]));
}

export type ItemContext = {
  item: RequestItemRow;
  orgUnit: OrgUnitRow | undefined;
  metric: MetricRow | undefined;
};

export function withContext(
  items: RequestItemRow[],
  orgUnits: Map<string, OrgUnitRow>,
  metrics: Map<string, MetricRow>,
): ItemContext[] {
  return items.map((item) => ({
    item,
    orgUnit: orgUnits.get(item.org_unit_id),
    metric: metrics.get(item.metric_id),
  }));
}

/** Erhebung endgültig löschen, samt Positionen. Werte bleiben (siehe delete_data_request). */
export async function deleteRequest(id: string): Promise<Loaded<{ items: number }>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("delete_data_request", { p_request_id: id });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as { items: number }, error: null };
}

// ─── Zuständigkeit ───────────────────────────────────────────────────────
//
// Für die Antwort selbst ist keine Zuweisung nötig: das Portal zeigt einer
// Firma alle Fragen ihrer Einheit. Die Zuweisung steuert nur die Liste
// „Aufgaben“ — und wer zuständig ist, ist im Normalfall schlicht der Kontakt
// der Firma. Deshalb wird automatisch zugewiesen, statt Hunderte Positionen
// einzeln anzuklicken.

/** Kontaktperson einer Einheit: externer Kontakt vor internem, älteste Mitgliedschaft zuerst. */
export async function contactsByUnit(orgUnitIds: string[]): Promise<Loaded<Map<string, string>>> {
  if (orgUnitIds.length === 0) return { data: new Map(), error: null };
  const db = await esgDb();
  const { data, error } = await db
    .from("org_unit_members")
    .select("org_unit_id, user_id, role, created_at")
    .in("org_unit_id", orgUnitIds)
    .in("role", ["external_contributor", "contributor"])
    .order("created_at");
  if (error) return { data: null, error: classifyDbError(error) };
  const rows = (data ?? []) as { org_unit_id: string; user_id: string; role: string }[];
  const out = new Map<string, string>();
  for (const pref of ["external_contributor", "contributor"]) {
    for (const r of rows) if (r.role === pref && !out.has(r.org_unit_id)) out.set(r.org_unit_id, r.user_id);
  }
  return { data: out, error: null };
}

/**
 * Offene, noch niemandem zugewiesene Positionen einer Kampagne dem Kontakt
 * ihrer Firma zuweisen. Bereits gesetzte Zuweisungen bleiben unberührt.
 */
export async function autoAssignToContacts(requestId: string): Promise<Loaded<number>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("request_items")
    .select("org_unit_id")
    .eq("request_id", requestId)
    .is("assignee_id", null);
  if (error) return { data: null, error: classifyDbError(error) };
  const units = [...new Set(((data ?? []) as { org_unit_id: string }[]).map((r) => r.org_unit_id))];
  const contacts = await contactsByUnit(units);
  if (contacts.error) return { data: null, error: contacts.error };
  let n = 0;
  for (const [unitId, userId] of contacts.data) {
    const upd = await db
      .from("request_items")
      .update({ assignee_id: userId })
      .eq("request_id", requestId)
      .eq("org_unit_id", unitId)
      .is("assignee_id", null)
      .select("id");
    if (upd.error) return { data: null, error: classifyDbError(upd.error) };
    n += (upd.data ?? []).length;
  }
  return { data: n, error: null };
}

/**
 * Neuer Kontakt einer Einheit: ihre offenen, unzugewiesenen Positionen in
 * allen laufenden Kampagnen übernimmt er.
 */
export async function assignOpenItemsOfUnit(orgUnitId: string, userId: string): Promise<Loaded<number>> {
  const db = await esgDb();
  const reqs = await db.from("data_requests").select("id").in("status", ["draft", "open"]);
  if (reqs.error) return { data: null, error: classifyDbError(reqs.error) };
  const ids = ((reqs.data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return { data: 0, error: null };
  const upd = await db
    .from("request_items")
    .update({ assignee_id: userId })
    .in("request_id", ids)
    .eq("org_unit_id", orgUnitId)
    .is("assignee_id", null)
    .select("id");
  if (upd.error) return { data: null, error: classifyDbError(upd.error) };
  return { data: (upd.data ?? []).length, error: null };
}

/**
 * Späte Kampagne (Schritt 2): Positionen an schon vorhandene Werte hängen —
 * eingereichte landen direkt in der Prüfliste des neuen Mandanten.
 */
export async function linkExistingValues(requestId: string): Promise<Loaded<number>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("link_existing_values", { p_request_id: requestId });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: Number(data ?? 0), error: null };
}

