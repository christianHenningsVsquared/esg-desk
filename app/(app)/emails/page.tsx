import Link from "next/link";

import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Card, CardHeader, EmptyState } from "@components/ui/card";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { classifyDbError, esgDb } from "@lib/db/client";
import { mailConfigured, plainText } from "@lib/notify/outbox";

export const dynamic = "force-dynamic";

const PAGE = 200;

const KIND_LABELS: Record<string, string> = {
  survey_launched: "Survey opened",
  reminder: "Reminder",
  submitted: "Submitted",
  returned: "Returned",
  invite: "Invitation",
};

type Row = {
  id: string;
  kind: string;
  to_email: string;
  to_name: string | null;
  subject: string;
  body_text: string;
  action_url: string | null;
  action_label: string | null;
  status: "queued" | "sent" | "failed";
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
};

/**
 * Email log (TODO 16, 2026-10-09): alle Mails, die die App für den eigenen
 * Mandanten verschickt hat oder verschicken will – Erhebung gestartet, Erinnerung,
 * eingereicht, zurückgegeben, Einladungen. Ohne angeschlossenen Mail-Anbieter
 * stehen sie hier als „not sent“; so lässt sich alles vorab prüfen. Lesen: Admins
 * des Mandanten, Betreiber nur Plattform-Mails (RLS).
 */
export default async function EmailsPage({ searchParams }: { searchParams: Promise<{ limit?: string }> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  const mayRead = hasMinRole(session?.role ?? null, "admin");
  const operator = session ? isOperator(session) : false;
  const limit = Math.min(Math.max(Number(sp.limit) || PAGE, PAGE), 5000);
  const configured = mailConfigured();

  let rows: Row[] = [];
  let error = null;
  if (mayRead) {
    const res = await (await esgDb())
      .from("email_outbox")
      .select("id, kind, to_email, to_name, subject, body_text, action_url, action_label, status, last_error, created_at, sent_at")
      .order("created_at", { ascending: false })
      .limit(limit + 1);
    if (res.error) error = classifyDbError(res.error);
    rows = (res.data ?? []) as Row[];
  }
  const more = rows.length > limit;
  rows = rows.slice(0, limit);

  const status = (r: Row): { label: string; tone: BadgeTone; title?: string } =>
    r.status === "sent"
      ? { label: "sent", tone: "green", title: r.sent_at ? `Sent ${r.sent_at.slice(0, 16).replace("T", " ")}` : undefined }
      : r.status === "failed"
        ? { label: "failed", tone: "red", title: r.last_error ?? undefined }
        : configured
          ? { label: "queued", tone: "amber", title: r.last_error ?? "Waiting for the next delivery run" }
          : { label: "not sent", tone: "muted", title: "No mail provider connected" };

  return (
    <>
      <PageHeader
        spec="2.16"
        title="Email log"
        subtitle={
          operator
            ? "Emails the platform sent for the platform team – invitations of investor admins and platform admins."
            : "Emails the app sent for your team – survey opened, reminders, submissions, returned answers and invitations. Newest first."
        }
      />

      <div className="space-y-6 px-6 py-6">
        {!mayRead ? (
          <Notice tone="info" title="Admins only">
            The email log is available to the admins of your management company.
          </Notice>
        ) : (
          <>
            {!configured && (
              <Notice tone="info" title="No mail provider connected yet">
                Emails are recorded here but not sent. Once the operator connects the mail provider (Resend), new emails go out
                right away; older ones are not sent afterwards.
              </Notice>
            )}
            {error ? (
              <DbErrorNotice error={error} />
            ) : (
              <Card>
                <CardHeader title="Emails" subtitle={`${rows.length}${more ? "+" : ""} emails, newest first`} />
                {rows.length === 0 ? (
                  <EmptyState title="No emails yet">
                    Emails appear here when you open a survey, send a reminder, return answers or invite someone.
                  </EmptyState>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                          <th className="px-5 py-2 font-medium">When</th>
                          <th className="px-3 py-2 font-medium">To</th>
                          <th className="px-3 py-2 font-medium">Email</th>
                          <th className="px-5 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {rows.map((r) => {
                          const st = status(r);
                          return (
                            <tr key={r.id} className="align-top">
                              <td className="whitespace-nowrap px-5 py-2 font-mono text-[11px] text-neutral-500">{r.created_at.slice(0, 16).replace("T", " ")}</td>
                              <td className="px-3 py-2 text-xs text-neutral-700">
                                {r.to_name ? (
                                  <>
                                    {r.to_name}
                                    <span className="block text-neutral-500">{r.to_email}</span>
                                  </>
                                ) : (
                                  r.to_email
                                )}
                              </td>
                              <td className="px-3 py-2">
                                <details>
                                  <summary className="cursor-pointer list-none">
                                    <span className="text-neutral-900">{r.subject}</span>
                                    <span className="ml-2"><Badge tone="muted">{KIND_LABELS[r.kind] ?? r.kind}</Badge></span>
                                    <span className="ml-2 text-xs text-neutral-500 hover:text-neutral-900">Show</span>
                                  </summary>
                                  <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 font-sans text-xs leading-relaxed text-neutral-700">
                                    {plainText(r)}
                                  </pre>
                                </details>
                              </td>
                              <td className="px-5 py-2" title={st.title}>
                                <Badge tone={st.tone}>{st.label}</Badge>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {more && (
                  <div className="border-t border-neutral-100 px-5 py-3 text-center">
                    <Link href={`/emails?limit=${limit + PAGE}`} scroll={false} className="text-sm text-neutral-700 underline-offset-2 hover:underline">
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
