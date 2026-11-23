"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { isLocalDemo } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";
import { notifyInvite } from "@lib/notify/notify";
import { departmentFrom, isUnitRole } from "@lib/team";
import { demoGuard } from "@lib/demo-mode";

// Team-Reiter: Firmen-Admins laden Kollegen in IHRE Firma
// ein, ändern Rolle/Abteilung, entfernen. Das VC-Team lädt die ersten Admins
// unter „Organisation" ein.
//
// Geschrieben wird mit der Service-Rolle (org_unit_members und IAM sind für
// Portfoliokontakte per RLS schreibgeschützt — mit gutem Grund). Deshalb prüft
// JEDE Aktion hier selbst: angemeldet, Portfoliokontakt, Admin genau der
// eigenen Firma. Die Firma kommt immer aus der eigenen Mitgliedschaft, nie aus
// dem Formular.

const TEAM = "/team";

function fail(message: string): never {
  redirect(`${TEAM}?${new URLSearchParams({ error: message }).toString()}`);
}

type Admin = ReturnType<typeof createAdminClient>;

/** Angemeldeter Firmen-Admin und seine Firma — sonst Abbruch. */
async function requireCompanyAdmin(): Promise<{ userId: string; orgUnitId: string; admin: Admin }> {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (session.role !== "external_contributor") fail("The team is managed by the company admins.");
  const own = await companyMembership(session.userId);
  if (!own) fail("You are not assigned to a company.");
  if (own.unitRole !== "admin") fail("Only admins can manage the team.");
  return { userId: session.userId, orgUnitId: own.orgUnitId, admin: createAdminClient() };
}

/** Mitgliedschaft eines Portfoliokontakts in DIESER Firma (Schutz gegen fremde IDs im Formular). */
async function memberOfUnit(admin: Admin, memberId: string, orgUnitId: string) {
  const { data } = await admin
    .schema("int_esg")
    .from("org_unit_members")
    .select("id, user_id, unit_role, department, role")
    .eq("id", memberId)
    .eq("org_unit_id", orgUnitId)
    .eq("role", "external_contributor")
    .maybeSingle();
  return data as { id: string; user_id: string; unit_role: string; department: string | null; role: string } | null;
}

async function adminCount(admin: Admin, orgUnitId: string): Promise<number> {
  const { count } = await admin
    .schema("int_esg")
    .from("org_unit_members")
    .select("id", { count: "exact", head: true })
    .eq("org_unit_id", orgUnitId)
    .eq("role", "external_contributor")
    .eq("unit_role", "admin");
  return count ?? 0;
}

/** Kollegen einladen — nur in die eigene Firma, Rolle Admin oder Editor. */
export async function inviteMemberAction(formData: FormData) {
  demoGuard("/team");
  const me = await requireCompanyAdmin();
  const esg = me.admin.schema("int_esg");

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim().replace(/\s+/g, " ");
  const unitRole = String(formData.get("unit_role") ?? "");
  const department = departmentFrom(String(formData.get("department") ?? ""), String(formData.get("department_other") ?? ""));
  const password = String(formData.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("Please enter a valid email address.");
  if (!fullName || fullName.length > 120) fail("Please enter the person's name.");
  if (!isUnitRole(unitRole)) fail("Unknown role.");
  if (department && typeof department === "object") fail(department.error);
  // Passwörter gibt es nur in der lokalen Demo (dort geht keine Login-E-Mail raus).
  if (isLocalDemo() && password.length < 8) fail("Please set a password with at least 8 characters (local demo only).");

  // Gibt es das Konto schon? Dann NUR die Mitgliedschaft ergänzen — Name und
  // Passwort fremder Konten fasst ein Firmen-Admin nie an.
  const found = await me.admin.schema("iam").rpc("find_user_id_by_email", { p_email: email });
  let userId = (found.data as string | null) ?? null;

  const iam = me.admin.schema("iam").from("user_app_access");
  if (userId) {
    const grants = await iam.select("id, role_key, status").eq("user_id", userId).eq("app_key", "esg");
    const rows = (grants.data ?? []) as { id: string; role_key: string; status: string }[];
    // Wer zum VC-Team gehört, wird hier nicht Firmenmitglied: die Mitgliedschaft
    // würde seine Prüfrechte an der Firma einschränken.
    if (rows.some((g) => g.role_key !== "external_contributor")) {
      fail("This person belongs to the investor team and can't be added here.");
    }
    if (rows.length === 0) {
      const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: "external_contributor", granted_by: me.userId });
      if (ins.error) fail(`Access could not be granted: ${ins.error.message}`);
    } else if (rows.some((g) => g.status !== "active")) {
      await iam.update({ status: "active", revoked_at: null }).eq("user_id", userId).eq("app_key", "esg");
    }
  } else {
    const created = await me.admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      ...(isLocalDemo() ? { password } : {}),
    });
    if (!created.data.user) fail(created.error?.message ?? "The account could not be created.");
    userId = created.data.user.id;
    const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: "external_contributor", granted_by: me.userId });
    if (ins.error) fail(`Access could not be granted: ${ins.error.message}`);
  }

  // Spiegelzeile (sonst erst beim ersten Login) — eine bestehende bleibt, wie sie ist,
  // nur wieder aktiv.
  const mirror = await esg
    .from("users")
    .upsert({ id: userId, email, full_name: fullName, app_role: "external_contributor", is_active: true }, { onConflict: "id", ignoreDuplicates: true });
  if (mirror.error) fail(mirror.error.message);
  await esg.from("users").update({ is_active: true }).eq("id", userId).eq("app_role", "external_contributor");

  const exists = await esg.from("org_unit_members").select("id").eq("org_unit_id", me.orgUnitId).eq("user_id", userId).maybeSingle();
  if (exists.data) fail("This person is already in the team.");
  const member = await esg.from("org_unit_members").insert({
    org_unit_id: me.orgUnitId,
    user_id: userId,
    role: "external_contributor",
    unit_role: unitRole,
    department: department as string | null,
    created_by: me.userId,
  });
  if (member.error) fail(member.error.message);

  await logAudit({
    action: "team.invite",
    entityType: "org_unit_member",
    entityId: userId,
    orgUnitId: me.orgUnitId,
    diff: { email, unit_role: unitRole, department },
  });
  const { session } = await getSession();
  const { data: unit } = await esg.from("org_units").select("name").eq("id", me.orgUnitId).maybeSingle();
  await notifyInvite({
    to: { email, name: fullName },
    invitedBy: session?.fullName ?? session?.email ?? null,
    as: `as ${unitRole === "admin" ? "admin" : "editor"} of ${(unit as { name: string } | null)?.name ?? "your company"} for its ESG reporting`,
    visibleTo: null,
    orgUnitId: me.orgUnitId,
    createdBy: me.userId,
  });
  revalidatePath(TEAM);
  redirect(`${TEAM}?${new URLSearchParams({ invited: email }).toString()}`);
}

