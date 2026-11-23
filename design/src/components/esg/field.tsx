"use client";
import * as React from "react";
import { cn } from "./cn";

export interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  /** Source or method, e.g. "GHG Protocol, location-based". */
  hint?: string;
  /** Replaces the hint; says how to fix the value. */
  error?: string;
  /** Reporting unit suffix — keep units out of the label. */
  unit?: string;
}

export const Field = React.forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, unit, id, className, ...rest },
  ref,
) {
  const auto = React.useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={inputId} className="text-[13px] font-semibold leading-5 text-ink">
        {label}
      </label>
      <div
        className={cn(
          "flex h-9 items-center rounded-md border bg-surface-raised focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-focus",
          error ? "border-critical" : "border-line-strong",
        )}
      >
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? hintId : undefined}
          className="h-full min-w-0 flex-1 bg-transparent px-3 text-body text-ink outline-none"
          {...rest}
        />
        {unit && <span className="border-l border-line px-3 text-body-sm leading-[34px] text-ink-muted">{unit}</span>}
      </div>
      {(error || hint) && (
        <div id={hintId} className={cn("text-body-sm", error ? "text-critical" : "text-ink-muted")}>
          {error ?? hint}
        </div>
      )}
    </div>
  );
});
