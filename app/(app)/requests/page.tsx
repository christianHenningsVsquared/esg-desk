import Link from "next/link";

import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { ButtonLink } from "@components/ui/button";
import { Card, CardHeader, EmptyState } from "@components/ui/card";
import { Notice } from "@components/ui/notice";
import { RowGroupToggle } from "@components/ui/row-group-toggle";
import { getSession, hasMinRole } from "@lib/auth/session";
import { listOrgUnits } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import { listRequests } from "@lib/db/requests";
import type { RequestStatus } from "@lib/db/types";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: "draft",
  open: "open",
  closed: "closed",
  cancelled: "cancelled",
};

const STATUS_TONES: Record<RequestStatus, BadgeTone> = {
  draft: "muted",
  open: "blue",
  closed: "green",
  cancelled: "muted",
};

/**
 * Modul 2.2 — Kampagnen (data_requests). Je Periode eine Karte, darin je Fonds
 * bzw. GP eine aufklappbare Gruppe (2026-10-09: Liste wurde lang und
 * flach). Gelöscht wird nur noch auf der Detailseite.
 */
export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { session } = await getSession();
  const canWrite = hasMinRole(session?.role ?? null, "admin");

  const [requests, periods, units] = await Promise.all([listRequests(), listPeriods(), listOrgUnits()]);

  const unitById = new Map((units.data ?? []).map((u) => [u.id, u]));
  const sortedPeriods = (periods.data ?? []).slice().sort((a, b) => b.ends_on.localeCompare(a.ends_on));

  return (
    <>
      <PageHeader
        spec="2.2"
        title="Campaigns"
        subtitle="New campaign creates one campaign per fund for the portfolio companies, the fund level and additional KPIs, plus the GP level once. Each campaign has a questionnaire, recipients, a deadline and a status."
        action={canWrite ? <ButtonLink href="/new" variant="primary">New campaign</ButtonLink> : undefined}
      />

      <div className="space-y-6 px-6 py-6">
        {params.deleted && <Notice tone="success">“{params.deleted}” was deleted.</Notice>}
        {params.error && (
          <Notice tone="error" title="Failed">
            {params.error}
          </Notice>
        )}

        {requests.error ? (
          <DbErrorNotice error={requests.error} />
        ) : requests.data.length === 0 ? (
          <Card>
            <EmptyState title="No campaigns yet">
              Campaigns are created with <Link href="/new" className="underline">New campaign</Link>.
            </EmptyState>
          </Card>
        ) : (
          sortedPeriods
            .filter((p) => requests.data.some((r) => r.period_id === p.id))
            .map((p) => {
              const inPeriod = requests.data.filter((r) => r.period_id === p.id);
              // Gruppen: Fonds bzw. GP (Geltungsbereich der Kampagne); GP-Ebenen zuerst, dann alphabetisch.
              const scopes = [...new Set(inPeriod.map((r) => r.scope_org_unit_id))].sort((a, b) => {
                const ua = unitById.get(a);
                const ub = unitById.get(b);
                const ka = ua?.kind === "manager" ? 0 : 1;
                const kb = ub?.kind === "manager" ? 0 : 1;
                return ka - kb || (ua?.name ?? "").localeCompare(ub?.name ?? "");
              });
              return (
                <Card key={p.id}>
                  <CardHeader
                    title={p.label}
                    subtitle={`${inPeriod.length} ${inPeriod.length === 1 ? "campaign" : "campaigns"} · ${inPeriod.filter((r) => r.status === "open").length} open`}
                  />
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                          <th className="px-5 py-2 font-medium">Campaign</th>
                          <th className="px-3 py-2 font-medium">Deadline</th>
                          <th className="px-5 py-2 text-right font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {scopes.map((scopeId) => {
                          const unit = unitById.get(scopeId);
                          const list = inPeriod.filter((r) => r.scope_org_unit_id === scopeId).sort((a, b) => a.title.localeCompare(b.title));
                          const open = list.filter((r) => r.status === "open").length;
                          const group = `scope-${p.id}-${scopeId}`;
                          // Deadline der Gruppe: eine gemeinsame, sonst die Spanne; ohne Deadline „—“.
                          const dues = [...new Set(list.map((r) => r.due_on).filter((d): d is string => Boolean(d)))].sort();
                          const due = dues.length === 0 ? "—" : dues.length === 1 ? dues[0] : `${dues[0]} – ${dues[dues.length - 1]}`;
                          const someWithout = dues.length > 0 && list.some((r) => !r.due_on);
                          return [
                            <tr key={group} className="bg-neutral-50/70">
                              <td className="px-5 py-2">
                                <RowGroupToggle group={group} label={unit?.name ?? "—"} />
                                <span className="ml-2 text-xs text-neutral-500">
                                  {unit?.kind === "manager" ? "GP level · " : ""}
                                  {list.length} {list.length === 1 ? "campaign" : "campaigns"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-xs text-neutral-500">
                                {due}
                                {someWithout && <span className="ml-1 text-neutral-400">(some without)</span>}
                              </td>
                              <td className="px-5 py-2 text-right text-xs text-neutral-500">{open} open</td>
                            </tr>,
                            ...list.map((r) => (
                              <tr key={r.id} data-row-group={group} hidden>
                                <td className="py-2 pl-9 pr-3">
                                  <Link href={`/requests/${r.id}`} className="text-neutral-800 hover:underline">
                                    {r.title}
                                  </Link>
                                </td>
                                <td className="px-3 py-2 text-xs text-neutral-500">{r.due_on ?? "—"}</td>
                                <td className="px-5 py-2 text-right">
                                  <Badge tone={STATUS_TONES[r.status]}>{STATUS_LABELS[r.status]}</Badge>
                                </td>
                              </tr>
                            )),
                          ];
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              );
            })
        )}
      </div>
    </>
  );
}
