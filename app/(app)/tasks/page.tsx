import Link from "next/link";
import { redirect } from "next/navigation";

import { closeSurveyAction, submitValueAction } from "../requests/actions";
import { PortalView, type PortalSearchParams } from "../portal/portal-view";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardHeader, EmptyState } from "@components/ui/card";
import { Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isOperator, isTeamRole } from "@lib/auth/session";
import { listMetrics } from "@lib/db/metrics";
import { listOrgUnits } from "@lib/db/org-units";
import { listRequests, listMyItems } from "@lib/db/requests";
import { completedSurveys, groupStats, loadReviewQueue } from "@lib/review";
import { formatValue } from "@lib/db/values";
import type { MetricRow, OrgUnitRow, RequestItemRow, ValueStatus } from "@lib/db/types";
import type { Locale } from "@lib/i18n";
import { prefillsInput } from "@lib/carry-forward";
import { CURRENCY_TOKEN } from "@lib/currency";
import { noteKind, notePlaceholder } from "@lib/note-kind";

export const dynamic = "force-dynamic";

// Die VC-Seite ist seit 2026-10-09 englisch (TODO 42); Portfoliokontakte sehen
// hier „My tasks“ (PortalView).
const TEXT = {
  en: {
    status: { draft: "open", submitted: "submitted", in_review: "in review", approved: "approved", rejected: "returned" } as Record<ValueStatus, string>,
    title: "Review queue",
    subtitle: "Answers waiting for your review — and questions assigned to you.",
    subtitleExternal: "Questions assigned to you.",
    failed: "Failed",
    mine: "Assigned to me",
    nOpen: (n: number) => `${n} open items`,
    nothingOpen: "Nothing open",
    nothingOpenBody: "Items appear here as soon as a data point is assigned to you in a survey.",
    due: (d: string) => `due ${d}`,
    rejectedHint: "Returned — please correct and submit again.",
    valueFor: (name: string) => `Value for ${name}`,
    choose: "— choose —",
    yes: "yes",
    no: "no",
    prevYear: (s: string) => `Previous year: ${s}`,
    value: "Value",
    submit: "Submit",
    carry: "Pre-filled from the previous period. Please check rather than wave it through: an unchanged value is a statement, not an omission.",
  },
} as const;

type Text = (typeof TEXT)["en"];

const STATUS_TONES: Record<ValueStatus, BadgeTone> = {
  draft: "muted",
  submitted: "blue",
  in_review: "blue",
  approved: "green",
  rejected: "red",
};

