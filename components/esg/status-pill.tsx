import * as React from "react";
import { Check, Circle, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { cn } from "./cn";

export type StatusTone = "positive" | "caution" | "critical" | "neutral";

const tones: Record<StatusTone, { cls: string; Icon: LucideIcon }> = {
  positive: { cls: "bg-positive-soft text-positive", Icon: Check },
  caution: { cls: "bg-caution-soft text-caution", Icon: TriangleAlert },
  critical: { cls: "bg-critical-soft text-critical", Icon: X },
  neutral: { cls: "bg-surface-sunken text-ink-muted", Icon: Circle },
};

export interface StatusPillProps {
  /** positive: complete/compliant · caution: estimate/needs review · critical: breach/missing · neutral: open */
  tone?: StatusTone;
  /** One or two words, sentence case. Required: colour is never the only signal. */
  children: React.ReactNode;
  className?: string;
}

export function StatusPill({ tone = "neutral", children, className }: StatusPillProps) {
  const { cls, Icon } = tones[tone];
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full pl-2 pr-2.5 text-[12px] font-semibold leading-4", cls, className)}>
      <Icon className={tone === "neutral" ? "size-2.5" : "size-3.5"} strokeWidth={2.5} aria-hidden />
      {children}
    </span>
  );
}
