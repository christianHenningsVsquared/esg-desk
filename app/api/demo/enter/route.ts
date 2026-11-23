import { NextRequest, NextResponse } from "next/server";

import { DEMO_COOKIE, DEMO_PERSONAS, demoPasswordMatches, demoToken, demoTokenValid, isDemo } from "@lib/demo-mode";
import { createAdminClient } from "@lib/supabase/admin";
import { createClient } from "@lib/supabase/server";

/**
 * POST /api/demo/enter — Passwort (oder gültiges Demo-Cookie) und Rolle; meldet
 * als das Demo-Konto der Rolle an. Wie /api/auth/dev-login: Magic-Link-Token per
 * Service-Role erzeugen und sofort einlösen — eine normale Sitzung, RLS und
 * IAM-Rolle gelten wie bei einem echten Login. Es geht keine E-Mail raus.
 */
export async function POST(req: NextRequest) {
  if (!isDemo()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const form = await req.formData();
  const back = (error: string) => NextResponse.redirect(new URL(`/demo-access?error=${error}`, req.nextUrl.origin), 303);

  const unlocked = demoTokenValid(req.cookies.get(DEMO_COOKIE)?.value);
  if (!unlocked && !demoPasswordMatches(String(form.get("password") ?? ""))) {
    // Etwas bremsen — das Passwort teilen sich alle.
    await new Promise((r) => setTimeout(r, 800));
    return back("password");
  }
  const persona = DEMO_PERSONAS.find((p) => p.key === form.get("persona"));
  if (!persona) return back("persona");

  const admin = createAdminClient();
  const { data, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: persona.email });
  if (linkErr || !data.properties?.hashed_token) {
    console.error("[demo-enter] generateLink failed", linkErr?.message);
    return back("account");
  }
  const supabase = await createClient();
  const { error: verifyErr } = await supabase.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  if (verifyErr) {
    console.error("[demo-enter] verifyOtp failed", verifyErr.message);
    return back("account");
  }

  const res = NextResponse.redirect(new URL("/", req.nextUrl.origin), 303);
  res.cookies.set(DEMO_COOKIE, demoToken(), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
