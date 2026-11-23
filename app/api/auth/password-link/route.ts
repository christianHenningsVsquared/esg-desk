import { NextResponse } from "next/server";

import { createAdminClient } from "@lib/supabase/admin";
import { BRAND_CONFIG as BRAND, BRAND_COLOR } from "@lib/branding/brand-config";

// Gleiches Muster wie /api/auth/magic-link (übernommen aus dem Standard):
// Rate-Limit je Adresse, IAM-Prüfung, Supabase erzeugt den Token, wir stellen
// über Resend mit unserem /auth/callback-Link zu (kein auto-verifizierender
// Supabase-Link, den Mail-Scanner vorab verbrauchen würden).
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const hits = new Map<string, number[]>();

function allow(email: string): boolean {
  const now = Date.now();
  const recent = (hits.get(email) ?? []).filter((t) => t > now - WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(email, recent);
    return false;
  }
  recent.push(now);
  hits.set(email, recent);
  return true;
}

const SET_PASSWORD_PATH = "/auth/set-password";

/**
 * POST /api/auth/password-link
 * Body: { email: string, welcome?: boolean }
 *
 * Link zum Festlegen bzw. Zurücksetzen des Passworts (Supabase-Recovery-Token).
 * Dient beiden Fällen: erste Anmeldung nach einer Einladung (welcome) und
 * „Passwort vergessen“. Nur für Konten mit aktivem esg-Zugang; die Antwort ist
 * immer gleich, damit sich nicht abfragen lässt, welche Adressen existieren.
 *
 * Ohne Resend (lokal) steht der Link im Server-Log statt in einer Mail.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: string; welcome?: boolean };
  const email = body.email?.trim().toLowerCase();
  if (!email) return NextResponse.json({ error: "email required" }, { status: 400 });
  if (!allow(email)) {
    return NextResponse.json({ error: "Too many requests. Try again in an hour." }, { status: 429 });
  }

  const sent = NextResponse.json({ ok: true });
  const appKey = process.env.VSQ_APP_KEY ?? BRAND.app_key;
  const admin = createAdminClient();

  const { data: userId } = await admin.schema("iam").rpc("find_user_id_by_email", { p_email: email });
  if (!userId) return sent;
  const { data: grant } = await admin
    .schema("iam")
    .from("user_app_access")
    .select("id, expires_at")
    .eq("user_id", userId)
    .eq("app_key", appKey)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  if (!grant || (grant.expires_at && new Date(grant.expires_at) <= new Date())) return sent;

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  const { data, error: linkErr } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${appUrl}/auth/callback?next=${encodeURIComponent(SET_PASSWORD_PATH)}` },
  });
  if (linkErr || !data?.properties?.hashed_token) {
    console.error("[password-link] generateLink failed", linkErr?.message);
    return NextResponse.json({ error: "The link could not be created. Please try again." }, { status: 500 });
  }

  const link = `${appUrl}/auth/callback?${new URLSearchParams({
    token_hash: data.properties.hashed_token,
    type: "recovery",
    next: SET_PASSWORD_PATH,
  }).toString()}`;

  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;
  if (!resendKey || !fromEmail) {
    if (process.env.NODE_ENV !== "production") {
      console.info(`[password-link] Kein Mailversand konfiguriert. Link für ${email}:\n${link}`);
      return sent;
    }
    return NextResponse.json({ error: "Email delivery is not configured." }, { status: 500 });
  }

  const welcome = Boolean(body.welcome);
  const subject = welcome ? `Set your password for ${BRAND.name}` : `Reset your password for ${BRAND.name}`;
  const intro = welcome
    ? "Welcome! Click the button below to set your password. You then sign in with this email address and your password."
    : "Click the button below to choose a new password. If you didn't ask for this, you can ignore this email.";
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0b0f19;">
  <div style="max-width:560px;margin:40px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;">
    <div style="font-size:14px;color:#6b7280;margin-bottom:24px;">${BRAND.name}</div>
    <h1 style="margin:0 0 12px;font-size:22px;">${welcome ? "Set your password" : "Reset your password"}</h1>
    <p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#374151;">${intro} The link expires in 60 minutes and can be used only once.</p>
    <a href="${link}" style="display:inline-block;background:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">${welcome ? "Set password" : "Choose new password"} &rarr;</a>
    <p style="margin:24px 0 0;font-size:12px;color:#9ca3af;">Or paste this link into your browser:<br/><span style="word-break:break-all;color:#6b7280;">${link}</span></p>
  </div>
  <div style="text-align:center;font-size:11px;color:#9ca3af;margin-bottom:40px;">&copy; ${new Date().getFullYear()} ${BRAND.legal}</div>
</body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `${BRAND.name} <${fromEmail}>`, to: [email], subject, html }),
  });
  if (!r.ok) {
    console.error("[password-link] Resend", r.status, (await r.text()).slice(0, 300));
    return NextResponse.json({ error: "The email could not be sent. Please try again later." }, { status: 502 });
  }
  return sent;
}
