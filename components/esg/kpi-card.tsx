import { cn } from "./cn";
import { Sparkline } from "./sparkline";

export interface KpiCardProps {
  label: string;
  /** Pre-formatted number, e.g. "1,284.6". */
  value: string;
  /** Real unit: "tCO2e", "%", "tCO2e / €M". */
  unit?: string;
  /** Change vs previous period in percent. */
  delta?: number;
  /** Which direction is good: emissions "down", board diversity "up". Colours the delta. */
  better?: "up" | "down";
  /** Comparison basis, e.g. "vs FY2024". */
  note?: string;
  trend?: number[];
  className?: string;
}

/** One headline metric. Use 3–4 in a row at the top of a dashboard, never more. */
export function KpiCard({ label, value, unit, delta, better = "down", note, trend, className }: KpiCardProps) {
  const hasDelta = typeof delta === "number";
  const good = hasDelta && (better === "up" ? delta! >= 0 : delta! <= 0);
  const sign = !hasDelta ? "" : delta! > 0 ? "+" : delta! < 0 ? "−" : "±";
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface-raised p-6", className)}>
      <div className="text-label uppercase text-ink-muted">{label}</div>
      <div className="flex items-baseline gap-1.5">
        <span className="font-mono text-kpi tabular-nums text-ink">{value}</span>
        {unit && <span className="text-body-sm text-ink-muted">{unit}</span>}
      </div>
      <div className="flex items-center justify-between gap-3 text-body-sm text-ink-muted">
        <span>
          {hasDelta && (
            <span className={cn("font-mono font-medium tabular-nums", good ? "text-positive" : "text-critical")}>
              {sign}
              {Math.abs(delta!).toFixed(1)}%
            </span>
          )}
          {hasDelta && note ? " " : null}
          {note}
        </span>
        {trend && <Sparkline values={trend} className="shrink-0" />}
      </div>
    </div>
  );
}
