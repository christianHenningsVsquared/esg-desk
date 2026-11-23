"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Menüpunkt der Seitenleiste (DESIGN.md › App shell): der aktive Reiter in der
 * Akzentfarbe hinterlegt und fett, rechts optional ein „+N“-Chip in caution
 * (offene Punkte für genau diesen Nutzer, z. B. bei „My tasks“ und „Review“).
 */
export function NavLink({
  href, label, count = 0, countTitle, exact = false,
}: { href: string; label: string; count?: number; countTitle?: string; exact?: boolean }) {
  const pathname = usePathname();
  // exact: ein anderer Menüpunkt liegt darunter (/demo vs. /demo/logins).
  const active = pathname === href || (!exact && pathname.startsWith(`${href}/`));
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`mb-px ml-2 flex h-9 items-center gap-2 rounded-md px-3 text-body-sm ${
        active ? "bg-brand-soft font-semibold text-brand" : "text-ink-muted hover:bg-surface-sunken hover:text-ink"
      }`}
    >
      <span className="truncate">{label}</span>
      {count > 0 && (
        <span
          title={countTitle}
          className="ml-auto whitespace-nowrap rounded-full bg-caution-soft px-1.5 font-mono text-[11px] font-semibold leading-4 text-caution"
        >
          +{count}
        </span>
      )}
    </Link>
  );
}