/**
 * Modul 2.15 — die Arbeitsoberfläche. Zwei Listen, weil es zwei Rollen im
 * Prozess gibt: wer liefert, und wer prüft.
 *
 * Es gibt bewusst kein eigenes Aufgaben-Objekt: eine Aufgabe *ist* eine
 * request_item-Zeile. Ein zweites Konzept würde Status und Zuständigkeit
 * doppelt führen.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reviewed?: string; decision?: string; closed?: string; fund?: string }>;
}) {
  const { session } = await getSession();
  if (!session) return null;
  if (isOperator(session)) redirect("/investors");
  // Portfoliokontakte: „My tasks" = derselbe Fragebogen wie „ESG survey", nur mit
  // den ihnen zugewiesenen Fragen.
  if (session.role === "external_contributor") {
    return <PortalView searchParams={searchParams as unknown as Promise<PortalSearchParams>} view="tasks" />;
  }
  const params = await searchParams;

  // Sehen darf das ganze VC-Team, freigeben und schließen nur Admins (Rollen 2026-10-09).
  const canReview = isTeamRole(session.role);
  const isAdmin = hasMinRole(session.role, "admin");
  // VC-Seite englisch (TODO 42).
  const locale: Locale = "en";
  const L = TEXT.en;

  // Übersicht: eine Zeile je Firma und Periode — geprüft wird auf der Prüfseite der Firma.
  const [mine, allGroups, allReady, units, metrics, requests] = await Promise.all([
    listMyItems(session.userId),
    canReview ? loadReviewQueue() : Promise.resolve([]),
    canReview ? completedSurveys() : Promise.resolve([]),
    listOrgUnits(),
    listMetrics(),
    listRequests(),
  ]);
  const unitById = new Map((units.data ?? []).map((u) => [u.id, u]));
  const metricById = new Map((metrics.data ?? []).map((m) => [m.id, m]));
  // Filter je Fonds bzw. GP: Zeilen, die dieser Fonds fragt.
  // Alle eigenen Fonds und die GP-Ebene (RLS: nur der eigene Mandant), nicht nur die gerade in der Liste.
  const scopes = (units.data ?? [])
    .filter((u) => (u.kind === "fund" || u.kind === "manager") && u.is_active)
    .sort((a, b) => (a.kind === "manager" ? 0 : 1) - (b.kind === "manager" ? 0 : 1) || a.name.localeCompare(b.name));
  const fundFilter = scopes.some((u) => u.id === params.fund) ? params.fund : undefined;
  const groups = fundFilter ? allGroups.filter((g) => g.askedBy.some((u) => u.id === fundFilter)) : allGroups;
  const ready = fundFilter ? allReady.filter((r) => r.scope.id === fundFilter) : allReady;
  const periodByRequest = new Map((requests.data ?? []).map((r) => [r.id, r.period_id]));

  return (
    <>
      <PageHeader
        spec="2.15"
        title={L.title}
        subtitle={canReview ? L.subtitle : L.subtitleExternal}
        action={
          canReview && scopes.length > 0 ? (
            <form action="/tasks" className="flex items-end gap-2">
              <div>
                <label htmlFor="fund" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Fund
                </label>
                <AutoSubmitSelect id="fund" name="fund" compact defaultValue={fundFilter ?? ""} className="w-64">
                  <option value="">All funds</option>
                  {scopes.map((u) => (
                    <option key={u.id} value={u.id}>{u.kind === "manager" ? `${u.name} (GP level)` : u.name}</option>
                  ))}
                </AutoSubmitSelect>
              </div>
            </form>
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6">
        {params.error && (
          <Notice tone="error" title={L.failed}>
            {params.error}
          </Notice>
        )}
        {params.reviewed && (
          <Notice tone="success">
            {params.reviewed} {params.reviewed === "1" ? "answer" : "answers"} {params.decision === "rejected" ? "returned — the company sees them as “returned” with your reason and can correct them." : "approved."}
          </Notice>
        )}
        {params.closed && <Notice tone="success">{params.closed} campaigns closed.</Notice>}

        {canReview && (
          <Card>
            <CardHeader
              title="Waiting for review"
              subtitle="One row per company and period, longest waiting first. Open a company to review its answers. Approving makes a value reportable — only approved values go into reports and the PAI statement."
            />
            {groups.length === 0 ? (
              <EmptyState title="Nothing to review" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                      <th className="px-5 py-2 font-medium">Company</th>
                      <th className="px-3 py-2 font-medium">Asked by</th>
                      <th className="px-3 py-2 font-medium">Submitted</th>
                      <th className="px-3 py-2 text-right font-medium">To review</th>
                      <th className="px-3 py-2 text-right font-medium" title="Plausibility warnings: deviation from last period, ranges, sums, FTE vs. size class">Flagged</th>
                      <th className="px-3 py-2 text-right font-medium">Not available</th>
                      <th className="px-3 py-2 text-right font-medium" title="Answers changed since your approval or return">Changed</th>
                      <th className="px-5 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {groups.map((g) => {
                      const st = groupStats(g);
                      const href = `/tasks/${g.unit.id}?period=${g.period.id}`;
                      return (
                        <tr key={`${g.unit.id}|${g.period.id}`}>
                          <td className="px-5 py-2.5">
                            <Link href={href} className="font-medium text-neutral-900 hover:underline">{g.unit.name}</Link>
                            <span className="ml-2 text-xs text-neutral-500">{g.period.label}</span>
                            {/* Eigene Angaben des VC (Fund & GP survey) — Vier-Augen-Prinzip, aber keine Firma. */}
                            {g.unit.kind === "manager" && <span className="ml-2"><Badge tone="blue">GP level</Badge></span>}
                            {g.unit.kind === "fund" && <span className="ml-2"><Badge tone="blue">Fund level</Badge></span>}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-neutral-500">{g.askedBy.map((u) => u.name).join(", ")}</td>
                          <td className="px-3 py-2.5 text-xs text-neutral-500">{g.submittedAt ? g.submittedAt.slice(0, 10) : "—"}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-neutral-900">{st.total}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{st.flagged > 0 ? <Badge tone="amber">{st.flagged}</Badge> : <span className="text-neutral-300">0</span>}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{st.notAvailable > 0 ? <Badge tone="muted">{st.notAvailable}</Badge> : <span className="text-neutral-300">0</span>}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{st.changed > 0 ? <Badge tone="amber">{st.changed}</Badge> : <span className="text-neutral-300">0</span>}</td>
                          <td className="px-5 py-2.5 text-right">
                            <ButtonLink href={href} variant="primary" className="h-8 px-3 text-xs">Review</ButtonLink>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}

        {/* Alles freigegeben: Kampagnen eines Fonds bzw. GP in der Periode schließen (TODO 32). */}
        {isAdmin && ready.length > 0 && (
          <Card>
            <CardHeader title="Ready to close" subtitle="All answers of these surveys are approved. Closing removes the questions from the companies' surveys; answers are kept and you can reopen any campaign." />
            <ul className="divide-y divide-neutral-100">
              {ready.map((r) => (
                <li key={`${r.scope.id}|${r.period.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1 text-sm text-neutral-800">
                    All answers for <strong>{r.scope.name}</strong> {r.period.label} approved
                    <span className="ml-2 text-xs text-neutral-500">{r.requestIds.length} {r.requestIds.length === 1 ? "campaign" : "campaigns"}</span>
                  </span>
                  <form action={closeSurveyAction}>
                    <input type="hidden" name="request_ids" value={r.requestIds.join(",")} />
                    <Button type="submit" variant="secondary" className="h-8 px-3 text-xs">Close the survey</Button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {mine.error ? (
          <DbErrorNotice error={mine.error} />
        ) : mine.data.length > 0 ? (
          <Card>
            <CardHeader title={L.mine} subtitle={L.nOpen(mine.data.length)} />
            <ul className="divide-y divide-neutral-100">
              {mine.data.map((item) => (
                <MyItemRow
                  key={item.id}
                  item={item}
                  unit={unitById.get(item.org_unit_id)}
                  metric={metricById.get(item.metric_id)}
                  periodId={periodByRequest.get(item.request_id) ?? ""}
                  locale={locale}
                  L={L}
                />
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    </>
  );
}

/**
 * Erfassungszeile. Der Eingabetyp folgt metrics.value_type — dieselbe
 * Fallunterscheidung, die parseValue() serverseitig noch einmal macht. Das
 * Formular ist die Bequemlichkeit, der Server die Instanz.
 */
function MyItemRow({
  item,
  unit,
  metric,
  periodId,
  locale,
  L,
}: {
  item: RequestItemRow;
  unit: OrgUnitRow | undefined;
  metric: MetricRow | undefined;
  periodId: string;
  locale: Locale;
  L: Text;
}) {
  const suggestion = item.suggested_value ? formatValue(item.suggested_value as never, metric, locale) : null;
  const note = metric ? notePlaceholder(noteKind(metric.value_type, metric.description, metric.key), locale) : null;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = item.due_on !== null && item.due_on < today;

  return (
    <li className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-neutral-900">{metric?.name ?? "?"}</span>
        <span className="text-xs text-neutral-500">{unit?.name ?? "?"}</span>
        {metric?.unit && (
          <span className="font-mono text-[11px] text-neutral-500">
            {metric.unit.replace(CURRENCY_TOKEN, locale === "en" ? "(currency as per 0.1.12)" : "(Währung lt. 0.1.12)")}
          </span>
        )}
        <Badge tone={STATUS_TONES[item.status]}>{L.status[item.status]}</Badge>
        {item.due_on && (
          <span className={`text-xs ${overdue ? "font-medium text-red-700" : "text-neutral-500"}`}>
            {L.due(item.due_on)}
          </span>
        )}
      </div>

      {metric?.description && (
        <p className="mt-1 text-xs leading-relaxed text-neutral-500">{metric.description}</p>
      )}
      {item.status === "rejected" && (
        <p className="mt-1 text-xs text-red-700">{L.rejectedHint}</p>
      )}

      <form action={submitValueAction} className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="item_id" value={item.id} />
        <input type="hidden" name="period_id" value={periodId} />
        <input type="hidden" name="back" value="/tasks" />

        <div>
          <label htmlFor={`value-${item.id}`} className="sr-only">
            {L.valueFor(metric?.name ?? "")}
          </label>
          {metric?.value_type === "choice" && Array.isArray(metric.choices) ? (
            <Select id={`value-${item.id}`} name="value" defaultValue="" compact className="w-48">
              <option value="" disabled>
                {L.choose}
              </option>
              {(metric.choices as string[]).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          ) : metric?.value_type === "boolean" ? (
            <Select id={`value-${item.id}`} name="value" defaultValue="" compact className="w-32">
              <option value="" disabled>
                {L.choose}
              </option>
              <option value="ja">{L.yes}</option>
              <option value="nein">{L.no}</option>
            </Select>
          ) : (
            <Input
              id={`value-${item.id}`}
              name="value"
              type={metric?.value_type === "date" ? "date" : "text"}
              inputMode={metric?.value_type === "number" ? "decimal" : undefined}
              placeholder={suggestion ? L.prevYear(suggestion) : L.value}
              defaultValue={suggestion && metric && prefillsInput(metric.key, metric.value_type) ? suggestion : ""}
              compact className="w-48"
            />
          )}
        </div>

        {note && <Input name="note" placeholder={note} className="h-8 w-64 py-1 text-sm" maxLength={500} />}
        <Button type="submit" variant="secondary" className="h-8 px-3 text-xs">
          {L.submit}
        </Button>
      </form>

      {suggestion && metric && prefillsInput(metric.key, metric.value_type) && (
        <p className="mt-1 text-[11px] text-neutral-400">{L.carry}</p>
      )}
    </li>
  );
}
