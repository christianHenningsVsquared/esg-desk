import type { ReactNode } from "react";

export type NoticeTone = "info" | "warn" | "error" | "success";

const TONES: Record<NoticeTone, string> = {
  info: "border-blue-200 bg-blue-50 text-blue-900",
  warn: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-red-200 bg-red-50 text-red-800",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
};

/**
 * `role="alert"` bei error/warn, damit Fehler sofort angekündigt werden
 * (WCAG 4.1.3, wie im Standard-Login); info/success sind `aria-live="polite"`.
 */
export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: NoticeTone;
  title?: string;
  children: ReactNode;
}) {
  const urgent = tone === "error" || tone === "warn";
  return (
    <div
      role={urgent ? "alert" : undefined}
      aria-live={urgent ? undefined : "polite"}
      className={`rounded-xl border px-4 py-3 text-sm ${TONES[tone]}`}
    >
      {title && <p className="font-semibold">{title}</p>}
      <div className={`leading-relaxed ${title ? "mt-1" : ""}`}>{children}</div>
    </div>
  );
}
