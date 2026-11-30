import Link from "next/link";

import { createFrameworkAction, deleteFrameworkAction } from "./actions";
import { MetricsView } from "./metrics-view";
import { isTemplateFramework } from "@lib/metric-options";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { Badge } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { listFrameworks } from "@lib/db/frameworks";
import { listMetricUsage, listMetrics } from "@lib/db/metrics";
import { listOrgUnits } from "@lib/db/org-units";

export const dynamic = "force-dynamic";

/**
 * „Frameworks & metrics" — Rahmenwerke und die frühere
 * Metrik-Bibliothek auf einer Seite, umgeschaltet per Dropdown oben rechts.
 *
 * Rahmenwerke sind versioniert, weil Regulatorik sich ändert: eine Neuversion
 * bekommt eigene Datenpunkte, die alte bleibt stehen, damit ein bereits
 * testierter Bericht reproduzierbar bleibt. Metriken sind davon getrennt
 * definiert; die Verbindung ist das n:m-Mapping („Collect once, report many").
 */
export default async function FrameworksPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string; deleted?: string; error?: string; inactive?: string; imported?: string; q?: string; fw?: string;
    /** Rahmenwerk, dessen Löschen gerade bestätigt wird (Dialog). */
    del?: string;
  }>;
}) {
  const params = await searchParams;
  const view = params.view === "metrics" ? "metrics" : "frameworks";
  const { session } = await getSession();
  // Betreiber nur lesen: gemeinsame Rahmenwerke kommen über den Code.
  const canWrite = hasMinRole(session?.role ?? null, "admin") && !(session && isOperator(session));
  const showInactive = params.inactive === "1";

  const [frameworks, units] = await Promise.all([listFrameworks({ includeInactive: showInactive }), listOrgUnits()]);
  const funds = (units.data ?? []).filter((u) => u.kind === "fund");
  // Plattformweit (alle Investoren) legt nur der Betreiber an; ein VC legt für seinen Manager oder einen Fonds an.
  const operator = session ? isOperator(session) : false;
  const ownManager = (units.data ?? []).find((u) => u.kind === "manager" && u.id === session?.tenantId) ?? null;
  const fundName = new Map(funds.map((f) => [f.id, f.name]));
  const [metrics, usage] =
    view === "metrics"
      ? await Promise.all([listMetrics({ includeInactive: showInactive }), listMetricUsage()])
      : [null, null];

  return (
    <>
      <PageHeader
        spec="2.7"
        title="Frameworks & metrics"
        subtitle={
          view === "frameworks"
            ? "A framework is a versioned set of questions (e.g. Invest Europe, a fund's own KPIs). Each question is answered through a metric."
            : "Every metric with unit, data type, roll-up rule and the framework questions it answers. A value is collected once and reported in every framework that uses the metric."
        }
        action={
          <form action="/frameworks" className="flex items-end gap-2">
            <div>
              <label htmlFor="view" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">Show</label>
              <AutoSubmitSelect id="view" name="view" compact defaultValue={view} className="w-44">
                <option value="frameworks">Frameworks</option>
                <option value="metrics">Metrics</option>
              </AutoSubmitSelect>
            </div>
          </form>
        }
      />

      <div className="space-y-6 px-6 py-6">
        {operator && (
          <Notice tone="info" title="Read only">
            The shared frameworks (Invest Europe, SFDR PAI) come with platform updates in the code — a new edition is imported,
            versioned and checked against the template. Investors create their own funds&apos; additional KPIs themselves.
          </Notice>
        )}
        {params.deleted && <Notice tone="success">“{params.deleted}” deleted.</Notice>}
        {params.error && <Notice tone="error" title="Failed">{params.error}</Notice>}
        {params.imported && <Notice tone="success" title="Template imported">{params.imported}.</Notice>}
        {frameworks.error && <DbErrorNotice error={frameworks.error} />}

        {view === "metrics" ? (
          metrics?.error ? (
            <DbErrorNotice error={metrics.error} />
          ) : (
            <MetricsView
              metrics={metrics?.data ?? []}
              usage={usage?.data ?? {}}
              frameworks={frameworks.data ?? []}
              canWrite={canWrite}
              q={params.q ?? ""}
              fw={params.fw ?? ""}
              showInactive={showInactive}
            />
          )
        ) : (
          <>
            {!frameworks.error && (
              <Card>
                <CardHeader
                  title="Frameworks"
                  subtitle="Invest Europe and SFDR PAI are built into the platform, identical for all investors and read-only — new editions come as an update. A fund's own KPIs live in its own framework."
                />
                {(frameworks.data ?? []).length === 0 ? (
                  <EmptyState title="No frameworks yet">The Invest Europe template is loaded when the platform is set up.</EmptyState>
                ) : (
                  <ul className="divide-y divide-neutral-100">
                    {(frameworks.data ?? []).map((f) => (
                      <li key={f.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                        <Link href={`/frameworks/${f.id}`} className="min-w-0 flex-1 text-sm font-medium text-neutral-900 hover:underline">
                          {f.name}
                        </Link>
                        {f.owner_org_unit_id ? (
                          <Badge tone="blue">
                            {fundName.get(f.owner_org_unit_id)
                              ? `only ${fundName.get(f.owner_org_unit_id)}`
                              : f.owner_org_unit_id === ownManager?.id
                                ? `all funds of ${ownManager?.name}`
                                : "own"}
                          </Badge>
                        ) : (
                          <Badge tone="muted">all investors</Badge>
                        )}
                        <Badge tone="neutral">v{f.version}</Badge>
                        {f.effective_from && <span className="text-xs text-neutral-500">from {f.effective_from}</span>}
                        {!f.is_active && <Badge tone="muted">inactive</Badge>}
                        {isTemplateFramework(f) && <Badge tone="neutral">built-in</Badge>}
                        <Link
                          href={`/frameworks?${new URLSearchParams({ view: "metrics", fw: f.id }).toString()}`}
                          className="text-xs text-neutral-500 hover:text-neutral-900 hover:underline"
                        >
                          Metrics
                        </Link>
                        {/* Löschen erst nach Bestätigung im Dialog (2026-11-26) — wie in Organisation. */}
                        {canWrite && !isTemplateFramework(f) && (
                          <Link
                            href={`/frameworks?${new URLSearchParams({ ...(showInactive ? { inactive: "1" } : {}), del: f.id }).toString()}`}
                            scroll={false}
                            className="rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                          >
                            Delete
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {canWrite && (
                  <CardBody className="border-t border-neutral-100 bg-neutral-50/50">
                    <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Create framework</p>
                    <p className="mb-3 mt-0.5 text-xs text-neutral-500">
                      For a fund&apos;s own KPIs choose “Only &lt;fund&gt;”, then add the KPIs inside the framework. Key and version
                      together are unique — a new edition of the same standard gets the same key with a new version.
                    </p>
                    <form action={createFrameworkAction} className="grid gap-3 sm:grid-cols-3">
                      <Field id="name" label="Name" required>
                        <Input id="name" name="name" required maxLength={200} placeholder="e.g. Fund II — additional KPIs" />
                      </Field>
                      <Field id="owner_org_unit_id" label="Applies to">
                        <Select id="owner_org_unit_id" name="owner_org_unit_id" defaultValue={ownManager?.id ?? ""}>
                          {ownManager && <option value={ownManager.id}>All funds of {ownManager.name}</option>}
                          {funds.map((f) => (
                            <option key={f.id} value={f.id}>Only {f.name}</option>
                          ))}
                        </Select>
                      </Field>
                      <Field id="version" label="Version" hint="Optional — defaults to the current year.">
                        <Input id="version" name="version" maxLength={40} placeholder={String(new Date().getFullYear())} />
                      </Field>
                      <Field id="key" label="Key" hint="Optional — derived from the name. Keep stable for standards: vsme, esrs.">
                        <Input id="key" name="key" maxLength={40} placeholder="automatic" pattern="[a-z][a-z0-9_]*" />
                      </Field>
                      <Field id="effective_from" label="Effective from">
                        <Input id="effective_from" name="effective_from" type="date" />
                      </Field>
                      <div className="flex items-end justify-end">
                        <Button type="submit">Create framework</Button>
                      </div>
                    </form>
                  </CardBody>
                )}
              </Card>
            )}

          </>
        )}
        {canWrite && params.del && (() => {
          const target = (frameworks.data ?? []).find((f) => f.id === params.del && !isTemplateFramework(f));
          if (!target) return null;
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="del-title"
              className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 px-4"
            >
              <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
                <h2 id="del-title" className="text-base font-semibold text-neutral-900">
                  Delete framework “{target.name}”?
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                  This deletes the framework with all its questions, and its own KPIs that are not used anywhere else. A
                  framework that is used in a campaign or report cannot be deleted. This cannot be undone.
                </p>
                <form action={deleteFrameworkAction} className="mt-4 flex justify-end gap-2">
                  <input type="hidden" name="framework_id" value={target.id} />
                  <input type="hidden" name="confirm" value="yes" />
                  <ButtonLink href={showInactive ? "/frameworks?inactive=1" : "/frameworks"}>Cancel</ButtonLink>
                  <Button type="submit" variant="danger">Delete permanently</Button>
                </form>
              </div>
            </div>
          );
        })()}
      </div>
    </>
  );
}
