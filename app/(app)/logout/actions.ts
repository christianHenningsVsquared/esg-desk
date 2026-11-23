"use server";

import { redirect } from "next/navigation";

import { createClient } from "@lib/supabase/server";

/**
 * Abmelden für alle Rollen. Bewusst außerhalb von app/auth/ (übernommene
 * Standard-Dateien, siehe docs/AUTH.md): beendet die Supabase-Sitzung und
 * löscht damit die Cookies, danach zurück zur Anmeldung.
 */
export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/auth/login");
}
