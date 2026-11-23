// Auslöser der E-Mails (TODO 16, festgelegt im Team 2026-10-09):
//   1 Erhebung gestartet        → Firmen-Admins, automatisch (New campaign)
//   2 Erinnerung                → Firmen-Admins der Firmen, die noch nicht eingereicht haben:
//                                 Knopf „Send reminder“ auf der Kampagnenseite und automatisch
//                                 7 Tage vor der Frist (täglicher Lauf, /api/cron/notifications)
//   3 Frist überschritten       → keine automatische Mail, der VC erinnert selbst (Knopf)
//   4 Firma hat eingereicht     → Admins jedes VC, der die Firma in der Periode fragt
//   5 Antworten zurückgegeben   → Firmen-Admins
//   6 Erhebung abgeschlossen    → keine Mail
//   7 Einladungen               → die eingeladene Person
// Alle Mails englisch. Keine Mail verrät einem VC etwas über einen anderen (DORA):
// Inhalte nur aus dem Bereich des Absenders bzw. Empfängers, keine Gesamtzahlen.
import "server-only";

import { BRAND_CONFIG as BRAND } from "@lib/branding/brand-config";
import { isLocalDemo } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";
import { appUrl, enqueueMails, mailDate, type Mail } from "./outbox";

type Recipient = { email: string; name: string | null };
type Unit = { id: string; name: string; kind: string; manager_id: string | null };

function esg() {
  return createAdminClient().schema("int_esg");
}

function hello(r: Recipient): string {
  const first = r.name?.trim().split(/\s+/)[0];
  return first ? `Hello ${first},` : "Hello,";
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

async function units(ids: string[]): Promise<Map<string, Unit>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const { data } = await esg().from("org_units").select("id, name, kind, manager_id").in("id", uniq);
  return new Map(((data ?? []) as Unit[]).map((u) => [u.id, u]));
}

/** Mandant (Manager) einer Kampagnen-Einheit: der Manager selbst oder der Manager des Fonds. */
function tenantOf(u: Unit | undefined): string | null {
  if (!u) return null;
  return u.kind === "manager" ? u.id : u.manager_id;
}

/** Bezeichnung der Periode, wie sie der Mandant führt (tenant_periods), sonst die des Katalogs. */
async function periodLabel(tenantId: string | null, periodId: string): Promise<string> {
  if (tenantId) {
    const { data } = await esg().from("tenant_periods").select("label").eq("tenant_id", tenantId).eq("period_id", periodId).maybeSingle();
    if (data) return (data as { label: string }).label;
  }
  const { data } = await esg().from("reporting_periods").select("label").eq("id", periodId).maybeSingle();
  return (data as { label: string } | null)?.label ?? "";
}

/** Firmen-Admins je Firma (aktive Konten). */
export async function companyAdmins(companyIds: string[]): Promise<Map<string, Recipient[]>> {
  const out = new Map<string, Recipient[]>();
  if (companyIds.length === 0) return out;
  const { data } = await esg()
    .from("org_unit_members")
    .select("org_unit_id, users!org_unit_members_user_id_fkey(email, full_name, is_active)")
    .in("org_unit_id", [...new Set(companyIds)])
    .eq("role", "external_contributor")
    .eq("unit_role", "admin");
  for (const row of (data ?? []) as unknown as { org_unit_id: string; users: { email: string; full_name: string | null; is_active: boolean } | null }[]) {
    if (!row.users?.is_active || !row.users.email) continue;
    const list = out.get(row.org_unit_id) ?? [];
    list.push({ email: row.users.email, name: row.users.full_name });
    out.set(row.org_unit_id, list);
  }
  return out;
}

/** Admins eines Mandanten (admin/owner mit diesem Mandanten). */
async function tenantAdmins(tenantId: string): Promise<Recipient[]> {
  const { data } = await esg()
    .from("users")
    .select("email, full_name")
    .eq("tenant_id", tenantId)
    .in("app_role", ["admin", "owner"])
    .eq("is_active", true);
  return ((data ?? []) as { email: string; full_name: string | null }[]).map((u) => ({ email: u.email, name: u.full_name }));
}

export type MailOutcome = { queued: number; skipped: number; noContact: string[] };

// ─── 1 Erhebung gestartet ────────────────────────────────────────────────

/**
 * Nach „Launch“ in New campaign: je Firma eine Mail an ihre Admins. Je Firma und
 * Periode nur einmal – wer den Assistenten erneut durchläuft (neue Firmen,
 * Zusatz-KPIs), schreibt nur den neu hinzugekommenen Firmen.
 */
