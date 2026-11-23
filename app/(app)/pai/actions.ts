"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { savePaiTexts } from "@lib/db/pai-texts";

/**
 * Freitext der PAI-Erklärung speichern (TODO 43): je Indikator „Explanation“ (e:<key>)
 * und „Actions taken …“ (a:<key>), je Abschnitt der Text (s:<key>).
 */
export async function savePaiTextsAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const fundId = String(formData.get("fund_id") ?? "");
  const periodId = String(formData.get("period_id") ?? "");
  const back = (params: Record<string, string>) =>
    redirect(`/pai?${new URLSearchParams({ fund: fundId, period: periodId, ...params }).toString()}`);
  if (!hasMinRole(session.role, "admin")) back({ error: "Only admins can edit the statement texts." });

  const keys = new Set<string>();
  for (const name of formData.keys()) {
    const m = /^(?:e|a|s):(.+)$/.exec(name);
    if (m) keys.add(m[1]);
  }
  const text = (name: string) => {
    const v = String(formData.get(name) ?? "").trim();
    return v ? v.slice(0, 4000) : null;
  };
  const rows = [...keys].map((k) =>
    k.startsWith("section:")
      ? { itemKey: k, explanation: text(`s:${k}`), actions: null }
      : { itemKey: k, explanation: text(`e:${k}`), actions: text(`a:${k}`) },
  );
  const res = await savePaiTexts(fundId, periodId, rows);
  if (res.error) back({ error: res.error.message });
  await logAudit({ action: "pai_statement.save_texts", entityType: "org_unit", entityId: fundId, orgUnitId: fundId, diff: { period_id: periodId, filled: res.data } });
  revalidatePath("/pai");
  back({ saved: "1" });
}
