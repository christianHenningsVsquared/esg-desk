import { cn } from "./cn";

const LEAF = [
  "M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z",
  "M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12",
];

export interface LogoProps {
  /** "lockup" = mark + wordmark (header, report cover). "mark" = tile only (<120px wide, nav rail, avatar). */
  variant?: "lockup" | "mark";
  /** Tile size in px. Wordmark scales to 0.62 × size. Minimum 16 (mark) / 24 (lockup). */
  size?: number;
  /** Product name. Working title until the final name is decided. */
  name?: string;
  className?: string;
}

/** Renders from tokens: tile = brand, leaf = on-brand, so it follows light/dark automatically. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" className={cn("block shrink-0", className)}>
      <rect width="64" height="64" rx="14" className="fill-brand" />
      <g
        transform="translate(14.5 14.5) scale(1.4583)"
        className="fill-none stroke-on-brand"
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {LEAF.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

export function Logo({ variant = "lockup", size = 32, name = "ESG Desk", className }: LogoProps) {
  return (
    <span
      role="img"
      aria-label={name}
      className={cn("inline-flex items-center gap-[0.45em] whitespace-nowrap font-sans font-semibold leading-none tracking-[-0.01em] text-ink", className)}
      style={{ fontSize: Math.round(size * 0.62) }}
    >
      <LogoMark size={size} />
      {variant === "lockup" && <span aria-hidden="true">{name}</span>}
    </span>
  );
}
