import Link from "next/link";
import { notFound } from "next/navigation";

import { deleteRequestAction, sendReminderAction, setRequestDeadlineAction, setRequestStatusAction } from "../actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { esgDb } from "@lib/db/client";
import { listMetrics } from "@lib/db/metrics";
import { listOrgUnits } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { getRequest, itemProgress, listItems } from "@lib/db/requests";
import type { ValueStatus } from "@lib/db/types";

export const dynamic = "force-dynamic";

const ITEM_STATUS_LABELS: Record<ValueStatus, string> = {
  draft: "open",
  submitted: "submitted",
  in_review: "in review",
  approved: "approved",
  rejected: "rejected",
};

const ITEM_STATUS_TONES: Record<ValueStatus, BadgeTone> = {
  draft: "muted",
  submitted: "blue",
  in_review: "blue",
  approved: "green",
  rejected: "red",
};

export default async function RequestDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; close?: string; reminded?: string; already?: string; nocontact?: string; deadline?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;

  const request = await getRequest(id);
  if (request.error) {
    return (
      <>
        <PageHeader spec="2.2" title="Campaign" />
        <div className="px-6 py-6">
          <DbErrorNotice error={request.error} />
        </div>
      </>
    );
  }
  if (!request.data) notFound();
  const req = request.data;

  const [items, units, metrics, period] = await Promise.all([listItems(id), listOrgUnits(), listMetrics(), getPeriod(req.period_id)]);

  const unitById = new Map((units.data ?? []).map((u) => [u.id, u]));
  const metricById = new Map((metrics.data ?? []).map((m) => [m.id, m]));
  const progress = itemProgress(items.data ?? []);

  // Positionen je Firma bündeln. Wer bei der Firma welche Frage beantwortet,
  // verteilt die Firma selbst (Assignments) — der VC sieht nur den Stand.
  const byUnit = new Map<string, NonNullable<typeof items.data>>();
  for (const it of items.data ?? []) {
    const list = byUnit.get(it.org_unit_id) ?? [];
    list.push(it);
    byUnit.set(it.org_unit_id, list);
  }
  const unitGroups = [...byUnit.entries()].sort((a, b) =>
    (unitById.get(a[0])?.name ?? "").localeCompare(unitById.get(b[0])?.name ?? ""),
  );
  const scopeUnit = unitById.get(req.scope_org_unit_id);

  const { session } = await getSession();
  const canWrite = hasMinRole(session?.role ?? null, "admin");

  // Erinnerungen (TODO 16): Firmen, die noch nicht alles eingereicht haben, je Firma die letzte
  // Erinnerung des eigenen Mandanten in dieser Periode (auch aus anderen Kampagnen oder automatisch).
  // Verschickt wird je Firma, nicht pauschal.
  const notSubmitted = unitGroups.filter(([unitId, list]) => unitId !== req.scope_org_unit_id && list.some((i) => i.status === "draft" || i.status === "rejected"));
  const lastReminded = new Map<string, string>();
  if (canWrite && notSubmitted.length > 0) {
    const { data } = await (await esgDb())
      .from("email_outbox")
      .select("org_unit_id, created_at")
      .eq("kind", "reminder")
      .eq("period_id", req.period_id)
      .in("org_unit_id", notSubmitted.map(([u]) => u))
      .order("created_at", { ascending: false });
    for (const r of (data ?? []) as { org_unit_id: string; created_at: string }[]) {
      if (!lastReminded.has(r.org_unit_id)) lastReminded.set(r.org_unit_id, r.created_at);
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const noContact = (sp.nocontact ?? "").split("|").filter(Boolean);

  return (
    <>
      <PageHeader
        spec="2.2"
        title={req.title}
        subtitle={`${period.data?.label ?? "—"} · Scope ${scopeUnit?.name ?? "—"}${req.due_on ? ` · Deadline ${req.due_on}` : ""}`}
        breadcrumbs={[{ href: "/requests", label: "Campaigns" }]}
      />

      <div className="space-y-6 px-6 py-6">
        {req.status === "closed" && (
          <Notice tone="info" title="Campaign closed">
            The companies no longer see these questions in their survey. Answers already given are kept and still count
            in reports. Reopen the campaign to collect again.
          </Notice>
        )}
        {sp.error && (
          <Notice tone="error" title="Failed">
            {sp.error}
          </Notice>
        )}
        {period.data?.is_locked && (
          <Notice tone="warn" title="Period locked">
            {period.data.label} no longer accepts values. Unlock it under Reporting periods to collect data.
          </Notice>
        )}

        <Card>
          <CardHeader title="Progress" />
          <CardBody className="flex flex-wrap gap-8">
            <Stat label="Questions" value={String(progress.total)} />
            <Stat label="approved" value={String(progress.approved)} />
            <Stat label="submitted" value={String(progress.submitted)} />
            <Stat label="open" value={String(progress.open)} />
            <Stat label="overdue" value={String(progress.overdue)} warn={progress.overdue > 0} />
          </CardBody>
        </Card>

        {items.error ? (
          <DbErrorNotice error={items.error} />
        ) : (
          <Card>
            <CardHeader
              title="Questions"
              subtitle="Grouped per company. The company distributes the questions to its team itself (Assignments in the company's view) — here you see the progress."
            />
            {items.data.length === 0 ? (
              <EmptyState title="No questions yet">
                Questions are created with New campaign.
              </EmptyState>
            ) : (
              <div className="divide-y divide-neutral-100">
                {unitGroups.map(([unitId, list]) => {
                  // Fortschritt der Firma: gespeichert (auch Entwurf) und eingereicht.
                  const saved = list.filter((i) => i.value_id).length;
                  const submitted = list.filter((i) => i.status === "approved" || i.status === "submitted" || i.status === "in_review").length;
                  const pct = list.length === 0 ? 0 : Math.round((saved / list.length) * 100);
                  const state =
                    submitted === list.length ? "submitted" : submitted > 0 ? "partly submitted" : saved > 0 ? "in progress" : "not started";
                  return (
                    <div key={unitId} className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-900">
                          {unitById.get(unitId)?.name ?? "?"}
                          <span className="ml-2 text-xs font-normal text-neutral-500">
                            {saved} of {list.length} saved · {submitted} submitted
                          </span>
                        </span>
                        {/* Fortschritt rechts, Balken und Status in einer Zeile. */}
                        <span className="flex shrink-0 items-center gap-3">
                          <span className="h-1.5 w-40 overflow-hidden rounded-full bg-neutral-100" title={`${pct} % saved`}>
                            <span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                          </span>
                          <span className="w-32 text-right">
                            <Badge tone={state === "submitted" ? "green" : state === "not started" ? "muted" : "amber"}>{state}</Badge>
                          </span>
                        </span>
                      </div>
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-900">Show single questions</summary>
                        <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-100">
                          {list.map((item) => (
                            <li key={item.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                              <span className="min-w-0 flex-1 truncate text-sm text-neutral-600">
                                {metricById.get(item.metric_id)?.name ?? "?"}
                              </span>
                              {item.suggested_value !== null && (
                                <span title="Suggestion from the previous period available" className="text-[11px] text-blue-700">suggestion</span>
                              )}
                              <Badge tone={ITEM_STATUS_TONES[item.status]}>{ITEM_STATUS_LABELS[item.status]}</Badge>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {canWrite && req.status !== "cancelled" && (
          <div id="deadline" className="scroll-mt-6">
            <Card>
              <CardHeader
                title="Deadline"
                subtitle="Set, change or remove the deadline. An automatic reminder goes out 7 days before it; questions not submitted by then count as overdue."
              />
              <CardBody className="space-y-3">
                {sp.deadline !== undefined && (
                  <Notice tone="success" title="Deadline saved">
                    {Number(sp.deadline) === 1 ? "This campaign" : `${Number(sp.deadline)} campaigns`} updated.
                  </Notice>
                )}
                <form action={setRequestDeadlineAction} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="request_id" value={req.id} />
                  <div className="w-full sm:w-48">
                    <Field id="due_on" label="Deadline">
                      <Input id="due_on" name="due_on" type="date" defaultValue={req.due_on ?? ""} />
                    </Field>
                  </div>
                  <label htmlFor="deadline_all" className="flex items-center gap-2 pb-2 text-sm text-neutral-700">
                    <input id="deadline_all" name="all" type="checkbox" value="1" className="h-4 w-4 rounded border-neutral-300" />
                    Apply to all campaigns of {period.data?.label ?? "this period"}
                  </label>
                  <Button type="submit" variant="secondary">Save deadline</Button>
                </form>
                <p className="text-xs text-neutral-500">Leave the date empty and save to remove the deadline.</p>
              </CardBody>
            </Card>
          </div>
        )}

        {canWrite && req.status === "open" && (
          <div id="reminder" className="scroll-mt-6">
            <Card>
              <CardHeader
                title="Reminder"
                subtitle={`Pick the companies and who should get the email${req.due_on ? " – also after the deadline" : ""}. Nobody gets the same reminder twice a day. ${req.due_on ? `An automatic reminder goes out 7 days before the deadline (${req.due_on}) to the admins and everyone with open assigned questions.` : "Set a deadline to get an automatic reminder 7 days before."}`}
              />
              <CardBody className="space-y-3">
                {sp.reminded !== undefined && (
                  <Notice tone={Number(sp.reminded) > 0 ? "success" : "info"} title={Number(sp.reminded) > 0 ? "Reminder sent" : "No new reminder"}>
                    {Number(sp.reminded) === 1 ? "1 email" : `${Number(sp.reminded) || 0} emails`} queued
                    {Number(sp.already) > 0 ? ` · ${sp.already} already got this reminder today` : ""}. See the{" "}
                    <Link href="/emails" className="underline">Email log</Link>.
                  </Notice>
                )}
                {noContact.length > 0 && (
                  <Notice tone="warn" title="No company admin">
                    {noContact.join(", ")} {noContact.length === 1 ? "has" : "have"} no company admin – invite one under Team &amp; Access → Portfolio contacts.
                  </Notice>
                )}
                {notSubmitted.length === 0 ? (
                  <p className="text-sm text-neutral-500">Every company has submitted – nobody to remind.</p>
                ) : (
                  <form action={sendReminderAction} className="space-y-3">
                    <input type="hidden" name="request_id" value={req.id} />
                    <div className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
                      {notSubmitted.map(([unitId, list]) => {
                        const saved = list.filter((i) => i.value_id).length;
                        const last = lastReminded.get(unitId);
                        const remindedToday = last?.slice(0, 10) === today;
                        return (
                          <label key={unitId} className="flex items-center gap-3 px-3 py-2 text-sm text-neutral-700">
                            <input
                              type="checkbox"
                              name="company_id"
                              value={unitId}
                              aria-label={`Remind ${unitById.get(unitId)?.name ?? "company"}`}
                              className="h-4 w-4 rounded border-neutral-300"
                            />
                            <span className="min-w-0 flex-1 truncate font-medium">{unitById.get(unitId)?.name ?? "?"}</span>
                            <span className="text-xs text-neutral-500">{saved} of {list.length} saved</span>
                            <span className="w-48 text-right text-xs text-neutral-500">
                              {remindedToday ? "reminded today" : last ? `last reminder ${last.slice(0, 10)}` : "not reminded yet"}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-end justify-end gap-3">
                      <div className="w-full sm:w-96">
                        <Field id="audience" label="Send to">
                          <Select id="audience" name="audience" defaultValue="admins">
                            <option value="admins">Company admins only</option>
                            <option value="responsible">Admins and people with open assigned questions</option>
                            <option value="team">The whole company team</option>
                          </Select>
                        </Field>
                      </div>
                      <Button type="submit" variant="secondary">Send reminder to selected</Button>
                    </div>
                    <p className="text-xs text-neutral-500">
                      &ldquo;Assigned&rdquo; follows the company&apos;s Assignments (person or department); people who marked their part as done are left
                      out. Questions nobody is assigned to stay with the admins.
                    </p>
                  </form>
                )}
              </CardBody>
            </Card>
          </div>
        )}

        {canWrite && req.status !== "cancelled" && (
          <div id="campaign-status" className="scroll-mt-6">
          <Card>
            <CardHeader
              title="Campaign status"
              subtitle={
                req.status === "closed"
                  ? "Closed: the companies no longer see these questions. Reopen to collect again."
                  : "Close the campaign when the review is done: the companies no longer see these questions in their survey. Answers are kept and still count in reports; you can reopen it at any time."
              }
            />
            <CardBody className="space-y-3">
              {/* Schließen mit Sicherheitsabfrage, solange nicht alles freigegeben ist. */}
              {req.status === "open" && sp.close === "1" && progress.approved < progress.total && (
                <Notice tone="warn" title="The campaign is not finished">
                  {progress.total - progress.approved} of {progress.total} questions are not approved yet
                  {progress.open > 0 ? ` (${progress.open} still open at the companies)` : ""}. Check them in the{" "}
                  <Link href="/tasks" className="underline">Review queue</Link> first — or close anyway.
                </Notice>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {req.status === "open" && progress.approved < progress.total && sp.close !== "1" ? (
                  <ButtonLink href={`/requests/${req.id}?close=1#campaign-status`}>Close campaign</ButtonLink>
                ) : (
                  <form action={setRequestStatusAction}>
                    <input type="hidden" name="request_id" value={req.id} />
                    <input type="hidden" name="status" value={req.status === "open" ? "closed" : "open"} />
                    <Button type="submit" variant={req.status === "open" && progress.approved < progress.total ? "danger" : "secondary"}>
                      {req.status !== "open" ? "Reopen campaign" : progress.approved < progress.total ? "Close anyway" : "Close campaign"}
                    </Button>
                  </form>
                )}
                {req.status === "open" && sp.close === "1" && progress.approved < progress.total && (
                  <ButtonLink href={`/requests/${req.id}#campaign-status`}>Cancel</ButtonLink>
                )}
              </div>
            </CardBody>
          </Card>
          </div>
        )}

        {canWrite && (
          <Card>
            <CardHeader
              title="Delete campaign"
              subtitle="Removes the campaign with all its questions and comments. Answers the companies have already entered are kept — they belong to the company and may also be part of other funds' campaigns."
            />
            <CardBody>
              <form action={deleteRequestAction} className="flex flex-wrap items-center gap-3">
                <input type="hidden" name="request_id" value={req.id} />
                <label htmlFor="confirm_delete" className="flex items-center gap-2 text-sm text-neutral-700">
                  <input id="confirm_delete" name="confirm" type="checkbox" required className="h-4 w-4 rounded border-neutral-300" />
                  I want to delete this campaign permanently.
                </label>
                <Button type="submit" variant="danger">Delete campaign</Button>
              </form>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wider text-neutral-400">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold ${warn ? "text-amber-700" : "text-neutral-900"}`}>{value}</p>
    </div>
  );
}
