import { notFound } from "next/navigation";

import { PageHeader } from "@components/layout/app-shell";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { Field, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { getOrgUnit } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import { PC_TIER_LABELS, type PcTier } from "@lib/db/types";

export const dynamic = "force-dynamic";

/**
 * Export (Firmenseite, 2026-10-14): Gegenstück zum Import. Firmen, die ihr
 * Reporting bei uns machen, laden ihre eigenen Antworten als Invest-Europe-Mappe oder
 * im maschinenlesbaren Format (MRF) herunter, um sie bei anderen Investoren oder
 * Plattformen hochzuladen. Inhalt: die Antworten der Firma selbst – unabhängig davon,
 * was ein Investor freigegeben oder korrigiert hat (Korrekturen gelten nur für ihn).
 * Nur Firmen-Admins.
 */
export default async function ExportPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session || session.role !== "external_contributor") notFound();
  const m = await companyMembership(session.userId);
  if (!m || m.unitRole !== "admin") notFound();
  const [unit, periodsRes] = await Promise.all([getOrgUnit(m.orgUnitId), listPeriods()]);
  const periods = periodsRes.data ?? [];
  const tier = (unit.data?.pc_tier ?? "minimum") as PcTier;

  return (
    <>
      <PageHeader
        spec="2.18"
        title="Export"
        subtitle="Download your answers in the Invest Europe format — to upload them with other investors or ESG platforms."
      />
      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Not exported">{sp.error}</Notice>}
        {periods.length === 0 ? (
          <Notice tone="info" title="Nothing to export yet">Your investors haven&apos;t asked for anything yet.</Notice>
        ) : (
          <Card>
            <CardHeader
              title="Invest Europe template"
              subtitle={`Your answers as you gave them, on the ${PC_TIER_LABELS[tier]} sheet of the official Invest Europe workbook incl. the SFDR PAI rows — with the previous period next to it. Or the official machine-readable format (MRF 2025/26, CSV), which most ESG platforms import directly.`}
            />
            <CardBody>
              <form method="get" action="/export/download" className="grid gap-4 sm:grid-cols-3 sm:items-end">
                <Field id="period" label="Period" required>
                  <Select id="period" name="period" required defaultValue={periods[0]?.id ?? ""}>
                    {periods.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </Select>
                </Field>
                <Field id="format" label="Format">
                  <Select id="format" name="format" defaultValue="xlsx">
                    <option value="xlsx">Invest Europe workbook (xlsx)</option>
                    <option value="mrf">Machine-readable format (CSV)</option>
                  </Select>
                </Field>
                <Field id="scope" label="Answers">
                  <Select id="scope" name="scope" defaultValue="all">
                    <option value="all">All saved answers</option>
                    <option value="submitted">Submitted answers only</option>
                  </Select>
                </Field>
                <p className="text-xs text-neutral-500 sm:col-span-2">
                  Name, identifier, country and NACE come from your master data where you haven&apos;t answered them. Answers an
                  investor corrected for itself are exported as you gave them.
                </p>
                <div className="flex justify-end">
                  <Button type="submit">Download</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
