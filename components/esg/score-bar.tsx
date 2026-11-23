import { cn } from "./cn";
import { PillarTag, type Pillar } from "./pillar-tag";

export interface ScoreBarProps {
  label: string;
  value: number;
  max?: number;
  /** Draws an ink tick; say in surrounding copy where the target comes from. */
  target?: number;
  pillar?: Pillar;
  className?: string;
}

const fill: Record<Pillar | "none", string> = { E: "bg-pillar-e", S: "bg-pillar-s", G: "bg-pillar-g", none: "bg-brand" };

/** Always shows the number — the bar supports it, it doesn't replace it. */
export function ScoreBar({ label, value, max = 100, target, pillar, className }: ScoreBarProps) {
  const v = Math.max(0, Math.min(max, value));
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5", className)}>
      <div className="flex min-w-0 items-center gap-2 text-body-sm text-ink">
        {pillar && <PillarTag pillar={pillar} short />}
        {label}
      </div>
      <div className="font-mono text-[13px] tabular-nums text-ink">
        {v}
        <small className="text-[12px] text-ink-muted"> / {max}</small>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={v}
        className="relative col-span-2 h-2 overflow-hidden rounded-sm bg-surface-sunken"
      >
        <div className={cn("absolute inset-y-0 left-0 rounded-sm", fill[pillar ?? "none"])} style={{ width: `${(v / max) * 100}%` }} />
        {typeof target === "number" && (
          <div title={`Target ${target}`} className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `calc(${(target / max) * 100}% - 1px)` }} />
        )}
      </div>
    </div>
  );
}
