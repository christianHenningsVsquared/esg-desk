import type { PostgrestError } from "@supabase/supabase-js";

import { createClient } from "@lib/supabase/server";

export const ESG_SCHEMA = "int_esg";

/**
 * Der schema-gebundene PostgREST-Client, wie ihn `esgDb()` liefert.
 *
 * Als eigener Typ, damit Funktionen der Datenschicht ihn entgegennehmen können
 * statt ihn selbst zu beschaffen. Das ist die Naht, an der ein Skript oder ein
 * CLI-Import dieselbe Logik mit einem Service-Role-Client fahren kann — ohne
 * Next-Request-Kontext, den `cookies()` sonst voraussetzt.
 */
export type EsgClient = Awaited<ReturnType<typeof esgDb>>;

/**
 * PostgREST-Client auf `int_esg`, mit der Session des Aufrufers — also unter
 * RLS. Das ist der Normalweg für alles, was aus einer Server-Komponente oder
 * Server-Action kommt.
 *
 * Bewusst `.schema()` pro Aufruf statt `db: { schema }` im Client-Factory:
 * lib/supabase/server.ts bleibt unverändert (Standard-Supabase-SSR-Client), und eine
 * Änderung dort wäre eine Abweichung vom Muster, die jede Aktualisierung erschwert.
 *
 * Voraussetzung: `int_esg` muss in Supabase unter Settings → API → Exposed
 * schemas stehen, sonst antwortet PostgREST mit PGRST106 und die App sieht das
 * Schema nicht — auch wenn es in der Datenbank existiert.
 */
export async function esgDb() {
  const supabase = await createClient();
  return supabase.schema(ESG_SCHEMA);
}

// ─── Fehlerklassifikation ────────────────────────────────────────────────

export type DbErrorKind =
  /** Schema/Tabelle gibt es nicht oder PostgREST kennt sie nicht — db/schema.sql ist noch nicht gelaufen. */
  | "not_provisioned"
  /** RLS hat die Zeile(n) verweigert. */
  | "denied"
  /** Constraint verletzt — Unique, CHECK, FK, oder ein Trigger hat RAISE gemacht. */
  | "conflict"
  | "unknown";

export type DbError = { kind: DbErrorKind; message: string; code?: string };

export type Loaded<T> = { data: T; error: null } | { data: null; error: DbError };

/**
 * Ordnet einen PostgREST-/Postgres-Fehler einer Kategorie zu, die die UI
 * unterscheiden kann.
 *
 * `not_provisioned` ist hier der interessante Fall: solange db/schema.sql nicht
 * gelaufen ist, ist das der Normalzustand der ganzen App. Ohne diese
 * Unterscheidung sieht jede Seite gleich aus wie ein echter Fehler, und der
 * erste Blick geht in die Logs statt in die README.
 */
export function classifyDbError(err: PostgrestError): DbError {
  const code = err.code ?? undefined;
  const msg = err.message ?? "Unbekannter Datenbankfehler";

  // PGRST205: Tabelle nicht im Schema-Cache. PGRST106: Schema nicht exponiert.
  // 42P01: undefined_table. 3F000: invalid_schema_name. 42883: Funktion fehlt
  // (z. B. visible_org_units aus Abschnitt 4 noch nicht angelegt).
  if (
    code === "PGRST205" ||
    code === "PGRST106" ||
    code === "42P01" ||
    code === "3F000" ||
    code === "42883"
  ) {
    return { kind: "not_provisioned", message: msg, code };
  }
  // 42501 insufficient_privilege — RLS oder fehlendes GRANT.
  if (code === "42501" || code === "PGRST301") {
    return { kind: "denied", message: msg, code };
  }
  // 23505 unique_violation, 23514 check_violation, 23503 FK, P0001 RAISE
  // (Nesting-Check und Perioden-Lock aus Abschnitt 4 melden sich so).
  if (code === "23505" || code === "23514" || code === "23503" || code === "P0001") {
    return { kind: "conflict", message: msg, code };
  }
  return { kind: "unknown", message: msg, code };
}

/** Übersetzt einen DbError in einen Satz, der einem Nutzer etwas sagt. */
export function dbErrorMessage(err: DbError): string {
  switch (err.kind) {
    case "not_provisioned":
      return "The database schema int_esg is not set up yet.";
    case "denied":
      return "You are not allowed to see this data.";
    case "conflict":
      return err.message;
    default:
      return `Database error: ${err.message}`;
  }
}
