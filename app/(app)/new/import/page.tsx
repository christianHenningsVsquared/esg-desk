import Link from "next/link";
import { notFound } from "next/navigation";

import { TenantImportForm } from "./import-form";
import { PageHeader } from "@components/layout/app-shell";
import { ButtonLink } from "@components/ui/button";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { listFunds } from "@lib/db/holdings";
import { houseManagerIds, listHouseParents } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";

export const dynamic = "force-dynamic";

/**
 * Import durch den VC: Daten einer vergangenen Periode aus einer
 * ausgefüllten Invest-Europe-Mappe übernehmen — nur für den eigenen Mandanten.
 * Erreichbar aus New campaign, Schritt 5 („Create without sending — import data“).
 */
export default async function TenantImportPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; fund?: string; error?: string; imported?: string; units?: string }>;
}) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session || !hasMinRole(session.role, "admin") || !session.tenantId) notFound();
  const period = sp.period ? (await getPeriod(sp.period)).data : null;
  const fundIds = (sp.fund ?? "").split(",").filter(Boolean);
  const house = houseManagerIds(session.tenantId, await listHouseParents());
  const funds = ((await listFunds()).data ?? []).filter((f) => house.includes(f.manager_id ?? "") && fundIds.includes(f.id));

  return (
    <>
      <PageHeader
        spec="2.18"
        title="Import data"
        subtitle={`${period?.label ?? "—"}${funds.length ? ` · ${funds.map((f) => f.name).join(", ")}` : ""} — your data only: the companies and other investors don't see imported values.`}
        breadcrumbs={[{ href: "/requests", label: "Campaigns" }]}
      />
      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Not imported">{sp.error}</Notice>}
        {sp.imported && (
          <Notice tone="success" title="Imported">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {sp.imported} values for {sp.units} {sp.units === "1" ? "unit" : "units"} saved. They are used in your reports, PAI
                statement and exports for {period?.label}.
              </span>
              <ButtonLink href="/reports">Go to reports</ButtonLink>
            </div>
          </Notice>
        )}
        {!period ? (
          <Notice tone="warn" title="No period selected">
            Start from <Link href="/new" className="underline">New campaign</Link> and choose “Create without sending — import data” in step 5.
          </Notice>
        ) : (
          <TenantImportForm periodId={period.id} fundParam={funds.map((f) => f.id).join(",")} />
        )}
      </div>
    </>
  );
}
