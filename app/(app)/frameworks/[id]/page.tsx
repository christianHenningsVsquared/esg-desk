import { notFound } from "next/navigation";

import { addCustomKpiAction, addExistingMetricAction, addMappingAction, createDatapointAction, removeMappingAction, setAlwaysAskAction, setPaiDefaultsAction } from "../actions";
import { alwaysAskCandidates } from "@lib/always-ask";
import { isIeVersion } from "@lib/templates/invest-europe";
import { paiIndicatorList } from "@lib/templates/sfdr-pai-additional";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select, Textarea } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import {
  countCoverage,
  getFramework,
  listDatapoints,
  listMappingsByDatapoint,
  type DatapointMapping,
} from "@lib/db/frameworks";
import { listMetrics } from "@lib/db/metrics";
import { getOrgUnit } from "@lib/db/org-units";
import { groupMetricOptions, isTemplateFramework, metricAllowedIn } from "@lib/metric-options";
import { ESG_CATEGORIES, VALUE_TYPES, type EsgCategory, type FrameworkDatapointRow, type MetricRow, type ValueType } from "@lib/db/types";

export const dynamic = "force-dynamic";

const VALUE_TYPE_LABELS: Record<ValueType, string> = {
  number: "Number",
  text: "Text",
  boolean: "Yes/No",
  date: "Date",
  choice: "Choice",
  file: "File",
};

/**
 * Datenpunkte eines Rahmenwerks plus das Mapping auf interne Metriken.
 *
 * Das ist die Seite, an der „Collect Once, Report Many“ konkret wird: hier
 * entscheidet sich, ob ein erhobener Wert in einem Bericht landet. Ein
 * Datenpunkt ohne Zuordnung bleibt im Bericht leer, eine Metrik ohne
 * Zuordnung wird umsonst erhoben.
 */
