import Link from "next/link";
import { redirect } from "next/navigation";

import { inviteMemberAction, removeMemberAction, updateMemberAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { Avatar } from "@components/ui/avatar";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { DepartmentPicker } from "@components/ui/department-picker";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession } from "@lib/auth/session";
import { listMembers } from "@lib/db/members";
import { findOwnOrgUnit, listPortalUnits } from "@lib/db/portal";
import { isLocalDemo } from "@lib/local-demo";

/**
 * Team-Reiter für Portfoliofirmen. Alle Kontakte der Firma
 * sehen die Liste; Admins laden ein, ändern Rolle/Abteilung, entfernen.
 * Nur für Portfoliokontakte — daher englisch. Das VC-Team pflegt Kontakte
 * unter „Organisation".
 */
type SP = { error?: string; invited?: string; saved?: string; removed?: string };

const L = {
  title: "Team",
  subtitle: "People at your company who work on the ESG survey.",
  internal: "Portfolio companies manage their own team here. As part of the investor team, manage company contacts under",
  orgLink: "Organisation",
  noUnit: "You are not assigned to a company yet.",
  members: "Team members",
  membersSub:
    "Admins see the whole survey, manage the team and submit the survey. Editors only see the questions assigned to them.",
  you: "You",
  admin: "Admin",
  editor: "Editor",
  noDepartment: "No department",
  other: "Other…",
  otherPlaceholder: "Department name",
  save: "Save",
  remove: "Remove",
  empty: "No team members yet.",
  invite: "Invite a colleague",
  inviteSub: "Only into your company. The person gets an email to set their own password.",
  inviteSubDemo: "Only into your company. Local demo: set a password, as no sign-in emails are sent here.",
  name: "Name",
  email: "Email",
  role: "Role",
  department: "Department",
  password: "Password",
  sendInvite: "Invite",
  invited: (e: string) => `${e} has been added to the team.`,
  saved: "Changes saved.",
  removed: "Team member removed.",
};

/** Höhe der Bedienelemente in einer Team-Zeile – wie ROW_CONTROL auf Team & Access (VC-Seite). */
const ROW_CONTROL = "h-8";

export default async function TeamPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session) return null;

  if (session.role !== "external_contributor") {
    return (
      <>
        <PageHeader title={L.title} />
        <div className="px-6 py-6">
          <Notice tone="info">
            {L.internal}{" "}
            <Link href="/org" className="font-medium underline underline-offset-2">
              {L.orgLink}
            </Link>
            .
          </Notice>
        </div>
      </>
    );
  }

  const own = await findOwnOrgUnit(session.userId);
  const units = await listPortalUnits();
  const unit = units.data?.find((u) => u.id === own.data) ?? null;
  if (!unit) {
    return (
      <>
        <PageHeader title={L.title} />
        <div className="px-6 py-6">
          <Notice tone="info">{L.noUnit}</Notice>
        </div>
      </>
    );
  }

  const members = await listMembers(unit.id);
  // Nur Kontakte der Firma — VC-Mitglieder auf der Firma gehören nicht ins Firmenteam.
  const team = (members.data ?? [])
    .filter((m) => m.role === "external_contributor")
    .sort(
      (a, b) =>
        Number(b.user_id === session.userId) - Number(a.user_id === session.userId) ||
        Number(a.unit_role !== "admin") - Number(b.unit_role !== "admin") ||
        (a.user?.full_name ?? a.user?.email ?? "").localeCompare(b.user?.full_name ?? b.user?.email ?? ""),
    );
  const isAdmin = team.some((m) => m.user_id === session.userId && m.unit_role === "admin");
  // Team-Reiter nur für Firmen-Admins — Editoren landen im Fragebogen.
  if (!isAdmin) redirect("/portal");
  const demo = isLocalDemo();
  const pickerLabels = { none: L.noDepartment, other: L.other, otherPlaceholder: L.otherPlaceholder };

  return (
    <>
      <PageHeader title={L.title} subtitle={`${unit.name} · ${L.subtitle}`} />
      <div className="space-y-4 px-6 py-6">
        {sp.error && <Notice tone="error">{sp.error}</Notice>}
        {sp.invited && <Notice tone="success">{L.invited(sp.invited)}</Notice>}
        {sp.saved && <Notice tone="success">{L.saved}</Notice>}
        {sp.removed && <Notice tone="success">{L.removed}</Notice>}

        <Card>
          <CardHeader title={L.members} subtitle={L.membersSub} />
          {members.error ? (
            <CardBody>
              <DbErrorNotice error={members.error} />
            </CardBody>
          ) : team.length === 0 ? (
            <EmptyState title={L.empty} />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {team.map((m) => {
                const email = m.user?.email ?? "";
                const me = m.user_id === session.userId;
                return (
                  <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <Avatar name={m.user?.full_name} email={email} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-neutral-900">{m.user?.full_name || email}</span>
                        {me && <Badge tone="muted">{L.you}</Badge>}
                      </span>
                      <span className="block truncate text-xs text-neutral-500">{email}</span>
                    </span>
                    {/* Feste Spalten (Rolle · Abteilung inkl. Platz für „Other“ + Save · Remove), damit die
                        Felder aller Zeilen untereinander stehen; Höhe wie auf der VC-Seite (h-8). */}
                    <form action={updateMemberAction} className="flex w-[34rem] max-w-full items-center gap-2">
                      <input type="hidden" name="member_id" value={m.id} />
                      {/* Rolle und feste Abteilung speichern beim Auswählen, wie die Rollen auf der VC-Seite. */}
                      <AutoSubmitSelect name="unit_role" defaultValue={m.unit_role} compact aria-label={`${L.role} – ${email}`} className={`${ROW_CONTROL} w-28`}>
                        <option value="admin">{L.admin}</option>
                        <option value="editor">{L.editor}</option>
                      </AutoSubmitSelect>
                      <DepartmentPicker id={`dep-${m.id}`} defaultValue={m.department} compact labels={pickerLabels} autoSubmit saveLabel={L.save} rowControl={ROW_CONTROL} />
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="member_id" value={m.id} />
                      <button
                        type="submit"
                        className={`${ROW_CONTROL} w-20 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700`}
                      >
                        {L.remove}
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title={L.invite} subtitle={demo ? L.inviteSubDemo : L.inviteSub} />
          <CardBody>
            <form action={inviteMemberAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field id="invite_name" label={L.name} required>
                <Input id="invite_name" name="full_name" required maxLength={120} autoComplete="off" />
              </Field>
              <Field id="invite_email" label={L.email} required>
                <Input id="invite_email" name="email" type="email" required autoComplete="off" placeholder="name@company.com" />
              </Field>
              <Field id="invite_role" label={L.role} required>
                <Select id="invite_role" name="unit_role" defaultValue="editor" required>
                  <option value="editor">{L.editor}</option>
                  <option value="admin">{L.admin}</option>
                </Select>
              </Field>
              <Field id="invite_department" label={L.department}>
                <DepartmentPicker id="invite_department" labels={pickerLabels} />
              </Field>
              {demo && (
                <Field id="invite_password" label={L.password} required>
                  <Input id="invite_password" name="password" type="text" required minLength={8} autoComplete="off" />
                </Field>
              )}
              <div className="flex items-end">
                <Button type="submit">{L.sendInvite}</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
