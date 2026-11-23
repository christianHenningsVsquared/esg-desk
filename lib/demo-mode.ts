// Öffentliche Demo (2026-11-03): eigenes Vercel-Projekt auf der Dev-Datenbank
// (esg-dev), nie auf Produktion. Aktiv, sobald ESG_DEMO_PASSWORD gesetzt ist.
//
// Kein Login: wer das gemeinsame Passwort kennt, wählt auf /demo-access eine
// Rolle und ist als deren Demo-Konto angemeldet (app/api/demo/enter). Nutzer
// und Zugänge lassen sich nicht anlegen oder ändern (demoGuard) — sonst könnte
// ein Besucher die Demo-Konten für alle anderen sperren.
//
// Nicht verwechseln mit lib/local-demo.ts (lokale Docker-Datenbank, nur next dev).

import { createHash, timingSafeEqual } from "node:crypto";

import { redirect } from "next/navigation";

export function isDemo(): boolean {
  return Boolean(process.env.ESG_DEMO_PASSWORD);
}

/** Die Rollen der Demo, je ein Konto in esg-dev (db/demo-personas.sql). */
export const DEMO_PERSONAS = [
  {
    key: "investor",
    email: "esg-demo-investor@example.com",
    title: "Investor",
    text: "A VC team: run ESG campaigns across funds, review company answers, export Invest Europe and SFDR reports.",
  },
  {
    key: "company",
    email: "esg-demo-company@example.com",
    title: "Portfolio company",
    text: "A company contact: answer the questionnaire once for all investors, assign questions to colleagues.",
  },
  {
    key: "platform",
    email: "esg-demo-platform@example.com",
    title: "Platform admin",
    text: "The operator: create investors and maintain the shared frameworks — without seeing any ESG data.",
  },
] as const;

export type DemoPersona = (typeof DEMO_PERSONAS)[number];

/** Cookie nach richtigem Passwort — Rolle wechseln geht dann ohne erneute Eingabe. */
export const DEMO_COOKIE = "esg_demo";

/** Wert des Cookies: an das Passwort gebunden, ändert es sich, gilt das Cookie nicht mehr. */
export function demoToken(): string {
  return createHash("sha256").update(`esg-demo:${process.env.ESG_DEMO_PASSWORD ?? ""}`).digest("hex");
}

export function demoPasswordMatches(input: string): boolean {
  const want = createHash("sha256").update(process.env.ESG_DEMO_PASSWORD ?? "").digest();
  const got = createHash("sha256").update(input).digest();
  return isDemo() && timingSafeEqual(want, got);
}

export function demoTokenValid(value: string | undefined): boolean {
  if (!isDemo() || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(demoToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** In Aktionen, die Personen oder Zugänge anlegen oder ändern: in der Demo zurück mit Hinweis. */
export function demoGuard(path: string): void {
  if (!isDemo()) return;
  const msg = "This is a demo — people and access can't be changed here.";
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg)}`);
}
