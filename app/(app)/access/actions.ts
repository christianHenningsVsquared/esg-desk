"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole, isOperator, ROLE_LABELS } from "@lib/auth/session";
import { inviteInternalUser, operatorUserIds, revokeOperatorAccess } from "@lib/auth/invite";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { getOrgUnit } from "@lib/db/org-units";
import { isLocalDemo } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";
import { notifyInvite } from "@lib/notify/notify";
import { departmentFrom, isUnitRole } from "@lib/team";
import { demoGuard } from "@lib/demo-mode";

function back(params: Record<string, string>): never {
  redirect(`/access?${new URLSearchParams({ view: "contacts", ...params }).toString()}`);
}

/**
 * Kontakt einer Portfoliofirma einladen (VC-Admin, 2026-10-08) — z. B. den
 * ersten Firmen-Admin, der danach sein Team selbst pflegt. Konto ohne Passwort
 * (Anmeldung per E-Mail-Link/Microsoft), nur in der lokalen Demo mit Passwort.
 * Gleiche Regeln wie „Invite" im Team-Reiter der Firma (app/(app)/team/actions.ts).
 */
export async function inviteContactAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const companyId = String(formData.get("org_unit_id") ?? "");
  if (!hasMinRole(session.role, "admin")) back({ company: companyId, error: "Only admins can invite contacts." });

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim().replace(/\s+/g, " ");
  const unitRole = String(formData.get("unit_role") ?? "");
  const department = departmentFrom(String(formData.get("department") ?? ""), String(formData.get("department_other") ?? ""));
  const password = String(formData.get("password") ?? "");
  const fail = (error: string): never => back({ company: companyId, error });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("Please enter a valid email address.");
  if (!fullName || fullName.length > 120) fail("Please enter the person's name.");
  if (!isUnitRole(unitRole)) fail("Unknown company role.");
  if (department && typeof department === "object") fail(department.error);
  if (isLocalDemo() && password.length < 8) fail("Please set a password with at least 8 characters (local demo only).");

  // Nur Firmen, die der eigene Mandant sieht (RLS) — sonst „nicht gefunden".
  const company = await getOrgUnit(companyId);
  if (!company.data || company.data.kind !== "company") fail("Company not found.");

  const admin = createAdminClient();
  const esg = admin.schema("int_esg");
  const iam = admin.schema("iam").from("user_app_access");
  const found = await admin.schema("iam").rpc("find_user_id_by_email", { p_email: email });
  let userId = (found.data as string | null) ?? null;

  if (userId) {
    const grants = await iam.select("id, role_key, status").eq("user_id", userId).eq("app_key", "esg");
    const rows = (grants.data ?? []) as { id: string; role_key: string; status: string }[];
    // Wer zu einem VC-Team gehört, wird nicht Firmenkontakt.
    if (rows.some((g) => g.role_key !== "external_contributor")) fail("This person belongs to an investor team and can't be added as a contact.");
    if (rows.length === 0) {
      const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: "external_contributor", granted_by: session.userId });
      if (ins.error) fail(`Access could not be granted: ${ins.error.message}`);
    } else if (rows.some((g) => g.status !== "active")) {
      await iam.update({ status: "active", revoked_at: null }).eq("user_id", userId).eq("app_key", "esg");
    }
  } else {
    const created = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      ...(isLocalDemo() ? { password } : {}),
    });
    if (!created.data.user) fail(created.error?.message ?? "The account could not be created.");
    userId = created.data.user!.id;
    const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: "external_contributor", granted_by: session.userId });
    if (ins.error) fail(`Access could not be granted: ${ins.error.message}`);
  }

  const mirror = await esg
    .from("users")
    .upsert({ id: userId, email, full_name: fullName, app_role: "external_contributor", is_active: true }, { onConflict: "id", ignoreDuplicates: true });
  if (mirror.error) fail(mirror.error.message);
  await esg.from("users").update({ is_active: true }).eq("id", userId).eq("app_role", "external_contributor");

  const exists = await esg.from("org_unit_members").select("id").eq("org_unit_id", companyId).eq("user_id", userId).maybeSingle();
  if (exists.data) fail("This person is already a contact of this company.");
  const member = await esg.from("org_unit_members").insert({
    org_unit_id: companyId,
    user_id: userId,
    role: "external_contributor",
    unit_role: unitRole,
    department: department as string | null,
    created_by: session.userId,
  });
  if (member.error) fail(member.error.message);

  await logAudit({
    action: "contact.invite",
    entityType: "org_unit_member",
    entityId: String(userId),
    orgUnitId: companyId,
    diff: { email, unit_role: unitRole, department },
  });
  await notifyInvite({
    to: { email, name: fullName },
    invitedBy: session.fullName ?? session.email,
    as: `as ${unitRole === "admin" ? "company admin" : "editor"} of ${company.data!.name} for its ESG reporting`,
    visibleTo: session.tenantId,
    orgUnitId: companyId,
    createdBy: session.userId,
  });
  revalidatePath("/access");
  back({ company: companyId, invited: email });
}

