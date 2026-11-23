import Link from "next/link";
import { NavLink } from "./nav-link";
import type { ReactNode } from "react";

import { Avatar } from "@components/ui/avatar";
import { Badge } from "@components/ui/badge";
import { Logo } from "@components/esg";
import { LegalLinks } from "@components/legal-page";
import { accessLabel, hasMinRole, ROLE_LABELS, type Access } from "@lib/auth/session";
import { BRAND_CONFIG as BRAND } from "@lib/branding/brand-config";
import { NAV } from "@lib/nav";
import { signOutAction } from "@/app/(app)/logout/actions";
import { switchAccessAction } from "@/app/(app)/account/actions";
import type { AppRole } from "@lib/db/types";

/**
 * Shell hinter dem Login. Zeigt nur Einträge, hinter denen eine Route steht,
 * und davon nur die, für die die Rolle reicht — ein sichtbarer Menüpunkt, der
 * beim Klick „keine Berechtigung" sagt, ist eine Sackgasse.
 */
export function AppShell({
  children,
  email,
  name = null,
  role,
  companyAdmin = false,
  operator = false,
  localDemo = false,
  counts = {},
  accesses = [],
  demo = false,
}: {
  /** Öffentliche Demo (lib/demo-mode.ts): Hinweis und Rollenwechsel über /demo-access. */
  demo?: boolean;
  /** Eigene Zugänge (Kontowechsel 2026-11-03) — ab zwei erscheint das Menü zum Wechseln. */
  accesses?: Access[];
  /** Zähler hinter Menüpunkten (href → Anzahl), z. B. zurückgewiesene Antworten bei „Review". */
  counts?: Record<string, number>;
  children: ReactNode;
  email: string;
  /** users.full_name — ohne Namen steht die E-Mail da. */
  name?: string | null;
  /** Portfoliokontakt mit Firmenrolle „admin" — sieht Team und Zuweisung. */
  companyAdmin?: boolean;
  role: AppRole | null;
  /** Betreiber: nur Verwaltung (Manager, Perioden, Audit), keine ESG-Daten. */
  operator?: boolean;
  localDemo?: boolean;
}) {
  // Menü und Fußzeile englisch für alle — die VC-Seite ist seit 2026-10-09 ebenfalls englisch (TODO 42).
  const en = true;
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter(
      (i) =>
        (!i.minRole || hasMinRole(role, i.minRole) || (role !== null && (i.alsoFor as string[] | undefined)?.includes(role))) &&
        (!i.internal || role !== "external_contributor") &&
        (!i.externalOnly || role === "external_contributor") &&
        (!i.companyAdminOnly || companyAdmin) &&
        (!i.hideForCompanyEditors || role !== "external_contributor" || companyAdmin) &&
        (!i.hideForOperator || !operator) &&
        (!i.operatorOnly || operator) &&
        (!i.localOnly || localDemo),
    ),
  })).filter((g) => g.items.length > 0);
  const allHrefs = groups.flatMap((g) => g.items.map((i) => i.href));

  return (
    <div className="min-h-screen bg-surface lg:flex">
      <aside className="shrink-0 border-b border-line bg-surface lg:flex lg:h-screen lg:w-60 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
        {/* Luft zum Browserrand oben und zur Navigation darunter. */}
        <div className="flex items-center px-5 pb-6 pt-6">
          <Link href="/" aria-label={BRAND.name}>
            <Logo size={28} name={BRAND.name} />
          </Link>
        </div>

        <nav className="px-3 pb-3 lg:flex-1">
          {groups.map((group) => (
            // Gruppen deutlich getrennt: Linie und Abstand davor,
            // Überschrift in Textfarbe, Einträge darunter eingerückt.
            <div key={group.label} className="mt-4 border-t border-line pt-4 first:mt-1 first:border-t-0 first:pt-0">
              <p className="flex items-center gap-2 px-3 pb-2 text-label uppercase text-ink">
                <span aria-hidden className="h-3 w-0.5 rounded-full bg-brand" />
                {en ? (group.labelEn ?? group.label) : group.label}
              </p>
              {group.items.map((item) => (
                <NavLink
                  key={item.href}
                  href={item.href}
                  exact={allHrefs.some((h) => h !== item.href && h.startsWith(`${item.href}/`))}
                  label={en ? (item.labelEn ?? item.label) : item.label}
                  count={counts[item.href]}
                  countTitle={
                    item.href === "/review"
                      ? en ? "Answers returned by an investor" : "Von einem Investor zurückgewiesene Antworten"
                      : en ? "Open points for you" : "Offen für dich"
                  }
                />
              ))}
            </div>
          ))}
        </nav>

        <LegalLinks className="px-5 pb-2 text-[12px]" />

        {demo && (
          <div className="border-t border-line px-5 py-3 text-body-sm">
            <p className="font-semibold text-ink">Demo with sample data</p>
            <a href="/demo-access" className="text-link underline-offset-2 hover:underline">
              Try another role
            </a>
          </div>
        )}

        {accesses.length > 1 && (
          <details className="group border-t border-line px-3 py-2">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-label uppercase text-ink-muted hover:bg-surface-raised hover:text-ink">
              Switch account
              <span aria-hidden className="transition-transform group-open:rotate-180">▾</span>
            </summary>
            <ul className="mt-1 space-y-0.5">
              {accesses.map((a) => (
                <li key={a.role}>
                  <form action={switchAccessAction}>
                    <input type="hidden" name="role" value={a.role} />
                    <button
                      type="submit"
                      disabled={a.active}
                      aria-current={a.active ? "true" : undefined}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body-sm text-ink hover:bg-surface-raised disabled:cursor-default disabled:font-semibold disabled:hover:bg-transparent"
                    >
                      <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${a.active ? "bg-brand" : "bg-transparent"}`} />
                      <span className="truncate">{accessLabel(a)}</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        )}

        {/* Angemeldet als … — unten in der Leiste, wie in der Fund-Model-App:
            Initialen im Kreis, Name, darunter Rolle · Abmelden. */}
        <div className="flex items-center gap-2.5 border-t border-line px-4 py-3 lg:sticky lg:bottom-0 lg:bg-surface" title={email}>
          <Avatar name={name} email={email} />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-semibold text-neutral-900">{name || email}</span>
            <span className="flex items-center gap-1 text-[11px] text-neutral-500">
              {role ? (
                <span className="truncate">
                  {/* Firmenkontakte mit ihrer Firmenrolle — wie in Team & Access (2026-10-09). */}
                  {operator ? "Platform admin" : role === "external_contributor" ? (companyAdmin ? "Company admin" : "Editor") : ROLE_LABELS[role]}
                </span>
              ) : (
                <Badge tone="amber">{en ? "no role" : "keine Rolle"}</Badge>
              )}
              <span aria-hidden>·</span>
              <form action={signOutAction} className="inline">
                <button type="submit" className="underline-offset-2 hover:text-neutral-900 hover:underline">
                  {en ? "Sign out" : "Abmelden"}
                </button>
              </form>
            </span>
          </span>
        </div>
      </aside>

      {/* relative: unsichtbare Labels (sr-only, position: absolute) bleiben im
          scrollenden main. Ohne verlängerten sie das Dokument, und neben dem
          Scrollbalken von main erschien ein zweiter für die ganze Seite. */}
      <main className="relative min-w-0 flex-1 lg:h-screen lg:overflow-y-auto">{children}</main>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  spec,
  action,
  breadcrumbs,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Abschnittsnummer aus docs/SPEC.md — hält Code und Spezifikation verknüpft. */
  spec?: string;
  action?: ReactNode;
  breadcrumbs?: { href: string; label: string }[];
}) {
  return (
    <header className="border-b border-line bg-surface-raised px-6 py-5">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Pfad" className="mb-2 flex flex-wrap items-center gap-1 text-xs text-neutral-500">
          {breadcrumbs.map((b, i) => (
            <span key={b.href} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden>/</span>}
              <Link href={b.href} className="hover:text-neutral-900 hover:underline">
                {b.label}
              </Link>
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h1 className="text-heading-lg text-ink">{title}</h1>
          </div>
          {subtitle && (
            <p className="mt-1 max-w-2xl text-body-sm text-ink-muted">{subtitle}</p>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </header>
  );
}
