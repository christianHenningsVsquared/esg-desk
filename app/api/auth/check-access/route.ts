import { NextResponse } from "next/server";

import { createAdminClient } from "@lib/supabase/admin";
import { createClient } from "@lib/supabase/server";
import { BRAND_CONFIG as BRAND } from "@lib/branding/brand-config";

/**
 * POST /api/auth/check-access
 *
 * Called immediately after password sign-in to enforce the same
 * iam.user_app_access gate that magic-link issuance already enforces.
 * Without this check any user with a Supabase credential can bypass
 * the per-app IAM gate via the password tab.
 *
 * The caller must already hold a valid session cookie (set by
 * supabase.auth.signInWithPassword on the client).  This route:
 *   1. Reads the current session to get the authenticated user.
 *   2. Checks iam.user_app_access for an active, non-expired grant
 *      for the app's VSQ_APP_KEY.
 *   3. Returns 200 {} on success, 403 on denial.
 *
 * On denial the caller should call supabase.auth.signOut() and show
 * the "no access" error — the session must be revoked client-side.
 *
 * This route is public in middleware.ts (/api/auth/* is always public)
 * because the session cookie may not yet be reflected in the middleware
 * request before the first full page navigation.
 */
export async function POST() {
  const appKey = process.env.VSQ_APP_KEY ?? BRAND.app_key;
  if (!appKey) {
    return NextResponse.json(
      { error: "VSQ_APP_KEY not configured" },
      { status: 500 },
    );
  }

  // Read the session from the server-side SSR client (cookie-based).
  const supabase = await createClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();

  if (userErr || !user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  // Re-check IAM grant using the privileged admin client so we bypass RLS.
  const admin = createAdminClient();
  const { data: grant } = await admin
    .schema("iam")
    .from("user_app_access")
    .select("id, expires_at")
    .eq("user_id", user.id)
    .eq("app_key", appKey)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();

  const grantValid =
    grant && (!grant.expires_at || new Date(grant.expires_at) > new Date());

  if (!grantValid) {
    return NextResponse.json(
      {
        error:
          "You don't have access to this app. Contact your administrator.",
      },
      { status: 403 },
    );
  }

  return NextResponse.json({ ok: true });
}