export async function notifySurveyLaunched(input: {
  tenantId: string;
  periodId: string;
  dueOn: string | null;
  /** Firma → Namen der Fonds, über die sie gefragt wird. */
  companies: Map<string, string[]>;
  createdBy: string;
}): Promise<MailOutcome> {
  const ids = [...input.companies.keys()];
  const [names, admins, period] = await Promise.all([units([input.tenantId, ...ids]), companyAdmins(ids), periodLabel(input.tenantId, input.periodId)]);
  const tenant = names.get(input.tenantId)?.name ?? "Your investor";
  const due = mailDate(input.dueOn);
  const mails: Mail[] = [];
  const noContact: string[] = [];
  for (const [companyId, funds] of input.companies) {
    const company = names.get(companyId)?.name ?? "your company";
    const to = admins.get(companyId) ?? [];
    if (to.length === 0) noContact.push(company);
    for (const r of to) {
      mails.push({
        kind: "survey_launched",
        to: r,
        subject: `${tenant}: ESG survey ${period} for ${company}`,
        text: [
          hello(r),
          `${tenant} has opened the ESG survey ${period} for ${company}${funds.length ? ` (${listNames([...new Set(funds)])})` : ""}.${due ? ` Please submit it by ${due}.` : ""}`,
          "You can answer the questions yourself or assign them to colleagues under Assignments. Questions that several investors ask are answered only once.",
        ].join("\n\n"),
        action: { url: appUrl("/portal"), label: "Open the survey" },
        visibleTo: input.tenantId,
        orgUnitId: companyId,
        periodId: input.periodId,
        dedupeKey: `launch:${input.tenantId}:${companyId}:${input.periodId}`,
        createdBy: input.createdBy,
      });
    }
  }
  return { ...(await enqueueMails(mails)), noContact };
}

// ─── 2 Erinnerung ────────────────────────────────────────────────────────

/**
 * Empfänger einer Erinnerung:
 *   admins       nur die Firmen-Admins
 *   responsible  die Admins plus alle, denen offene Fragen zugewiesen sind (Person
 *                oder Abteilung, Reiter Assignments) – ohne die, die ihren Teil schon
 *                als erledigt gemeldet haben (My tasks → Mark as done)
 *   team         das ganze Team der Firma (Admins und Editoren)
 */
export type ReminderAudience = "admins" | "responsible" | "team";
export const REMINDER_AUDIENCES: readonly ReminderAudience[] = ["admins", "responsible", "team"];

type Member = Recipient & { userId: string; admin: boolean; department: string | null };

/** Aktive Mitglieder (Portfoliokontakte) je Firma. */
async function companyMembers(companyIds: string[]): Promise<Map<string, Member[]>> {
  const out = new Map<string, Member[]>();
  if (companyIds.length === 0) return out;
  const { data } = await esg()
    .from("org_unit_members")
    .select("org_unit_id, user_id, unit_role, department, users!org_unit_members_user_id_fkey(email, full_name, is_active)")
    .in("org_unit_id", [...new Set(companyIds)])
    .eq("role", "external_contributor");
  type Row = {
    org_unit_id: string;
    user_id: string;
    unit_role: string | null;
    department: string | null;
    users: { email: string; full_name: string | null; is_active: boolean } | null;
  };
  for (const row of (data ?? []) as unknown as Row[]) {
    if (!row.users?.is_active || !row.users.email) continue;
    const list = out.get(row.org_unit_id) ?? [];
    list.push({ userId: row.user_id, email: row.users.email, name: row.users.full_name, admin: row.unit_role === "admin", department: row.department });
    out.set(row.org_unit_id, list);
  }
  return out;
}

/**
 * Empfänger je Firma, bei „responsible“ mit der Zahl ihrer offenen zugewiesenen Fragen.
 * Offen = Position einer offenen Kampagne des Mandanten in der Periode, Status Entwurf
 * oder zurückgegeben. Unzugewiesene Fragen liegen beim Admin, deshalb ist er immer dabei.
 */
