"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { familyRoots, decodeTarget, suggestedDepartment, type AssignTarget } from "@lib/assignments";
import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { listMembers } from "@lib/db/members";
import { loadPortal, type PortalQuestion } from "@lib/db/portal";
import { createAdminClient } from "@lib/supabase/admin";

// Zuweisungs-Reiter: Firmen-Admins weisen Fragen Personen
// oder Abteilungen ihrer Firma zu. Geschrieben wird mit der Service-Rolle
// (assignee_* ändert per Trigger sonst nur das Kampagnen-Team) — deshalb prüft
// jede Aktion selbst: Firmen-Admin, Firma aus der eigenen Mitgliedschaft,
// Zielperson im eigenen Team, Positionen aus dem eigenen Fragebogen.

const PAGE = "/assignments";

function back(params: Record<string, string>): never {
  redirect(`${PAGE}?${new URLSearchParams(params).toString()}`);
}

function fail(message: string, periodId?: string): never {
  back({ error: message, ...(periodId ? { p: periodId } : {}) });
}

type Context = {
  userId: string;
  orgUnitId: string;
  periodId: string;
  questions: PortalQuestion[];
  roots: Map<string, string>;
  teamUserIds: Set<string>;
};

async function context(formData: FormData): Promise<Context> {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (session.role !== "external_contributor") fail("Assignments are managed by the company admins.");
  const own = await companyMembership(session.userId);
  if (!own || own.unitRole !== "admin") fail("Only admins can assign questions.");

  const periodId = String(formData.get("period_id") ?? "");
  const portal = await loadPortal(own.orgUnitId);
  const period = portal.data?.find((p) => p.periodId === periodId);
  if (!period) fail("Survey not found.");
  const questions = period.sections.flatMap((s) => s.questions);
  const roots = familyRoots(questions.map((q) => ({ key: q.metric.key, dependsOn: q.dependsOn?.key ?? null })));

  const members = await listMembers(own.orgUnitId);
  const teamUserIds = new Set((members.data ?? []).filter((m) => m.role === "external_contributor").map((m) => m.user_id));
  return { userId: session.userId, orgUnitId: own.orgUnitId, periodId, questions, roots, teamUserIds };
}

/** Zielwert prüfen: Person muss im eigenen Team sein. */
function target(ctx: Context, raw: string): AssignTarget {
  const t = decodeTarget(raw);
  if (!t) fail("Unknown assignment.", ctx.periodId);
  if (t.userId && !ctx.teamUserIds.has(t.userId)) fail("This person is not in your team.", ctx.periodId);
  return t;
}

/** Alle Positionen der Familien (Elternfrage + Folgefragen, alle Fonds) zuweisen. */
async function assignFamilies(ctx: Context, byRoot: Map<string, AssignTarget>): Promise<number> {
  const db = createAdminClient().schema("int_esg");
  // Gleiche Ziele zusammen schreiben.
  const groups = new Map<string, { t: AssignTarget; itemIds: string[] }>();
  for (const q of ctx.questions) {
    const t = byRoot.get(ctx.roots.get(q.metric.key) ?? q.metric.key);
    if (!t) continue;
    const k = `${t.userId ?? ""}|${t.department ?? ""}`;
    const g = groups.get(k) ?? { t, itemIds: [] };
    g.itemIds.push(q.item.id, ...q.alsoAsked.map((a) => a.id));
    groups.set(k, g);
  }
  let n = 0;
  for (const { t, itemIds } of groups.values()) {
    const { error } = await db
      .from("request_items")
      .update({ assignee_id: t.userId, assignee_department: t.department })
      .eq("org_unit_id", ctx.orgUnitId)
      .in("id", itemIds);
    if (error) fail(error.message, ctx.periodId);
    n += itemIds.length;
  }
  return n;
}

async function done(ctx: Context, action: string, count: number, diff: Record<string, unknown> = {}): Promise<never> {
  await logAudit({ action, entityType: "request_item", orgUnitId: ctx.orgUnitId, diff: { period_id: ctx.periodId, items: count, ...diff } });
  revalidatePath(PAGE);
  revalidatePath("/portal");
  back({ p: ctx.periodId, saved: "1" });
}

/** Zuweisungen eines Abschnitts speichern (je Familie ein Feld a_<metricKey>). */
export async function saveAssignmentsAction(formData: FormData) {
  const ctx = await context(formData);
  const byRoot = new Map<string, AssignTarget>();
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith("a_")) continue;
    const key = name.slice(2);
    if (ctx.roots.get(key) !== key) continue; // nur Elternfragen sind zuweisbar
    byRoot.set(key, target(ctx, String(value)));
  }
  const n = await assignFamilies(ctx, byRoot);
  await done(ctx, "assignment.save", n);
}

/** Einen ganzen Abschnitt einer Person/Abteilung zuweisen. */
export async function assignSectionAction(formData: FormData) {
  const ctx = await context(formData);
  const section = String(formData.get("section") ?? "");
  const t = target(ctx, String(formData.get("target") ?? ""));
  const byRoot = new Map<string, AssignTarget>();
  for (const q of ctx.questions) {
    if (q.section.join(" › ") !== section) continue;
    byRoot.set(ctx.roots.get(q.metric.key) ?? q.metric.key, t);
  }
  const n = await assignFamilies(ctx, byRoot);
  await done(ctx, "assignment.section", n, { section });
}

/** Vorschlag nach Abteilung — nur für noch nicht zugewiesene Familien. */
export async function suggestAssignmentsAction(formData: FormData) {
  const ctx = await context(formData);
  const byRoot = new Map<string, AssignTarget>();
  for (const q of ctx.questions) {
    if (ctx.roots.get(q.metric.key) !== q.metric.key) continue;
    if (q.item.assignee_id || q.item.assignee_department) continue;
    byRoot.set(q.metric.key, { userId: null, department: suggestedDepartment(q.section) });
  }
  const n = await assignFamilies(ctx, byRoot);
  await done(ctx, "assignment.suggest", n);
}

/** Alle Zuweisungen der Periode aufheben. */
export async function clearAssignmentsAction(formData: FormData) {
  const ctx = await context(formData);
  const byRoot = new Map<string, AssignTarget>();
  for (const q of ctx.questions) {
    if (ctx.roots.get(q.metric.key) === q.metric.key) byRoot.set(q.metric.key, { userId: null, department: null });
  }
  const n = await assignFamilies(ctx, byRoot);
  await done(ctx, "assignment.clear", n);
}