/**
 * Name und E-Mail eines Portfoliokontakts ändern (VC-Admin). Die E-Mail ist die
 * Anmeldung — sie ändert sich im Konto mit. Interne Kollegen kommen aus der
 * zentralen Benutzerverwaltung und werden hier nicht geändert.
 */
export async function updateContactAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const memberId = String(formData.get("member_id") ?? "");
  const companyFilter = String(formData.get("company") ?? "");
  const params: Record<string, string> = companyFilter ? { company: companyFilter } : {};
  const fail = (error: string): never => back({ ...params, edit: memberId, error });
  if (!hasMinRole(session.role, "admin")) fail("Only admins can edit contacts.");

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim().replace(/\s+/g, " ");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("Please enter a valid email address.");
  if (!fullName || fullName.length > 120) fail("Please enter the person's name.");

  // Sichtbarkeit über RLS: nur Kontakte von Firmen des eigenen Mandanten.
  const db = await esgDb();
  const { data: member } = await db
    .from("org_unit_members")
    .select("user_id, org_unit_id, role")
    .eq("id", memberId)
    .maybeSingle();
  const row = member as { user_id: string; org_unit_id: string; role: string } | null;
  if (!row || row.role !== "external_contributor") fail("Contact not found.");

  const admin = createAdminClient();
  const account = await admin.auth.admin.getUserById(row!.user_id);
  if (!account.data.user) fail("Contact not found.");
  const emailChanged = (account.data.user!.email ?? "").toLowerCase() !== email;
  if (emailChanged) {
    // Die E-Mail ist die Anmeldung: wer sie ändert, kann das Konto übernehmen
    // (Sicherheitsprüfung 2026-10-10, H2). Nur als Tippfehler-Korrektur erlaubt —
    // das Konto war noch nie angemeldet, und alle Zugänge darauf hat der eigene
    // Mandant vergeben. Sonst ändert die Person ihre Adresse selbst.
    if (account.data.user!.last_sign_in_at) {
      fail("This contact has already signed in – only they can change their email address. You can change the name.");
    }
    const { data: grants } = await admin.schema("int_esg").from("org_unit_members").select("created_by").eq("user_id", row!.user_id);
    const granters = [...new Set(((grants ?? []) as { created_by: string | null }[]).map((g) => g.created_by))];
    const { data: own } = granters.includes(null)
      ? { data: [] }
      : await admin.schema("int_esg").from("users").select("id").in("id", granters as string[]).eq("tenant_id", session.tenantId ?? "");
    if (!session.tenantId || (own ?? []).length !== granters.length) {
      fail("This contact was also invited by someone else – their email address can't be changed here.");
    }
  }
  const updated = await admin.auth.admin.updateUserById(row!.user_id, {
    ...(emailChanged ? { email, email_confirm: true } : {}),
    user_metadata: { full_name: fullName },
  });
  if (updated.error) {
    fail(/already|registered|exists/i.test(updated.error.message) ? "This email address is already used by another account." : updated.error.message);
  }
  const mirror = await admin.schema("int_esg").from("users").update({ email, full_name: fullName }).eq("id", row!.user_id);
  if (mirror.error) fail(mirror.error.message);

  await logAudit({
    action: "contact.update",
    entityType: "user",
    entityId: row!.user_id,
    orgUnitId: row!.org_unit_id,
    diff: { email, full_name: fullName },
  });
  revalidatePath("/access");
  back({ ...params, saved: "1" });
}

