"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { listFunds, listHoldings } from "@lib/db/holdings";
import { listMetrics } from "@lib/db/metrics";
import { getOrgUnit, houseManagerIds, listHouseParents } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { parseValue } from "@lib/db/values";
import {
  matchCompany,
  previewBlock,
  readFundWorkbook,
  templateMetrics,
  type ImportItem,
  type ImportState,
  type Level,
} from "@lib/import/tenant-import";

const MAX_BYTES = 15 * 1024 * 1024;
const NO_UNIT = "00000000-0000-0000-0000-000000000000";

/** Nur Admins eines Mandanten importieren (Werte gelten nur für diesen Mandanten). */
async function tenantAdmin() {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) return null;
  return { session, tenantId: session.tenantId };
}

/** Einheiten, für die importiert werden darf: gewählte eigene Fonds, deren Firmen, der eigene Manager. */
async function scope(tenantId: string, fundParam: string) {
  const house = houseManagerIds(tenantId, await listHouseParents());
  const own = ((await listFunds()).data ?? []).filter((f) => house.includes(f.manager_id ?? ""));
  const wanted = fundParam.split(",").filter(Boolean);
  const funds = wanted.length ? own.filter((f) => wanted.includes(f.id)) : own;
  const holdings = await Promise.all(funds.map((f) => listHoldings(f.id)));
  const companies = [
    ...new Map(holdings.flatMap((h) => h.data ?? []).filter((h) => h.company).map((h) => [h.company_id, h.company!])).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const gp = (await getOrgUnit(tenantId)).data;
  return { funds, companies, gp };
}

export type ImportBlock = {
  key: string;
  level: Level;
  label: string;
  name: string | null;
  identifier: string | null;
  unitId: string | null;
  matchedBy: "identifier" | "name" | "fund" | "gp" | null;
  items: ImportItem[];
  counts: Record<ImportState, number>;
};

export type TenantAnalyzeState =
  | { error: string }
  | {
      periodId: string;
      periodLabel: string;
      fundParam: string;
      fileName: string;
      blocks: ImportBlock[];
      companies: { id: string; name: string }[];
      funds: { id: string; name: string }[];
      gp: { id: string; name: string } | null;
    }
  | null;

const count = (items: ImportItem[]) =>
  Object.fromEntries(
    (["fill", "same", "differs", "covered", "invalid", "calculated", "master", "unknown", "duplicate"] as ImportState[]).map((s) => [s, items.filter((i) => i.state === s).length]),
  ) as Record<ImportState, number>;

/** Datei lesen, Firmen zuordnen, mit vorhandenen Werten vergleichen — speichert nichts. */
export async function analyzeTenantImportAction(_prev: TenantAnalyzeState, formData: FormData): Promise<TenantAnalyzeState> {
  const ctx = await tenantAdmin();
  if (!ctx) return { error: "Only admins of a management company can import." };
  const periodId = String(formData.get("period") ?? "");
  const fundParam = String(formData.get("fund") ?? "");
  const period = (await getPeriod(periodId)).data;
  if (!period) return { error: "Period not found." };
  if (period.is_locked) return { error: `${period.label} is locked — unlock it under Reporting periods to import.` };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Please choose a file." };
  if (file.size > MAX_BYTES) return { error: "The file is larger than 15 MB." };
  if (!/\.(xlsx|xlsm)$/i.test(file.name)) return { error: "Please upload the Invest Europe workbook (.xlsx)." };

  const read = await readFundWorkbook(new Uint8Array(await file.arrayBuffer()));
  if ("error" in read) return { error: read.error };
  if (read.companies.length === 0 && !read.fund && !read.gp) return { error: "The workbook contains no answers." };

  const { funds, companies, gp } = await scope(ctx.tenantId, fundParam);
  const tpl = { pc: await templateMetrics("pc", read.version), fund: await templateMetrics("fund", read.version), gp: await templateMetrics("gp", read.version) };

  const blocks: ImportBlock[] = [];
  const add = async (key: string, level: Level, block: (typeof read.companies)[number] | NonNullable<typeof read.fund>, unitId: string | null, matchedBy: ImportBlock["matchedBy"]) => {
    const items = await previewBlock({
      block,
      unitId: unitId ?? NO_UNIT,
      periodId,
      tenantId: ctx.tenantId,
      byRef: tpl[level].byRef,
      scale: tpl[level].scale,
    });
    blocks.push({ key, level, label: block.label, name: block.name, identifier: block.identifier, unitId, matchedBy, items, counts: count(items) });
  };

  for (const c of read.companies) {
    const m = matchCompany(c, companies);
    await add(`pc:${c.col}`, "pc", c, m?.id ?? null, m?.by ?? null);
  }
  if (read.fund) await add("fund", "fund", read.fund, funds.length === 1 ? funds[0].id : null, funds.length === 1 ? "fund" : null);
  if (read.gp && gp) await add("gp", "gp", read.gp, gp.id, "gp");

  return {
    periodId,
    periodLabel: period.label,
    fundParam,
    fileName: file.name,
    blocks,
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    funds: funds.map((f) => ({ id: f.id, name: f.name })),
    gp: gp ? { id: gp.id, name: gp.name } : null,
  };
}

/**
 * Ausgewählte Spalten als mandanteneigene Werte übernehmen (int_esg.tenant_values).
 * Erneut geprüft: Einheit gehört zum eigenen Mandanten, Wert passt zur Frage.
 */
export async function applyTenantImportAction(formData: FormData) {
  const periodId = String(formData.get("period") ?? "");
  const fundParam = String(formData.get("fund") ?? "");
  const back = (params: Record<string, string>) =>
    redirect(`/new/import?${new URLSearchParams({ period: periodId, fund: fundParam, ...params }).toString()}`);

  const ctx = await tenantAdmin();
  if (!ctx) back({ error: "Only admins of a management company can import." });
  const period = (await getPeriod(periodId)).data;
  if (!period) back({ error: "Period not found." });
  if (period!.is_locked) back({ error: `${period!.label} is locked.` });

  const { funds, companies, gp } = await scope(ctx!.tenantId, fundParam);
  const allowed = new Set<string>([...funds.map((f) => f.id), ...companies.map((c) => c.id), ...(gp ? [gp.id] : [])]);
  const metrics = new Map(((await listMetrics({ includeInactive: true })).data ?? []).map((m) => [m.id, m]));
  const fileName = String(formData.get("file_name") ?? "");

  // Je Einheit und Kennzahl genau eine Zeile: dieselbe Kennzahl steht in der Mappe teils zweimal
  // (2.2.3 und PAI 1.1). Zwei Zeilen mit gleichem Schlüssel in einem Upsert lehnt Postgres ab
  // („ON CONFLICT DO UPDATE … cannot affect row a second time“). Es gilt die erste.
  const rowByKey = new Map<string, Record<string, unknown>>();
  const units = new Set<string>();
  const problems: string[] = [];
  const now = new Date().toISOString();
  for (const key of formData.getAll("take").map(String)) {
    const unitId = String(formData.get(`unit:${key}`) ?? "");
    if (!unitId || !allowed.has(unitId)) continue;
    let pairs: [string, string][] = [];
    try {
      pairs = JSON.parse(String(formData.get(`rows:${key}`) ?? "[]"));
    } catch {
      continue;
    }
    for (const [metricId, raw] of pairs) {
      const m = metrics.get(metricId);
      if (!m) continue;
      const parsed = parseValue(m.value_type, raw, "en", Array.isArray(m.choices) ? (m.choices as string[]) : undefined);
      if ("error" in parsed) {
        problems.push(`${m.name}: ${parsed.error}`);
        continue;
      }
      units.add(unitId);
      const rowKey = `${unitId}|${metricId}`;
      if (rowByKey.has(rowKey)) continue;
      rowByKey.set(rowKey, {
        tenant_id: ctx!.tenantId,
        org_unit_id: unitId,
        metric_id: metricId,
        period_id: periodId,
        ...parsed.value,
        unit: m.unit,
        source: "import",
        source_file: fileName || null,
        updated_at: now,
      });
    }
  }
  const rows = [...rowByKey.values()];
  if (rows.length === 0) back({ error: "Nothing selected to import." });

  const db = await esgDb();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("tenant_values").upsert(rows.slice(i, i + 500), { onConflict: "tenant_id,org_unit_id,metric_id,period_id" });
    if (error) back({ error: error.message });
  }

  await logAudit({
    action: "tenant_values.imported",
    entityType: "reporting_period",
    entityId: periodId,
    orgUnitId: ctx!.tenantId,
    diff: { period: period!.label, file: fileName, units: units.size, answers: rows.length, problems: problems.length },
  });
  revalidatePath("/reports");
  revalidatePath("/pai");
  back({ imported: String(rows.length), units: String(units.size) });
}
