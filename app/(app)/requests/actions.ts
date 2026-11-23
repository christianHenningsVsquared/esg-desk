"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import {
  deleteRequest,
  getRequest,
  getItem,
  listRequests,
  setItemStatus,
  setRequestStatus,
  setRequestsDueOn,
} from "@lib/db/requests";
import { getMetric } from "@lib/db/metrics";
import { correctValue, listValuesByIds, parseValue, reviewValue, reviewValues, submitValues, upsertValue } from "@lib/db/values";
import { localeFor } from "@lib/i18n";
import { REQUEST_STATUSES, type RequestStatus } from "@lib/db/types";
import { companiesNotSubmitted, notifyReturned, REMINDER_AUDIENCES, sendReminders, type ReminderAudience } from "@lib/notify/notify";

/** Mail an die Firmen-Admins nach „Return“ (TODO 16). */
async function mailReturned(session: { userId: string; tenantId: string | null }, valueIds: string[], comment: string | null) {
  if (!session.tenantId || valueIds.length === 0) return;
  const found = await listValuesByIds(valueIds);
  const values = (found.data ?? []).map((v) => ({ orgUnitId: v.org_unit_id, periodId: v.period_id }));
  await notifyReturned({ tenantId: session.tenantId, values, comment, createdBy: session.userId });
}

function fail(path: string, message: string): never {
  // back-Adressen der Review queue tragen schon Parameter (?period=…).
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
}

async function requireAnalyst(path: string) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) {
    fail(path, "Only admins can manage campaigns and approve answers.");
  }
  return session;
}

export async function setRequestStatusAction(formData: FormData) {
  const requestId = String(formData.get("request_id") ?? "");
  const path = `/requests/${requestId}`;
  await requireAnalyst(path);

  const status = String(formData.get("status") ?? "");
  if (!REQUEST_STATUSES.includes(status as RequestStatus)) fail(path, "Unknown status.");

  const result = await setRequestStatus(requestId, status as RequestStatus);
  if (result.error) fail(path, result.error.message);

  await logAudit({ action: `request.${status}`, entityType: "data_request", entityId: requestId });
  revalidatePath(path);
}

/**
 * Deadline einer Kampagne setzen, ändern oder entfernen (leeres Datum). Ein
 * Survey legt je Fonds mehrere Kampagnen mit derselben Deadline an — „all“
 * zieht alle nicht abgebrochenen Kampagnen derselben Periode mit.
 */
export async function setRequestDeadlineAction(formData: FormData) {
  const requestId = String(formData.get("request_id") ?? "");
  const path = `/requests/${requestId}`;
  await requireAnalyst(path);

  const raw = String(formData.get("due_on") ?? "").trim();
  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) fail(path, "Please enter a valid date.");
  const dueOn = raw || null;

  const req = await getRequest(requestId);
  if (req.error) fail(path, req.error.message);
  if (!req.data) fail(path, "Campaign not found.");

  let ids = [requestId];
  if (formData.get("all") === "1") {
    const all = await listRequests();
    if (all.error) fail(path, all.error.message);
    ids = all.data.filter((r) => r.period_id === req.data!.period_id && r.status !== "cancelled").map((r) => r.id);
  }

  const result = await setRequestsDueOn(ids, dueOn);
  if (result.error) fail(path, result.error.message);

  for (const id of ids) {
    await logAudit({ action: "request.deadline", entityType: "data_request", entityId: id, diff: { due_on: dueOn ?? "removed" } });
  }
  revalidatePath("/requests");
  redirect(`${path}?deadline=${ids.length}#deadline`);
}

/**
 * Wert einreichen. Schreibt den Wert nach metric_values und hängt die Position
 * daran — die Position ist die Aufgabe, der Wert ist das Ergebnis.
 *
 * Status ist immer `submitted`, nie `approved`: Freigeben ist ein eigener
 * Schritt mit eigener Rechteschranke. Wer beides darf, klickt zweimal.
 */
