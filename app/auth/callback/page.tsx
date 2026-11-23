"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, AlertCircle } from "lucide-react";

import { createClient } from "@lib/supabase/browser";
import { BRAND } from "@lib/branding/brand";

/**
 * Auth callback. On mount:
 *   - If a session already exists (e.g. clicked the same link twice
 *     or came from a Microsoft/Google SSO redirect where the cookie is
 *     already set), redirect to `next`.
 *   - Otherwise auto-fire POST /api/auth/verify-otp with the
 *     token_hash from the URL → cookie gets set → redirect.
 *
 * Magic link behaves exactly like password / SSO login — no manual
 * "Confirm sign-in" interstitial. The pre-existing button was a defence
 * against Microsoft Defender Safe-Links prefetching the URL and burning
 * the single-use OTP before the human clicked. We accept that risk for
 * the simpler UX; if Defender starts eating links again, add the confirm
 * button back behind a feature flag.
 */
export default function CallbackPage() {
  return (
    <Suspense fallback={<Splash />}>
      <CallbackInner />
    </Suspense>
  );
}

function CallbackInner() {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  const token_hash = params.get("token_hash");
  const type = params.get("type");
  const error_param = params.get("error_description") || params.get("error");
  const next = sanitizeNext(params.get("next"));

  useEffect(() => {
    if (error_param) {
      setError(error_param);
      return;
    }

    // Three flows land here:
    //   - Magic-link from /api/auth/magic-link → ?token_hash=&type=
    //   - Microsoft/Google SSO via supabase.auth.signInWithOAuth → no
    //     token_hash; the cookie is already set before the redirect
    //   - Same magic-link clicked twice → cookie already set
    //
    // Order:
    //   1. If session already present → redirect to next
    //   2. Else if token_hash present → auto-verify + redirect
    //   3. Else → surface "invalid/expired link" error
    let cancelled = false;
    (async () => {
      // Passwort-Links (recovery) immer einlösen: sonst ginge ein Link in einem
      // Browser, in dem schon jemand anderes angemeldet ist, ungeprüft zu
      // /auth/set-password — und änderte das Passwort des falschen Kontos.
      if (type !== "recovery") try {
        const supabase = createClient();
        const sessionCheck = supabase.auth
          .getSession()
          .then(({ data }) => data.session ?? null);
        // 2.5 s race protects against ITP / Defender Safe-Links sandbox
        // tabs where getSession() can hang forever.
        const timeout = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 2500),
        );
        const session = await Promise.race([sessionCheck, timeout]);
        if (cancelled) return;
        if (session) {
          window.location.replace(next);
          return;
        }
      } catch {
        // fall through to OTP verify
      }
      if (cancelled) return;

      if (!token_hash || !type) {
        setError("Sign-in link is invalid or expired. Please request a new one.");
        return;
      }

      // Auto-verify the OTP — same UX as password / SSO sign-in (no extra
      // "Confirm sign-in" button). The route handler sets the cookie
      // server-side, then we hard-navigate to next.
      try {
        const res = await fetch("/api/auth/verify-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token_hash, type }),
        });
        if (cancelled) return;
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setError(data.error || "Sign-in failed.");
          return;
        }
        window.location.replace(next);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Sign-in failed.");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [error_param, token_hash, type, next]);

  if (error) return <ErrorScreen message={error} />;
  return <Splash />;
}

function Splash() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-white px-6">
      <div className="flex flex-col items-center gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-lg bg-slate-950 flex items-center justify-center">
            <span className="text-sm font-bold text-white">{BRAND.short}</span>
          </div>
          <span className="text-base font-semibold tracking-tight">{BRAND.name}</span>
        </div>
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          One moment&hellip;
        </div>
      </div>
    </div>
  );
}

function ErrorScreen({ message }: { message: string }) {
  const isExpired = /expired|invalid/i.test(message);

  return (
    <div className="min-h-screen flex items-center justify-center bg-white px-6">
      <div className="w-full max-w-md">
        <div className="flex items-center gap-2.5 mb-10">
          <div className="h-9 w-9 rounded-lg bg-slate-950 flex items-center justify-center">
            <span className="text-sm font-bold text-white">{BRAND.short}</span>
          </div>
          <span className="text-base font-semibold tracking-tight">{BRAND.name}</span>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="h-11 w-11 rounded-lg bg-amber-50 flex items-center justify-center mb-5">
            <AlertCircle className="h-5 w-5 text-amber-600" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {isExpired ? "Sign-in link expired" : "Sign-in failed"}
          </h1>
          {isExpired ? (
            <div className="text-sm text-slate-600 mt-3 leading-relaxed space-y-2">
              <p>
                This sign-in link is no longer valid. This can happen when the
                link has already been used or a newer link has been generated
                for the same email address.
              </p>
              <p>
                Please request a new link and use the <strong>most recent</strong>{" "}
                email in your inbox.
              </p>
            </div>
          ) : (
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">{message}</p>
          )}
          <a
            href="/auth/login"
            className="inline-flex items-center justify-center w-full h-10 mt-6 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
          >
            Request a new sign-in link
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * Restrict `next` to a same-origin path or, when a shared cookie domain is
 * configured (optional central login), an absolute https URL under that domain.
 * Anything else falls back to a local path, which closes off open-redirect abuse.
 */
function sanitizeNext(raw: string | null | undefined): string {
  if (!raw) return BRAND.default_redirect;
  if (raw.startsWith("//")) return BRAND.default_redirect;
  // "/\evil.com" normalisiert der Browser zu "//evil.com" (Open Redirect, M5 2026-10-10).
  if (/[\\\u0000-\u001f]/.test(raw)) return BRAND.default_redirect;
  if (raw.startsWith("/")) return raw;
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && isTrustedHost(u.hostname)) {
      return u.toString();
    }
    return u.pathname + u.search;
  } catch {
    return BRAND.default_redirect;
  }
}

function isTrustedHost(hostname: string): boolean {
  // Only hosts under the configured shared cookie domain (central login setups).
  // Unset on a normal install: only same-origin paths are accepted.
  const d = (process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN ?? "").trim().replace(/^./, "").toLowerCase();
  if (!d) return false;
  const h = hostname.toLowerCase();
  return h === d || h.endsWith("." + d);
}