async function reminderRecipients(input: {
  companyIds: string[];
  audience: ReminderAudience;
  periodId: string;
  requestIds: string[];
}): Promise<Map<string, (Member & { assigned: number })[]>> {
  const members = await companyMembers(input.companyIds);
  const out = new Map<string, (Member & { assigned: number })[]>();
  if (input.audience !== "responsible") {
    for (const [companyId, list] of members) {
      out.set(companyId, list.filter((m) => input.audience === "team" || m.admin).map((m) => ({ ...m, assigned: 0 })));
    }
    return out;
  }
  const [items, done] = await Promise.all([
    input.requestIds.length === 0
      ? Promise.resolve({ data: [] as unknown[] })
      : esg()
          .from("request_items")
          .select("org_unit_id, assignee_id, assignee_department")
          .in("request_id", input.requestIds)
          .in("org_unit_id", input.companyIds)
          .in("status", ["draft", "rejected"])
          .limit(20000),
    esg().from("task_done").select("org_unit_id, user_id").eq("period_id", input.periodId).in("org_unit_id", input.companyIds),
  ]);
  const doneSet = new Set(((done.data ?? []) as { org_unit_id: string; user_id: string }[]).map((d) => `${d.org_unit_id}|${d.user_id}`));
  const open = (items.data ?? []) as { org_unit_id: string; assignee_id: string | null; assignee_department: string | null }[];
  for (const [companyId, list] of members) {
    const mine = open.filter((i) => i.org_unit_id === companyId);
    const picked = list
      .map((m) => ({
        ...m,
        assigned: mine.filter((i) => i.assignee_id === m.userId || (!i.assignee_id && i.assignee_department !== null && i.assignee_department === m.department)).length,
      }))
      .filter((m) => m.admin || (m.assigned > 0 && !doneSet.has(`${companyId}|${m.userId}`)));
    out.set(companyId, picked);
  }
  return out;
}

/**
 * Erinnerung an Firmen, die noch nicht eingereicht haben. Knopf auf der
 * Kampagnenseite (auto=false, je Firma ausgewählt, höchstens eine je Person, Firma
 * und Tag) oder täglicher Lauf 7 Tage vor der Frist (auto=true, eine je Firma und Frist).
 */
export async function sendReminders(input: {
  tenantId: string;
  periodId: string;
  requestId: string | null;
  dueOn: string | null;
  companyIds: string[];
  audience?: ReminderAudience;
  createdBy: string | null;
  auto: boolean;
}): Promise<MailOutcome> {
  const audience = input.audience ?? "admins";
  const companyIds = [...new Set(input.companyIds)];
  // Zuständigkeiten über alle offenen Kampagnen des Mandanten in dieser Periode – die Firma
  // beantwortet die Fragen aller Fonds des VC in einem Fragebogen.
  let requestIds: string[] = input.requestId ? [input.requestId] : [];
  if (audience === "responsible") {
    const { data } = await esg().from("data_requests").select("id, scope_org_unit_id").eq("period_id", input.periodId).eq("status", "open");
    const reqs = (data ?? []) as { id: string; scope_org_unit_id: string }[];
    const scopes = await units(reqs.map((r) => r.scope_org_unit_id));
    requestIds = reqs.filter((r) => tenantOf(scopes.get(r.scope_org_unit_id)) === input.tenantId).map((r) => r.id);
  }
  const [names, recipients, period] = await Promise.all([
    units([input.tenantId, ...companyIds]),
    reminderRecipients({ companyIds, audience, periodId: input.periodId, requestIds }),
    periodLabel(input.tenantId, input.periodId),
  ]);
  const tenant = names.get(input.tenantId)?.name ?? "Your investor";
  const due = mailDate(input.dueOn);
  const today = new Date().toISOString().slice(0, 10);
  const overdue = Boolean(input.dueOn && input.dueOn < today);
  const mails: Mail[] = [];
  const noContact: string[] = [];
  for (const companyId of companyIds) {
    const company = names.get(companyId)?.name ?? "your company";
    const to = recipients.get(companyId) ?? [];
    if (!to.some((r) => r.admin)) noContact.push(company);
    const deadline = !due
      ? ""
      : input.auto
        ? ` The deadline is in 7 days, on ${due}.`
        : overdue
          ? ` The deadline was ${due}.`
          : ` The deadline is ${due}.`;
    for (const r of to) {
      // Editoren arbeiten in „My tasks“, Admins im ganzen Fragebogen.
      const ask = r.admin
        ? "Please complete the open questions and submit the survey. Answers you have already saved are kept."
        : r.assigned > 0
          ? `${r.assigned === 1 ? "One open question is" : `${r.assigned} open questions are`} assigned to you. Please answer ${r.assigned === 1 ? "it" : "them"} and mark your part as done under My tasks.`
          : "Please answer the questions assigned to you under My tasks and mark your part as done.";
      mails.push({
        kind: "reminder",
        to: r,
        subject: `Reminder: ESG survey ${period} for ${company}${due ? ` – ${overdue ? "was due" : "due"} ${due}` : ""}`,
        text: [hello(r), `${tenant} is waiting for the ESG survey ${period} of ${company} – it has not been submitted yet.${deadline}`, ask].join("\n\n"),
        action: r.admin ? { url: appUrl("/portal"), label: "Open the survey" } : { url: appUrl("/tasks"), label: "Open My tasks" },
        visibleTo: input.tenantId,
        orgUnitId: companyId,
        periodId: input.periodId,
        requestId: input.requestId,
        dedupeKey: input.auto
          ? `auto-reminder:${input.tenantId}:${companyId}:${input.periodId}:${input.dueOn}`
          : `reminder:${input.tenantId}:${companyId}:${input.periodId}:${today}`,
        createdBy: input.createdBy,
      });
    }
  }
  return { ...(await enqueueMails(mails)), noContact };
}