/** Rolle und Abteilung eines Teammitglieds ändern. */
export async function updateMemberAction(formData: FormData) {
  demoGuard("/team");
  const me = await requireCompanyAdmin();
  const target = await memberOfUnit(me.admin, String(formData.get("member_id") ?? ""), me.orgUnitId);
  if (!target) fail("Team member not found.");

  const unitRole = String(formData.get("unit_role") ?? "");
  const department = departmentFrom(String(formData.get("department") ?? ""), String(formData.get("department_other") ?? ""));
  if (!isUnitRole(unitRole)) fail("Unknown role.");
  if (department && typeof department === "object") fail(department.error);
  // Mindestens ein Admin bleibt — sonst kann niemand mehr das Team verwalten.
  if (target.unit_role === "admin" && unitRole !== "admin" && (await adminCount(me.admin, me.orgUnitId)) <= 1) {
    fail("At least one admin must remain in the team.");
  }

  const upd = await me.admin
    .schema("int_esg")
    .from("org_unit_members")
    .update({ unit_role: unitRole, department: department as string | null })
    .eq("id", target.id);
  if (upd.error) fail(upd.error.message);

  await logAudit({
    action: "team.update",
    entityType: "org_unit_member",
    entityId: target.user_id,
    orgUnitId: me.orgUnitId,
    diff: { unit_role: [target.unit_role, unitRole], department: [target.department, department] },
  });
  revalidatePath(TEAM);
  redirect(`${TEAM}?saved=1`);
}

/** Teammitglied entfernen. Ohne weitere Firma endet auch der App-Zugang. */
export async function removeMemberAction(formData: FormData) {
  demoGuard("/team");
  const me = await requireCompanyAdmin();
  const target = await memberOfUnit(me.admin, String(formData.get("member_id") ?? ""), me.orgUnitId);
  if (!target) fail("Team member not found.");
  if (target.unit_role === "admin" && (await adminCount(me.admin, me.orgUnitId)) <= 1) {
    fail("At least one admin must remain in the team.");
  }

  const esg = me.admin.schema("int_esg");
  const del = await esg.from("org_unit_members").delete().eq("id", target.id);
  if (del.error) fail(del.error.message);
  // Offene Fragen dieser Firma, die der Person zugewiesen waren, wieder frei.
  await esg.from("request_items").update({ assignee_id: null }).eq("org_unit_id", me.orgUnitId).eq("assignee_id", target.user_id);

  // Keine weitere Firma → App-Zugang entziehen (nur Portfoliokontakte).
  const rest = await esg.from("org_unit_members").select("id", { count: "exact", head: true }).eq("user_id", target.user_id);
  if ((rest.count ?? 0) === 0) {
    await me.admin
      .schema("iam")
      .from("user_app_access")
      .update({ status: "revoked", revoked_at: new Date().toISOString() })
      .eq("user_id", target.user_id)
      .eq("app_key", "esg")
      .eq("role_key", "external_contributor");
    await esg.from("users").update({ is_active: false }).eq("id", target.user_id).eq("app_role", "external_contributor");
  }

  await logAudit({ action: "team.remove", entityType: "org_unit_member", entityId: target.user_id, orgUnitId: me.orgUnitId });
  revalidatePath(TEAM);
  redirect(`${TEAM}?removed=1`);
}
