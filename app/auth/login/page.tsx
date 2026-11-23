"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

import { createClient } from "@lib/supabase/browser";
import { ArrowRight, Lock, Mail, Sparkles } from "lucide-react";

import { Logo } from "@components/esg";
import { LegalLinks } from "@components/legal-page";
import { BRAND } from "@lib/branding/brand";

// Auth page — runs createBrowserClient at render which fails prerender
// when NEXT_PUBLIC_SUPABASE_URL isn't present in the build context.
export const dynamic = "force-dynamic";

type Mode = "magic" | "password";

const ERROR_MESSAGES: Record<string, string> = {
  no_workspace:
    "Your account exists but isn't attached to a workspace. Contact your administrator.",
  auth_failed: "Sign-in link is invalid or has expired. Please request a new one.",
  no_access: "You don't have access to this app. Contact your administrator.",
};

function LoginForm() {
  const params = useSearchParams();
  const supabase = createClient();
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const queryErr = params.get("error");
  const [error, setError] = useState<string | null>(
    queryErr ? ERROR_MESSAGES[queryErr] ?? queryErr : null,
  );
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function sendMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const next = params.get("next") ?? BRAND.default_redirect;
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Failed to send magic link.");
      setInfo("Sign-in link sent. Check your inbox.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send magic link.");
    } finally {
      setLoading(false);
    }
  }

  async function signInWithPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) {
      setLoading(false);
      setError(signInError.message);
      return;
    }
    // IAM gate: enforce iam.user_app_access for the app key, matching the
    // check that magic-link issuance already performs (STANDARD-SEC-001).
    // If the grant is absent/expired, sign out immediately and surface error.
    try {
      const check = await fetch("/api/auth/check-access", { method: "POST" });
      if (!check.ok) {
        setLoading(false);
        await supabase.auth.signOut();
        const body = await check.json().catch(() => ({}));
        setError(
          body.error ??
            "You don't have access to this app. Contact your administrator.",
        );
        return;
      }
    } catch {
      // Network error — fail open to avoid blocking legitimate sign-in
      // when the check endpoint is temporarily unreachable. Log and continue.
      console.warn("[check-access] IAM check failed; proceeding without gate.");
    }
    // Sanitize next to prevent open-redirect (STANDARD-SEC-002).
    // SSO paths already reach /auth/callback which has its own sanitizeNext;
    // password sign-in redirects locally so we must sanitize here.
    const rawNext = params.get("next") ?? BRAND.default_redirect;
    // Echter Seitenwechsel statt router.push: lädt die Zielseite
    // erst noch, blieb sonst die Login-Seite ohne Rückmeldung stehen und der Knopf
    // war wieder aktiv. So bleibt „lädt“ stehen, bis die App da ist.
    window.location.assign(sanitizeNext(rawNext));
  }

  const tab = (m: Mode, label: string, Icon: typeof Lock) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      aria-controls={`panel-${m}`}
      id={`tab-${m}`}
      onClick={() => {
        setMode(m);
        setError(null);
        setInfo(null);
      }}
      className={`flex h-9 flex-1 items-center justify-center gap-2 rounded-md text-body-sm font-semibold transition-colors ${
        mode === m ? "bg-surface-raised text-ink shadow-card" : "text-ink-muted hover:text-ink"
      }`}
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </button>
  );
  const input =
    "h-11 w-full rounded-md border border-line-strong bg-surface-raised pl-10 pr-3 text-body text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none";
  const iconCls = "pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted";
  const primary =
    "flex h-11 w-full items-center justify-center gap-2 rounded-md bg-brand font-semibold text-on-brand transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-40";
  const alert = error && (
    /* role=alert: WCAG 4.1.3 — Fehler sofort vorlesen (STANDARD-DES-002) */
    <div role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-body-sm text-critical">
      {error}
    </div>
  );

  return (
    <div className="w-full max-w-sm">
      {/* Logo nur, wenn das linke Feld fehlt (schmale Fenster). */}
      <div className="mb-10 lg:hidden">
        <Logo size={32} name={BRAND.name} />
      </div>
      <div className="mb-8">
        <h1 className="text-heading-lg text-ink">Sign in</h1>
        <p className="mt-1.5 text-body-sm text-ink-muted">Welcome back. Enter your details to continue.</p>
      </div>

      {/* Tabs — WCAG 4.1.2: role=tablist/tab + aria-selected (STANDARD-DES-003) */}
      <div role="tablist" aria-label="Sign-in method" className="mb-6 flex gap-1 rounded-lg bg-surface-sunken p-1">
        {tab("password", "Password", Lock)}
        {tab("magic", "Magic link", Sparkles)}
      </div>

      {mode === "magic" ? (
        <form id="panel-magic" role="tabpanel" aria-labelledby="tab-magic" onSubmit={sendMagicLink} className="space-y-5">
          <div>
            <label htmlFor="magic-email" className="mb-2 block text-body-sm font-semibold text-ink">Email</label>
            <div className="relative">
              <Mail className={iconCls} aria-hidden />
              <input
                id="magic-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={input}
                placeholder="name@company.com"
                autoComplete="email"
              />
            </div>
          </div>
          {alert}
          {/* aria-live=polite: Erfolgsmeldung (STANDARD-DES-002) */}
          {info && (
            <div aria-live="polite" className="rounded-md bg-positive-soft px-3 py-2 text-body-sm text-positive">
              {info}
            </div>
          )}
          <button type="submit" disabled={loading || !email} className={primary}>
            {loading ? "Sending…" : (<>Send sign-in link <ArrowRight className="size-4" aria-hidden /></>)}
          </button>
          <p className="text-center text-body-sm text-ink-muted">We&apos;ll email you a secure sign-in link. No password needed.</p>
        </form>
      ) : (
        <form id="panel-password" role="tabpanel" aria-labelledby="tab-password" onSubmit={signInWithPassword} className="space-y-5">
          <div>
            <label htmlFor="pw-email" className="mb-2 block text-body-sm font-semibold text-ink">Email</label>
            <div className="relative">
              <Mail className={iconCls} aria-hidden />
              <input
                id="pw-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={input}
                placeholder="name@company.com"
                autoComplete="email"
              />
            </div>
          </div>
          <div>
            <label htmlFor="pw-password" className="mb-2 block text-body-sm font-semibold text-ink">Password</label>
            <div className="relative">
              <Lock className={iconCls} aria-hidden />
              <input
                id="pw-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={input}
                autoComplete="current-password"
              />
            </div>
          </div>
          {alert}
          <button type="submit" disabled={loading || !email || !password} className={primary}>
            {loading ? "Signing in…" : "Sign in"}
          </button>
          <p className="text-center text-body-sm">
            <a
              href={`/auth/forgot${email ? `?email=${encodeURIComponent(email)}` : ""}`}
              className="text-link underline-offset-2 hover:underline"
            >
              Forgot password or first sign-in?
            </a>
          </p>
        </form>
      )}

      <p className="mt-8 text-center text-body-sm text-ink-muted">Access by invitation only. Contact your administrator.</p>
      <LegalLinks className="mt-4 justify-center lg:hidden" />
    </div>
  );
}

