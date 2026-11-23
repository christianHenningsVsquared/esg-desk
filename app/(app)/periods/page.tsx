import { createPeriodAction, renamePeriodAction, setPeriodLockedAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { getPeriodStats, listPeriods } from "@lib/db/periods";
import Link from "next/link";
import type { PeriodType } from "@lib/db/types";

export const dynamic = "force-dynamic";

const PERIOD_TYPE_LABELS: Record<PeriodType, string> = {
  year: "Fiscal year",
  half_year: "Half year",
  quarter: "Quarter",
  month: "Month",
};

/**
 * Berichtsperioden. Vorbedingung für alles Weitere — ein Wert hängt am Tripel
 * Einheit × Metrik × Periode, also gibt es ohne Periode keine Erfassung.
 *
 * Perioden sind global, nicht je Einheit: ein Fondsbericht muss seine
 * Portfoliofirmen auf einer Periode ausrichten.
 */
export default async function PeriodsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; rename?: string }>;
}) {
  const params = await searchParams;
  const { session } = await getSession();
  // Perioden gehören dem Mandanten (2026-10-09) — anlegen und sperren seine Admins.
  const canWrite = hasMinRole(session?.role ?? null, "admin") && Boolean(session?.tenantId);
  const periods = await listPeriods();
  const stats = new Map(
    await Promise.all(
      (periods.data ?? []).map(async (p) => [p.id, (await getPeriodStats(p.id)).data] as const),
    ),
  );

  return (
    <>
      <PageHeader
        spec="2.2"
        title="Reporting periods"
        subtitle="Reporting periods are calendar years, the same for every investor. Periods are only created here; a campaign picks one. Lock a period after reporting — your team then can't change values, approvals or pushes for it; other investors of the same companies are not affected."
      />

      <div className="space-y-6 px-6 py-6">
        {params.error && (
          <Notice tone="error" title="Failed">
            {params.error}
          </Notice>
        )}

        {periods.error ? (
          <DbErrorNotice error={periods.error} />
        ) : (
          <Card>
            <CardHeader title="Periods" />
            {periods.data.length === 0 ? (
              <EmptyState title="No period yet">
                Without a period no value can be collected. The usual start is the current
                fiscal year.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {periods.data.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    {canWrite && params.rename === p.id ? (
                      // Umbenennen direkt in der Zeile.
                      <form action={renamePeriodAction} className="flex min-w-0 flex-1 items-center gap-2">
                        <input type="hidden" name="id" value={p.id} />
                        <label htmlFor={`label_${p.id}`} className="sr-only">Label of {p.label}</label>
                        <Input id={`label_${p.id}`} name="label" compact required maxLength={60} defaultValue={p.label} autoFocus className="h-8 w-48" />
                        <Button type="submit" variant="secondary" className="!h-8">Save</Button>
                        <Link href="/periods" className="text-xs text-neutral-500 hover:text-neutral-900 hover:underline">
                          cancel
                        </Link>
                      </form>
                    ) : (
                      <span className="min-w-0 flex-1 text-sm font-medium text-neutral-900">{p.label}</span>
                    )}
                    <Badge tone="muted">{PERIOD_TYPE_LABELS[p.period_type]}</Badge>
                    <span className="text-xs text-neutral-500">
                      {p.starts_on} – {p.ends_on}
                    </span>
                    {(() => {
                      const st = stats.get(p.id);
                      if (!st || st.campaigns === 0) return <span className="text-xs text-neutral-400">no campaigns</span>;
                      const pct = st.items > 0 ? Math.round((st.answered / st.items) * 100) : 0;
                      return (
                        <span className="flex items-center gap-2 text-xs text-neutral-600">
                          <Link href="/requests" className="hover:underline">
                            {st.campaigns} {st.campaigns === 1 ? "campaign" : "campaigns"}
                            {st.openCampaigns > 0 ? ` (${st.openCampaigns} open)` : ""}
                          </Link>
                          <span className="inline-block h-1.5 w-24 overflow-hidden rounded-full bg-neutral-200" aria-hidden>
                            <span className="block h-full bg-neutral-800" style={{ width: `${pct}%` }} />
                          </span>
                          <span>{st.answered} / {st.items} answered</span>
                        </span>
                      );
                    })()}
                    {p.is_locked && <Badge tone="amber">locked</Badge>}
                    {!p.is_locked && (stats.get(p.id)?.openCampaigns ?? 0) > 0 && canWrite && (
                      <span className="text-[11px] text-amber-700" title="Once locked, your open campaigns accept no more answers — a company keeps answering only for investors that still have the period open.">
                        close open campaigns first
                      </span>
                    )}
                    {canWrite && params.rename !== p.id && (
                      <Link
                        href={`/periods?rename=${p.id}`}
                        className="text-xs text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline"
                      >
                        rename
                      </Link>
                    )}
                    {canWrite && (
                      <form action={setPeriodLockedAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="locked" value={p.is_locked ? "false" : "true"} />
                        <button
                          type="submit"
                          className="text-xs text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline"
                        >
                          {p.is_locked ? "unlock" : "lock"}
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {canWrite && !periods.error && (
          <Card>
            <CardHeader
              title="Create period"
              subtitle="Periods are calendar years (1 Jan – 31 Dec). The label appears in every report."
            />
            <CardBody>
              <form action={createPeriodAction} className="grid gap-4 sm:grid-cols-2">
                {/* Immer Kalenderjahre. */}
                <Field id="year" label="Year" required>
                  <Select id="year" name="year" required defaultValue={String(new Date().getFullYear())}>
                    {Array.from({ length: 12 }, (_, i) => new Date().getFullYear() + 1 - i)
                      .filter((y) => !(periods.data ?? []).some((p) => p.starts_on === `${y}-01-01`))
                      .map((y) => (
                        <option key={y} value={y}>{y}</option>
                      ))}
                  </Select>
                </Field>
                <Field id="label" label="Label (optional)">
                  <Input id="label" name="label" maxLength={60} placeholder="FY + year, e.g. FY2026" />
                </Field>
                <div className="flex items-end justify-end sm:col-span-2">
                  <Button type="submit">Create period</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
