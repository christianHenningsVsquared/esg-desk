"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { importTemplate } from "@lib/db/templates";
import type { EsgClient } from "@lib/db/client";
import { isLocalDemo, runSqlFile } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";

function back(params: Record<string, string>): never {
  redirect(`/demo?${new URLSearchParams(params).toString()}`);
}

async function guard() {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isLocalDemo()) back({ error: "Die Demo-Werkzeuge gibt es nur in der lokalen Demo." });
  if (!hasMinRole(session.role, "admin")) back({ error: "Nur für Admins." });
  return session;
}

/**
 * Datenbank auf den Stand des Codes bringen: db/schema.sql erneut einspielen.
 * Die Datei ist idempotent — vorhandene Fonds, Firmen und Antworten bleiben.
 */
export async function updateDatabaseAction() {
  await guard();
  // Schema plus idempotente Datenkorrekturen (heute: Invest-Europe-Import 2025).
  for (const file of ["db/schema.sql", "db/fix-invest-europe-2025.sql"]) {
    const res = await runSqlFile(file);
    if (!res.ok) back({ error: `Aktualisierung fehlgeschlagen (${file}): ${res.message}` });
  }
  revalidatePath("/", "layout");
  back({ done: "update" });
}

/** Gemeinsamer Teil: Schema, Tabellen leeren, Invest-Europe-Vorlage. */
async function wipe(userId: string) {
  for (const file of ["db/schema.sql", "local-demo/reset.sql"]) {
    const res = await runSqlFile(file);
    if (!res.ok) back({ error: `Leeren fehlgeschlagen (${file}): ${res.message}` });
  }
  const admin = createAdminClient().schema("int_esg") as unknown as EsgClient;
  const imported = await importTemplate("invest_europe_2025", userId, admin);
  if (imported.error) back({ error: `Vorlagen-Import fehlgeschlagen: ${imported.error.message}` });
}

/**
 * Sauberer Tisch: keine Fonds, keine Firmen, keine Perioden, keine
 * Erhebungen. Nur die Invest-Europe-Vorlage bleibt, damit man sofort eine
 * Erhebung starten kann. Konten bleiben.
 */
export async function clearAllAction() {
  const session = await guard();
  await wipe(session.userId);
  revalidatePath("/", "layout");
  back({ done: "clear" });
}

/**
 * Demo auf die Ausgangslage zurücksetzen: Schema einspielen, alle fachlichen
 * Tabellen leeren, Invest-Europe-Vorlage importieren, seed-demo.sql und seed-pai-demo.sql laden.
 * Konten bleiben.
 */
export async function resetDemoAction() {
  const session = await guard();
  await wipe(session.userId);

  const seeded = await runSqlFile("local-demo/seed-demo.sql");
  if (!seeded.ok) back({ error: `Demo-Daten fehlgeschlagen: ${seeded.message}` });
  // Fondsrechnung / PAI statement: freigegebene FY2025-Antworten und Bewertungen (TODO 36).
  const pai = await runSqlFile("local-demo/seed-pai-demo.sql");
  if (!pai.ok) back({ error: `PAI-Demo-Daten fehlgeschlagen: ${pai.message}` });

  revalidatePath("/", "layout");
  back({ done: "reset" });
}
