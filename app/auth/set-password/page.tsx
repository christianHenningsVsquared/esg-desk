"use client";

import { useEffect, useState } from "react";

import { createClient } from "@lib/supabase/browser";
import { Logo } from "@components/esg";
import { BRAND } from "@lib/branding/brand";

// Ziel des Passwort-Links (/api/auth/password-link → /auth/callback verifiziert
// den Recovery-Token und setzt die Sitzung). Hier nur noch das neue Passwort.
export const dynamic = "force-dynamic";

const MIN_LENGTH = 10;

export default function SetPasswordPage() {
  const [email, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    createClient()
      .auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_LENGTH) return setError(`Please use at least ${MIN_LENGTH} characters.`);
    if (password !== confirm) return setError("The two passwords don't match.");
    setLoading(true);
    const { error: updErr } = await createClient().auth.updateUser({ password });
    if (updErr) {
      setLoading(false);
      setError(updErr.message);
      return;
    }
    window.location.assign(BRAND.default_redirect);
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-6">
      <div className="w-full max-w-sm">
        <div className="mb-10">
          <Logo size={32} name={BRAND.name} />
        </div>
        <div className="mb-8">
          <h1 className="text-heading-lg text-ink">Set your password</h1>
          <p className="mt-1.5 text-body-sm text-ink-muted">
            {email ? (
              <>For <strong className="text-ink">{email}</strong>. You&apos;ll sign in with this email address and password.</>
            ) : (
              "Choose a password for your account."
            )}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-5">
          <div>
            <label htmlFor="new-password" className="mb-2 block text-body-sm font-semibold text-ink">New password</label>
            <input
              id="new-password"
              type="password"
              required
              minLength={MIN_LENGTH}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink focus:border-brand focus:outline-none"
              autoComplete="new-password"
            />
            <p className="mt-1.5 text-body-sm text-ink-muted">At least {MIN_LENGTH} characters.</p>
          </div>
          <div>
            <label htmlFor="confirm-password" className="mb-2 block text-body-sm font-semibold text-ink">Repeat password</label>
            <input
              id="confirm-password"
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="h-11 w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink focus:border-brand focus:outline-none"
              autoComplete="new-password"
            />
          </div>
          {error && (
            <div role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-body-sm text-critical">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={loading || !password || !confirm}
            className="flex h-11 w-full items-center justify-center rounded-md bg-brand font-semibold text-on-brand transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? "Saving…" : "Save password"}
          </button>
        </form>
      </div>
    </main>
  );
}
