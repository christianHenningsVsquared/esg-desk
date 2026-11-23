export interface SparklineProps {
  /** 4–12 values, oldest first. */
  values: number[];
  width?: number;
  height?: number;
  className?: string;
}

export function Sparkline({ values, width = 96, height = 28, className }: SparklineProps) {
  if (values.length < 2) return null;
  const pad = 3;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const pts = values.map((v, i) => [pad + (i * (width - 2 * pad)) / (values.length - 1), pad + (1 - (v - min) / span) * (height - 2 * pad)]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true" className={className}>
      <polygon points={`${pad},${height} ${line} ${width - pad},${height}`} className="fill-brand-soft" />
      <polyline points={line} className="fill-none stroke-brand" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.5} className="fill-brand" />
    </svg>
  );
}
