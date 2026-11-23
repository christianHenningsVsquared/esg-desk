import { logAudit } from "@lib/db/audit";
import { listFunds } from "@lib/db/holdings";
import { getOrgUnit, houseManagerIds, listHouseParents } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { buildDataExport, DATA_SCOPES, type DataScope } from "@lib/export/data-export";
import { fileSlug, fundCompanies } from "@lib/export/ie-answers";
import { badRequest, exportSession, xlsxResponse } from "@lib/export/respond";
import type { OrgUnitRow } from "@lib/db/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Datenexport ohne Sonderformat: eine oder alle Firmen eines Fonds (oder aller
 * eigenen Fonds) in einer Periode, eine Zeile je Firma und Frage.
 */
export async function GET(req: Request) {
  const auth = await exportSession();
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const url = new URL(req.url);
  const scope = (DATA_SCOPES.find((s) => s.key === url.searchParams.get("scope"))?.key ?? "all") as DataScope;
  const includeReceived = url.searchParams.get("values") === "received";
  const kpis = [...new Set(url.searchParams.getAll("kpi").filter(Boolean))];
  if (scope === "custom" && kpis.length === 0) return badRequest("Please choose at least one KPI.");

  const period = await getPeriod(url.searchParams.get("period") ?? "");
  if (!period.data) return badRequest("Period not found.", 404);

  const house = houseManagerIds(session.tenantId, await listHouseParents());
  const ownFunds = ((await listFunds()).data ?? []).filter((f) => house.includes(f.manager_id ?? ""));
  const fundId = url.searchParams.get("fund") ?? "";
  const fund = fundId ? ownFunds.find((f) => f.id === fundId) ?? null : null;
  if (fundId && !fund) return badRequest("Fund not found.", 404);

  // Firmen: die gewählte — sonst alle, die der Fonds (bzw. jeder eigene Fonds) in der Periode erhoben hat.
  const pool = new Map<string, OrgUnitRow>();
  for (const list of await Promise.all((fund ? [fund] : ownFunds).map((f) => fundCompanies(f.id, period.data!.id)))) {
    for (const c of list) pool.set(c.id, c);
  }
  const companyId = url.searchParams.get("company") ?? "";
  let companies = [...pool.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (companyId) {
    const one = pool.get(companyId) ?? (await getOrgUnit(companyId)).data;
    if (!one || one.kind !== "company") return badRequest("Company not found.", 404);
    companies = [one];
  }
  if (companies.length === 0) return badRequest("No companies were surveyed for this selection and period.", 404);

  const { buffer, rows } = await buildDataExport({
    companies,
    period: period.data,
    fund,
    scope,
    kpis,
    includeReceived,
    exportedBy: session.fullName ?? session.email,
  });
  await logAudit({
    action: "export.data",
    entityType: "org_unit",
    entityId: fund?.id ?? companies[0].id,
    orgUnitId: fund?.id ?? session.tenantId ?? undefined,
    diff: { period: period.data.label, companies: companies.length, scope, ...(scope === "custom" ? { kpis: kpis.length } : {}), values: includeReceived ? "received" : "approved", rows },
  });
  return xlsxResponse(buffer, fileSlug(companyId ? companies[0].name : (fund?.name ?? "All-funds"), period.data.label, "ESG-data"));
}
