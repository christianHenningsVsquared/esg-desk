import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-neutral-200 bg-white ${className}`}>{children}</div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-neutral-200 px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-neutral-500">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/**
 * Karte mit Kopf zum Auf- und Zuklappen (2026-11-04: lange Organisation-Seite).
 * Natives <details>, damit es ohne JavaScript klappt; Pfeil rechts oben wie die übrigen
 * Klappabschnitte (▸, geöffnet gedreht). Benannte Gruppe, damit verschachtelte <details>
 * im Inhalt nicht mitreagieren. Mit `sectionKey` merkt sich <SectionMemory> den Stand je
 * Browser; `forceOpen` (z. B. offenes Bearbeiten-Feld) gewinnt immer.
 */
export function CollapsibleCard({
  id,
  title,
  subtitle,
  action,
  sectionKey,
  forceOpen = false,
  children,
}: {
  id?: string;
  title: string;
  subtitle?: ReactNode;
  /** Bedienelement rechts im Kopf (z. B. Filter). Liegt neben <summary>, damit ein Klick darauf nicht klappt; nur bei offener Karte sichtbar. */
  action?: ReactNode;
  sectionKey?: string;
  forceOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      open
      id={id}
      data-section-key={sectionKey}
      data-force-open={forceOpen ? "1" : undefined}
      className="group/card relative scroll-mt-4 rounded-xl border border-neutral-200 bg-white"
    >
      <summary className="flex cursor-pointer list-none items-start justify-between gap-4 rounded-xl px-5 py-4 group-open/card:rounded-b-none group-open/card:border-b group-open/card:border-neutral-200 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-neutral-500">{subtitle}</p>}
        </div>
        {action && <span aria-hidden className="ml-auto w-64 shrink-0" />}
        <span
          aria-hidden
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-neutral-400 transition-transform hover:bg-neutral-100 hover:text-neutral-700 group-open/card:rotate-90"
        >
          ▸
        </span>
      </summary>
      {/* Mittig auf Höhe des Klapppfeils (top-4, h-6), egal wie hoch das Bedienelement ist. */}
      {action && <div className="absolute right-14 top-4 hidden h-6 w-64 items-center group-open/card:flex">{action}</div>}
      {children}
    </details>
  );
}

export function CardBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`px-5 py-4 ${className}`}>{children}</div>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-5 py-10 text-center">
      <p className="text-sm font-medium text-neutral-700">{title}</p>
      {children && (
        <div className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-neutral-500">
          {children}
        </div>
      )}
    </div>
  );
}