export default async function FrameworkDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { id } = await params;
  const { error: actionError, saved } = await searchParams;

  const framework = await getFramework(id);
  if (framework.error) {
    return (
      <>
        <PageHeader spec="2.7" title="Framework" />
        <div className="px-6 py-6">
          <DbErrorNotice error={framework.error} />
        </div>
      </>
    );
  }
  if (!framework.data) notFound();

  const [datapoints, mappings, metrics, coverage] = await Promise.all([
    listDatapoints(id),
    listMappingsByDatapoint(id),
    listMetrics(),
    countCoverage(id),
  ]);

  const { session } = await getSession();
  const canWrite = hasMinRole(session?.role ?? null, "admin") && !(session && isOperator(session));
  const fw = framework.data;
  const cov = coverage.data;
  const owner = fw.owner_org_unit_id ? await getOrgUnit(fw.owner_org_unit_id) : null;
  const ownerName = owner?.data?.name ?? null;
  // Die importierte Invest-Europe-Vorlage wird nicht von Hand erweitert.
  const isTemplate = isTemplateFramework(fw);
  // Tabelle 2/3: Vorauswahl je VC (Manager) — Indikator = Code ohne Unterpunkt.
  const paiTable = fw.key === "sfdr_pai_t2" ? "T2" : fw.key === "sfdr_pai_t3" ? "T3" : null;
  const paiDefaults: string[] = [];
  const paiIndicators = paiTable ? paiIndicatorList(fw.key as "sfdr_pai_t2" | "sfdr_pai_t3") : [];
  // „Always ask“ (TODO 33): nur auf der Firmenebene von Invest Europe, je VC.
  const alwaysAskPage = fw.key === "invest_europe_pc" && Boolean(session?.tenantId) && hasMinRole(session?.role ?? null, "admin");
  const alwaysAsk: string[] = [];
  if ((paiTable || alwaysAskPage) && session?.tenantId) {
    const mgr = await getOrgUnit(session.tenantId);
    paiDefaults.push(...(mgr.data?.pai_defaults ?? []));
    alwaysAsk.push(...(mgr.data?.always_ask ?? []));
  }
  // Kandidaten in der Fassung dieses Rahmenwerks (2025 oder 2026).
  const candidates = alwaysAskPage ? alwaysAskCandidates(isIeVersion(fw.version) ? fw.version : undefined) : [];
  const candidateGroups = new Map<string, typeof candidates>();
  for (const c of candidates) {
    const g = c.d.section.slice(0, 2).join(" › ");
    candidateGroups.set(g, [...(candidateGroups.get(g) ?? []), c]);
  }

  return (
    <>
      <PageHeader
        spec="2.7"
        title={fw.name}
        subtitle={`Version ${fw.version}${fw.effective_from ? ` · effective from ${fw.effective_from}` : ""}${fw.owner_org_unit_id ? ` · additional KPIs, only ${ownerName ?? "one fund"}` : " · shared by all funds"}`}
        breadcrumbs={[{ href: "/frameworks", label: "Frameworks & metrics" }]}
      />

      <div className="space-y-6 px-6 py-6">
        {actionError && (
          <Notice tone="error" title="Failed">
            {actionError}
          </Notice>
        )}
        {saved && <Notice tone="success">Saved.</Notice>}
        {paiTable && session?.tenantId && hasMinRole(session.role, "admin") && (
          <Card>
            <CardHeader
              title="Your default selection"
              subtitle="Indicators your campaigns ask by default when SFDR PAIs are switched on; you can still change them per campaign. A PAI statement needs at least one indicator from Table 2 and one from Table 3. Indicators Invest Europe asks of every company are always pre-selected — they cost no extra question."
            />
            <CardBody>
              <form action={setPaiDefaultsAction} className="space-y-2">
                <input type="hidden" name="framework_id" value={fw.id} />
                <input type="hidden" name="table" value={paiTable} />
                {paiIndicators.map((ind) => (
                  <label key={ind.id} className="flex items-start gap-2 text-sm text-neutral-700">
                    <input
                      type="checkbox"
                      name="indicator"
                      value={ind.id}
                      defaultChecked={ind.ie === "all" || paiDefaults.includes(ind.id)}
                      disabled={ind.ie === "all"}
                      className="mt-0.5 h-4 w-4 rounded border-neutral-300"
                    />
                    <span>
                      <span className="font-mono text-xs text-neutral-500">{ind.id}</span> {ind.name}
                      {ind.ie === "all" && <span className="ml-2 text-xs text-emerald-700">always pre-selected — asked by Invest Europe for every size class</span>}
                      {ind.ie === "from_intermediate" && (
                        <span className="ml-2 text-xs text-amber-700">asked by Invest Europe from Intermediate (15+ FTE) — an extra question for Minimum companies</span>
                      )}
                    </span>
                  </label>
                ))}
                <div className="flex justify-end pt-2">
                  <Button type="submit">Save selection</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}
        {alwaysAskPage && (
          <Card>
            <div id="always-ask" className="scroll-mt-6" />
            <CardHeader
              title="Always ask (your investor)"
              subtitle="Questions your surveys ask every portfolio company, regardless of its size class — e.g. Scope 1 and 2 also from Minimum companies. They appear in the company's survey at their normal place and are part of the Invest Europe export. Follow-up questions come along automatically. Questions asked of all size classes anyway are not listed."
              action={alwaysAsk.length > 0 ? <Badge tone="blue">{alwaysAsk.length} selected</Badge> : undefined}
            />
            <CardBody>
              <form action={setAlwaysAskAction} className="space-y-2">
                <input type="hidden" name="framework_id" value={fw.id} />
                {[...candidateGroups].map(([group, list]) => {
                  const picked = list.filter((c) => alwaysAsk.includes(c.d.ref)).length;
                  return (
                    <details key={group} open={picked > 0} className="group rounded-lg border border-neutral-200">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50">
                        <span aria-hidden className="text-neutral-400 transition-transform group-open:rotate-90">▸</span>
                        <span className="flex-1">{group}</span>
                        {picked > 0 && <Badge tone="blue">{picked}</Badge>}
                        <span className="text-xs font-normal text-neutral-400">{list.length}</span>
                      </summary>
                      <div className="space-y-1.5 border-t border-neutral-100 px-3 py-2">
                        {list.map(({ d, followUps }) => (
                          <label key={d.ref} className="flex items-start gap-2 text-sm text-neutral-700">
                            <input type="checkbox" name="code" value={d.ref} defaultChecked={alwaysAsk.includes(d.ref)} className="mt-0.5 h-4 w-4 rounded border-neutral-300" />
                            <span>
                              <span className="font-mono text-xs text-neutral-500">{d.ref}</span> {d.label}
                              <span className="ml-2 text-xs text-neutral-400">
                                normally {d.tiers.includes("intermediate") ? "from Intermediate" : "Full only"}
                                {followUps > 0 ? ` · + ${followUps} follow-up${followUps === 1 ? "" : "s"}` : ""}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </details>
                  );
                })}
                <div className="flex justify-end pt-2">
                  <Button type="submit">Save selection</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}
        {isTemplate && (
          <Notice tone="info" title="Built-in template">
            Part of the platform and identical for all investors — read-only here. New editions come as an update.
          </Notice>
        )}

        {cov && cov.total > 0 && (
          <Card>
            <CardHeader
              title="Coverage"
              subtitle="How many questions are linked to a metric. Required questions without a link stay empty in the report."
            />
            <CardBody className="flex flex-wrap gap-8">
              <Stat label="Questions" value={String(cov.total)} />
              <Stat label="Linked" value={`${cov.mapped} / ${cov.total}`} />
              <Stat
                label="Required linked"
                value={`${cov.requiredMapped} / ${cov.required}`}
                warn={cov.required > 0 && cov.requiredMapped < cov.required}
              />
            </CardBody>
          </Card>
        )}

        {datapoints.error ? (
          <DbErrorNotice error={datapoints.error} />
        ) : (
          <Card>
            <CardHeader title="Questions" />
            {(datapoints.data ?? []).length === 0 ? (
              <EmptyState title="No KPIs yet">
                Add a new KPI below or reuse an existing metric.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {(datapoints.data ?? []).map((dp) => (
                  <DatapointItem
                    key={dp.id}
                    datapoint={dp}
                    mappings={(mappings.data ?? {})[dp.id] ?? []}
                    metrics={metrics.data ?? []}
                    frameworkId={id}
                    frameworkOwner={fw.owner_org_unit_id}
                    canWrite={canWrite && !isTemplate}
                  />
                ))}
              </ul>
            )}
          </Card>
        )}

        {canWrite && !datapoints.error && !isTemplate && (
          <>
            <AddCustomKpiForm frameworkId={id} ownerName={ownerName} />
            <AddExistingMetricForm
              frameworkId={id}
              ownerName={ownerName}
              metrics={(metrics.data ?? []).filter(
                (m) =>
                  metricAllowedIn(m, fw.owner_org_unit_id) &&
                  // Fondseigene Rahmenwerke fragen Portfolio-Unternehmen — GP-/Fonds-Kennzahlen passen dort nicht.
                  !/^ie\d{4}_(gp|fund)_/.test(m.key) &&
                  !Object.values(mappings.data ?? {}).some((list) => list.some((x) => x.metric.id === m.id)),
              )}
            />
          </>
        )}
        {canWrite && !datapoints.error && !isTemplate && !fw.owner_org_unit_id && (
          <details className="rounded-xl border border-neutral-200 bg-white">
            <summary className="cursor-pointer px-5 py-3 text-sm text-neutral-600">
              Advanced: add a question with a code from a standard (e.g. VSME, ESRS)
            </summary>
            <div className="border-t border-neutral-200 p-4">
              <CreateDatapointForm frameworkId={id} />
            </div>
          </details>
        )}
      </div>
    </>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wider text-neutral-400">{label}</p>
      <p className={`mt-0.5 text-xl font-semibold ${warn ? "text-amber-700" : "text-neutral-900"}`}>
        {value}
      </p>
    </div>
  );
}

function DatapointItem({
  datapoint: dp,
  mappings,
  metrics,
  frameworkId,
  frameworkOwner,
  canWrite,
}: {
  datapoint: FrameworkDatapointRow;
  mappings: DatapointMapping[];
  metrics: MetricRow[];
  frameworkId: string;
  frameworkOwner: string | null;
  canWrite: boolean;
}) {
  // Die Auswahl erscheint nur bei Datenpunkten ohne Zuordnung: ein Datenpunkt
  // bekommt seinen Wert aus genau einer Kennzahl. Angeboten werden nur
  // Metriken mit passendem Datentyp, die in diesem Rahmenwerk erlaubt sind
  // (gemeinsame oder die des eigenen Fonds) — nie Zusatz-KPIs anderer Fonds.
  const available =
    mappings.length > 0
      ? []
      : metrics.filter((m) => m.value_type === dp.value_type && metricAllowedIn(m, frameworkOwner));
  const groups = groupMetricOptions(available);

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <code className="font-mono text-xs text-neutral-700">{dp.code}</code>
        <span className="text-sm text-neutral-900">{dp.label}</span>
        {dp.is_required && <Badge tone="amber">required</Badge>}
        <span className="text-xs text-neutral-500">{VALUE_TYPE_LABELS[dp.value_type]}</span>
        {dp.unit && <span className="font-mono text-[11px] text-neutral-500">{dp.unit}</span>}
      </div>

      {dp.section_path.length > 0 && (
        <p className="mt-1 text-[11px] text-neutral-400">{dp.section_path.join(" › ")}</p>
      )}
      {dp.guidance && <p className="mt-1 text-xs leading-relaxed text-neutral-500">{dp.guidance}</p>}

      <div className="mt-2.5">
        {mappings.length === 0 ? (
          <p className="text-xs text-amber-700">
            No metric linked — this question stays empty in the report.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {mappings.map((m) => (
              <li
                key={m.mapId}
                className="flex items-center gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1"
              >
                <span className="text-xs text-neutral-800">{m.metric.name}</span>
                <code className="font-mono text-[10px] text-neutral-400">{m.metric.key}</code>
                {m.metric.unit && (
                  <span className="font-mono text-[10px] text-neutral-500">{m.metric.unit}</span>
                )}
                {canWrite && (
                  <form action={removeMappingAction} className="contents">
                    <input type="hidden" name="framework_id" value={frameworkId} />
                    <input type="hidden" name="map_id" value={m.mapId} />
                    <button
                      type="submit"
                      aria-label={`Remove link ${m.metric.name}`}
                      className="ml-0.5 text-neutral-400 hover:text-red-600"
                    >
                      ×
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {canWrite && available.length > 0 && (
        <form action={addMappingAction} className="mt-2.5 flex flex-wrap items-center gap-2">
          <input type="hidden" name="framework_id" value={frameworkId} />
          <input type="hidden" name="datapoint_id" value={dp.id} />
          <label htmlFor={`metric-${dp.id}`} className="sr-only">
            Link a metric to {dp.code}
          </label>
          <Select id={`metric-${dp.id}`} name="metric_id" required defaultValue="" compact className="w-auto max-w-md">
            <option value="">Select metric ({VALUE_TYPE_LABELS[dp.value_type]}) …</option>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
          <Input
            name="note"
            placeholder="Note, e.g. conversion"
            compact className="w-56"
            maxLength={200}
          />
          <Button type="submit" variant="secondary" className="h-8 px-2 text-xs">
            Link
          </Button>
        </form>
      )}
      {canWrite && mappings.length === 0 && available.length === 0 && (
        <p className="mt-2 text-xs text-neutral-500">
          No matching metric ({VALUE_TYPE_LABELS[dp.value_type]})
          {frameworkOwner ? " — easiest to create it with “Add KPI”." : "."}
        </p>
      )}
    </li>
  );
}

function CreateDatapointForm({ frameworkId }: { frameworkId: string }) {
  return (
    <Card>
      <CardHeader
        title="Add question"
        subtitle="The code is the reference from the standard and must be unique within the version."
      />
      <CardBody>
        <form action={createDatapointAction} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="framework_id" value={frameworkId} />
          <p className="sm:col-span-2 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            Write the question, definition and guidance in English — companies answer the questionnaire in English.
          </p>

          <Field id="code" label="Code" required hint="As in the standard, e.g. E1-6_01 or B3.">
            <Input id="code" name="code" required maxLength={60} placeholder="E1-6_01" />
          </Field>

          <Field id="label" label="Label" required>
            <Input id="label" name="label" required maxLength={300} placeholder="Gross Scope 1 GHG emissions" />
          </Field>

          <Field
            id="section_path"
            label="Section"
            hint="Structure of the standard, levels separated by ›."
          >
            <Input id="section_path" name="section_path" placeholder="ESRS E1 › E1-6 › §44a" />
          </Field>

          <Field id="value_type" label="Data type" required>
            <Select id="value_type" name="value_type" required defaultValue="number">
              {VALUE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {VALUE_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>

          <Field id="unit" label="Unit">
            <Input id="unit" name="unit" maxLength={40} placeholder="tCO2e" />
          </Field>

          <Field id="sort_order" label="Sort order" hint="Order in the report. Equal values are sorted by code.">
            <Input id="sort_order" name="sort_order" type="number" defaultValue={0} />
          </Field>

          <div className="sm:col-span-2">
            <Field id="definition" label="Definition" required hint="Shown directly under the question, as for Invest Europe.">
              <Textarea id="definition" name="definition" rows={2} required placeholder="What exactly is asked, incl. scope and reporting period." />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="how_to" label="How to answer" hint="Optional — expandable guidance under the question.">
              <Textarea id="how_to" name="how_to" rows={2} placeholder="How the company should determine and enter the value." />
            </Field>
          </div>

          <label htmlFor="is_required" className="flex items-center gap-2 text-sm text-neutral-700">
            <input
              id="is_required"
              name="is_required"
              type="checkbox"
              defaultChecked
              className="h-4 w-4 rounded border-neutral-300"
            />
            Required question
          </label>

          <div className="flex items-end justify-end sm:col-span-2">
            <Button type="submit">Add question</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

const CATEGORY_LABELS: Record<EsgCategory, string> = {
  environment: "Environment (E)",
  social: "Social (S)",
  governance: "Governance (G)",
  general: "General",
};

/** Zusatz-KPI in einem Schritt — nur in fondseigenen Rahmenwerken. */
function AddCustomKpiForm({ frameworkId, ownerName }: { frameworkId: string; ownerName: string | null }) {
  return (
    <Card>
      <CardHeader
        title="Add KPI"
        subtitle={
          ownerName
            ? `Creates the metric, the question and the link in one step. Companies see it as a question only ${ownerName} asks.`
            : "Creates the metric, the question and the link in one step. Every fund can include this framework in its campaign."
        }
      />
      <CardBody>
        <form action={addCustomKpiAction} className="grid gap-4 sm:grid-cols-2">
          <input type="hidden" name="framework_id" value={frameworkId} />
          <p className="sm:col-span-2 rounded-md border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            Write the question, definition and guidance in English — companies answer the questionnaire in English.
          </p>
          <div className="sm:col-span-2">
            <Field id="kpi_name" label="Question" required>
              <Input id="kpi_name" name="name" required maxLength={300} placeholder="e.g. Share of renewable energy in electricity consumption" />
            </Field>
          </div>
          <Field id="kpi_value_type" label="Answer type" required>
            <Select id="kpi_value_type" name="value_type" required defaultValue="number">
              {VALUE_TYPES.filter((t) => t !== "file" && t !== "choice").map((t) => (
                <option key={t} value={t}>
                  {VALUE_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="kpi_unit" label="Unit" hint="Required for numbers, e.g. %, MWh, tCO2e, count.">
            <Input id="kpi_unit" name="unit" maxLength={40} placeholder="%" />
          </Field>
          <Field id="kpi_category" label="Category">
            <Select id="kpi_category" name="category" defaultValue="environment">
              {ESG_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="kpi_section" label="Section in the questionnaire" hint="Leave empty for the default section.">
            <Input id="kpi_section" name="section_path" maxLength={120} placeholder="Additional KPIs" />
          </Field>
          <div className="sm:col-span-2">
            <Field id="kpi_definition" label="Definition" required hint="Shown directly under the question, as for Invest Europe.">
              <Textarea id="kpi_definition" name="definition" rows={2} required placeholder="e.g. Share of electricity from renewable sources in the company's total electricity consumption in the financial year." />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="kpi_how_to" label="How to answer" hint="Optional — expandable guidance under the question.">
              <Textarea id="kpi_how_to" name="how_to" rows={2} placeholder="e.g. Include electricity covered by guarantees of origin; name the source in the comment." />
            </Field>
          </div>
          <div className="flex items-end justify-end sm:col-span-2">
            <Button type="submit">Add KPI</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function AddExistingMetricForm({
  frameworkId,
  ownerName,
  metrics,
}: {
  frameworkId: string;
  ownerName: string | null;
  metrics: MetricRow[];
}) {
  const groups = groupMetricOptions(metrics);
  return (
    <Card>
      <CardHeader
        title="Reuse existing metric"
        subtitle={`If ${ownerName ?? "this framework"} needs a metric that already exists (e.g. from Invest Europe): the company answers it only once, and the value counts for every fund that asks for it.`}
      />
      <CardBody>
        {groups.length === 0 ? (
          <p className="text-sm text-neutral-500">All available metrics are already included.</p>
        ) : (
          <form action={addExistingMetricAction} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="framework_id" value={frameworkId} />
            <div className="sm:col-span-2">
              <Field id="existing_metric" label="Metric" required>
                <Select id="existing_metric" name="metric_id" required defaultValue="">
                  <option value="">Select metric …</option>
                  {groups.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </Field>
            </div>
            <Field id="existing_section" label="Section in the questionnaire" hint="Leave empty for the default section.">
              <Input id="existing_section" name="section_path" maxLength={120} placeholder="Additional KPIs" />
            </Field>
            <div className="flex items-end justify-end">
              <Button type="submit" variant="secondary">Add</Button>
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
