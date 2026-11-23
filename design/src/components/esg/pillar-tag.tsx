import { cn } from "./cn";

export type Pillar = "E" | "S" | "G";
export const PILLAR_LABEL: Record<Pillar, string> = { E: "Environmental", S: "Social", G: "Governance" };

const styles: Record<Pillar, { wrap: string; box: string }> = {
  E: { wrap: "bg-pillar-e-soft text-pillar-e", box: "bg-pillar-e text-on-pillar" },
  S: { wrap: "bg-pillar-s-soft text-pillar-s-ink", box: "bg-pillar-s text-on-pillar-s" },
  G: { wrap: "bg-pillar-g-soft text-pillar-g", box: "bg-pillar-g text-on-pillar" },
};

export interface PillarTagProps {
  pillar: Pillar;
  /** Letter box only — for dense tables and next to ScoreBar. */
  short?: boolean;
  label?: string;
  className?: string;
}

/** Pillar colours mean E, S, G and nothing else — never use them for status. */
export function PillarTag({ pillar, short, label, className }: PillarTagProps) {
  const s = styles[pillar];
  return (
    <span
      title={PILLAR_LABEL[pillar]}
      className={cn("inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-sm text-[12px] font-semibold leading-4", !short && "pr-2", s.wrap, className)}
    >
      <b className={cn("inline-grid size-[22px] place-items-center rounded-sm font-semibold", s.box)}>{pillar}</b>
      {!short && (label ?? PILLAR_LABEL[pillar])}
    </span>
  );
}