/** Firmen einer Kampagne, die noch nicht alles eingereicht haben (offen oder zurückgegeben). */
export async function companiesNotSubmitted(requestId: string): Promise<string[]> {
  const { data } = await esg().from("request_items").select("org_unit_id, status").eq("request_id", requestId).in("status", ["draft", "rejected"]);
  return [...new Set(((data ?? []) as { org_unit_id: string }[]).map((r) => r.org_unit_id))];
}

/** Täglicher Lauf: offene Kampagnen mit Frist in genau 7 Tagen – an alle, die es betrifft: Admins plus Zuständige laut Assignments. */
export async function runDueReminders(today = new Date()): Promise<{ campaigns: number } & MailOutcome> {
  const target = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 7)).toISOString().slice(0, 10);
  const { data } = await esg().from("data_requests").select("id, period_id, scope_org_unit_id, due_on").eq("status", "open").eq("due_on", target);
  const reqs = (data ?? []) as { id: string; period_id: string; scope_org_unit_id: string; due_on: string }[];
  const scopes = await units(reqs.map((r) => r.scope_org_unit_id));
  const total: { campaigns: number } & MailOutcome = { campaigns: reqs.length, queued: 0, skipped: 0, noContact: [] };
  for (const r of reqs) {
    const tenantId = tenantOf(scopes.get(r.scope_org_unit_id));
    if (!tenantId) continue;
    const companyIds = (await companiesNotSubmitted(r.id)).filter((id) => id !== r.scope_org_unit_id);
    if (companyIds.length === 0) continue;
    const res = await sendReminders({ tenantId, periodId: r.period_id, requestId: r.id, dueOn: r.due_on, companyIds, audience: "responsible", createdBy: null, auto: true });
    total.queued += res.queued;
    total.skipped += res.skipped;
    total.noContact.push(...res.noContact);
  }
  return total;
}

// ─── 4 Firma hat eingereicht ─────────────────────────────────────────────

/**
 * Nach „Submit survey“ (bzw. „Resubmit corrections“): Mail an die Admins jedes
 * VC, der die Firma in dieser Periode über eine offene Kampagne fragt. Jeder VC
 * bekommt seine eigene Mail ohne Hinweis auf andere Investoren.
 */
export async function notifySubmitted(input: { companyId: string; periodId: string; resubmitted: boolean; createdBy: string }): Promise<MailOutcome> {
  const { data } = await esg()
    .from("request_items")
    .select("data_requests!inner(scope_org_unit_id, period_id, status)")
    .eq("org_unit_id", input.companyId)
    .eq("data_requests.period_id", input.periodId)
    .eq("data_requests.status", "open")
    .limit(5000);
  const scopeIds = [
    ...new Set(((data ?? []) as unknown as { data_requests: { scope_org_unit_id: string } }[]).map((r) => r.data_requests.scope_org_unit_id)),
  ];
  const all = await units([...scopeIds, input.companyId]);
  const company = all.get(input.companyId)?.name ?? "A portfolio company";
  const tenants = [...new Set(scopeIds.map((id) => tenantOf(all.get(id))).filter((t): t is string => Boolean(t)))];
  const mails: Mail[] = [];
  for (const tenantId of tenants) {
    const [admins, period] = await Promise.all([tenantAdmins(tenantId), periodLabel(tenantId, input.periodId)]);
    for (const r of admins) {
      mails.push({
        kind: "submitted",
        to: r,
        subject: input.resubmitted ? `${company} has resubmitted answers (ESG survey ${period})` : `${company} has submitted the ESG survey ${period}`,
        text: [
          hello(r),
          input.resubmitted
            ? `${company} has corrected or explained the answers you returned and resubmitted them for the ESG survey ${period}.`
            : `${company} has submitted the ESG survey ${period}.`,
          "The answers are waiting in your Review queue.",
        ].join("\n\n"),
        action: { url: appUrl("/tasks"), label: "Open the Review queue" },
        visibleTo: tenantId,
        orgUnitId: input.companyId,
        periodId: input.periodId,
        createdBy: input.createdBy,
      });
    }
  }
  return { ...(await enqueueMails(mails)), noContact: [] };
}

