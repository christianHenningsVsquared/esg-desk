// Mitgliedschaften je Org-Einheit (SPEC §2.19).
//
// IAM entscheidet, ob jemand die App überhaupt nutzen darf und in welcher
// Rolle. Diese Tabelle entscheidet, *welchen Teil des Portfolios* er sieht:
// Mitgliedschaft auf einer Einheit gilt für den ganzen Teilbaum darunter.
//
// Damit läuft auch der externe Datengeber aus §2.2 — eine Portfolio-Kontakt-
// person bekommt `external_contributor` auf genau ihrer Firma und sieht nichts
// vom restlichen Portfolio. Kein zweites Mandantenkonzept.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type { AppRole, OrgUnitMemberRow, UserRow } from "./types";

export type MemberWithUser = OrgUnitMemberRow & {
  user: Pick<UserRow, "id" | "email" | "full_name" | "app_role" | "is_active"> | null;
};

export async function listMembers(orgUnitId: string): Promise<Loaded<MemberWithUser[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_unit_members")
    .select("id, org_unit_id, user_id, role, unit_role, department, created_at, created_by, users!org_unit_members_user_id_fkey(id, email, full_name, app_role, is_active)")
    .eq("org_unit_id", orgUnitId);
  if (error) return { data: null, error: classifyDbError(error) };

  type Joined = OrgUnitMemberRow & { users: MemberWithUser["user"] };
  const rows = (data ?? []) as unknown as Joined[];
  return { data: rows.map(({ users, ...m }) => ({ ...m, user: users })), error: null };
}

export async function listUsers(): Promise<Loaded<UserRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("users")
    .select("id, email, full_name, app_role, is_active, tenant_id, last_seen_at, created_at, updated_at")
    .eq("is_active", true)
    .order("email");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as UserRow[], error: null };
}

export async function addMember(input: {
  orgUnitId: string;
  userId: string;
  role: AppRole;
  createdBy: string;
}): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("org_unit_members").insert({
    org_unit_id: input.orgUnitId,
    user_id: input.userId,
    role: input.role,
    created_by: input.createdBy,
  });
  if (error) {
    const classified = classifyDbError(error);
    if (classified.code === "23505") {
      return { data: null, error: { ...classified, message: "This person is already assigned to the unit." } };
    }
    return { data: null, error: classified };
  }
  return { data: true, error: null };
}

export async function removeMember(memberId: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { data, error } = await db.from("org_unit_members").delete().eq("id", memberId).select("id");
  if (error) return { data: null, error: classifyDbError(error) };
  // RLS lässt fremd vergebene Firmenzugänge stehen — dann nicht „gelöscht“ melden.
  if ((data ?? []).length === 0) {
    return { data: null, error: { kind: "denied", code: "42501", message: "This access was granted by someone else and can't be removed here." } };
  }
  return { data: true, error: null };
}

/**
 * Beim Anmelden int_esg.users aus IAM spiegeln. Ohne diesen Aufruf bleibt jede
 * Anmeldung rollenlos: users hat keine INSERT-Policy für authenticated, weil
 * eine selbst vergebene Rolle Rechteausweitung wäre.
 *
 * Fehler werden geschluckt — solange das Schema nicht steht, schlägt das hier
 * bei jedem Aufruf fehl, und das ist der erwartete Zustand, kein Grund, die
 * Seite scheitern zu lassen.
 */
export async function ensureUserRole(): Promise<AppRole | null> {
  const db = await esgDb();
  const { data, error } = await db.rpc("ensure_user");
  if (error) return null;
  return (data as AppRole | null) ?? null;
}

/**
 * Rolle in der eigenen Firma (Portfoliokontakte): „admin" | „editor", null ohne
 * Mitgliedschaft. Dieselbe Firma wie im Fragebogen (älteste Mitgliedschaft).
 */
export async function ownUnitRole(userId: string): Promise<"admin" | "editor" | null> {
  const db = await esgDb();
  const { data } = await db
    .from("org_unit_members")
    .select("unit_role")
    .eq("user_id", userId)
    // Nur die Kontakt-Mitgliedschaft — dieselbe Person kann auch im Team eines VC sein (Kontowechsel).
    .eq("role", "external_contributor")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return ((data as { unit_role: "admin" | "editor" } | null)?.unit_role) ?? null;
}

/** Anzeigenamen (Name, sonst E-Mail) zu Nutzer-IDs — so weit per RLS sichtbar. */
export async function userNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const db = await esgDb();
  const { data } = await db.from("users").select("id, full_name, email").in("id", unique);
  return new Map(((data ?? []) as { id: string; full_name: string | null; email: string }[]).map((u) => [u.id, u.full_name || u.email]));
}

/** Mitgliedschaften mehrerer Einheiten auf einmal (für Zuständigkeiten je Firma). */
export async function listMembersOfUnits(orgUnitIds: string[]): Promise<Loaded<{ org_unit_id: string; user_id: string; role: AppRole }[]>> {
  if (orgUnitIds.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const { data, error } = await db.from("org_unit_members").select("org_unit_id, user_id, role").in("org_unit_id", orgUnitIds);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as { org_unit_id: string; user_id: string; role: AppRole }[], error: null };
}
