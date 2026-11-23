import { notFound } from "next/navigation";

import { createInvestorAction, inviteInvestorAdminAction, updateInvestorDomainsAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input } from "@components/ui/field";
import { CountrySelect } from "@components/ui/master-selects";
import { Notice } from "@components/ui/notice";
import { getSession, isOperator } from "@lib/auth/session";
import { esgDb } from "@lib/db/client";
import { listHouseParents, listOrgUnits } from "@lib/db/org-units";
import { isLocalDemo } from "@lib/local-demo";

export const dynamic = "force-dynamic";

/**
 * Investors (Betreiber, 2026-10-09): neue VCs (Mandanten = Manager/GP)
 * anlegen — mit E-Mail-Domains und erstem Admin — und je VC Domains pflegen
 * bzw. einen weiteren Admin einladen. Sonst nichts: Fonds, Firmen, Team und
 * alle ESG-Daten verwaltet jeder VC selbst, der Betreiber sieht sie nicht.
 */
export default async function InvestorsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session || !isOperator(session)) notFound();

  const units = await listOrgUnits({ includeInactive: true });
  // Weitere GPs eines Hauses (2026-11-22) sind kein eigener Investor: sie stehen unter ihrem Mandanten.
  const parents = await listHouseParents();
  const allManagers = (units.data ?? []).filter((u) => u.kind === "manager");
  const managers = allManagers.filter((u) => !parents.has(u.id)).sort((a, b) => a.name.localeCompare(b.name));
  const gpsOf = (id: string) => allManagers.filter((u) => parents.get(u.id) === id).map((u) => u.name).sort();
  // Admins je VC (der Betreiber liest Nutzer, aber keine ESG-Daten).
  const db = await esgDb();
  const { data: users } = await db.from("users").select("id, email, full_name, app_role, tenant_id, is_active").in("tenant_id", managers.map((m) => m.id));
  const adminsOf = (id: string) =>
    ((users ?? []) as { email: string; full_name: string | null; app_role: string; tenant_id: string; is_active: boolean }[])
      .filter((u) => u.tenant_id === id && u.is_active && (u.app_role === "admin" || u.app_role === "owner"));
  const demo = isLocalDemo();

  return (
    <>
      <PageHeader
        spec="2.1"
        title="Investors"
        subtitle="Each investor (VC / management company) is a separate tenant: it sees only its own funds, companies and data. Create new investors with their first admin here — everything else they set up themselves."
      />
      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Failed">{sp.error}</Notice>}
        {sp.created && <Notice tone="success">{sp.created} created — the first admin can now sign in and set up funds, companies and the team.</Notice>}
        {sp.invited && <Notice tone="success">{sp.invited} invited as admin.</Notice>}
        {sp.saved && <Notice tone="success">Email domains of {sp.saved} saved.</Notice>}

        <Card>
          <CardHeader title="Investors" subtitle={`${managers.length} ${managers.length === 1 ? "investor" : "investors"} on the platform`} />
          {managers.length === 0 ? (
            <EmptyState title="No investor yet" />
          ) : (
            <ul className="divide-y divide-neutral-100">
              {managers.map((m) => {
                const admins = adminsOf(m.id);
                return (
                  <li key={m.id} className="px-5 py-3">
                    <div className="flex flex-wrap items-baseline gap-3">
                      <span className="min-w-0 flex-1 text-sm font-medium text-neutral-900">
                        {m.name}
                        {m.country_code && <span className="ml-2 font-mono text-[11px] text-neutral-400">{m.country_code}</span>}
                      </span>
                      <span className="text-xs text-neutral-500">
                        {(m.email_domains ?? []).length > 0 ? (m.email_domains ?? []).map((d) => `@${d}`).join(", ") : "any email domain"}
                      </span>
                      <span className="text-xs text-neutral-500">since {m.created_at.slice(0, 10)}</span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-600">
                      {gpsOf(m.id).length > 0 && <>Further GPs: {gpsOf(m.id).join(", ")} · </>}
                      Admins: {admins.length === 0 ? <span className="text-amber-700">none — invite one so the investor can sign in</span> : admins.map((a) => `${a.full_name || a.email} (${a.email})`).join(", ")}
                    </p>
                    <details className="group mt-2">
                      <summary className="cursor-pointer list-none text-xs text-neutral-500 hover:text-neutral-900">
                        <span className="inline-block transition-transform group-open:rotate-90">▸</span> Email domains · invite admin
                      </summary>
                      <div className="mt-2 grid gap-4 lg:grid-cols-2">
                        <form action={updateInvestorDomainsAction} className="flex items-end gap-2">
                          <input type="hidden" name="manager_id" value={m.id} />
                          <Field id={`d-${m.id}`} label="Allowed email domains" hint="Only addresses of these domains can be invited to this investor. Empty = any.">
                            <Input id={`d-${m.id}`} name="email_domains" defaultValue={(m.email_domains ?? []).join(", ")} placeholder="e.g. example.com" />
                          </Field>
                          <Button type="submit" variant="secondary">Save</Button>
                        </form>
                        <form action={inviteInvestorAdminAction} className="grid gap-2 sm:grid-cols-2 sm:items-end">
                          <input type="hidden" name="manager_id" value={m.id} />
                          <Field id={`n-${m.id}`} label="Admin name" required>
                            <Input id={`n-${m.id}`} name="admin_name" required />
                          </Field>
                          <Field id={`e-${m.id}`} label="Admin email" required>
                            <Input id={`e-${m.id}`} name="admin_email" type="email" required />
                          </Field>
                          {demo && (
                            <Field id={`p-${m.id}`} label="Password (local demo only)" required>
                              <Input id={`p-${m.id}`} name="password" type="text" minLength={8} required autoComplete="off" />
                            </Field>
                          )}
                          <div className="flex justify-end">
                            <Button type="submit" variant="secondary">Invite admin</Button>
                          </div>
                        </form>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="New investor" subtitle="The management company (GP) and its first admin. The admin gets an invitation to set a password and then sets up funds, portfolio companies and the team." />
          <CardBody>
            <form action={createInvestorAction} className="grid gap-4 sm:grid-cols-2">
              <Field id="name" label="Name of the management company" required>
                <Input id="name" name="name" required maxLength={200} placeholder="e.g. Example Capital Management GmbH" />
              </Field>
              <Field id="country_code" label="Country">
                <CountrySelect id="country_code" />
              </Field>
              <Field id="email_domains" label="Allowed email domains" hint="Optional. Only addresses of these domains can be invited to this investor.">
                <Input id="email_domains" name="email_domains" placeholder="e.g. examplecapital.com" />
              </Field>
              <div className="hidden sm:block" />
              <Field id="admin_name" label="First admin — name" required>
                <Input id="admin_name" name="admin_name" required />
              </Field>
              <Field id="admin_email" label="First admin — email" required>
                <Input id="admin_email" name="admin_email" type="email" required />
              </Field>
              {demo && (
                <Field id="password" label="Password (local demo only)" required>
                  <Input id="password" name="password" type="text" minLength={8} required autoComplete="off" placeholder="at least 8 characters" />
                </Field>
              )}
              <div className="flex items-end justify-end sm:col-span-2">
                <Button type="submit">Create investor</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
