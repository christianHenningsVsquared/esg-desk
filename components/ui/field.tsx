import type { ComponentProps, ReactNode } from "react";

const CONTROL =
  "rounded-lg border border-neutral-200 bg-white text-neutral-900 placeholder-neutral-400 focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/10 disabled:bg-neutral-50 disabled:text-neutral-500 aria-[invalid=true]:border-red-400 aria-[invalid=true]:bg-red-50/40";

// Zwei Größen, beide ohne feste Höhe: eine `h-7` zusammen mit `py-0` schneidet
// Unterlängen ab („Größenklasse" verlor den Bogen des ß), und bei einem
// <select> kommt die Höhe des Auswahlpfeils dazu. Padding statt Höhe lässt das
// Control auf seinen Inhalt wachsen.
const SIZES = {
  md: "w-full px-3 py-2 text-sm",
  sm: "px-2 py-1 text-sm",
} as const;

type ControlSize = keyof typeof SIZES;

/**
 * Label + Control + optionaler Hinweis. `htmlFor`/`id` sind Pflicht, nicht
 * optional — programmatische Label-Zuordnung ist WCAG 1.3.1/4.1.2, und der
 * Standard-Login hält sich daran (STANDARD-DES-001).
 */
export function Field({
  id,
  label,
  hint,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-neutral-700">
        {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs leading-relaxed text-neutral-500">{hint}</p>}
    </div>
  );
}

export function Input({
  className = "", compact, ...props
}: ComponentProps<"input"> & { compact?: boolean }) {
  return <input className={`${CONTROL} ${SIZES[compact ? "sm" : "md"]} ${className}`} {...props} />;
}

export function Textarea({
  className = "", compact, ...props
}: ComponentProps<"textarea"> & { compact?: boolean }) {
  return <textarea className={`${CONTROL} ${SIZES[compact ? "sm" : "md"]} ${className}`} {...props} />;
}

export function Select({
  className = "", compact, ...props
}: ComponentProps<"select"> & { compact?: boolean }) {
  return <select className={`${CONTROL} ${SIZES[compact ? "sm" : "md"]} ${className}`} {...props} />;
}

export type { ControlSize };