export async function submitValueAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  const locale = localeFor(session.role);
  const en = locale === "en";
  const itemId = String(formData.get("item_id") ?? "");
  const back = String(formData.get("back") ?? "/tasks");
  if (!itemId) fail(back, en ? "No item given." : "Keine Position angegeben.");

  const item = await getItem(itemId);
  if (item.error) fail(back, item.error.message);
  if (!item.data) fail(back, en ? "Item not found." : "Position nicht gefunden.");

  const metric = await getMetric(item.data.metric_id);
  if (metric.error) fail(back, metric.error.message);
  if (!metric.data) fail(back, en ? "Metric not found." : "Metrik nicht gefunden.");

  const parsed = parseValue(metric.data.value_type, String(formData.get("value") ?? ""), locale, metric.data.choices);
  if ("error" in parsed) fail(back, parsed.error);

  const periodId = String(formData.get("period_id") ?? "");
  if (!periodId) fail(back, en ? "No period given." : "Keine Periode angegeben.");

  const value = await upsertValue({
    orgUnitId: item.data.org_unit_id,
    metricId: item.data.metric_id,
    periodId,
    value: parsed.value,
    unit: metric.data.unit,
    source: "questionnaire",
    status: "draft",
    note: String(formData.get("note") ?? "").trim() || null,
    userId: session.userId,
  });
  if (value.error) fail(back, value.error.message);
  // Schritt 2: Einreichen friert eine Version ein.
  const sub = await submitValues([value.data.id], session.userId);
  if (sub.error) fail(back, sub.error.message);

  const linked = await setItemStatus(itemId, "submitted", { valueId: value.data.id });
  if (linked.error) fail(back, linked.error.message);

  revalidatePath(back);
  revalidatePath("/tasks");
}

/** Freigeben oder ablehnen — ab hier fließt der Wert in Berichte. */
export async function reviewItemAction(formData: FormData) {
  const back = String(formData.get("back") ?? "/tasks");
  const session = await requireAnalyst(back);

  const itemId = String(formData.get("item_id") ?? "");
  const valueId = String(formData.get("value_id") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approved" && decision !== "rejected") fail(back, "Unknown decision.");
  if (!valueId) fail(back, "There is no submitted value for this question.");

  // Schritt 2: review_version prüft, spiegelt die Positionen des Mandanten und protokolliert.
  const comment = String(formData.get("comment") ?? "").trim() || null;
  if (decision === "rejected" && !comment) fail(back, "Returning needs a reason — the company sees it at the question.");
  void itemId;
  const reviewed = await reviewValue(valueId, decision, session.userId, comment);
  if (reviewed.error) fail(back, reviewed.error.message);
  if (decision === "rejected") await mailReturned(session, [valueId], comment);

  revalidatePath(back);
  revalidatePath("/tasks");
}

/**
 * Freigeben/Ablehnen einer oder mehrerer Antworten (Wert-IDs). Trifft alle
 * Positionen, die an diesen Werten hängen — also alle Fonds, die die Frage
 * gestellt haben.
 */
export async function reviewValuesAction(formData: FormData) {
  const back = String(formData.get("back") ?? "/tasks");
  const session = await requireAnalyst(back);
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "approved" && decision !== "rejected") fail(back, "Unknown decision.");
  const ids = String(formData.get("value_ids") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (ids.length === 0) fail(back, "No answers selected.");
  const comment = String(formData.get("comment") ?? "").trim() || null;
  if (decision === "rejected" && !comment) fail(back, "Returning needs a reason — the company sees it at the question.");

  // Schritt 2: je Wert review_version (protokolliert selbst).
  const res = await reviewValues(ids, decision, session.userId, comment);
  if (res.error) fail(back, res.error.message);
  if (decision === "rejected") await mailReturned(session, ids, comment);
  revalidatePath(back);
  revalidatePath("/portal");
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}reviewed=${res.data}&decision=${decision}`);
}

/**
 * Freigeben mit Korrektur (Review queue, 2026-10-09): eigener Wert statt der
 * Antwort der Firma — gilt nur für den eigenen Mandanten (Berichte, PAI, Export).
 * Die Antwort der Firma und andere VCs bleiben unberührt; die Firma sieht die
 * Korrektur mit Begründung an der Frage.
 */
export async function correctValueAction(formData: FormData) {
  const back = String(formData.get("back") ?? "/tasks");
  await requireAnalyst(back);
  const valueId = String(formData.get("value_id") ?? "");
  const raw = String(formData.get("value") ?? "");
  const comment = String(formData.get("comment") ?? "").trim();
  if (!valueId) fail(back, "No answer selected.");
  if (!comment) fail(back, "A correction needs a reason — the company sees it at the question.");

  const found = await listValuesByIds([valueId]);
  const current = found.data?.[0];
  if (!current) fail(back, "Answer not found.");
  const metric = await getMetric(current.metric_id);
  if (!metric.data) fail(back, "Question not found.");
  const parsed = parseValue(metric.data.value_type, raw, "en", metric.data.choices);
  if ("error" in parsed) fail(back, parsed.error);

  const res = await correctValue(valueId, parsed.value, comment);
  if (res.error) fail(back, res.error.message);
  revalidatePath(back);
  revalidatePath("/portal");
  revalidatePath("/review");
  const sep = back.includes("?") ? "&" : "?";
  redirect(`${back}${sep}reviewed=1&decision=corrected`);
}

/**
 * „Send reminder to selected“ auf der Kampagnenseite (TODO 16, 2026-10-09):
 * Mail an die ausgewählten Firmen – je Firma, nicht pauschal; Empfänger wählbar: nur Admins,
 * Admins plus Zuständige (Assignments) oder das ganze Team der Firma. Nur
 * Firmen der Kampagne, die noch nicht alles eingereicht haben; auch nach der Frist
 * (überfällig erinnert der VC selbst, nicht automatisch). Höchstens eine Erinnerung
 * je Firma und Tag, auch über mehrere Kampagnen.
 */
export async function sendReminderAction(formData: FormData) {
  const requestId = String(formData.get("request_id") ?? "");
  const path = `/requests/${requestId}`;
  const session = await requireAnalyst(path);
  const req = await getRequest(requestId);
  if (!req.data) fail(path, "Campaign not found.");
  if (req.data.status !== "open") fail(path, "Only open campaigns can send reminders.");
  if (!session.tenantId) fail(path, "Only admins of a manager can send reminders.");
  const audienceRaw = String(formData.get("audience") ?? "admins");
  if (!(REMINDER_AUDIENCES as readonly string[]).includes(audienceRaw)) fail(path, "Unknown recipients.");
  const audience = audienceRaw as ReminderAudience;
  const selected = new Set(formData.getAll("company_id").map(String));
  if (selected.size === 0) fail(path, "Please select at least one company to remind.");
  const companyIds = (await companiesNotSubmitted(requestId)).filter((id) => id !== req.data!.scope_org_unit_id && selected.has(id));
  if (companyIds.length === 0) fail(path, "The selected companies have already submitted – nobody to remind.");
  const res = await sendReminders({
    tenantId: session.tenantId!,
    periodId: req.data!.period_id,
    requestId,
    dueOn: req.data!.due_on,
    companyIds,
    audience,
    createdBy: session.userId,
    auto: false,
  });
  await logAudit({
    action: "request.remind",
    entityType: "data_request",
    entityId: requestId,
    orgUnitId: req.data!.scope_org_unit_id,
    diff: { companies: companyIds.length, to: audience, emails: res.queued, already_today: res.skipped, without_admin: res.noContact.join(", ") || null },
  });
  revalidatePath(path);
  const q = new URLSearchParams({ reminded: String(res.queued), already: String(res.skipped) });
  if (res.noContact.length) q.set("nocontact", res.noContact.join("|"));
  redirect(`${path}?${q.toString()}#reminder`);
}

