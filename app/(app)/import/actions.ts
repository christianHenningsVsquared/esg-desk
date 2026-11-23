"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { getOrgUnit } from "@lib/db/org-units";
import { loadPortal } from "@lib/db/portal";
import { parseValue, upsertValues } from "@lib/db/values";
import { MASTER_KEYS } from "@lib/company-id";
import { buildImportPreview, type PreviewItem } from "@lib/import/preview";
import { readInvestEuropeWorkbook, readMrfCsv } from "@lib/import/read";
import type { SheetKey } from "@lib/export/invest-europe-xlsx";

/** Nur Firmen-Admins importieren. */
async function companyAdmin() {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const m = session.role === "external_contributor" ? await companyMembership(session.userId) : null;
  if (!m || m.unitRole !== "admin") return null;
  return { session, unitId: m.orgUnitId };
}

export type AnalyzeState =
  | { error: string }
  | { periodId: string; periodLabel: string; fileName: string; source: string; skipped: number; formulas: number; items: PreviewItem[]; counts: Record<string, number> }
  | null;

const MAX_BYTES = 10 * 1024 * 1024;

/** Datei lesen und mit dem Fragebogen abgleichen — speichert nichts. */
export async function analyzeImportAction(_prev: AnalyzeState, formData: FormData): Promise<AnalyzeState> {
  const ctx = await companyAdmin();
  if (!ctx) return { error: "Only admins of your company can import answers." };
  const periodId = String(formData.get("period_id") ?? "");
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Please choose a file." };
  if (file.size > MAX_BYTES) return { error: "The file is larger than 10 MB." };

  const name = file.name.toLowerCase();
  const buf = new Uint8Array(await file.arrayBuffer());
  const unit = await getOrgUnit(ctx.unitId);
  const read = name.endsWith(".csv")
    ? readMrfCsv(new TextDecoder("utf-8").decode(buf))
    : name.endsWith(".xlsx") || name.endsWith(".xlsm")
      ? await readInvestEuropeWorkbook(buf, ((unit.data?.pc_tier ?? "minimum") as SheetKey))
      : { error: "Please upload the Invest Europe workbook (.xlsx) or a machine-readable file (.csv)." };
  if ("error" in read) return { error: read.error };
  if (read.rows.length === 0) return { error: "The file contains no answers." };

  const preview = await buildImportPreview(ctx.unitId, periodId, read);
  return { periodId, periodLabel: preview.periodLabel, fileName: file.name, source: read.source, skipped: read.skipped, formulas: read.formulas ?? 0, items: preview.items, counts: preview.counts };
}

/**
 * Ausgewählte Werte als Entwurf in den Fragebogen übernehmen (Quelle „import“).
 * Erneut geprüft gegen die Frage; Kommentare bleiben stehen. Eingereicht wird wie
 * immer im ESG survey.
 */
export async function applyImportAction(formData: FormData) {
  const ctx = await companyAdmin();
  if (!ctx) redirect("/import?error=" + encodeURIComponent("Only admins of your company can import answers."));
  const periodId = String(formData.get("period_id") ?? "");
  const refs = formData.getAll("take").map(String);
  if (refs.length === 0) redirect("/import?error=" + encodeURIComponent("Nothing selected."));

  const portal = await loadPortal(ctx!.unitId);
  const pp = portal.data?.find((p) => p.periodId === periodId);
  if (!pp) redirect("/import?error=" + encodeURIComponent("Survey period not found."));
  const byCode = new Map(pp!.sections.flatMap((s) => s.questions).filter((q) => q.code).map((q) => [q.code!, q]));

  const rows: Parameters<typeof upsertValues>[0] = [];
  const problems: string[] = [];
  for (const ref of refs) {
    const q = byCode.get(ref);
    const raw = String(formData.get(`raw:${ref}`) ?? "");
    // Stammdaten nie über den Import (auch nicht mit manipuliertem Formular).
    if (!q || (Object.values(MASTER_KEYS) as string[]).includes(q.metric.key)) continue;
    const choices = Array.isArray(q.metric.choices) ? (q.metric.choices as string[]) : undefined;
    const parsed = parseValue(q.metric.value_type, raw, "en", choices);
    if ("error" in parsed) {
      problems.push(`${ref}: ${parsed.error}`);
      continue;
    }
    rows.push({
      orgUnitId: ctx!.unitId,
      metricId: q.metric.id,
      periodId,
      value: parsed.value,
      unit: q.metric.unit,
      source: "import",
      status: "draft",
      note: q.value?.note ?? null,
      userId: ctx!.session.userId,
    });
  }
  const res = await upsertValues(rows);
  if (res.error) redirect("/import?error=" + encodeURIComponent(res.error.message));

  await logAudit({
    action: "values.imported",
    entityType: "org_unit",
    entityId: ctx!.unitId,
    orgUnitId: ctx!.unitId,
    diff: { period_id: periodId, answers: rows.length, file: String(formData.get("file_name") ?? ""), problems: problems.length },
  });
  revalidatePath("/portal");
  revalidatePath("/tasks");
  redirect(`/portal?${new URLSearchParams({ p: periodId, imported: String(rows.length) }).toString()}`);
}
