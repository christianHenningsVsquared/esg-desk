import { addMemberAction, removeMemberAction, setUnitRoleAction } from "../org/actions";
import { inviteColleagueAction, inviteContactAction, inviteOperatorAction, removeColleagueAction, removeOperatorAction, setColleagueRoleAction, updateContactAction } from "./actions";
import Link from "next/link";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { DepartmentPicker } from "@components/ui/department-picker";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { operatorUserIds } from "@lib/auth/invite";
import { getSession, hasMinRole, isOperator, ROLE_LABELS } from "@lib/auth/session";
import { isLocalDemo } from "@lib/local-demo";
import { listMembers, listUsers, type MemberWithUser } from "@lib/db/members";
import { listOrgUnits } from "@lib/db/org-units";
import type { AppRole, OrgUnitRow } from "@lib/db/types";
import { KIND_LABELS_EN } from "@lib/org-labels";

export const dynamic = "force-dynamic";

/**
 * Interne Rollen, die hier vergeben werden: Admin legt an und
 * gibt frei, Editor beantwortet die Fund & GP survey (IAM-Rolle contributor),
 * Auditor sieht nur (inkl. Audit log). owner = Plattform-Betreiber,
 * external_contributor = Firmenkontakt; analyst/viewer werden nicht mehr vergeben.
 */
const TEAM_ROLES = [
  { value: "admin", label: "Admin", hint: "creates surveys and campaigns, approves answers, manages structure and team" },
  { value: "contributor", label: "Editor", hint: "answers the Fund & GP survey, sees everything" },
  { value: "auditor", label: "Auditor", hint: "sees everything incl. the audit log, changes nothing" },
] as const;

type View = "team" | "contacts";

/**
 * Reiter „Team & Access" — getrennt per Dropdown: das eigene VC-Team (eine Rolle
 * je Person auf Manager-Ebene, gilt für alle Fonds) und die Kontakte je
 * Portfoliofirma (Firmenrolle, Einladung ohne Passwort).
 */
