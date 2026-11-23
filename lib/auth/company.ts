// Firmenrolle eines Portfoliokontakts (Team- und Zuweisungs-Reiter,
// 2026-10-08). SERVER-ONLY: liest die Mitgliedschaft mit der
// Service-Rolle, damit die Prüfung nicht von RLS-Sichtbarkeit abhängt.
import "server-only";

import { cache } from "react";

import { hasMinRole, type Session } from "@lib/auth/session";
import { createAdminClient } from "@lib/supabase/admin";

export type CompanyMembership = { orgUnitId: string; unitRole: "admin" | "editor"; department: string | null };

/** Eigene Firma (älteste Mitgliedschaft — dieselbe wie im Fragebogen) mit Firmenrolle. Einmal je Request (Layout, Zähler, Seite). */
export const companyMembership = cache(loadCompanyMembership);

async function loadCompanyMembership(userId: string): Promise<CompanyMembership | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .schema("int_esg")
    .from("org_unit_members")
    .select("org_unit_id, unit_role, department")
    .eq("user_id", userId)
    // Nur die Kontakt-Mitgliedschaft — dieselbe Person kann auch im Team eines VC sein (Kontowechsel).
    .eq("role", "external_contributor")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  const row = data as { org_unit_id: string; unit_role: "admin" | "editor"; department: string | null } | null;
  return row ? { orgUnitId: row.org_unit_id, unitRole: row.unit_role, department: row.department } : null;
}

/**
 * Darf diese Person den Fragebogen einreichen? Das VC-Team (Vorschau/Pflege)
 * ja, Portfoliokontakte nur als Firmen-Admin — Editoren speichern ihren Teil,
 * eingereicht wird gesammelt.
 */
export async function canSubmitSurvey(session: Pick<Session, "userId" | "role">): Promise<boolean> {
  // VC-Team: Admins und Editoren (Fund & GP survey); Auditoren sehen nur.
  if (session.role !== "external_contributor") return hasMinRole(session.role, "contributor");
  return (await companyMembership(session.userId))?.unitRole === "admin";
}

// ─── „Mark as done" (Reiter „My tasks") ────────────────────────────────────
// Tabelle int_esg.task_done hat bewusst keine RLS-Policies: nur diese
// Funktionen lesen/schreiben sie, nach der Prüfung im Aufrufer.

/** Wann diese Person ihren Teil der Periode als erledigt gemeldet hat (null = offen). */
export async function taskDoneAt(orgUnitId: string, periodId: string, userId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .schema("int_esg")
    .from("task_done")
    .select("done_at")
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as { done_at: string } | null)?.done_at ?? null;
}

/** Alle „erledigt"-Meldungen einer Firma und Periode (für „Assignments"): user_id → done_at. */
export async function taskDoneByUser(orgUnitId: string, periodId: string): Promise<Map<string, string>> {
  const { data } = await createAdminClient()
    .schema("int_esg")
    .from("task_done")
    .select("user_id, done_at")
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId);
  return new Map(((data ?? []) as { user_id: string; done_at: string }[]).map((r) => [r.user_id, r.done_at]));
}

/** Teil als erledigt melden (true) oder wieder öffnen (false). */
export async function setTaskDone(orgUnitId: string, periodId: string, userId: string, done: boolean): Promise<void> {
  const t = createAdminClient().schema("int_esg").from("task_done");
  if (done) {
    await t.upsert({ org_unit_id: orgUnitId, period_id: periodId, user_id: userId, done_at: new Date().toISOString() }, { onConflict: "org_unit_id,period_id,user_id" });
  } else {
    await t.delete().eq("org_unit_id", orgUnitId).eq("period_id", periodId).eq("user_id", userId);
  }
}
