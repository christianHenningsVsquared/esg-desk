import { redirect } from "next/navigation";

import { assignSectionAction, clearAssignmentsAction, saveAssignmentsAction, suggestAssignmentsAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { encodeTarget, familyRoots } from "@lib/assignments";
import { companyMembership, taskDoneByUser } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { listMembers, type MemberWithUser } from "@lib/db/members";
import { loadPortal, type PortalQuestion, type PortalSection } from "@lib/db/portal";
import { DEPARTMENTS } from "@lib/team";

/**
 * Zuweisungs-Reiter: Firmen-Admins legen fest, wer welche
 * Frage beantwortet — eine Person oder eine Abteilung. Editoren sehen danach
 * per RLS nur Zugewiesenes. Folgefragen gehen immer mit ihrer Elternfrage.
 * Nur für Portfoliokontakte, daher englisch.
 */
type SP = { p?: string; error?: string; saved?: string };

const L = {
  title: "Assignments",
  subtitle: "Decide who answers which questions. Editors only see what is assigned to them – personally or through their department.",
  summary: "Overview",
  summarySub: "Follow-up questions always go with their parent question. Admins see and can answer everything.",
  toPeople: "to people",
  toDepartments: "to departments",
  unassigned: "unassigned",
  suggest: "Suggest by department",
  suggestHint: "Fills only unassigned questions, e.g. Social → HR / People, Environmental → Operations or Sustainability / ESG.",
  clear: "Clear all",
  saved: "Assignments saved.",
  noSurvey: "No open survey to assign.",
  none: "— Unassigned —",
  people: "People",
  departments: "Departments",
  assignSection: "Assign whole section",
  assign: "Assign",
  save: "Save section",
  followUps: (n: number) => `+${n} follow-up${n === 1 ? "" : "s"}`,
  depCount: (n: number) => (n === 0 ? "nobody yet" : `${n} ${n === 1 ? "person" : "people"}`),
  admin: "admin",
  progress: "Progress per person",
  nothingAssigned: "nothing assigned",
  answeredOf: (a: number, t: number) => `${a} of ${t} answered`,
  inProgress: "in progress",
  doneOn: (d: string) => `done ${d}`,
};

export default async function AssignmentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session) return null;
  if (session.role !== "external_contributor") redirect("/portal");
  const own = await companyMembership(session.userId);
  if (!own || own.unitRole !== "admin") redirect("/portal");

  const [portal, members] = await Promise.all([loadPortal(own.orgUnitId), listMembers(own.orgUnitId)]);
  const team = (members.data ?? []).filter((m) => m.role === "external_contributor");
  const period = portal.data?.find((p) => p.periodId === sp.p) ?? portal.data?.[0] ?? null;
  const done = period ? await taskDoneByUser(own.orgUnitId, period.periodId) : new Map<string, string>();

  return (
    <>
      <PageHeader title={L.title} subtitle={L.subtitle} />
      <div className="space-y-4 px-6 py-6">
        {sp.error && <Notice tone="error">{sp.error}</Notice>}
        {sp.saved && <Notice tone="success">{L.saved}</Notice>}
        {portal.error ? (
          <DbErrorNotice error={portal.error} />
        ) : !period ? (
          <Card>
            <EmptyState title={L.noSurvey} />
          </Card>
        ) : (
          <Assignments period={period} team={team} done={done} />
        )}
      </div>
    </>
  );
}