/** Erhebung endgültig löschen. Die erfassten Werte der Firmen bleiben erhalten. */
export async function deleteRequestAction(formData: FormData) {
  const requestId = String(formData.get("request_id") ?? "");
  const path = `/requests/${requestId}`;
  await requireAnalyst(path);
  if (formData.get("confirm") !== "on") fail(path, "Please confirm the deletion.");

  const req = await getRequest(requestId);
  const title = req.data?.title ?? requestId;

  const res = await deleteRequest(requestId);
  if (res.error) fail(path, res.error.message);

  await logAudit({
    action: "data_request.delete",
    entityType: "data_request",
    entityId: requestId,
    orgUnitId: req.data?.scope_org_unit_id,
    diff: { title, items: res.data.items },
  });

  revalidatePath("/requests");
  revalidatePath("/portal");
  revalidatePath("/tasks");
  redirect(`/requests?deleted=${encodeURIComponent(title)}`);
}

/**
 * Alle offenen Kampagnen eines Fonds bzw. GP in einer Periode schließen — aus der
 * Review queue, wenn alles freigegeben ist (TODO 32, 2026-10-09).
 */
export async function closeSurveyAction(formData: FormData) {
  await requireAnalyst("/tasks");
  const ids = String(formData.get("request_ids") ?? "").split(",").filter(Boolean);
  if (ids.length === 0) fail("/tasks", "No campaigns given.");
  let closed = 0;
  for (const id of ids) {
    const req = await getRequest(id);
    if (!req.data || req.data.status !== "open") continue;
    const res = await setRequestStatus(id, "closed");
    if (res.error) fail("/tasks", res.error.message);
    closed++;
    await logAudit({ action: "data_request.close", entityType: "data_request", entityId: id, orgUnitId: req.data.scope_org_unit_id, diff: { via: "review_queue" } });
  }
  revalidatePath("/tasks");
  revalidatePath("/requests");
  revalidatePath("/portal");
  redirect(`/tasks?closed=${closed}`);
}