const TEAM_ROLE_KEYS = ["admin", "contributor", "auditor"] as const;

function backTeam(params: Record<string, string>): never {
  redirect(`/access?${new URLSearchParams({ view: "team", ...params }).toString()}`);
}

/**
 * Kollegen in den eigenen Mandanten einladen (Mandanten-Admin, 2026-10-08):
 * IAM-Grant mit Rolle admin/auditor/viewer und scope_id = eigener Manager,
 * Mitgliedschaft auf dem Manager. Konto ohne Passwort (E-Mail-Link/Microsoft),
 * nur in der lokalen Demo mit Passwort. Hat der Betreiber am Manager Domains
 * hinterlegt, nur Adressen dieser Domains. Nie owner.
 */
export async function inviteColleagueAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) backTeam({ error: "Only admins of a manager can invite colleagues." });
  const tenantId = session.tenantId!;

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim().replace(/\s+/g, " ");
  const role = String(formData.get("role") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) backTeam({ error: "Please enter a valid email address." });
  if (!fullName || fullName.length > 120) backTeam({ error: "Please enter the person's name." });
  if (!(TEAM_ROLE_KEYS as readonly string[]).includes(role)) backTeam({ error: "Unknown role." });
  if (isLocalDemo() && password.length < 8) backTeam({ error: "Please set a password with at least 8 characters (local demo only)." });

  const manager = await getOrgUnit(tenantId);
  if (!manager.data) backTeam({ error: "Manager not found." });
  const domains = manager.data!.email_domains ?? [];
  const domain = email.split("@")[1];
  if (domains.length > 0 && !domains.includes(domain)) {
    backTeam({ error: `Only addresses of ${domains.map((d) => `@${d}`).join(", ")} can be invited.` });
  }

  const admin = createAdminClient();
  const esg = admin.schema("int_esg");
  const iam = admin.schema("iam").from("user_app_access");
  const found = await admin.schema("iam").rpc("find_user_id_by_email", { p_email: email });
  let userId = (found.data as string | null) ?? null;

  if (userId) {
    const grants = await iam.select("id, role_key, scope_id, status").eq("user_id", userId).eq("app_key", "esg");
    const rows = (grants.data ?? []) as { id: string; role_key: string; scope_id: string | null; status: string }[];
    // Fremde Mandanten und Firmenkontakte: neutrale Meldung, nichts verraten (DORA).
    if (rows.some((g) => g.role_key === "external_contributor" || g.role_key === "owner" || (g.scope_id && g.scope_id !== tenantId))) {
      backTeam({ error: "This address can't be added to your team." });
    }
    if (rows.length === 0) {
      const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: role, scope_id: tenantId, granted_by: session.userId });
      if (ins.error) backTeam({ error: `Access could not be granted: ${ins.error.message}` });
    } else {
      await iam.update({ role_key: role, scope_id: tenantId, status: "active", revoked_at: null }).eq("user_id", userId).eq("app_key", "esg");
    }
  } else {
    const created = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      ...(isLocalDemo() ? { password } : {}),
    });
    if (!created.data.user) backTeam({ error: created.error?.message ?? "The account could not be created." });
    userId = created.data.user!.id;
    const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: role, scope_id: tenantId, granted_by: session.userId });
    if (ins.error) backTeam({ error: `Access could not be granted: ${ins.error.message}` });
  }

  const mirror = await esg
    .from("users")
    .upsert({ id: userId, email, full_name: fullName, app_role: role, tenant_id: tenantId, is_active: true }, { onConflict: "id" });
  if (mirror.error) backTeam({ error: mirror.error.message });
  const member = await esg
    .from("org_unit_members")
    .upsert({ org_unit_id: tenantId, user_id: userId, role, created_by: session.userId }, { onConflict: "org_unit_id,user_id" });
  if (member.error) backTeam({ error: member.error.message });

  await logAudit({ action: "team.invite_colleague", entityType: "user", entityId: String(userId), orgUnitId: tenantId, diff: { email, role } });
  await notifyInvite({
    to: { email, name: fullName },
    invitedBy: session.fullName ?? session.email,
    as: `to the team of ${manager.data!.name} (role: ${ROLE_LABELS[role as keyof typeof ROLE_LABELS] ?? role})`,
    visibleTo: tenantId,
    orgUnitId: tenantId,
    createdBy: session.userId,
  });
  revalidatePath("/access");
  backTeam({ invited: email });
}