function Assignments({
  period,
  team,
  done,
}: {
  period: NonNullable<Awaited<ReturnType<typeof loadPortal>>["data"]>[number];
  team: MemberWithUser[];
  /** „Mark as done" je Person: user_id → Zeitpunkt. */
  done: Map<string, string>;
}) {
  const questions = period.sections.flatMap((s) => s.questions);
  const roots = familyRoots(questions.map((q) => ({ key: q.metric.key, dependsOn: q.dependsOn?.key ?? null })));
  const followUps = new Map<string, number>();
  for (const [key, root] of roots) if (key !== root) followUps.set(root, (followUps.get(root) ?? 0) + 1);
  const isRoot = (q: PortalQuestion) => roots.get(q.metric.key) === q.metric.key;
  const rootQs = questions.filter(isRoot);

  const toPeople = rootQs.filter((q) => q.item.assignee_id).length;
  const toDeps = rootQs.filter((q) => !q.item.assignee_id && q.item.assignee_department).length;

  // Abteilungen: Standardliste + eigene des Teams + schon vergebene.
  const departments = [
    ...new Set([
      ...DEPARTMENTS,
      ...team.map((m) => m.department).filter((d): d is string => Boolean(d)),
      ...rootQs.map((q) => q.item.assignee_department).filter((d): d is string => Boolean(d)),
    ]),
  ];
  const options = (
    <>
      <option value="">{L.none}</option>
      <optgroup label={L.people}>
        {team.map((m) => (
          <option key={m.user_id} value={`u:${m.user_id}`}>
            {m.user?.full_name || m.user?.email}
            {m.unit_role === "admin" ? ` (${L.admin})` : ""}
            {m.department ? ` · ${m.department}` : ""}
          </option>
        ))}
      </optgroup>
      <optgroup label={L.departments}>
        {departments.map((d) => (
          <option key={d} value={`d:${d}`}>
            {d} · {L.depCount(team.filter((m) => m.department === d).length)}
          </option>
        ))}
      </optgroup>
    </>
  );

  const sections = period.sections.filter((s) => s.questions.some(isRoot));

  // Stand je Person: zugewiesene Fragen (persönlich oder über die Abteilung), davon beantwortet, erledigt gemeldet.
  const progress = team.map((m) => {
    const mine = questions.filter(
      (q) => !q.notApplicable && (q.item.assignee_id === m.user_id || (m.department && q.item.assignee_department === m.department)),
    );
    return { m, total: mine.length, answered: mine.filter((q) => q.value).length, doneAt: done.get(m.user_id) ?? null };
  });
  let lastGroup: string | null = null;

  return (
    <>
      <Card>
        <CardHeader title={L.summary} subtitle={L.summarySub} />
        <CardBody className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-neutral-700">
            <b>{toPeople}</b> {L.toPeople} · <b>{toDeps}</b> {L.toDepartments} · <b>{rootQs.length - toPeople - toDeps}</b>{" "}
            {L.unassigned}
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <form action={suggestAssignmentsAction}>
              <input type="hidden" name="period_id" value={period.periodId} />
              <Button type="submit" variant="secondary" title={L.suggestHint}>
                {L.suggest}
              </Button>
            </form>
            <form action={clearAssignmentsAction}>
              <input type="hidden" name="period_id" value={period.periodId} />
              <Button type="submit" variant="danger">
                {L.clear}
              </Button>
            </form>
          </span>
        </CardBody>
        <div className="border-t border-neutral-100">
          <p className="px-5 pt-3 text-xs font-semibold uppercase tracking-wider text-neutral-400">{L.progress}</p>
          <ul className="divide-y divide-neutral-100">
            {progress.map(({ m, total, answered, doneAt }) => (
              <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <span className="min-w-0 flex-1 truncate text-sm text-neutral-900">
                  {m.user?.full_name || m.user?.email}
                  {m.department && <span className="ml-2 text-xs text-neutral-500">{m.department}</span>}
                </span>
                <span className="w-40 text-right text-sm text-neutral-700">
                  {total === 0 ? <span className="text-neutral-400">{L.nothingAssigned}</span> : L.answeredOf(answered, total)}
                </span>
                <span className="w-44 text-right">
                  {doneAt ? (
                    <Badge tone="green">{L.doneOn(doneAt.slice(0, 10))}</Badge>
                  ) : total > 0 ? (
                    <Badge tone="amber">{L.inProgress}</Badge>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {sections.map((s) => {
        const group = groupOf(s);
        const showGroup = group !== lastGroup;
        lastGroup = group;
        const sectionKey = s.path.join(" › ");
        const rows = s.questions.filter(isRoot);
        return (
          <div key={`${s.extraFramework ?? ""}|${sectionKey}`} className="space-y-4">
            {showGroup && group && (
              <div className="flex items-center gap-3 pt-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{group}</h2>
                <div className="h-px flex-1 bg-neutral-200" />
              </div>
            )}
            <Card>
              <CardHeader
                title={titleOf(s)}
                action={
                  <form action={assignSectionAction} className="flex items-center gap-2">
                    <input type="hidden" name="period_id" value={period.periodId} />
                    <input type="hidden" name="section" value={sectionKey} />
                    <Select name="target" compact defaultValue="" aria-label={`${L.assignSection} – ${titleOf(s)}`} className="w-56">
                      {options}
                    </Select>
                    <Button type="submit" variant="secondary" className="h-8">
                      {L.assign}
                    </Button>
                  </form>
                }
              />
              <form action={saveAssignmentsAction}>
                <input type="hidden" name="period_id" value={period.periodId} />
                <ul className="divide-y divide-neutral-100">
                  {rows.map((q) => (
                    <li key={q.item.id} className="flex items-center gap-3 px-5 py-2.5">
                      {q.code && <code className="shrink-0 font-mono text-[11px] text-neutral-400">{q.code}</code>}
                      <span className="min-w-0 flex-1 text-sm text-neutral-900">
                        {q.metric.name}
                        {followUps.get(q.metric.key) ? (
                          <span className="ml-2">
                            <Badge tone="muted">{L.followUps(followUps.get(q.metric.key)!)}</Badge>
                          </span>
                        ) : null}
                      </span>
                      <Select
                        name={`a_${q.metric.key}`}
                        compact
                        defaultValue={encodeTarget(q.item)}
                        aria-label={`${q.code ?? ""} ${q.metric.name}`}
                        className="w-64 shrink-0"
                      >
                        {options}
                      </Select>
                    </li>
                  ))}
                </ul>
                <div className="flex justify-end border-t border-neutral-100 px-5 py-3">
                  <Button type="submit">{L.save}</Button>
                </div>
              </form>
            </Card>
          </div>
        );
      })}
    </>
  );
}

/** Oberabschnitt als Trenner — wie im Fragebogen (GENERAL, ENVIRONMENTAL, SFDR …). */
function groupOf(s: PortalSection): string | null {
  if (s.extraFramework) return s.extraManager ?? s.extraFramework;
  if (s.path.length === 1 && s.questions.some((q) => q.code?.startsWith("PAI"))) return "SFDR – Principal Adverse Impacts";
  return s.path[0] ?? null;
}

function titleOf(s: PortalSection): string {
  if (s.extraFramework) {
    const rest = s.path.join(" › ");
    return rest && rest !== "Zusatz-KPIs" ? rest : s.extraFramework;
  }
  return s.path.length > 1 ? s.path.slice(1).join(" › ") : (s.path[0] ?? "—");
}
