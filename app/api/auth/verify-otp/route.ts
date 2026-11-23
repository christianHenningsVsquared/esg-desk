import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { createClient } from "@lib/supabase/server";

const VALID_TYPES: EmailOtpType[] = [
  "magiclink",
  "invite",
  "recovery",
  "email_change",
  "signup",
];

/**
 * POST /api/auth/verify-otp
 * Body: { token_hash: string, type: EmailOtpType }
 *
 * Server endpoint that consumes a Supabase OTP token_hash and sets
 * the session cookie via the SSR helper. Called from the client-side
 * /auth/callback page so that link prefetchers (Microsoft Safe Links,
 * Outlook Defender, etc.) cannot consume the single-use token by
 * pre-fetching the GET URL — only a real browser executing JS hits
 * this POST endpoint.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const token_hash = typeof body?.token_hash === "string" ? body.token_hash : null;
    const type = typeof body?.type === "string" ? body.type : null;

    if (!token_hash || !type || !VALID_TYPES.includes(type as EmailOtpType)) {
      return NextResponse.json({ error: "Invalid token payload" }, { status: 400 });
    }

    const supabase = await createClient();
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      token_hash,
      type: type as EmailOtpType,
    });

    if (verifyErr) {
      console.error("[verify-otp] failed", {
        type,
        code: verifyErr.code,
        message: verifyErr.message,
      });
      return NextResponse.json({ error: verifyErr.message }, { status: 400 });
    }

    return NextResponse.json({ verified: true });
  } catch (err) {
    console.error("[verify-otp] unexpected", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