/**
 * Rolle eines Kollegen im eigenen Team ändern (Admin / Editor / Auditor), 2026-10-15:
 * vorher legte „Assign existing colleague“ nur eine Zuordnung an – für jemanden, der schon im
 * Team war, endete das mit „already assigned“, und die eigentliche Rolle (IAM-Grant, aus dem
 * ensure_user die Session-Rolle spiegelt) blieb unverändert. Jetzt ändert diese Aktion Grant,
 * Spiegelzeile und Mitgliedschaft zusammen. Nur Kollegen des eigenen Mandanten, nie die eigene
 * Rolle (sonst sperrt man sich aus), nie Owner.
 */
export async function setColleagueRoleAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) backTeam({ error: "Only admins can change roles." });
  const tenantId = session.tenantId!;
  const userId = String(formData.get("user_id") ?? "");
  const role = String(formData.get("role") ?? "");
  if (!userId) backTeam({ error: "No person selected." });
  if (!(TEAM_ROLE_KEYS as readonly string[]).includes(role)) backTeam({ error: "Unknown role." });
  if (userId === session.userId) backTeam({ error: "You can't change your own role — ask another admin." });

  const admin = createAdminClient();
  const esg = admin.schema("int_esg");
  const { data } = await esg.from("users").select("email, app_role, tenant_id, is_active").eq("id", userId).maybeSingle();
  const u = data as { email: string; app_role: string; tenant_id: string | null; is_active: boolean } | null;
  // Nur Kollegen des eigenen Mandanten (DORA): fremde Konten werden wie unbekannte behandelt.
  if (!u || u.tenant_id !== tenantId || u.app_role === "external_contributor") backTeam({ error: "Colleague not found." });
  if (u!.app_role === "owner") backTeam({ error: "The owner's role can't be changed here." });
  if (u!.app_role === role) backTeam({ saved: "1" });

  const grant = await admin
    .schema("iam")
    .from("user_app_access")
    .update({ role_key: role, status: "active", revoked_at: null })
    .eq("user_id", userId)
    .eq("app_key", "esg")
    .select("id");
  if (grant.error) backTeam({ error: `The role could not be changed: ${grant.error.message}` });
  if ((grant.data ?? []).length === 0) {
    const ins = await admin.schema("iam").from("user_app_access").insert({ user_id: userId, app_key: "esg", role_key: role, scope_id: tenantId, granted_by: session.userId });
    if (ins.error) backTeam({ error: `The role could not be changed: ${ins.error.message}` });
  }
  const mirror = await esg.from("users").update({ app_role: role, is_active: true }).eq("id", userId);
  if (mirror.error) backTeam({ error: mirror.error.message });
  const member = await esg
    .from("org_unit_members")
    .upsert({ org_unit_id: tenantId, user_id: userId, role, created_by: session.userId }, { onConflict: "org_unit_id,user_id" });
  if (member.error) backTeam({ error: member.error.message });

  await logAudit({ action: "team.change_role", entityType: "user", entityId: userId, orgUnitId: tenantId, diff: { email: u!.email, from: u!.app_role, role } });
  revalidatePath("/access");
  backTeam({ saved: "1" });
}

