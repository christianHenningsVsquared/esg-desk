import { cn } from "./cn";

export interface SfdrBadgeProps {
  article: 6 | 8 | 9;
  className?: string;
}

const fill: Record<6 | 8 | 9, string> = {
  6: "bg-surface-sunken text-ink",
  8: "bg-brand-soft text-brand",
  9: "bg-brand text-on-brand",
};

/** States a regulatory classification, not a quality score. Place next to the fund name. */
export function SfdrBadge({ article, className }: SfdrBadgeProps) {
  return (
    <span title={`SFDR Article ${article}`} className={cn("inline-flex items-stretch overflow-hidden whitespace-nowrap rounded-sm border border-line-strong text-[12px] leading-5", className)}>
      <span className="px-1.5 font-semibold tracking-[0.06em] text-ink-muted">SFDR</span>
      <strong className={cn("px-2 font-mono font-medium", fill[article])}>Art. {article}</strong>
    </span>
  );
}
