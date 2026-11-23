"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { createPeriod, renamePeriod, setPeriodLocked } from "@lib/db/periods";

function fail(message: string): never {
  redirect(`/periods?error=${encodeURIComponent(message)}`);
}

export async function createPeriodAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) fail("Only admins can create periods.");

  // Perioden sind immer Kalenderjahre, 1.1.–31.12. — für alle VCs derselbe
  // Katalogeintrag je Jahr. Die Datenbank prüft das ebenfalls (add_tenant_period).
  const year = String(formData.get("year") ?? "").trim();
  const label = String(formData.get("label") ?? "").trim() || `FY${year}`;
  if (!/^\d{4}$/.test(year)) fail("Please choose a year.");
  const startsOn = `${year}-01-01`;
  if (!session.tenantId) fail("Periods belong to a management company — sign in as one of its admins.");

  // Ende rechnet die Datenbank (add_tenant_period); die Periode gehört dem eigenen Mandanten.
  const result = await createPeriod({ label, startsOn });
  if (result.error) fail(result.error.message);

  await logAudit({ action: "period.create", entityType: "reporting_period", entityId: result.data.id, orgUnitId: session.tenantId, diff: { label } });
  revalidatePath("/periods");
}

/**
 * Sperren ist die Handlung mit der größten Wirkung auf dieser Seite: danach
 * nimmt die Periode keine Werte mehr an, auch nicht per Import. Deshalb
 * landet sie im Audit-Log.
 */
export async function setPeriodLockedAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) fail("Only admins can lock periods.");

  const id = String(formData.get("id") ?? "");
  const locked = String(formData.get("locked") ?? "") === "true";
  if (!id) fail("No period given.");

  const result = await setPeriodLocked(id, locked);
  if (result.error) fail(result.error.message);

  await logAudit({
    action: locked ? "period.lock" : "period.unlock",
    entityType: "reporting_period",
    entityId: id,
    orgUnitId: session.tenantId ?? undefined,
  });
  revalidatePath("/periods");
}

/** Bezeichnung einer Periode ändern (z. B. „FY02026“ → „FY2026“) — nur für den eigenen Mandanten. */
export async function renamePeriodAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) fail("Only admins can rename periods.");

  const id = String(formData.get("id") ?? "");
  const label = String(formData.get("label") ?? "").trim().replace(/\s+/g, " ");
  if (!id) fail("No period given.");
  if (!label) fail("Please enter a label.");
  if (label.length > 60) fail("The label can have at most 60 characters.");

  const result = await renamePeriod(id, label);
  if (result.error) fail(result.error.message);

  await logAudit({ action: "period.rename", entityType: "reporting_period", entityId: id, orgUnitId: session.tenantId ?? undefined, diff: { label } });
  revalidatePath("/periods");
  redirect("/periods");
}
