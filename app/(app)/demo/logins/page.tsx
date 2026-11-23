import { notFound } from "next/navigation";

import { createLoginAction } from "../../org/actions";
import { PageHeader } from "@components/layout/app-shell";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { DepartmentPicker } from "@components/ui/department-picker";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { isLocalDemo } from "@lib/local-demo";
import { listOrgUnits } from "@lib/db/org-units";
import { APP_ROLES, type AppRole } from "@lib/db/types";
import { KIND_LABELS_EN } from "@lib/org-labels";

export const dynamic = "force-dynamic";

/**
 * Lokale Demo (wird gelöscht): Zugang mit Passwort anlegen — im Betrieb kommen
 * Logins aus der zentralen Benutzerverwaltung bzw. per Einladung ohne Passwort
 * (Team & Access → Invite contact, Team-Reiter der Firma).
 */
export default async function DemoLoginsPage({
  searchParams,
}: {
  searchParams: Promise<{ login?: string; error?: string }>;
}) {
  if (!isLocalDemo()) notFound();
  const sp = await searchParams;
  const { session } = await getSession();
  if (!hasMinRole(session?.role ?? null, "admin")) notFound();

  const units = ((await listOrgUnits()).data ?? []).filter((u) => u.kind !== "business_unit" && u.kind !== "site" && !(u.kind === "company" && u.parent_id));

  return (
    <>
      <PageHeader spec="lokal" title="Create login" subtitle="Local demo only: creates an account with a password. If the address exists, password and assignment are updated." />
      <div className="space-y-6 px-6 py-6">
        {sp.login && (
          <Notice tone="success" title="Login created">
            {sp.login} can now sign in with the password you set (tab “Password”) — ideally in a private browser window.
          </Notice>
        )}
        {sp.error && <Notice tone="error" title="Action failed">{sp.error}</Notice>}
        <Card>
          <CardHeader title="New login" />
          <CardBody>
            <form action={createLoginAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
              <input type="hidden" name="back" value="/demo/logins" />
              <Field id="login_email" label="Email" required>
                <Input id="login_email" name="email" type="email" required autoComplete="off" placeholder="name@company.com" />
              </Field>
              <Field id="login_name" label="Name">
                <Input id="login_name" name="full_name" maxLength={120} autoComplete="off" placeholder="optional" />
              </Field>
              <Field id="login_password" label="Password" required>
                <Input id="login_password" name="password" type="text" required minLength={8} autoComplete="off" placeholder="at least 8 characters" />
              </Field>
              <Field id="login_unit" label="Unit" required>
                <Select id="login_unit" name="org_unit_id" required defaultValue="">
                  <option value="" disabled>— select —</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{KIND_LABELS_EN[u.kind]}: {u.name}</option>
                  ))}
                </Select>
              </Field>
              <Field id="login_role" label="Role" required>
                <Select id="login_role" name="role" required defaultValue="external_contributor">
                  {APP_ROLES.map((r: AppRole) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </Select>
              </Field>
              <Field id="login_unit_role" label="Company role" hint="Company contacts only.">
                <Select id="login_unit_role" name="unit_role" defaultValue="admin">
                  <option value="admin">Company admin</option>
                  <option value="editor">Editor</option>
                </Select>
              </Field>
              <Field id="login_department" label="Department" hint="Company contacts only.">
                <DepartmentPicker id="login_department" labels={{ none: "— none —", other: "Other …", otherPlaceholder: "Department name" }} />
              </Field>
              <div className="pb-0.5">
                <Button type="submit" variant="secondary">Create login</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
