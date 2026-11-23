import Link from "next/link";
import { redirect } from "next/navigation";

import { applyFteTierAction } from "../../portfolio/actions";
import { CorrectForm, ReviewButton } from "../review-ui";
import { PageHeader } from "@components/layout/app-shell";
import { Badge } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardHeader, EmptyState } from "@components/ui/card";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isTeamRole } from "@lib/auth/session";
import { loadPortal } from "@lib/db/portal";
import { formatValue } from "@lib/db/values";
import { CURRENCY_TOKEN } from "@lib/currency";
import { loadReviewQueue, type ReviewAnswer } from "@lib/review";

export const dynamic = "force-dynamic";

type Filter = "all" | "attention" | "flagged" | "na" | "changed";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "attention", label: "Needs attention" },
  { key: "flagged", label: "Flagged" },
  { key: "na", label: "Not available" },
  { key: "changed", label: "Changed since review" },
];

const needsAttention = (a: ReviewAnswer) => a.flags.length > 0 || a.notAvailable || a.changedSince !== null;
const matches = (a: ReviewAnswer, f: Filter) =>
  f === "all" ? true : f === "attention" ? needsAttention(a) : f === "flagged" ? a.flags.length > 0 : f === "na" ? a.notAvailable : a.changedSince !== null;

/**
 * Prüfseite einer Firma (Review queue, 2026-10-09): gegliedert wie der
 * Fragebogen der Firma, je Antwort Wert, Vorjahr, Kommentar bzw. Begründung und
 * Auffälligkeiten; freigeben oder zurückgeben einzeln oder „alle ohne Hinweis“.
 */
export default async function ReviewCompanyPage({
  params,
  searchParams,
}: {
  params: Promise<{ unitId: string }>;
  searchParams: Promise<{ period?: string; f?: string; reviewed?: string; decision?: string; error?: string; fix?: string }>;
}) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isTeamRole(session.role)) redirect("/tasks");
  const isAdmin = hasMinRole(session.role, "admin");
  const { unitId } = await params;
  const sp = await searchParams;
  const filter: Filter = (FILTERS.find((x) => x.key === sp.f)?.key ?? "all") as Filter;

  const [groups, portal] = await Promise.all([loadReviewQueue({ unitId, periodId: sp.period }), loadPortal(unitId)]);
  const g = groups[0];
  const qs = new URLSearchParams({ ...(sp.period ? { period: sp.period } : {}), ...(filter !== "all" ? { f: filter } : {}) }).toString();
  const self = qs ? `/tasks/${unitId}?${qs}` : `/tasks/${unitId}`;

  if (!g) {
    return (
      <>
        <PageHeader spec="2.15" title="Review" breadcrumbs={[{ href: "/tasks", label: "Review queue" }]} />
        <div className="space-y-6 px-6 py-6">
          {sp.reviewed && <Notice tone="success">{sp.decision === "corrected" ? "Answer approved with your correction." : `${sp.reviewed} ${sp.reviewed === "1" ? "answer" : "answers"} ${sp.decision === "rejected" ? "returned." : "approved."}`}</Notice>}
          <Card>
            <EmptyState title="Nothing left to review for this company">
              Back to the <Link href="/tasks" className="underline">Review queue</Link>.
            </EmptyState>
          </Card>
        </div>
      </>
    );
  }

  // Gliederung und Codes wie im Fragebogen der Firma.
  const pp = portal.data?.find((p) => p.periodId === g.period.id) ?? null;
  const meta = new Map<string, { code: string | null; section: string; order: number }>();
  let order = 0;
  for (const sec of pp?.sections ?? []) {
    const title = sec.extraFramework ?? sec.path.join(" › ");
    for (const q of sec.questions) meta.set(q.metric.id, { code: q.code, section: title || "Other", order: order++ });
  }
  const sorted = g.answers
    .slice()
    .sort((a, b) => (meta.get(a.metric.id)?.order ?? 1e9) - (meta.get(b.metric.id)?.order ?? 1e9));
  const shown = sorted.filter((a) => matches(a, filter));
  const sections: { title: string; answers: ReviewAnswer[] }[] = [];
  for (const a of shown) {
    const title = meta.get(a.metric.id)?.section ?? "Other";
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.answers.push(a);
    else sections.push({ title, answers: [a] });
  }
  const clean = g.answers.filter((a) => !needsAttention(a));
  // Freigeben und zurückgeben nur Admins (Rollen 2026-10-09, auch in review_version erzwungen).
  const ownLevel = g.unit.kind === "fund" || g.unit.kind === "manager";
  const canDecide = isAdmin;
  const count = (f: Filter) => g.answers.filter((a) => matches(a, f)).length;

  return (
    <>
      <PageHeader
        spec="2.15"
        title={g.unit.name}
        subtitle={`${g.period.label} · asked by ${g.askedBy.map((u) => u.name).join(", ")} · ${g.answers.length} answers to review${g.previousPeriod ? ` · compared with ${g.previousPeriod.label}` : ""}`}
        breadcrumbs={[{ href: "/tasks", label: "Review queue" }]}
        action={
          canDecide && clean.length > 0 ? (
            <ReviewButton
              valueIds={clean.map((a) => a.valueId).join(",")}
              decision="approved"
              label={`Approve all without remarks (${clean.length})`}
              back={self}
              variant="primary"
            />
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Failed">{sp.error}</Notice>}
        {!canDecide && (
          <Notice tone="info" title={ownLevel ? (g.unit.kind === "manager" ? "GP level" : "Fund level") : "Read only"}>
            {ownLevel ? "These are your own team's answers (Fund & GP survey). " : ""}Only admins approve or return answers — you can look through them here.
          </Notice>
        )}
        {sp.reviewed && (
          <Notice tone="success">
            {sp.decision === "corrected"
              ? "Answer approved with your correction — it counts for your reports only; the company sees it with your reason at the question."
              : `${sp.reviewed} ${sp.reviewed === "1" ? "answer" : "answers"} ${sp.decision === "rejected" ? "returned — the company sees your reason at the question." : "approved."}`}
          </Notice>
        )}

        {/* Filter */}
        <nav aria-label="Filter" className="flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const n = count(f.key);
            const active = f.key === filter;
            const href = `/tasks/${unitId}?${new URLSearchParams({ period: g.period.id, ...(f.key !== "all" ? { f: f.key } : {}) }).toString()}`;
            return (
              <Link
                key={f.key}
                href={href}
                className={`rounded-full border px-3 py-1 text-xs ${active ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"}`}
              >
                {f.label} <span className={active ? "text-neutral-300" : "text-neutral-400"}>{n}</span>
              </Link>
            );
          })}
        </nav>

        {sections.length === 0 ? (
          <Card>
            <EmptyState title="No answers in this filter" />
          </Card>
        ) : (
          sections.map((sec) => (
            <Card key={sec.title}>
              <CardHeader title={sec.title} />
              <ul className="divide-y divide-neutral-100">
                {sec.answers.map((a) => (
                  <AnswerRow
                    key={a.valueId}
                    a={a}
                    code={meta.get(a.metric.id)?.code ?? null}
                    previousLabel={g.previousPeriod?.label ?? null}
                    back={self}
                    unitId={g.unit.id}
                    isAdmin={isAdmin}
                    canDecide={canDecide}
                    currency={g.currency}
                    fixing={sp.fix === a.valueId}
                  />
                ))}
              </ul>
            </Card>
          ))
        )}
      </div>
    </>
  );
}

