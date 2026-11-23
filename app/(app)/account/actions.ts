"use server";

import { redirect } from "next/navigation";

import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { getSession } from "@lib/auth/session";
import type { AppRole } from "@lib/db/types";

/**
 * In einen anderen eigenen Zugang wechseln (Kontowechsel 2026-11-03). Die
 * Datenbank prüft, dass es den Zugang gibt (int_esg.switch_access); danach zur
 * Startseite, die je Zugang woanders hinführt.
 */
export async function switchAccessAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const role = String(formData.get("role") ?? "") as AppRole;
  const db = await esgDb();
  const { error } = await db.rpc("switch_access", { p_role: role });
  if (!error) await logAudit({ action: "user.switch_access", entityType: "user", entityId: session.userId, diff: { from: session.role, to: role } });
  redirect("/");
}
