import { redirect } from "next/navigation";

import { getSession, hasMinRole, isOperator, isTeamRole } from "@lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * Kein eigener Startbildschirm mehr, sondern eine Weiche.
 *
 * Die frühere Übersicht war eine Baustandsanzeige — nützlich, solange die App
 * überwiegend aus Lücken bestand, überflüssig, sobald sie benutzt wird. Wohin
 * jemand gehört, hängt an der Rolle: wer Daten liefert, will zur Eingabe; wer
 * erhebt, zu den Kampagnen.
 */
export default async function HomeRedirect() {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  // Admin → Kampagnen, Editor → Fund & GP survey, Auditor → Review queue (Rollen 2026-10-09).
  if (!isTeamRole(session.role)) redirect("/portal");
  // Betreiber: Investoren anlegen ist seine Startseite.
  if (isOperator(session)) redirect("/investors");
  redirect(hasMinRole(session.role, "admin") ? "/requests" : hasMinRole(session.role, "contributor") ? "/survey" : "/tasks");
}
