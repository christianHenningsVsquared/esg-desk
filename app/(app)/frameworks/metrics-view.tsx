import Link from "next/link";

import { deleteMetricAction, setMetricActiveAction } from "../metrics/actions";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Card, EmptyState } from "@components/ui/card";
import { Button } from "@components/ui/button";
import { Input, Select } from "@components/ui/field";
import type { MetricUsage } from "@lib/db/metrics";
import { isTemplateMetric } from "@lib/metric-options";
import { ESG_CATEGORIES, type AggregationMethod, type EsgCategory, type FrameworkRow, type MetricRow, type ValueType } from "@lib/db/types";

export const CATEGORY_LABELS_EN: Record<EsgCategory, string> = {
  environment: "Environment",
  social: "Social",
  governance: "Governance",
  general: "General",
};

const CATEGORY_TONES: Record<EsgCategory, BadgeTone> = {
  environment: "green",
  social: "blue",
  governance: "amber",
  general: "neutral",
};

export const VALUE_TYPE_LABELS_EN: Record<ValueType, string> = {
  number: "Number",
  text: "Text",
  boolean: "Yes/No",
  date: "Date",
  choice: "Choice",
  file: "File",
};

const AGGREGATION_LABELS_EN: Record<AggregationMethod, string> = {
  sum: "sum",
  avg: "average",
  weighted_avg: "weighted by ownership",
  max: "maximum",
  min: "minimum",
  latest: "latest value",
  none: "none",
};

/**
 * Ansicht „Metrics" auf der Seite Frameworks & metrics —
 * die frühere Metrik-Bibliothek als Nachschlagewerk: Suche, Filter nach
 * Rahmenwerk, je Metrik die Fragen, die sie bedient. Neue KPIs entstehen im
 * Rahmenwerk („Add KPI"), nicht hier.
 */
export function MetricsView({
  metrics, usage, frameworks, canWrite, q, fw, showInactive,
}: {
  metrics: MetricRow[];
  usage: MetricUsage;
  frameworks: FrameworkRow[];
  canWrite: boolean;
  q: string;
  fw: string;
  showInactive: boolean;
}) {
  const needle = q.trim().toLowerCase();
  const filtered = metrics.filter((m) => {
    const uses = usage[m.id] ?? [];
    if (fw && !uses.some((u) => u.frameworkId === fw)) return false;
    if (!needle) return true;
    return (
      m.name.toLowerCase().includes(needle) ||
      m.key.toLowerCase().includes(needle) ||
      uses.some((u) => u.code.toLowerCase().includes(needle))
    );
  });
  const unmapped = filtered.filter((m) => (usage[m.id] ?? []).length === 0).length;
  const searching = Boolean(needle || fw);

  return (
    <div className="space-y-4">
      {/* Suche und Filter (GET, ohne Client-JS). */}
      <form action="/frameworks" className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white px-5 py-4">
        <input type="hidden" name="view" value="metrics" />
        <div className="min-w-64 flex-1">
          <label htmlFor="q" className="mb-1 block text-xs font-medium text-neutral-700">Search</label>
          <Input id="q" name="q" defaultValue={q} placeholder="Name, key or question code (e.g. 2.2.1, PAI 1)" />
        </div>
        <div className="w-72">
          <label htmlFor="fw" className="mb-1 block text-xs font-medium text-neutral-700">Framework</label>
          <Select id="fw" name="fw" defaultValue={fw}>
            <option value="">All frameworks</option>
            {frameworks.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </Select>
        </div>
        <label className="flex items-center gap-2 pb-2 text-xs text-neutral-600">
          <input type="checkbox" name="inactive" value="1" defaultChecked={showInactive} className="h-4 w-4 rounded border-neutral-300" />
          Show inactive
        </label>
        <Button type="submit" variant="secondary">Apply</Button>
        {searching && (
          <Link href="/frameworks?view=metrics" className="pb-2 text-xs text-neutral-500 hover:underline">Reset</Link>
        )}
      </form>

      <p className="text-xs text-neutral-500">
        {filtered.length} of {metrics.length} metrics
        {unmapped > 0 && <span className="text-amber-700"> · {unmapped} not used in any framework (collected but never reported)</span>}
        . New KPIs are added inside a framework (“Add KPI”).
      </p>

      {filtered.length === 0 ? (
        <Card>
          <EmptyState title="No metrics match" />
        </Card>
      ) : (
        ESG_CATEGORIES.filter((c) => filtered.some((m) => m.category === c)).map((c) => {
          const rows = filtered.filter((m) => m.category === c);
          return (
            <details key={c} open={searching} className="group overflow-hidden rounded-xl border border-neutral-200 bg-white">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 hover:bg-neutral-50">
                <span aria-hidden className="shrink-0 text-neutral-400 transition-transform group-open:rotate-90">▸</span>
                <span className="flex-1 text-sm font-semibold text-neutral-900">{CATEGORY_LABELS_EN[c]}</span>
                <Badge tone={CATEGORY_TONES[c]}>{rows.length}</Badge>
              </summary>
              <ul className="divide-y divide-neutral-100 border-t border-neutral-200">
                {rows.map((m) => (
                  <MetricItem key={m.id} metric={m} uses={usage[m.id] ?? []} canWrite={canWrite} />
                ))}
              </ul>
            </details>
          );
        })
      )}
    </div>
  );
}

function MetricItem({ metric: m, uses, canWrite }: { metric: MetricRow; uses: MetricUsage[string]; canWrite: boolean }) {
  return (
    <li className="flex flex-wrap items-start gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-sm font-medium text-neutral-900">{m.name}</span>
          {m.owner_org_unit_id && <Badge tone="blue">fund KPI</Badge>}
          {!m.is_active && <Badge tone="muted">inactive</Badge>}
        </div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {uses.length === 0 ? (
            <span className="text-xs text-amber-700">not used in any framework</span>
          ) : (
            uses.map((u, i) => (
              <Link
                key={`${u.frameworkId}-${u.code}-${i}`}
                href={`/frameworks/${u.frameworkId}`}
                className="rounded-md border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-100"
                title={u.frameworkName}
              >
                <span className="font-mono">{u.code}</span>
                <span className="ml-1 text-neutral-400">{u.frameworkShort}</span>
              </Link>
            ))
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 pt-0.5 text-xs text-neutral-500">
        <span>{VALUE_TYPE_LABELS_EN[m.value_type]}</span>
        {m.unit && <span className="font-mono text-neutral-700">{m.unit}</span>}
        <span title="How the value rolls up across the portfolio">Σ {AGGREGATION_LABELS_EN[m.aggregation]}</span>
        {isTemplateMetric(m) && <span className="text-neutral-400" title="Part of the built-in Invest Europe template">built-in</span>}
        {canWrite && !isTemplateMetric(m) && (
          <form action={setMetricActiveAction}>
            <input type="hidden" name="id" value={m.id} />
            <input type="hidden" name="active" value={m.is_active ? "false" : "true"} />
            <button type="submit" className="underline-offset-2 hover:text-neutral-900 hover:underline">
              {m.is_active ? "deactivate" : "reactivate"}
            </button>
          </form>
        )}
        {canWrite && m.is_custom && uses.length === 0 && (
          <form action={deleteMetricAction}>
            <input type="hidden" name="id" value={m.id} />
            <button type="submit" className="text-red-600 underline-offset-2 hover:underline">delete</button>
          </form>
        )}
      </div>
    </li>
  );
}
