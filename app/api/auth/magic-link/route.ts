import { NextResponse } from "next/server";

import { createAdminClient } from "@lib/supabase/admin";
import { BRAND_CONFIG as BRAND } from "@lib/branding/brand-config";

// Per-email rate-limit (in-memory; fine for single-instance Vercel
// deploys with low magic-link traffic — switch to a shared Redis/KV
// store if the app scales horizontally).
const MAGIC_LINK_WINDOW_MS = 60 * 60 * 1000;
const MAGIC_LINK_MAX_PER_WINDOW = 5;
const magicLinkHits = new Map<string, number[]>();

function allowMagicLink(email: string): boolean {
  const now = Date.now();
  const windowStart = now - MAGIC_LINK_WINDOW_MS;
  const hits = (magicLinkHits.get(email) ?? []).filter((t) => t > windowStart);
  if (hits.length >= MAGIC_LINK_MAX_PER_WINDOW) {
    magicLinkHits.set(email, hits);
    return false;
  }
  hits.push(now);
  magicLinkHits.set(email, hits);
  return true;
}

/**
 * POST /api/auth/magic-link
 * Body: { email: string, next?: string }
 *
 * Magic-link issuer (invite-only: a valid access grant is required).
 *
 *   1. Rate-limit per email (5/hr).
 *   2. Look up auth.users by email via the iam.find_user_id_by_email
 *      SECURITY DEFINER bridge.
 *   3. Confirm an active iam.user_app_access row for the app's key.
 *   4. Generate a magic-link via Supabase admin API.
 *   5. Deliver via Resend with our anti-scanner /auth/callback URL.
 *      We do NOT ship Supabase's auto-verifying action_link because
 *      enterprise email scanners (Defender Safe Links, Barracuda,
 *      Mimecast) prefetch every URL on delivery and would burn the
 *      single-use token before the human clicks.
 *
 * Failure modes return generic messages so an attacker can't enumerate
 * which emails exist in auth.users vs which lack app access.
 */
export async function POST(req: Request) {
  const { email, next } = (await req.json().catch(() => ({}))) as {
    email?: string;
    next?: string;
  };
  if (!email) {
    return NextResponse.json({ error: "email required" }, { status: 400 });
  }

  const appKey = process.env.VSQ_APP_KEY ?? BRAND.app_key;
  if (!appKey) {
    return NextResponse.json(
      { error: "VSQ_APP_KEY not configured" },
      { status: 500 },
    );
  }

  const emailLower = email.trim().toLowerCase();

  if (!allowMagicLink(emailLower)) {
    return NextResponse.json(
      { error: "Too many sign-in requests. Try again in an hour." },
      { status: 429 },
    );
  }

  const admin = createAdminClient();

  // IAM gate. Generic 403 either way to prevent email enumeration.
  const { data: userId } = await admin
    .schema("iam")
    .rpc("find_user_id_by_email", { p_email: emailLower });

  if (!userId) {
    return NextResponse.json(
      {
        error:
          "This email isn't authorized to sign in. Please contact your administrator.",
      },
      { status: 403 },
    );
  }

  const { data: grant } = await admin
    .schema("iam")
    .from("user_app_access")
    .select("id, expires_at")
    .eq("user_id", userId)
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
          "This email isn't authorized to sign in. Please contact your administrator.",
      },
      { status: 403 },
    );
  }

  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin;
  const safeNext = sanitizeNext(next);
  const redirectTo = `${appUrl}/auth/callback?next=${encodeURIComponent(safeNext)}`;

  const { data, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: emailLower,
    options: { redirectTo },
  });

  if (linkErr || !data?.properties?.hashed_token) {
    return NextResponse.json(
      { error: linkErr?.message ?? "Failed to generate link" },
      { status: 500 },
    );
  }

  const linkParams = new URLSearchParams({
    token_hash: data.properties.hashed_token,
    type: "magiclink",
    next: safeNext,
  });
  const actionLink = `${appUrl}/auth/callback?${linkParams.toString()}`;

  const resendKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL;
  if (!resendKey || !fromEmail) {
    return NextResponse.json(
      { error: "RESEND_API_KEY / RESEND_FROM_EMAIL not configured" },
      { status: 500 },
    );
  }

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0b0f19;">
  <div style="max-width:560px;margin:40px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;">
    <div style="font-size:14px;color:#6b7280;margin-bottom:24px;">${BRAND.name}</div>
    <h1 style="margin:0 0 12px;font-size:22px;">Welcome back</h1>
    <p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#374151;">Click the button below to sign in. The link expires in 60 minutes and can be used only once.</p>
    <a href="${actionLink}" style="display:inline-block;background:#0b0f19;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">Sign in &rarr;</a>
    <p style="margin:24px 0 0;font-size:12px;color:#9ca3af;">Or paste this link into your browser:<br/><span style="word-break:break-all;color:#6b7280;">${actionLink}</span></p>
  </div>
  <div style="text-align:center;font-size:11px;color:#9ca3af;margin-bottom:40px;">&copy; ${new Date().getFullYear()} ${BRAND.legal}</div>
</body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${BRAND.name} <${fromEmail}>`,
      to: [emailLower],
      subject: `Your sign-in link for ${BRAND.name}`,
      html,
    }),
  });

  if (!r.ok) {
    const details = await r.text();
    return NextResponse.json({ error: `Resend: ${details}` }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}

function sanitizeNext(raw: string | null | undefined): string {
  if (!raw) return BRAND.default_redirect;
  if (raw.startsWith("//")) return BRAND.default_redirect;
  // "/\evil.com" normalisiert der Browser zu "//evil.com" (Open Redirect, M5 2026-10-10).
  if (/[\\\u0000-\u001f]/.test(raw)) return BRAND.default_redirect;
  if (raw.startsWith("/")) return raw;
  return BRAND.default_redirect;
}
