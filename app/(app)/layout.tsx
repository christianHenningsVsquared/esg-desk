import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { AppShell } from "@components/layout/app-shell";
import { getAccesses, getSession, isOperator } from "@lib/auth/session";
import { ownUnitRole } from "@lib/db/members";
import { navCounts } from "@lib/nav-counts";
import { isDemo } from "@lib/demo-mode";
import { isLocalDemo } from "@lib/local-demo";

// Liest die Session, also nicht prerenderbar.
export const dynamic = "force-dynamic";

/**
 * Shell für alles hinter dem Login. Die Auth-Routen liegen bewusst außerhalb
 * dieser Gruppe (app/auth/…), damit die Login-Seite nicht in der Navigation
 * der eingeloggten App hängt.
 *
 * Die Middleware hat den Zugriff schon geprüft; das redirect hier ist der
 * Gürtel zum Hosenträger — ohne es würde eine Fehlkonfiguration im
 * middleware-Matcher zu einer Seite ohne Session statt zu einem Redirect.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  // Firmen-Admins sehen Team (und später Zuweisung), Editoren nur den Fragebogen.
  const companyAdmin = session.role === "external_contributor" && (await ownUnitRole(session.userId)) === "admin";
  // „+N“ hinter „My tasks“ / „Review“: was für diesen Nutzer offen ist.
  const [counts, accesses] = await Promise.all([isOperator(session) ? {} : navCounts(session, companyAdmin), getAccesses()]);

  return (
    <AppShell
      email={session.email}
      name={session.fullName}
      role={session.role}
      companyAdmin={companyAdmin}
      operator={isOperator(session)}
      localDemo={isLocalDemo()}
      counts={counts}
      accesses={accesses}
      demo={isDemo()}
    >
      {children}
    </AppShell>
  );
}
