"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, isOperator } from "@lib/auth/session";
import { inviteInternalUser } from "@lib/auth/invite";
import { logAudit } from "@lib/db/audit";
import { notifyInvite } from "@lib/notify/notify";
import { createOrgUnit, getOrgUnit, slugify, updateOrgUnit } from "@lib/db/org-units";
import { demoGuard } from "@lib/demo-mode";

function back(params: Record<string, string>): never {
  redirect(`/investors?${new URLSearchParams(params).toString()}`);
}

async function requireOperator() {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isOperator(session)) back({ error: "Only the platform operator manages investors." });
  return session;
}

function domains(raw: FormDataEntryValue | null): string[] {
  return String(raw ?? "").split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);
}

/**
 * Neuen Investor (VC = Mandant) anlegen: Manager-Einheit mit E-Mail-Domains und
 * erstem Admin — ohne ihn könnte sich beim neuen VC niemand anmelden. Fonds,
 * Firmen und Team legt der VC danach selbst an.
 */
export async function createInvestorAction(formData: FormData) {
  demoGuard("/investors");
  const session = await requireOperator();
  const name = String(formData.get("name") ?? "").trim();
  const country = String(formData.get("country_code") ?? "").trim().toUpperCase() || undefined;
  const allowed = domains(formData.get("email_domains"));
  const email = String(formData.get("admin_email") ?? "").trim().toLowerCase();
  if (!name) back({ error: "Please enter the name of the management company (GP)." });
  if (allowed.length > 0 && !allowed.includes(email.split("@")[1] ?? "")) {
    back({ error: `The first admin's address must be one of the allowed domains (${allowed.map((d) => `@${d}`).join(", ")}).` });
  }

  const created = await createOrgUnit({ parentId: null, kind: "manager", name, slug: slugify(name), countryCode: country, managerId: null }, session.userId);
  if (created.error) back({ error: created.error.message });
  const id = created.data.id;
  if (allowed.length > 0) {
    const upd = await updateOrgUnit(id, { name, countryCode: country ?? null, sectorNace: null, emailDomains: allowed });
    if (upd.error) back({ error: `Created, but the email domains could not be saved: ${upd.error.message}` });
  }
  await logAudit({ action: "investor.create", entityType: "org_unit", entityId: id, orgUnitId: id, diff: { name, email_domains: allowed.join(", ") } });

  const invited = await inviteInternalUser({
    email,
    fullName: String(formData.get("admin_name") ?? ""),
    role: "admin",
    tenantId: id,
    password: String(formData.get("password") ?? ""),
    grantedBy: session.userId,
  });
  if ("error" in invited) back({ error: `${name} was created, but the first admin could not be invited: ${invited.error}` });
  await logAudit({ action: "investor.invite_admin", entityType: "user", entityId: invited.userId, orgUnitId: id, diff: { email } });
  await notifyInvite({
    to: { email, name: String(formData.get("admin_name") ?? "").trim() || null },
    invitedBy: session.fullName ?? session.email,
    as: `as admin of ${name}`,
    visibleTo: id,
    platform: true,
    orgUnitId: id,
    createdBy: session.userId,
  });
  revalidatePath("/investors");
  back({ created: name });
}

/** Weiteren Admin eines Investors einladen (z. B. wenn der einzige ausgefallen ist). */
export async function inviteInvestorAdminAction(formData: FormData) {
  demoGuard("/investors");
  const session = await requireOperator();
  const managerId = String(formData.get("manager_id") ?? "");
  const manager = await getOrgUnit(managerId);
  if (!manager.data || manager.data.kind !== "manager") back({ error: "Investor not found." });
  const email = String(formData.get("admin_email") ?? "").trim().toLowerCase();
  const allowed = manager.data!.email_domains ?? [];
  if (allowed.length > 0 && !allowed.includes(email.split("@")[1] ?? "")) {
    back({ error: `Only addresses of ${allowed.map((d) => `@${d}`).join(", ")} can be invited for ${manager.data!.name}.` });
  }
  const invited = await inviteInternalUser({
    email,
    fullName: String(formData.get("admin_name") ?? ""),
    role: "admin",
    tenantId: managerId,
    password: String(formData.get("password") ?? ""),
    grantedBy: session.userId,
  });
  if ("error" in invited) back({ error: invited.error });
  await logAudit({ action: "investor.invite_admin", entityType: "user", entityId: invited.userId, orgUnitId: managerId, diff: { email } });
  await notifyInvite({
    to: { email, name: String(formData.get("admin_name") ?? "").trim() || null },
    invitedBy: session.fullName ?? session.email,
    as: `as admin of ${manager.data!.name}`,
    visibleTo: managerId,
    platform: true,
    orgUnitId: managerId,
    createdBy: session.userId,
  });
  revalidatePath("/investors");
  back({ invited: email });
}

/** Erlaubte E-Mail-Domains eines Investors ändern. */
export async function updateInvestorDomainsAction(formData: FormData) {
  await requireOperator();
  const managerId = String(formData.get("manager_id") ?? "");
  const manager = await getOrgUnit(managerId);
  if (!manager.data || manager.data.kind !== "manager") back({ error: "Investor not found." });
  const allowed = domains(formData.get("email_domains"));
  const upd = await updateOrgUnit(managerId, {
    name: manager.data!.name,
    countryCode: manager.data!.country_code,
    sectorNace: manager.data!.sector_nace,
    emailDomains: allowed,
  });
  if (upd.error) back({ error: upd.error.message });
  await logAudit({ action: "investor.update_domains", entityType: "org_unit", entityId: managerId, orgUnitId: managerId, diff: { email_domains: allowed.join(", ") } });
  revalidatePath("/investors");
  back({ saved: manager.data!.name });
}
