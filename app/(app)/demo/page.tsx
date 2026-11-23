import { notFound } from "next/navigation";

import { clearAllAction, resetDemoAction, updateDatabaseAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { isLocalDemo } from "@lib/local-demo";

export const dynamic = "force-dynamic";

const DONE: Record<string, { title: string; text: string }> = {
  update: {
    title: "Update durchgelaufen",
    text: "Die Datenbank ist auf dem Stand des aktuellen Codes. Deine Fonds, Firmen und Antworten sind erhalten geblieben.",
  },
  clear: {
    title: "Alles geleert",
    text: "Sauberer Tisch: keine Fonds, keine Firmen, keine Perioden, keine Erhebungen. Die Invest-Europe-Vorlage ist geladen. Leg jetzt unter „Organisation & Portfolio“ deine Fonds und Firmen an.",
  },
  reset: {
    title: "Demo zurückgesetzt",
    text: "Die Datenbank ist auf dem aktuellen Stand und die Demo auf der Ausgangslage: VC Fund I–IV, PortCo A–C, Periode FY2025, noch keine Erhebungen.",
  },
};

/** Knöpfe für die lokale Demo — außerhalb von local-demo gibt es die Seite nicht. */
export default async function DemoToolsPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  if (!isLocalDemo()) notFound();
  const sp = await searchParams;
  const { session } = await getSession();
  const isAdmin = hasMinRole(session?.role ?? null, "admin");
  const done = sp.done ? DONE[sp.done] : null;

  return (
    <>
      <PageHeader
        spec="lokal"
        title="Demo-Werkzeuge"
        subtitle="Nur in der lokalen Demo auf deinem Rechner. In einer echten Instanz gibt es diese Seite nicht."
      />

      <div className="space-y-6 px-6 py-6">
        {sp.error && (
          <Notice tone="error" title="Hat nicht geklappt">
            {sp.error}
          </Notice>
        )}
        {!isAdmin && <Notice tone="info">Nur für Admins.</Notice>}

        {isAdmin && (
          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <CardHeader
                title="Datenbank aktualisieren"
                subtitle="Nach einer Änderung am Datenmodell. Spielt das aktuelle Schema ein; alle Daten bleiben erhalten."
              />
              <CardBody>
                <form action={updateDatabaseAction}>
                  <Button type="submit">Datenbank aktualisieren</Button>
                </form>
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Alles leeren"
                subtitle="Sauberer Tisch: löscht alle Fonds, Firmen, Perioden, Erhebungen und Antworten. Übrig bleibt nur die Invest-Europe-Vorlage. Dein Login bleibt."
              />
              <CardBody>
                <form action={clearAllAction}>
                  <Button type="submit" variant="danger">Alles leeren</Button>
                </form>
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Demo zurücksetzen"
                subtitle="Wie „Alles leeren“, legt danach aber Beispieldaten an: VC Fund I–IV, PortCo A–C, Periode FY2025. Dein Login bleibt."
              />
              <CardBody>
                <form action={resetDemoAction}>
                  <Button type="submit" variant="danger">Demo zurücksetzen</Button>
                </form>
              </CardBody>
            </Card>
          </div>
        )}
      </div>

      {done && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="done-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 px-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-lg text-emerald-700">
              ✓
            </div>
            <h2 id="done-title" className="text-base font-semibold text-neutral-900">
              {done.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600">{done.text}</p>
            <div className="mt-5 flex justify-end gap-2">
              <ButtonLink href="/portal">Zur KPI-Eingabe</ButtonLink>
              <ButtonLink href="/demo" variant="primary">OK</ButtonLink>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
