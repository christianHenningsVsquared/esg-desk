import * as React from "react";
import { cn } from "./cn";
import { PillarTag, type Pillar } from "./pillar-tag";
import { StatusPill, type StatusTone } from "./status-pill";

export type QuestionStatus = "complete" | "estimate" | "missing" | "open";
const STATUS: Record<QuestionStatus, [StatusTone, string]> = {
  complete: ["positive", "Complete"],
  estimate: ["caution", "Estimate"],
  missing: ["critical", "Missing"],
  open: ["neutral", "Open"],
};

export interface QuestionRowProps {
  /** Regulator's numbering: "PAI 1", "PAI 13". */
  code: string;
  question: string;
  pillar?: Pillar;
  /** Data source and date: "Company questionnaire · 14 Sep 2026". */
  source?: React.ReactNode;
  status?: QuestionStatus;
  statusLabel?: string;
  className?: string;
}

/** One line item of a questionnaire or PAI statement. Stack inside <QuestionList>. */
export function QuestionRow({ code, question, pillar, source, status = "open", statusLabel, className }: QuestionRowProps) {
  const [tone, word] = STATUS[status];
  return (
    <div className={cn("grid grid-cols-1 items-start gap-x-4 gap-y-2 border-t border-line bg-surface-raised p-4 first:border-t-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]", className)}>
      <div className="min-w-14 whitespace-nowrap font-mono text-[12px] leading-[22px] text-ink-muted">{code}</div>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-body text-ink">{question}</div>
        <div className="flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">
          {pillar && <PillarTag pillar={pillar} short />}
          {source}
        </div>
      </div>
      <StatusPill tone={tone}>{statusLabel ?? word}</StatusPill>
    </div>
  );
}

export function QuestionList({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-lg border border-line", className)}>{children}</div>;
}
