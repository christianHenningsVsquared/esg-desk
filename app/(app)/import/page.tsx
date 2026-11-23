import { notFound } from "next/navigation";

import { ImportForm } from "./import-form";
import { PageHeader } from "@components/layout/app-shell";
import { Notice } from "@components/ui/notice";
import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { loadPortal } from "@lib/db/portal";

export const dynamic = "force-dynamic";

/**
 * Import (Firmenseite, 2026-10-09): Firmen, die ihr Reporting bei einem
 * anderen Anbieter machen, laden die Invest-Europe-Mappe oder die MRF-CSV hoch.
 * Vorschau, dann Übernahme als Entwurf — eingereicht wird wie immer im ESG survey.
 * Nur Firmen-Admins.
 */
export default async function ImportPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session || session.role !== "external_contributor") notFound();
  const m = await companyMembership(session.userId);
  if (!m || m.unitRole !== "admin") notFound();
  const portal = await loadPortal(m.orgUnitId);
  const periods = (portal.data ?? []).map((p) => ({ id: p.periodId, label: p.periodLabel }));

  return (
    <>
      <PageHeader
        spec="2.18"
        title="Import"
        subtitle="Already reported with another provider? Upload the Invest Europe workbook or the machine-readable file — the answers fill your survey as drafts."
      />
      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Not imported">{sp.error}</Notice>}
        {periods.length === 0 ? (
          <Notice tone="info" title="No open survey">Your investors haven&apos;t asked for anything yet.</Notice>
        ) : (
          <ImportForm periods={periods} />
        )}
      </div>
    </>
  );
}
