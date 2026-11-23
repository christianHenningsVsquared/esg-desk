import Link from "next/link";

import { Logo } from "@components/esg";
import { BRAND } from "@lib/branding/brand";
import { LEGAL_REVIEWED, LEGAL_UPDATED, OPERATOR, type LegalBlock } from "@lib/legal";

/** Impressum und Datenschutz — öffentlich, ohne Anmeldung (middleware.ts), im ESG-Desk-Design. */
export function LegalPage({ title, blocks, showUpdated }: { title: string; blocks: LegalBlock[]; showUpdated?: boolean }) {
  return (
    <main className="min-h-screen bg-surface px-4 py-12 sm:px-8">
      <div className="mx-auto max-w-2xl">
        <Link href="/" aria-label={BRAND.name}>
          <Logo size={28} name={BRAND.name} />
        </Link>
        <h1 className="mt-10 text-heading-lg text-ink">{title}</h1>
        {showUpdated && <p className="mt-1 text-body-sm text-ink-muted">Last updated: {LEGAL_UPDATED}</p>}
        {!LEGAL_REVIEWED && showUpdated && (
          <p className="mt-4 rounded-md bg-caution-soft px-3 py-2 text-body-sm text-caution">
            This notice is being finalised. For questions, write to {OPERATOR.email}.
          </p>
        )}
        <div className="mt-8 space-y-6">
          {blocks.map((b, i) => (
            <section key={i}>
              {b.h && <h2 className="text-heading-sm text-ink">{b.h}</h2>}
              {b.p && <p className="mt-1 whitespace-pre-line text-body text-ink-muted">{b.p}</p>}
              {b.list && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-body text-ink-muted">
                  {b.list.map((li) => <li key={li}>{li}</li>)}
                </ul>
              )}
            </section>
          ))}
        </div>
        <p className="mt-12 flex gap-4 text-body-sm">
          <Link href="/legal/imprint" className="text-link underline-offset-2 hover:underline">Imprint</Link>
          <Link href="/legal/privacy" className="text-link underline-offset-2 hover:underline">Privacy</Link>
          <Link href="/auth/login" className="text-link underline-offset-2 hover:underline">Sign in</Link>
        </p>
      </div>
    </main>
  );
}

/** Kleine Fußzeile mit Impressum und Datenschutz (Login, App). */
export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <span className={`flex gap-3 text-body-sm ${className}`}>
      <Link href="/legal/imprint" className="text-ink-muted underline-offset-2 hover:text-ink hover:underline">Imprint</Link>
      <Link href="/legal/privacy" className="text-ink-muted underline-offset-2 hover:text-ink hover:underline">Privacy</Link>
    </span>
  );
}
