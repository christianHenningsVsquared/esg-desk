import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { Logo } from "@components/esg";
import { BRAND } from "@lib/branding/brand";
import { DEMO_COOKIE, DEMO_PERSONAS, demoTokenValid, isDemo } from "@lib/demo-mode";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  password: "That password isn't right.",
  persona: "Please pick a role.",
  account: "The demo account couldn't be opened. Please try again later.",
};

/** Einstieg der öffentlichen Demo (lib/demo-mode.ts): Passwort, dann Rolle wählen. */
export default async function DemoAccessPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!isDemo()) notFound();
  const sp = await searchParams;
  const unlocked = demoTokenValid((await cookies()).get(DEMO_COOKIE)?.value);
  const error = sp.error ? (ERRORS[sp.error] ?? null) : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-6">
      <div className="w-full max-w-md">
        <div className="mb-10">
          <Logo size={32} name={BRAND.name} />
        </div>
        <div className="mb-8">
          <h1 className="text-heading-lg text-ink">Try {BRAND.name}</h1>
          <p className="mt-1.5 text-body-sm text-ink-muted">
            A demo with sample data. Click around freely — nothing here is real, and nothing you do reaches a live system.
          </p>
        </div>

        <form action="/api/demo/enter" method="post" className="space-y-5">
          {!unlocked && (
            <div>
              <label htmlFor="demo-password" className="mb-2 block text-body-sm font-semibold text-ink">Demo password</label>
              <input
                id="demo-password"
                name="password"
                type="password"
                required
                autoComplete="current-password"
                className="h-11 w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink focus:border-brand focus:outline-none"
              />
            </div>
          )}

          <fieldset>
            <legend className="mb-2 block text-body-sm font-semibold text-ink">{unlocked ? "Continue as" : "Look at it as"}</legend>
            <div className="space-y-2">
              {DEMO_PERSONAS.map((p, i) => (
                <label
                  key={p.key}
                  className="flex cursor-pointer gap-3 rounded-md border border-line bg-surface-raised px-3 py-3 has-[:checked]:border-brand"
                >
                  <input type="radio" name="persona" value={p.key} defaultChecked={i === 0} className="mt-1 accent-brand" />
                  <span>
                    <span className="block text-body-sm font-semibold text-ink">{p.title}</span>
                    <span className="block text-body-sm text-ink-muted">{p.text}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {error && (
            <div role="alert" className="rounded-md bg-critical-soft px-3 py-2 text-body-sm text-critical">
              {error}
            </div>
          )}
          <button
            type="submit"
            className="flex h-11 w-full items-center justify-center rounded-md bg-brand font-semibold text-on-brand transition-colors hover:bg-brand-strong"
          >
            Open the demo
          </button>
        </form>
      </div>
    </main>
  );
}
