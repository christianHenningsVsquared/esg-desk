import { cache } from "react";

import { createClient } from "@lib/supabase/server";
import { esgDb, classifyDbError, type DbError } from "@lib/db/client";
import { ROLE_RANK, type AppRole, type UserRow } from "@lib/db/types";

export type Session = {
  userId: string;
  email: string;
  /** null solange kein int_esg.users-Satz existiert (Schema fehlt oder Erst-Login). */
  role: AppRole | null;
  fullName: string | null;
  /** Mandant (Manager-Einheit) interner Nutzer; null bei Portfoliokontakten und beim Betreiber. */
  tenantId: string | null;
};

/**
 * Die angemeldete Person plus ihre App-Rolle.
 *
 * Zwei Quellen, absichtlich: `auth.users` liefert Identität (die Middleware hat
 * die Session schon geprüft), `int_esg.users` liefert die Rolle. Fehlt der
 * int_esg-Satz, ist `role` null — das ist kein Fehler, sondern der Zustand vor
 * dem ersten Schema-Deploy und vor dem ersten IAM-Sync.
 *
 * Wichtig: das ist die **gecachte** Rolle. Für Autorisierung, die sofort
 * greifen muss, ist iam.user_app_access die Wahrheit (AUTH_STANDARD.md §5) —
 * hier geht es um UI-Sichtbarkeit, nicht um die Sicherheitsgrenze. Die
 * Sicherheitsgrenze ist RLS in Abschnitt 5 von db/schema.sql.
 *
 * Einmal je Request (React cache, 2026-10-09): Layout, interner Bereich, Seite
 * und Hilfsfunktionen fragen alle nach der Session — vorher lief jedes Mal
 * Auth-Abfrage + ensure_user + users, ~0,1 s pro Aufruf, 3–4× je Seite.
 */
export const getSession = cache(loadSession);

async function loadSession(): Promise<{ session: Session | null; error: DbError | null }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { session: null, error: null };

  const base: Session = {
    userId: user.id,
    email: user.email ?? "",
    role: null,
    fullName: null,
    tenantId: null,
  };

  const db = await esgDb();

  // Spiegelt den IAM-Grant nach int_esg.users und stempelt last_seen_at.
  // Muss vor dem SELECT laufen: beim ersten Login existiert der Satz noch
  // nicht, und users hat aus gutem Grund keine INSERT-Policy für den Client.
  // Der Rückgabewert wird nicht verwendet — maßgeblich ist die Zeile, die die
  // Funktion geschrieben hat, damit hier genau eine Quelle gilt.
  await db.rpc("ensure_user");

  const { data, error } = await db
    .from("users")
    .select("id, email, full_name, app_role, is_active, tenant_id")
    .eq("id", user.id)
    .maybeSingle<Pick<UserRow, "id" | "email" | "full_name" | "app_role" | "is_active" | "tenant_id">>();

  if (error) return { session: base, error: classifyDbError(error) };
  if (!data || !data.is_active) return { session: base, error: null };

  return {
    session: { ...base, role: data.app_role, fullName: data.full_name, tenantId: data.tenant_id },
    error: null,
  };
}

/** Betreiber: 'owner' ohne Mandant — verwaltet Manager, Perioden, Nutzer; keine ESG-Daten (wie int_esg.is_operator()). */
export function isOperator(session: Pick<Session, "role" | "tenantId"> | null): boolean {
  return session?.role === "owner" && session.tenantId === null;
}

/**
 * Rollen im VC-Team:
 * - Admin: legt an (Erhebungen, Struktur, Team) und gibt frei — alles.
 * - Editor: beantwortet die Fund & GP survey, sieht alles. Technisch die
 *   IAM-Rolle „contributor“ („Internal data owner — fills datapoints“), damit
 *   der zentrale IAM-Katalog unverändert bleibt.
 * - Auditor: sieht alles inkl. Audit log, ändert nichts.
 * analyst und viewer werden nicht mehr vergeben (Altbestand).
 */
export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner",
  admin: "Admin",
  analyst: "Analyst (legacy)",
  contributor: "Editor",
  external_contributor: "Company contact",
  auditor: "Auditor",
  viewer: "Viewer (legacy)",
};

/** Zum VC-Team gehörig (jede interne Rolle) — nicht Portfoliokontakte. */
export function isTeamRole(role: AppRole | null): boolean {
  return role !== null && role !== "external_contributor";
}

/** Rangvergleich, gleiche Semantik wie int_esg.has_min_role() in SQL. */
export function hasMinRole(role: AppRole | null, min: AppRole): boolean {
  if (!role) return false;
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

/** Ein Zugang der angemeldeten Person (Kontowechsel 2026-11-03). */
export type Access = { role: AppRole; scopeId: string | null; scopeName: string | null; active: boolean };

/** Alle aktiven Zugänge — mehr als einer: Menü zum Wechseln unten in der Seitenleiste. */
export const getAccesses = cache(async (): Promise<Access[]> => {
  const db = await esgDb();
  const { data } = await db.rpc("my_accesses");
  return ((data ?? []) as { role: AppRole; scope_id: string | null; scope_name: string | null; active: boolean }[]).map((a) => ({
    role: a.role,
    scopeId: a.scope_id,
    scopeName: a.scope_name,
    active: a.active,
  }));
});

/** Bezeichnung eines Zugangs: „Platform admin", „Example VC · Admin", „Firma · Company contact". */
export function accessLabel(a: Pick<Access, "role" | "scopeId" | "scopeName">): string {
  if (a.role === "owner" && a.scopeId === null) return "Platform admin";
  const role = a.role === "external_contributor" ? "Company contact" : ROLE_LABELS[a.role];
  return a.scopeName ? `${a.scopeName} · ${role}` : role;
}
