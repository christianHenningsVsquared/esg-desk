// Interne Konten einladen (Betreiber, 2026-10-09): den ersten bzw. weiteren
// Admin eines neuen VC (Mandant = Manager) und Kollegen im Betreiber-Team.
// Konto zunächst ohne Passwort; die Person legt es über den Link in der Einladung
// selbst fest (/auth/forgot?welcome=1). Nur in der lokalen Demo vergibt der Einladende eins.
import "server-only";

import { isDemo } from "@lib/demo-mode";
import { isLocalDemo } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";
import type { AppRole } from "@lib/db/types";

export type InviteInput = {
  email: string;
  fullName: string;
  /** admin (VC-Admin, mit tenantId) oder owner (Betreiber, tenantId null). */
  role: Extract<AppRole, "admin" | "owner">;
  tenantId: string | null;
  password: string;
  grantedBy: string;
};

/** Gibt die User-ID zurück oder eine Fehlermeldung, die man zeigen kann (ohne fremde Mandanten zu verraten). */
export async function inviteInternalUser(input: InviteInput): Promise<{ userId: string } | { error: string }> {
  if (isDemo()) return { error: "This is a demo — people and access can't be changed here." };
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim().replace(/\s+/g, " ");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Please enter a valid email address." };
  if (!fullName || fullName.length > 120) return { error: "Please enter the person's name." };
  if (isLocalDemo() && input.password.length < 8) return { error: "Please set a password with at least 8 characters (local demo only)." };

  const admin = createAdminClient();
  const iam = admin.schema("iam").from("user_app_access");
  const found = await admin.schema("iam").rpc("find_user_id_by_email", { p_email: email });
  let userId = (found.data as string | null) ?? null;

  // Schon vorhandene Zugänge (aktiv) — dann kommt dieser dazu, statt sie umzuhängen.
  let others = false;
  if (userId) {
    const grants = await iam.select("id, role_key, scope_id, status").eq("user_id", userId).eq("app_key", "esg");
    const rows = (grants.data ?? []) as { id: string; role_key: string; scope_id: string | null; status: string }[];
    // Platform admin kommt als eigener Zugang dazu (Kontowechsel 2026-11-03) — die
    // Rollen trennt der Wechsel, nicht das Konto. Für ein VC-Team gilt weiter:
    // Firmenkontakte und andere Mandanten nicht umhängen (DORA).
    const same = rows.filter((g) => (g.role_key === "owner" && g.scope_id === null) === (input.role === "owner"));
    const conflict = same.some((g) => g.role_key === "external_contributor" || (g.scope_id ?? null) !== input.tenantId);
    if (conflict) return { error: "This address already has another access and can't be added here." };
    others = rows.some((g) => g.status === "active" && !same.includes(g));
    if (same.length === 0) {
      const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: input.role, scope_id: input.tenantId, granted_by: input.grantedBy });
      if (ins.error) return { error: `Access could not be granted: ${ins.error.message}` };
    } else {
      await iam.update({ role_key: input.role, status: "active", revoked_at: null }).in("id", same.map((g) => g.id));
    }
  } else {
    const created = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      ...(isLocalDemo() ? { password: input.password } : {}),
    });
    if (!created.data.user) return { error: created.error?.message ?? "The account could not be created." };
    userId = created.data.user.id;
    const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: input.role, scope_id: input.tenantId, granted_by: input.grantedBy });
    if (ins.error) return { error: `Access could not be granted: ${ins.error.message}` };
  }

  const esg = admin.schema("int_esg");
  // Mit weiteren Zugängen bleibt die Person in ihrem aktiven; ensure_user() spiegelt.
  const mirror = others
    ? { error: null }
    : await esg
        .from("users")
        .upsert({ id: userId, email, full_name: fullName, app_role: input.role, tenant_id: input.tenantId, is_active: true }, { onConflict: "id" });
  if (mirror.error) return { error: mirror.error.message };
  if (input.tenantId) {
    const member = await esg
      .from("org_unit_members")
      .upsert({ org_unit_id: input.tenantId, user_id: userId, role: input.role, created_by: input.grantedBy }, { onConflict: "org_unit_id,user_id" });
    if (member.error) return { error: member.error.message };
  }
  return { userId };
}

/**
 * Nur den Platform-admin-Zugang entziehen. Hat die Person weitere (Kontowechsel),
 * bleibt sie aktiv — ensure_user() wechselt sie beim nächsten Aufruf in den höchsten.
 */
export async function revokeOperatorAccess(userId: string): Promise<void> {
  const admin = createAdminClient();
  const iam = admin.schema("iam").from("user_app_access");
  await iam.update({ status: "revoked", revoked_at: new Date().toISOString() }).eq("user_id", userId).eq("app_key", "esg").eq("role_key", "owner").is("scope_id", null);
  const { count } = await admin.schema("iam").from("user_app_access").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("app_key", "esg").eq("status", "active");
  if (!count) await admin.schema("int_esg").from("users").update({ is_active: false }).eq("id", userId);
}

/** Wer einen aktiven Platform-admin-Zugang hat — unabhängig davon, in welchem Zugang er gerade ist. */
export async function operatorUserIds(): Promise<Set<string>> {
  const { data } = await createAdminClient()
    .schema("iam")
    .from("user_app_access")
    .select("user_id")
    .eq("app_key", "esg")
    .eq("role_key", "owner")
    .is("scope_id", null)
    .eq("status", "active");
  return new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id));
}