function AnswerRow({
  a, code, previousLabel, back, unitId, isAdmin, canDecide, currency, fixing,
}: { a: ReviewAnswer; code: string | null; previousLabel: string | null; back: string; unitId: string; isAdmin: boolean; canDecide: boolean; currency: string | null; fixing: boolean }) {
  // „correct“ öffnet das Korrekturformular an dieser Antwort (ohne Client-JS, Anker hält die Position).
  const fixHref = `${back}${back.includes("?") ? "&" : "?"}fix=${a.valueId}#a-${a.valueId}`;
  // „(currency)“ der Vorlage → Berichtswährung der Firma (0.1.12).
  const metricUnit = a.metric.unit?.replace(CURRENCY_TOKEN, currency ?? "currency") ?? null;
  const unit = metricUnit && metricUnit !== "%" ? metricUnit : null;
  const current = formatValue(a.value, { unit: metricUnit }, "en");
  const prev = a.previous === null ? null : `${a.previous.toLocaleString("en-GB", { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : a.metric.unit === "%" ? " %" : ""}`;
  return (
    <li id={`a-${a.valueId}`} className={`scroll-mt-24 px-5 py-3 ${needsAttention(a) ? "bg-amber-50/40" : ""}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-neutral-800">
            {code && <code className="mr-2 font-mono text-[11px] text-neutral-400">{code}</code>}
            {a.metric.name}
            {a.positions > 1 && <span className="ml-2 text-[11px] text-neutral-400">for {a.positions} funds</span>}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-neutral-900">
            {current}
            {prev && <span className="ml-3 text-xs font-normal text-neutral-500">{previousLabel ?? "Previous"}: {prev}</span>}
          </p>
          {a.value.note && (
            <p className={`mt-0.5 text-xs ${a.notAvailable ? "text-neutral-700" : "text-neutral-500"}`}>
              {a.notAvailable ? "Reason: " : "Comment: "}
              {a.value.note}
            </p>
          )}
          {(a.flags.length > 0 || a.notAvailable || a.changedSince) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {a.notAvailable && <Badge tone="muted">not available{a.value.note ? "" : " — no reason"}</Badge>}
              {a.changedSince && (
                <Badge tone="amber">
                  changed since your {a.changedSince.decision === "approved" ? "approval" : "return"} (v{a.changedSince.from} → v{a.changedSince.to})
                </Badge>
              )}
              {a.flags.map((f) => (
                <span key={f.text} className="inline-flex items-center gap-1.5">
                  <Badge tone="amber">{f.text}</Badge>
                  {f.kind === "fte" && f.suggestedTier && isAdmin && (
                    <form action={applyFteTierAction}>
                      <input type="hidden" name="company_id" value={unitId} />
                      <input type="hidden" name="tier" value={f.suggestedTier} />
                      <input type="hidden" name="back" value={back} />
                      <Button type="submit" variant="secondary" className="h-6 px-2 text-[11px]">Apply size class</Button>
                    </form>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
        {canDecide && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <ReviewButton valueIds={a.valueId} decision="approved" label="approve" back={back} />
            {!a.notAvailable && !fixing && (
              <ButtonLink href={fixHref} variant="secondary" className="w-24">correct</ButtonLink>
            )}
            <ReviewButton valueIds={a.valueId} decision="rejected" label="return" back={back} />
          </div>
        )}
      </div>
      {canDecide && fixing && (
        <CorrectForm valueId={a.valueId} metric={a.metric} value={a.value} unit={metricUnit} back={back} cancelHref={`${back}#a-${a.valueId}`} />
      )}
    </li>
  );
}
