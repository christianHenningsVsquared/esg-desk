// Interne Bereiche (Organisation, Metriken, Kampagnen, Berichte, Audit …) sind
// nichts für Portfoliokontakte (Audit der Firmenansicht, 2026-10-08): RLS ließ
// dort zwar nichts Fremdes durch, die Seiten öffneten sich aber leer und
// deutsch. Wer Portfoliokontakt ist, landet im Fragebogen (Editoren leitet
// „ESG survey" weiter nach „My tasks").
import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getSession, isOperator } from "@lib/auth/session";
import { NAV } from "@lib/nav";

export async function requireInternal(): Promise<void> {
  const { session } = await getSession();
  if (session?.role === "external_contributor") redirect("/portal");
  // Betreiber: ESG-Seiten (Campaigns, Review queue, Reports …) sind im Menü ausgeblendet
  // (hideForOperator) – per Adresse aufgerufen öffneten sie sich leer. Jetzt → Investors
  // (Audit 2026-10-09). Der Pfad kommt aus der Middleware (x-pathname).
  if (session && isOperator(session)) {
    const path = (await headers()).get("x-pathname") ?? "";
    const item = NAV.flatMap((g) => g.items).find((i) => path === i.href || path.startsWith(`${i.href}/`));
    if (item?.hideForOperator) redirect("/investors");
  }
}