export default async function AccessPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; company?: string; saved?: string; error?: string; invited?: string; edit?: string }>;
}) {
  const sp = await searchParams;
  const view: View = sp.view === "contacts" ? "contacts" : "team";
  const { session } = await getSession();
  // Betreiber: nur das eigene Plattform-Team, eine Rolle.
  if (session && isOperator(session)) return <OperatorTeam sp={sp} selfId={session.userId} />;
  const canWrite = hasMinRole(session?.role ?? null, "admin");

  const [units, users] = await Promise.all([listOrgUnits(), listUsers()]);
  const all = units.data ?? [];
  const managers = all.filter((u) => u.kind === "manager");
  const ownManager = managers.find((m) => m.id === session?.tenantId) ?? managers[0] ?? null;
  const teamUnits = all.filter((u) => u.kind === "manager" || u.kind === "fund");
  const companies = all.filter((u) => u.kind === "company" && !u.parent_id).sort((a, b) => a.name.localeCompare(b.name));
  const company = companies.find((c) => c.id === sp.company) ?? null;
  const shownCompanies = company ? [company] : companies;
  const listed = view === "team" ? teamUnits : shownCompanies;
  const memberLists = await Promise.all(listed.map((u) => listMembers(u.id)));
  const membersOf = new Map<string, MemberWithUser[]>(listed.map((u, i) => [u.id, memberLists[i].data ?? []]));
  const contactUsers = (users.data ?? []).filter((x) => x.app_role === "external_contributor");
  const name = (m: MemberWithUser) => m.user?.full_name ?? m.user?.email ?? m.user_id;
  const backPath = view === "team" ? "/access?view=team" : `/access?view=contacts${company ? `&company=${company.id}` : ""}`;

  return (
    <>
      <PageHeader
        spec="2.19"
        title="Team & Access"
        subtitle={
          view === "team"
            ? "Your own team: one role per person, valid for the manager and all its funds."
            : "Contacts of your portfolio companies and their company role."
        }
        action={
          <form action="/access" className="flex items-end gap-2">
            <div>
              <label htmlFor="view" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                Show
              </label>
              <AutoSubmitSelect id="view" name="view" compact defaultValue={view} className="w-48">
                <option value="team">Internal team</option>
                <option value="contacts">Portfolio contacts</option>
              </AutoSubmitSelect>
            </div>
            {view === "contacts" && (
              <div>
                <label htmlFor="company" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Company
                </label>
                <AutoSubmitSelect id="company" name="company" compact defaultValue={company?.id ?? ""} className="w-56">
                  <option value="">All companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </AutoSubmitSelect>
              </div>
            )}
          </form>
        }
      />
      <div className="space-y-6 px-6 py-6">
        {sp.saved && <Notice tone="success">Saved.</Notice>}
        {sp.invited && (
          <Notice tone="success" title={view === "team" ? "Colleague invited" : "Contact invited"}>
            {sp.invited} receives an email to set a password
            {isLocalDemo() ? " (local demo: with the password you set, tab “Password”)" : ""}.
          </Notice>
        )}
        {sp.error && <Notice tone="error" title="Action failed">{sp.error}</Notice>}
        {units.error && <DbErrorNotice error={units.error} />}

        {view === "team" ? (
          <Card>
            <CardHeader
              title="Internal team"
              subtitle="One role per person for the manager and all its funds. Change a colleague's role directly in their row — you can't change your own."
            />
            {teamUnits.every((u) => (membersOf.get(u.id) ?? []).length === 0) ? (
              <EmptyState title="Nobody assigned yet" />
            ) : (
              <ul className="divide-y divide-neutral-100">
                {teamUnits.flatMap((u) =>
                  (membersOf.get(u.id) ?? []).map((m) => (
                    <MemberRow key={m.id} unit={u} member={m} name={name(m)} canWrite={canWrite} back={backPath} showUnit={u.kind === "fund"} selfId={session?.userId ?? ""} />
                  )),
                )}
              </ul>
            )}
            {canWrite && ownManager && (
              <FormBlock
                title="Invite colleague"
                hint={`New colleague of ${ownManager.name}. They get an email to set their own password.${
                  (ownManager.email_domains ?? []).length > 0 ? ` Only ${(ownManager.email_domains ?? []).map((d) => `@${d}`).join(", ")} addresses.` : ""
                }`}
              >
                <form action={inviteColleagueAction} className="grid gap-3 sm:grid-cols-3">
                  <Field id="ic_name" label="Name" required>
                    <Input id="ic_name" name="full_name" required maxLength={120} autoComplete="off" />
                  </Field>
                  <Field id="ic_email" label="Email" required>
                    <Input
                      id="ic_email"
                      name="email"
                      type="email"
                      required
                      autoComplete="off"
                      placeholder={(ownManager.email_domains ?? [])[0] ? `name@${(ownManager.email_domains ?? [])[0]}` : "name@company.com"}
                    />
                  </Field>
                  <Field id="ic_role" label="Role" required>
                    <Select id="ic_role" name="role" required defaultValue="auditor">
                      {TEAM_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>{r.label} — {r.hint}</option>
                      ))}
                    </Select>
                  </Field>
                  {isLocalDemo() && (
                    <Field id="ic_password" label="Password (local demo only)" required>
                      <Input id="ic_password" name="password" type="text" required minLength={8} autoComplete="off" placeholder="at least 8 characters" />
                    </Field>
                  )}
                  <div className={`flex items-end justify-end ${isLocalDemo() ? "sm:col-span-2" : "sm:col-span-3"}`}>
                    <Button type="submit">Invite</Button>
                  </div>
                </form>
              </FormBlock>
            )}
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader
                title={company ? `Contacts of ${company.name}` : "Portfolio contacts"}
                subtitle="Company admins manage their own team on their side (tab “Team”); editors only see the questions assigned to them."
              />
              {shownCompanies.length === 0 ? (
                <EmptyState title="No portfolio companies yet" />
              ) : (
                // Je Firma ein abgesetzter Block: Kopfzeile mit Name und Anzahl, darunter die Kontakte.
                <div className="space-y-3 px-5 py-4">
                  {shownCompanies.map((c) => {
                    const ms = membersOf.get(c.id) ?? [];
                    return (
                      <section key={c.id} className="overflow-hidden rounded-lg border border-neutral-200">
                        <header className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-4 py-2">
                          <h3 className="text-sm font-semibold text-neutral-900">{c.name}</h3>
                          <span className="text-xs text-neutral-500">
                            {ms.length} {ms.length === 1 ? "contact" : "contacts"}
                          </span>
                        </header>
                        {ms.length === 0 ? (
                          <p className="px-4 py-3 text-xs text-neutral-500">No contact yet.</p>
                        ) : (
                          <ul className="divide-y divide-neutral-200">
                            {ms.map((m) =>
                              canWrite && sp.edit === m.id ? (
                                <EditContactRow key={m.id} member={m} back={backPath} company={company?.id} />
                              ) : (
                                <MemberRow key={m.id} unit={c} member={m} name={name(m)} canWrite={canWrite} back={backPath} nested selfId={session?.userId ?? ""} />
                              ),
                            )}
                          </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
              {canWrite && companies.length > 0 && contactUsers.length > 0 && (
                <FormBlock title="Assign existing contact" hint="A person who already has a contact login, e.g. working for several portfolio companies.">
                  <form action={addMemberAction} className={ROW_FORM}>
                    <input type="hidden" name="back" value={backPath} />
                    <input type="hidden" name="role" value="external_contributor" />
                    <Field id="c_user" label="Contact" required>
                      <Select id="c_user" name="user_id" required defaultValue="">
                        <option value="" disabled>— select —</option>
                        {contactUsers.map((x) => (
                          <option key={x.id} value={x.id}>{x.full_name ?? x.email}</option>
                        ))}
                      </Select>
                    </Field>
                    <CompanyField id="c_unit" companies={companies} selected={company} />
                    <Button type="submit" variant="secondary" className={ROW_BUTTON}>Assign</Button>
                  </form>
                </FormBlock>
              )}
              {canWrite && companies.length > 0 && (
                <FormBlock title="Invite contact" hint="E.g. the first company admin, who then manages their own team. They get an email to set their own password.">
                  <form action={inviteContactAction} className="grid gap-3 sm:grid-cols-3">
                    <Field id="i_name" label="Name" required>
                      <Input id="i_name" name="full_name" required maxLength={120} autoComplete="off" />
                    </Field>
                    <Field id="i_email" label="Email" required>
                      <Input id="i_email" name="email" type="email" required autoComplete="off" placeholder="name@company.com" />
                    </Field>
                    <CompanyField id="i_unit" companies={companies} selected={company} />
                    <Field id="i_unit_role" label="Company role" required>
                      <Select id="i_unit_role" name="unit_role" defaultValue="admin" required>
                        <option value="admin">Company admin</option>
                        <option value="editor">Editor</option>
                      </Select>
                    </Field>
                    <Field id="i_department" label="Department">
                      <DepartmentPicker
                        id="i_department"
                        labels={{ none: "— none —", other: "Other …", otherPlaceholder: "Department name" }}
                      />
                    </Field>
                    {isLocalDemo() ? (
                      <Field id="i_password" label="Password (local demo only)" required>
                        <Input id="i_password" name="password" type="text" required minLength={8} autoComplete="off" placeholder="at least 8 characters" />
                      </Field>
                    ) : (
                      <div />
                    )}
                    <div className="flex justify-end sm:col-span-3">
                      <Button type="submit">Invite</Button>
                    </div>
                  </form>
                </FormBlock>
              )}
            </Card>

          </>
        )}
      </div>
    </>
  );
}

/** Zweispaltige Zeilenformulare (Feld | Feld | Button) — überall gleiche Breiten. */
const ROW_FORM = "grid gap-3 sm:grid-cols-[1fr_1fr_8rem] sm:items-end";
const ROW_BUTTON = "w-full justify-center";

/** Formularblock unter einer Liste: gleiche Überschrift, gleicher Abstand, leicht abgesetzt. */
function FormBlock({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <CardBody className="border-t border-neutral-100 bg-neutral-50/50">
      <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{title}</p>
      {hint && <p className="mb-3 mt-0.5 text-xs text-neutral-500">{hint}</p>}
      {children}
    </CardBody>
  );
}

function CompanyField({ id, companies, selected }: { id: string; companies: OrgUnitRow[]; selected: OrgUnitRow | null }) {
  return (
    <Field id={id} label="Company" required>
      <Select id={id} name="org_unit_id" required defaultValue={selected?.id ?? ""}>
        <option value="" disabled>— select —</option>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </Select>
    </Field>
  );
}

function MemberRow({
  unit, member: m, name, canWrite, back, nested = false, showUnit = false, selfId,
}: {
  unit: OrgUnitRow; member: MemberWithUser; name: string; canWrite: boolean; back: string; nested?: boolean; showUnit?: boolean; selfId: string;
}) {
  const isContact = m.role === "external_contributor";
  const roleLabel = TEAM_ROLES.find((r) => r.value === m.role)?.label ?? ROLE_LABELS[m.role as AppRole] ?? m.role;
  return (
    <li className={`flex flex-wrap items-center gap-3 ${nested ? "px-4 py-2.5" : "px-5 py-2.5"}`}>
      <span className="min-w-0 flex-1 truncate text-sm text-neutral-900">
        {name}
        {m.user?.full_name && m.user?.email && <span className="ml-2 text-xs text-neutral-500">{m.user.email}</span>}
      </span>
      {showUnit && <span className="text-xs text-neutral-500">only {KIND_LABELS_EN[unit.kind].toLowerCase()} {unit.name}</span>}
      {/* Rolle im Team: wechselt beim Auswählen wie die Firmenrolle darunter.
          Eigene Rolle und Owner nur als Badge – sonst sperrt man sich aus. */}
      {!isContact &&
        (canWrite && m.user_id !== selfId && TEAM_ROLES.some((r) => r.value === m.role) ? (
          <form action={setColleagueRoleAction}>
            <input type="hidden" name="user_id" value={m.user_id} />
            <AutoSubmitSelect name="role" defaultValue={m.role} compact aria-label="Role" className={`${ROW_CONTROL} w-40`}>
              {TEAM_ROLES.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </AutoSubmitSelect>
          </form>
        ) : (
          <Badge tone="neutral">{roleLabel}</Badge>
        ))}
      {/* Feste Spalte, damit die Auswahlen aller Zeilen untereinander stehen. */}
      {isContact && <span className="w-28 truncate text-right text-xs text-neutral-500">{m.department ?? ""}</span>}
      {isContact &&
        (canWrite ? (
          // Wechselt beim Auswählen (wie die anderen Umschalter) — kein „Set"-Knopf.
          <form action={setUnitRoleAction}>
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="org_unit_id" value={unit.id} />
            <input type="hidden" name="member_id" value={m.id} />
            <AutoSubmitSelect name="unit_role" defaultValue={m.unit_role} compact aria-label="Company role" className={`${ROW_CONTROL} w-40`}>
              <option value="admin">Company admin</option>
              <option value="editor">Editor</option>
            </AutoSubmitSelect>
          </form>
        ) : (
          <Badge tone={m.unit_role === "admin" ? "blue" : "neutral"}>{m.unit_role === "admin" ? "Company admin" : "Editor"}</Badge>
        ))}
      {canWrite && isContact && (
        <Link
          href={`${back}&edit=${m.id}`}
          scroll={false}
          className={`${ROW_CONTROL} inline-flex w-20 items-center justify-center rounded-lg border border-neutral-200 bg-white text-xs text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900`}
        >
          Edit
        </Link>
      )}
      {canWrite && (
        <form action={isContact ? removeMemberAction : removeColleagueAction}>
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="org_unit_id" value={unit.id} />
          <input type="hidden" name="member_id" value={m.id} />
          <button
            type="submit"
            className={`${ROW_CONTROL} w-20 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700`}
          >
            Remove
          </button>
        </form>
      )}
    </li>
  );
}

/** Kontakt bearbeiten: Name und E-Mail (= Anmeldung) direkt in der Zeile. */
function EditContactRow({ member: m, back, company }: { member: MemberWithUser; back: string; company?: string }) {
  return (
    <li className="bg-neutral-50/70 px-4 py-3">
      <form action={updateContactAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_5rem_5rem] sm:items-end">
        <input type="hidden" name="member_id" value={m.id} />
        {company && <input type="hidden" name="company" value={company} />}
        <Field id={`ec_name_${m.id}`} label="Name" required>
          <Input id={`ec_name_${m.id}`} name="full_name" required maxLength={120} defaultValue={m.user?.full_name ?? ""} />
        </Field>
        <Field id={`ec_email_${m.id}`} label="Email (sign-in)" required>
          <Input id={`ec_email_${m.id}`} name="email" type="email" required defaultValue={m.user?.email ?? ""} />
        </Field>
        <Button type="submit" className="w-full justify-center">Save</Button>
        <Link
          href={back}
          scroll={false}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-sm text-neutral-600 hover:bg-neutral-50"
        >
          Cancel
        </Link>
      </form>
    </li>
  );
}

/** Gleiche Höhe für Auswahl und Knopf rechts in jeder Zeile. */
const ROW_CONTROL = "h-8";

/** Team & Access des Betreibers: Platform admins (owner ohne Mandant) — einladen, entfernen. */
async function OperatorTeam({ sp, selfId }: { sp: { saved?: string; error?: string; invited?: string }; selfId: string }) {
  const users = await listUsers();
  // Nach Zugang, nicht nach aktivem Konto — wer gerade in seinem VC-Zugang ist, bleibt Platform admin.
  const ids = await operatorUserIds();
  const operators = (users.data ?? []).filter((u) => ids.has(u.id));
  return (
    <>
      <PageHeader spec="2.19" title="Team & Access" subtitle="The platform team. Platform admins create investors and maintain the shared frameworks — they never see an investor's ESG data." />
      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Failed">{sp.error}</Notice>}
        {sp.invited && <Notice tone="success">{sp.invited} invited as platform admin.</Notice>}
        {sp.saved && <Notice tone="success">Saved.</Notice>}
        <Card>
          <CardHeader title="Platform admins" subtitle="One role only: platform admin." />
          {operators.length === 0 ? (
            <EmptyState title="Nobody yet" />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {operators.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-0 flex-1 text-sm text-neutral-900">
                    {u.full_name || u.email}
                    <span className="ml-2 text-xs text-neutral-500">{u.email}</span>
                  </span>
                  <Badge tone="neutral">Platform admin</Badge>
                  {u.id !== selfId && (
                    <form action={removeOperatorAction}>
                      <input type="hidden" name="user_id" value={u.id} />
                      <button type="submit" className="text-xs text-red-600 underline-offset-2 hover:underline">Remove</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          <CardBody className="border-t border-neutral-100">
            <form action={inviteOperatorAction} className="grid gap-3 sm:grid-cols-3 sm:items-end">
              <Field id="op_name" label="Name" required>
                <Input id="op_name" name="full_name" required />
              </Field>
              <Field id="op_email" label="Email" required>
                <Input id="op_email" name="email" type="email" required />
              </Field>
              {isLocalDemo() && (
                <Field id="op_pw" label="Password (local demo only)" required>
                  <Input id="op_pw" name="password" type="text" minLength={8} required autoComplete="off" />
                </Field>
              )}
              <div className="flex justify-end sm:col-span-3">
                <Button type="submit">Invite platform admin</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
