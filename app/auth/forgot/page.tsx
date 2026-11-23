"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";

import { Logo } from "@components/esg";
import { BRAND } from "@lib/branding/brand";

// Passwort festlegen (erste Anmeldung nach Einladung, ?welcome=1) oder
// zurücksetzen. Schickt über /api/auth/password-link einen Einmal-Link.
export const dynamic = "force-dynamic";

function ForgotForm() {
  const params = useSearchParams();
  const welcome = params.get("welcome") === "1";
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/password-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, welcome }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "The link could not be sent.");
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The link could not be sent.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <div className="mb-10">
        <Logo size={32} name={BRAND.name} />
      </div>
      <div className="mb-8">
        <h1 className="text-heading-lg text-ink">{welcome ? `Welcome to ${BRAND.name}` : "Reset password"}</h1>
        <p className="mt-1.5 text-body-sm text-ink-muted">
          {welcome
            ? "Set your password to get started. We'll email you a secure link."
            : "Enter your email address and we'll send you a link to choose a new password."}
        </p>
      </div>

      {sent ? (
        <div aria-live="polite" className="rounded-md bg-positive-soft px-3 py-3 text-body-sm text-positive">
          If <strong>{email}</strong> has access, a link is on its way. Check your inbox – the link is valid for 60 minutes.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div>
            <label htmlFor="forgot-email" className="mb-2 block text-body-sm font-semibold text-ink">Email</label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              placeholder="name@company.com"
              autoComplete="email"
            />
          </div>
          {error && (
            <div role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-body-sm text-critical">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={loading || !email}
            className="flex h-11 w-full items-center justify-center rounded-md bg-brand font-semibold text-on-brand transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? "Sending…" : welcome ? "Send me the link" : "Send reset link"}
          </button>
        </form>
      )}

      <p className="mt-8 text-center text-body-sm">
        <a href="/auth/login" className="text-link underline-offset-2 hover:underline">Back to sign in</a>
      </p>
    </div>
  );
}

export default function ForgotPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-6">
      <Suspense fallback={<div className="w-full max-w-sm h-[320px]" />}>
        <ForgotForm />
      </Suspense>
    </main>
  );
}
