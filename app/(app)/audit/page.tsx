import Link from "next/link";

import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { AUDIT_AREAS } from "@lib/audit-labels";
import { auditActors, auditFilters, loadAudit } from "@lib/audit-view";
import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { listOrgUnits } from "@lib/db/org-units";

export const dynamic = "force-dynamic";

const PAGE = 200;

/**
 * Audit log (SPEC 2.17, 2026-10-09): Klartext statt Codes, Filter nach
 * Zeitraum, Bereich, Person, Einheit und Suchbegriff, „Load more“, Excel-Export.
 * Append-only — geschrieben wird nur über int_esg.log_audit(). Lesen: Admins und
 * Auditoren des Mandanten; sichtbar sind die Aktionen der eigenen Leute und das
 * Einreichen durch die eigenen Portfoliofirmen (RLS, kein VC sieht einen anderen).
 */
export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  const mayRead = hasMinRole(session?.role ?? null, "admin") || session?.role === "auditor";
  const operator = session ? isOperator(session) : false;
  const limit = Math.min(Math.max(Number(sp.limit) || PAGE, PAGE), 5000);
  const f = auditFilters(sp, limit);

  const [result, actors, units] = await Promise.all([
    mayRead ? loadAudit(f) : Promise.resolve({ entries: [], more: false, error: null }),
    mayRead ? auditActors() : Promise.resolve([]),
    listOrgUnits(),
  ]);
  const unitOptions = (units.data ?? [])
    .filter((u) => ["manager", "fund", "company"].includes(u.kind))
    .sort((a, b) => ["manager", "fund", "company"].indexOf(a.kind) - ["manager", "fund", "company"].indexOf(b.kind) || a.name.localeCompare(b.name));
  const filterParams = new URLSearchParams(Object.entries({ from: f.from, to: f.to, area: f.area, actor: f.actor, unit: f.unit, q: f.q }).filter(([, v]) => v) as [string, string][]);
  const areaLabel = (k: string) => AUDIT_AREAS.find((a) => a.key === k)?.label ?? "Other";
  const filtered = filterParams.toString() !== "";

  return (
    <>
      <PageHeader
        spec="2.17"
        title="Audit log"
        subtitle={
          operator
            ? "What the platform team did and when — investors created, admins invited, shared frameworks changed. Investors' own activity is not visible here. Append-only."
            : "Who did what and when — your team's actions and the submissions of your portfolio companies. Append-only: nobody can change or delete entries."
        }
        action={mayRead ? <ButtonLink href={`/audit/export?${filterParams.toString()}`}>Export (Excel)</ButtonLink> : undefined}
      />

      <div className="space-y-6 px-6 py-6">
        {!mayRead ? (
          <Notice tone="info" title="Admins and auditors only">
            The audit log is available to admins and auditors of your management company.
          </Notice>
        ) : (
          <>
            {/* Filter (GET) */}
            <form method="get" action="/audit" className="grid gap-3 rounded-xl border border-neutral-200 bg-white px-5 py-4 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
              <Field id="from" label="From">
                <Input id="from" name="from" type="date" defaultValue={f.from ?? ""} />
              </Field>
              <Field id="to" label="To">
                <Input id="to" name="to" type="date" defaultValue={f.to ?? ""} />
              </Field>
              <Field id="area" label="Area">
                <Select id="area" name="area" defaultValue={f.area ?? ""}>
                  <option value="">All areas</option>
                  {AUDIT_AREAS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
                </Select>
              </Field>
              <Field id="actor" label="Person">
                <Select id="actor" name="actor" defaultValue={f.actor ?? ""}>
                  <option value="">Everyone</option>
                  {actors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              </Field>
              <Field id="unit" label="GP, fund or company">
                <Select id="unit" name="unit" defaultValue={f.unit ?? ""}>
                  <option value="">All</option>
                  {unitOptions.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              </Field>
              <Field id="q" label="Search">
                <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="e.g. revenue" />
              </Field>
              <div className="flex items-center justify-end gap-3 sm:col-span-3 lg:col-span-6">
                {filtered && <Link href="/audit" className="text-xs text-neutral-500 hover:underline">Reset</Link>}
                <Button type="submit" variant="secondary">Apply</Button>
              </div>
            </form>

            {result.error ? (
              <DbErrorNotice error={result.error} />
            ) : (
              <Card>
                <CardHeader title="Entries" subtitle={`${result.entries.length}${result.more ? "+" : ""} entries${filtered ? " matching the filter" : ""}, newest first`} />
                {result.entries.length === 0 ? (
                  <EmptyState title={filtered ? "No entries match the filter" : "Nothing recorded yet"} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                          <th className="px-5 py-2 font-medium">When</th>
                          <th className="px-3 py-2 font-medium">Who</th>
                          <th className="px-3 py-2 font-medium">What</th>
                          <th className="px-3 py-2 font-medium">Where</th>
                          <th className="px-5 py-2 font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {result.entries.map((e) => (
                          <tr key={e.id} className="align-top">
                            <td className="whitespace-nowrap px-5 py-2 font-mono text-[11px] text-neutral-500">{e.when.slice(0, 16).replace("T", " ")}</td>
                            <td className="px-3 py-2 text-xs text-neutral-700">{e.who}</td>
                            <td className="px-3 py-2">
                              <span className="text-neutral-900">{e.what}</span>
                              <span className="ml-2"><Badge tone="muted">{areaLabel(e.area)}</Badge></span>
                            </td>
                            <td className="px-3 py-2 text-xs text-neutral-700">{e.where || "—"}</td>
                            <td className="px-5 py-2 text-xs text-neutral-600" title={e.action}>{e.details || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {result.more && (
                  <div className="border-t border-neutral-100 px-5 py-3 text-center">
                    <Link
                      href={`/audit?${new URLSearchParams([...filterParams.entries(), ["limit", String(limit + PAGE)]]).toString()}`}
                      scroll={false}
                      className="text-sm text-neutral-700 underline-offset-2 hover:underline"
                    >
                      Load more
                    </Link>
                  </div>
                )}
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}
