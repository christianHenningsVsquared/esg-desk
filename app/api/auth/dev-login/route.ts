import { NextRequest, NextResponse } from "next/server";

import { BRAND_CONFIG } from "@lib/branding/brand-config";
import { createAdminClient } from "@lib/supabase/admin";
import { createClient } from "@lib/supabase/server";

/**
 * GET /api/auth/dev-login?next=/path
 *
 * Nur lokal: meldet ohne Login-Formular als ESG_DEV_AUTOLOGIN_EMAIL an.
 * Erzeugt per Service-Role einen Magic-Link-Token und löst ihn sofort
 * serverseitig ein — es entsteht eine normale Supabase-Sitzung, RLS und
 * IAM-Rolle gelten also wie bei einem echten Login.
 *
 * Aus, sobald NODE_ENV=production (Vercel, `next start`) oder die Variable
 * fehlt. Die Middleware leitet nur in diesem Fall hierher statt auf
 * /auth/login.
 */
export async function GET(req: NextRequest) {
  const email = devAutologinEmail();
  // Nur vom eigenen Rechner — nicht über LAN oder Tunnel, auch wenn `next dev` dort erreichbar ist.
  const host = req.nextUrl.hostname;
  if (!email || process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN || !(host === "localhost" || host === "127.0.0.1")) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const next = sanitizeNext(req.nextUrl.searchParams.get("next"));

  const admin = createAdminClient();
  const { data, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !data.properties?.hashed_token) {
    console.error("[dev-login] generateLink failed", linkErr?.message);
    return NextResponse.json(
      { error: `Dev-Login fehlgeschlagen für ${email}: ${linkErr?.message ?? "kein Token"}` },
      { status: 500 },
    );
  }

  const supabase = await createClient();
  const { error: verifyErr } = await supabase.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: "magiclink",
  });
  if (verifyErr) {
    console.error("[dev-login] verifyOtp failed", verifyErr.message);
    return NextResponse.json({ error: verifyErr.message }, { status: 500 });
  }

  return NextResponse.redirect(new URL(next, req.nextUrl.origin), 303);
}

function devAutologinEmail(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  return process.env.ESG_DEV_AUTOLOGIN_EMAIL?.trim() || null;
}

function sanitizeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return BRAND_CONFIG.default_redirect;
  return raw;
}