/**
 * Kollegen aus dem eigenen Team entfernen: Mitgliedschaft löschen und — wenn er
 * zum eigenen Mandanten gehört — den App-Zugang entziehen (Grant revoked,
 * Spiegelzeile inaktiv). Sich selbst entfernt man nicht (sonst sperrt man sich aus).
 */
export async function removeColleagueAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) backTeam({ error: "Only admins can remove colleagues." });
  const memberId = String(formData.get("member_id") ?? "");

  const db = await esgDb();
  const { data } = await db.from("org_unit_members").select("user_id, org_unit_id, role").eq("id", memberId).maybeSingle();
  const row = data as { user_id: string; org_unit_id: string; role: string } | null;
  if (!row || row.role === "external_contributor") backTeam({ error: "Colleague not found." });
  if (row!.user_id === session.userId) backTeam({ error: "You can't remove yourself." });

  const admin = createAdminClient();
  const del = await admin.schema("int_esg").from("org_unit_members").delete().eq("id", memberId);
  if (del.error) backTeam({ error: del.error.message });

  const { data: u } = await admin.schema("int_esg").from("users").select("tenant_id").eq("id", row!.user_id).maybeSingle();
  if ((u as { tenant_id: string | null } | null)?.tenant_id === session.tenantId) {
    await admin.schema("iam").from("user_app_access")
      .update({ status: "revoked", revoked_at: new Date().toISOString() })
      .eq("user_id", row!.user_id).eq("app_key", "esg");
    await admin.schema("int_esg").from("users").update({ is_active: false }).eq("id", row!.user_id);
  }

  await logAudit({ action: "team.remove_colleague", entityType: "user", entityId: row!.user_id, orgUnitId: row!.org_unit_id });
  revalidatePath("/access");
  backTeam({ saved: "1" });
}

// ─── Betreiber-Team ─────────────────────────────────────
// Eine Rolle: Platform admin (owner ohne Mandant). Keine weiteren Rollen.

function backOperator(params: Record<string, string>): never {
  redirect(`/access?${new URLSearchParams(params).toString()}`);
}

export async function inviteOperatorAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isOperator(session)) backOperator({ error: "Only platform admins can invite platform admins." });
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const res = await inviteInternalUser({
    email,
    fullName: String(formData.get("full_name") ?? ""),
    role: "owner",
    tenantId: null,
    password: String(formData.get("password") ?? ""),
    grantedBy: session.userId,
  });
  if ("error" in res) backOperator({ error: res.error });
  await logAudit({ action: "operator.invite", entityType: "user", entityId: res.userId, diff: { email } });
  await notifyInvite({
    to: { email, name: String(formData.get("full_name") ?? "").trim() || null },
    invitedBy: session.fullName ?? session.email,
    as: "as platform admin",
    visibleTo: null,
    platform: true,
    createdBy: session.userId,
  });
  revalidatePath("/access");
  backOperator({ invited: email });
}

export async function removeOperatorAction(formData: FormData) {
  demoGuard("/access");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isOperator(session)) backOperator({ error: "Only platform admins can remove platform admins." });
  const userId = String(formData.get("user_id") ?? "");
  if (userId === session.userId) backOperator({ error: "You can't remove yourself." });
  const db = await esgDb();
  const { data } = await db.from("users").select("email").eq("id", userId).maybeSingle();
  const u = data as { email: string } | null;
  if (!u || !(await operatorUserIds()).has(userId)) backOperator({ error: "Platform admin not found." });
  await revokeOperatorAccess(userId);
  await logAudit({ action: "operator.remove", entityType: "user", entityId: userId, diff: { email: u!.email } });
  revalidatePath("/access");
  backOperator({ saved: "1" });
}