// ─── 5 Antworten zurückgegeben ───────────────────────────────────────────

/** Nach „Return“ in der Review queue: je Firma und Periode eine Mail mit Zahl und Begründung. */
export async function notifyReturned(input: {
  tenantId: string;
  /** Zurückgegebene Antworten (Firma, Periode). */
  values: { orgUnitId: string; periodId: string }[];
  comment: string | null;
  createdBy: string;
}): Promise<MailOutcome> {
  const groups = new Map<string, { orgUnitId: string; periodId: string; count: number }>();
  for (const v of input.values) {
    const key = `${v.orgUnitId}|${v.periodId}`;
    const g = groups.get(key) ?? { orgUnitId: v.orgUnitId, periodId: v.periodId, count: 0 };
    g.count++;
    groups.set(key, g);
  }
  const companyIds = [...new Set([...groups.values()].map((g) => g.orgUnitId))];
  const [names, admins] = await Promise.all([units([input.tenantId, ...companyIds]), companyAdmins(companyIds)]);
  const tenant = names.get(input.tenantId)?.name ?? "Your investor";
  const mails: Mail[] = [];
  const noContact: string[] = [];
  for (const g of groups.values()) {
    const company = names.get(g.orgUnitId)?.name ?? "your company";
    const period = await periodLabel(input.tenantId, g.periodId);
    const to = admins.get(g.orgUnitId) ?? [];
    if (to.length === 0) noContact.push(company);
    for (const r of to) {
      mails.push({
        kind: "returned",
        to: r,
        subject: `${tenant} has questions on the ESG survey ${period}`,
        text: [
          hello(r),
          `${tenant} has returned ${g.count === 1 ? "one answer" : `${g.count} answers`} of ${company} (ESG survey ${period})${input.comment ? " with this comment:" : "."}`,
          ...(input.comment ? [`“${input.comment}”`] : []),
          `Please check ${g.count === 1 ? "it" : "them"} under Review, correct or explain ${g.count === 1 ? "it" : "them"} and resubmit.`,
        ].join("\n\n"),
        action: { url: appUrl("/review"), label: "Open Review" },
        visibleTo: input.tenantId,
        orgUnitId: g.orgUnitId,
        periodId: g.periodId,
        createdBy: input.createdBy,
      });
    }
  }
  return { ...(await enqueueMails(mails)), noContact };
}

// ─── 7 Einladungen ───────────────────────────────────────────────────────

/**
 * Einladung an ein neues oder bestehendes Konto. Im Betrieb legt die Person ihr
 * Passwort selbst fest (Link über /auth/forgot?welcome=1). Passwörter (nur lokale Demo)
 * stehen nie in einer Mail.
 */
export async function notifyInvite(input: {
  to: Recipient;
  invitedBy: string | null;
  /** Ergänzt „has invited you …“, z. B. „as company admin of PortCo C“. */
  as: string;
  visibleTo: string | null;
  platform?: boolean;
  orgUnitId?: string | null;
  createdBy: string;
}): Promise<MailOutcome> {
  const res = await enqueueMails([
    {
      kind: "invite",
      to: input.to,
      subject: `You have been invited to ${BRAND.name}`,
      text: [
        hello(input.to),
        `${input.invitedBy?.trim() || "Your administrator"} has invited you to ${BRAND.name} ${input.as}.`,
        isLocalDemo()
          ? `Sign in with this email address (${input.to.email}) and the password you received from ${input.invitedBy?.trim() || "your administrator"} (local demo).`
          : `To get started, set your password: click the button below and we'll email you a secure link. After that you sign in with this email address (${input.to.email}) and your password.`,
      ].join("\n\n"),
      // Kein Token in der Mail: sie steht im Email log, das Admins lesen. Der Link
      // zum Passwort kommt frisch per /api/auth/password-link.
      action: isLocalDemo()
        ? { url: appUrl("/"), label: "Sign in" }
        : { url: appUrl(`/auth/forgot?welcome=1&email=${encodeURIComponent(input.to.email)}`), label: "Set password" },
      visibleTo: input.visibleTo,
      platform: input.platform ?? false,
      orgUnitId: input.orgUnitId ?? null,
      createdBy: input.createdBy,
    },
  ]);
  return { ...res, noContact: [] };
}