/**
 * Restrict `next` to a same-origin path or, when a shared cookie domain is
 * configured (optional central login), an absolute https URL under that domain.
 * Mirrors the implementation in /auth/callback and /api/auth/magic-link.
 */
function isTrustedHost(hostname: string): boolean {
  // Only hosts under the configured shared cookie domain (central login setups).
  // Unset on a normal install: only same-origin paths are accepted.
  const d = (process.env.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN ?? "").trim().replace(/^./, "").toLowerCase();
  if (!d) return false;
  const h = hostname.toLowerCase();
  return h === d || h.endsWith("." + d);
}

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

export default function LoginPage() {
  return (
    <main className="grid min-h-screen grid-cols-1 bg-surface lg:grid-cols-2">
      {/* Linkes Feld: Marke und Kurzbeschreibung (DESIGN.md — ruhig, ein Akzent). */}
      <section className="hidden flex-col justify-between border-r border-line bg-surface-sunken p-12 lg:flex">
        <Logo size={36} name={BRAND.name} />

        <div className="max-w-md">
          <p className="text-label uppercase text-brand">ESG data for venture funds</p>
          <h2 className="mt-3 text-display text-ink">
            {BRAND.tagline_line1}
            <br />
            <span className="text-ink-muted">{BRAND.tagline_line2}</span>
          </h2>
          <p className="mt-4 text-body text-ink-muted">{BRAND.tagline_subtitle}</p>

          <ul className="mt-10 space-y-5">
            {BRAND.features.map((f) => (
              <li key={f.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
                  {f.icon}
                </span>
                <span>
                  <span className="block text-body-sm font-semibold text-ink">{f.title}</span>
                  <span className="block text-body-sm text-ink-muted">{f.body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="flex items-center gap-4 text-body-sm text-ink-muted">
          <span>&copy; {new Date().getFullYear()} {BRAND.legal}</span>
          <LegalLinks />
        </p>
      </section>

      {/* Rechtes Feld: Formular */}
      <section className="flex items-center justify-center p-6 sm:p-12">
        <Suspense fallback={<div className="h-[420px] w-full max-w-sm" />}>
          <LoginForm />
        </Suspense>
      </section>
    </main>
  );
}
