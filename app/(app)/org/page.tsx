import { redirect } from "next/navigation";
import Link from "next/link";
import { Fragment } from "react";

import { addCompanyHoldingAction, createOrgUnitAction, deleteOrgUnitAction } from "./actions";
import { OrgFundFilter } from "./fund-filter";
import { EditPanel } from "./edit-panel";
import { userNames } from "@lib/db/members";
import { ID_SYSTEMS } from "@lib/company-id";
import { CountrySelect, NaceSelect } from "@components/ui/master-selects";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, CollapsibleCard, EmptyState } from "@components/ui/card";
import { SectionMemory } from "@components/ui/section-memory";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, isOperator, ROLE_LABELS } from "@lib/auth/session";
import { listAllHoldings } from "@lib/db/holdings";
import { buildTree, flattenTree, listOrgUnitHistory, listOrgUnits, type OrgUnitNode, listFundTags } from "@lib/db/org-units";
import type { ReactNode } from "react";
import { PC_TIERS, PC_TIER_LABELS, PC_TIER_TONES, type FundHoldingRow, type OrgUnitKind, type OrgUnitRow, type PcTier } from "@lib/db/types";
import { KIND_LABELS_EN } from "@lib/org-labels";

export const dynamic = "force-dynamic";

// Organisation & Portfolio ist englisch.
const KIND_LABELS = KIND_LABELS_EN;

const KIND_TONES: Record<OrgUnitKind, BadgeTone> = {
  manager: "amber",
  fund: "blue",
  company: "neutral",
  business_unit: "muted",
  site: "muted",
};

/**
 * Modul 2.1 — der Org-Baum. Fundament für alles andere: jede Metrik, jeder
 * Wert und jede Berechtigung hängt an einer Einheit hier.
 */
export default async function OrgPage({
  searchParams,
}: {
  searchParams: Promise<{
    created?: string; deleted?: string; error?: string; inactive?: string; del?: string; neu?: string;
    /** Aufgeklappte Zeile (ersetzt die frühere Detailseite /org/<id>). */
    edit?: string; saved?: string;
    /** Schritt 3: Firma mit gleicher Kennung existiert (nur Name/Land), gewählte Fonds und Quote. */
    exists?: string; exname?: string; excountry?: string; fund_ids?: string; pct?: string; similar?: string;
    /** Gleicher Name, andere Kennung: Kandidaten (JSON) und das Formular zum erneuten Absenden (f_*). */
    namematch?: string;
    f_name?: string; f_short_name?: string; f_id_system?: string; f_id_number?: string; f_pc_tier?: string; f_country_code?: string; f_sector_nace?: string; f_ownership_pct?: string;
  }>;
}) {
  const params = await searchParams;
  const showInactive = params.inactive === "1";
  const { session } = await getSession();
  // Betreiber legt nur Investoren an (Reiter Investors, 2026-10-09).
  if (session && isOperator(session)) redirect("/investors");
  const canWrite = hasMinRole(session?.role ?? null, "admin");

  const [{ data: units, error }, holdingsRes, fundTags] = await Promise.all([
    listOrgUnits({ includeInactive: showInactive }),
    listAllHoldings(),
    listFundTags(),
  ]);
  const all = units ?? [];
  const holdings = holdingsRes.data ?? [];
  const managers = all.filter((u) => u.kind === "manager");
  const funds = all.filter((u) => u.kind === "fund");
  // In den Listen das eigene Kürzel statt des langen Firmennamens.
  const fundName = new Map(funds.map((f) => [f.id, fundTags.get(f.id) ?? f.name]));
  // Portfoliounternehmen = Wurzel-Unternehmen samt ihrem Teilbaum (Tochterfirmen, Geschäftseinheiten,
  // Standorte). Reihenfolge: nach Fonds wie in „Manager & funds“, darin alphabetisch;
  // eine Firma mehrerer Fonds steht einmal, beim ersten. Der Fonds-Filter (im Browser, OrgFundFilter)
  // zeigt alle Firmen eines Fonds; jede Zeile trägt dafür die Fonds ihrer Wurzel-Firma.
  const fundRank = new Map(funds.map((f, i) => [f.id, i]));
  const fundIdsOf = (companyId: string) => holdings.filter((h) => h.company_id === companyId).map((h) => h.fund_id);
  const rankOf = (companyId: string) => Math.min(Infinity, ...fundIdsOf(companyId).map((id) => fundRank.get(id) ?? Infinity));
  const companyRoots = buildTree(all.filter((u) => u.kind !== "manager" && u.kind !== "fund")).sort(
    (a, b) => rankOf(a.id) - rankOf(b.id) || a.name.localeCompare(b.name),
  );
  const companyTree = companyRoots.flatMap((root) =>
    flattenTree([root]).map((node) => ({ node, filterFunds: fundIdsOf(root.id).join(" ") })),
  );
  const fundFilter =
    funds.length > 1 && companyRoots.length > 0 ? (
      <OrgFundFilter
        total={companyRoots.length}
        options={funds.map((f) => ({
          id: f.id,
          label: fundName.get(f.id) ?? f.name,
          count: companyRoots.filter((n) => fundIdsOf(n.id).includes(f.id)).length,
        }))}
      />
    ) : undefined;
  const fundsOf = (companyId: string) =>
    holdings.filter((h) => h.company_id === companyId).map((h) => fundName.get(h.fund_id)).filter(Boolean) as string[];
  const tab: CreateTab = (["manager", "fund", "company"] as const).includes(params.neu as CreateTab)
    ? (params.neu as CreateTab)
    : managers.length === 0 ? "manager" : funds.length === 0 ? "fund" : "company";
  const total = all.length;

  // Bearbeiten in der Liste: genau eine Zeile aufgeklappt.
  const editUnit = canWrite && params.edit ? (all.find((x) => x.id === params.edit) ?? null) : null;
  const history =
    editUnit && editUnit.kind === "company" && !editUnit.parent_id ? ((await listOrgUnitHistory(editUnit.id)).data ?? []) : [];
  const historyNames = await userNames(history.map((h) => h.changed_by ?? ""));
  const changedBy = (h: (typeof history)[number]) =>
    h.changed_by_tenant && h.changed_by_tenant !== session?.tenantId
      ? "another investor"
      : h.changed_by
        ? (historyNames.get(h.changed_by) ?? "—")
        : "System";
  const panel = (node: OrgUnitRow, depth: number): ReactNode =>
    editUnit && editUnit.id === node.id ? (
      <EditPanel
        key={`edit-${node.id}`}
        unit={editUnit}
        managers={managers}
        subUnits={all.filter((x) => x.parent_id === node.id)}
        history={history}
        changedBy={changedBy}
        depth={depth}
        operator={session ? isOperator(session) : false}
        fundTag={fundTags.get(node.id) ?? ""}
      />
    ) : null;

  return (
    <>
      <PageHeader
        spec="2.1"
        title="Organisation"
        action={
          <Link
            href={showInactive ? "/org" : "/org?inactive=1"}
            className="text-xs text-neutral-500 hover:text-neutral-900 hover:underline"
          >
            {showInactive ? "Hide inactive" : "Show inactive"}
          </Link>
        }
      />

      <div className="space-y-6 px-6 py-6">
        {params.created && (
          <Notice tone="success">“{params.created}” created.</Notice>
        )}
        {params.deleted && (
          <Notice tone="success">“{params.deleted}” was deleted.</Notice>
        )}
        {params.saved && <Notice tone="success">Saved.</Notice>}
        {params.error && (
          <Notice tone="error" title="Failed">
            {params.error}
          </Notice>
        )}
        {params.similar && (
          <Notice tone="warn" title="Please check the identifier">
            The platform already has a company with the same name and country but a different identifier. If the
            identifier is wrong, the company now exists twice — correct it and delete the duplicate.
          </Notice>
        )}
        {params.namematch && canWrite && (() => {
          let cands: { id: string; name: string; country: string | null; mine: boolean }[] = [];
          try {
            cands = JSON.parse(params.namematch);
          } catch {
            cands = [];
          }
          const fundIds = (params.fund_ids ?? "").split(",").filter(Boolean);
          const fundNames = funds.filter((f) => fundIds.includes(f.id)).map((f) => f.name).join(", ");
          return (
            <Notice tone="warn" title="A company with this name already exists">
              <p>
                “{params.f_name}” matches a company on the platform with a different identifier
                ({params.f_id_system} {params.f_id_number}). Is it the same company?
              </p>
              <div className="mt-3 space-y-2">
                {cands.map((c) => (
                  <form key={c.id} action={addCompanyHoldingAction} className="flex flex-wrap items-center gap-3">
                    <input type="hidden" name="company_id" value={c.id} />
                    <input type="hidden" name="fund_ids" value={fundIds.join(",")} />
                    <input type="hidden" name="ownership_pct" value={params.f_ownership_pct ?? ""} />
                    <input type="hidden" name="via" value="name" />
                    <span className="text-sm font-medium text-neutral-900">
                      {c.name}
                      {c.country ? ` (${c.country})` : ""}
                      {c.mine && <span className="ml-2 text-xs font-normal text-neutral-500">already in your portfolio</span>}
                    </span>
                    <Button type="submit">Same company — add{fundNames ? ` to ${fundNames}` : ""}</Button>
                  </form>
                ))}
              </div>
              <form action={createOrgUnitAction} className="mt-3 flex flex-wrap items-center gap-3 border-t border-amber-200 pt-3">
                <input type="hidden" name="kind" value="company" />
                <input type="hidden" name="confirm_new" value="1" />
                {fundIds.map((id) => (
                  <input key={id} type="hidden" name="fund_ids" value={id} />
                ))}
                {(["name", "id_system", "id_number", "pc_tier", "country_code", "sector_nace", "ownership_pct"] as const).map((k) => (
                  <input key={k} type="hidden" name={k} value={params[`f_${k}`] ?? ""} />
                ))}
                <Button type="submit" variant="secondary">Different company — create new</Button>
                <Link href="/org?neu=company#neu" className="text-sm text-neutral-600 hover:underline">
                  Cancel
                </Link>
              </form>
            </Notice>
          );
        })()}
        {params.exists && canWrite && (
          <Notice tone="info" title="This company already exists on the platform">
            <p>
              “{params.exname}”{params.excountry ? ` (${params.excountry})` : ""} is already registered with the same
              identifier. You only see its name and country — no other investors and no answers. Add it as a
              portfolio company
              {(() => {
                const ids = (params.fund_ids ?? "").split(",");
                const names = funds.filter((f) => ids.includes(f.id)).map((f) => f.name);
                return names.length > 0 ? ` (${names.join(", ")})` : "";
              })()}
              ? You receive answers through your own campaign; answers already submitted are linked right away.
            </p>
            <form action={addCompanyHoldingAction} className="mt-3 flex flex-wrap items-center gap-3">
              <input type="hidden" name="company_id" value={params.exists} />
              <input type="hidden" name="fund_ids" value={params.fund_ids ?? ""} />
              <Button type="submit">Add as portfolio company</Button>
              <Link href="/org?neu=company#neu" className="text-sm text-neutral-600 hover:underline">
                Cancel
              </Link>
            </form>
          </Notice>
        )}

        {error ? (
          <DbErrorNotice error={error} />
        ) : total === 0 ? (
          <Card>
            <EmptyState title="No units yet">
              Order: first the <strong>manager (GP)</strong>, then its <strong>funds</strong>, then the
              <strong> portfolio companies</strong> with their shareholder funds.
            </EmptyState>
          </Card>
        ) : (
          <>
            <SectionMemory storageKey="org" scroll={false} />
            <CollapsibleCard
              sectionKey="managers"
              forceOpen={editUnit?.kind === "manager" || editUnit?.kind === "fund"}
              title="Manager & funds"
              subtitle="The manager (GP) manages one or more funds and answers the GP questions. Funds answer the fund level and can have their own frameworks."
            >
              <ul className="divide-y divide-neutral-100">
                {managers.map((m) => (
                  <ManagerBlock
                    key={m.id}
                    manager={m}
                    funds={funds.filter((f) => f.manager_id === m.id)}
                    holdings={holdings}
                    fundTags={fundTags}
                    canDelete={canWrite}
                    inactive={showInactive}
                    editingId={editUnit?.id}
                    panel={panel}
                  />
                ))}
                {funds.filter((f) => !f.manager_id || !managers.some((m) => m.id === f.manager_id)).length > 0 && (
                  <>
                    {managers.length > 0 && (
                      <li className="bg-neutral-50 px-5 py-1.5 text-[11px] uppercase tracking-wider text-neutral-400">
                        Funds without a manager
                      </li>
                    )}
                    {funds
                      .filter((f) => !f.manager_id || !managers.some((m) => m.id === f.manager_id))
                      .map((f) => (
                        <Fragment key={f.id}>
                          <OrgRow
                            node={f}
                            depth={0}
                            canDelete={canWrite}
                            inactive={showInactive}
                            editing={editUnit?.id === f.id}
                            meta={<FundMeta fund={f} holdings={holdings} tag={fundTags.get(f.id)} />}
                            warn={managers.length > 0 ? "no manager" : undefined}
                          />
                          {panel(f, 0)}
                        </Fragment>
                      ))}
                  </>
                )}
                {managers.length === 0 && funds.length === 0 && (
                  <li className="px-5 py-3 text-sm text-neutral-500">No manager and no fund yet.</li>
                )}
              </ul>
            </CollapsibleCard>

            <CollapsibleCard
              id="companies"
              sectionKey="companies"
              forceOpen={!!editUnit && editUnit.kind !== "manager" && editUnit.kind !== "fund"}
              action={fundFilter}
              title="Portfolio companies"
              subtitle="A company can be held by several funds and still answers shared questions only once. Subsidiaries, business units and sites sit underneath."
            >
              {companyTree.length === 0 ? (
                <EmptyState title="No portfolio companies yet" />
              ) : (
                <ul className="divide-y divide-neutral-100">
                  <li data-org-empty hidden className="px-5 py-3 text-sm text-neutral-500">
                    No portfolio companies in this fund.
                  </li>
                  {companyTree.map(({ node, filterFunds }) => {
                    const fs = node.depth === 0 ? fundsOf(node.id) : [];
                    return (
                      <Fragment key={node.id}>
                      <OrgRow
                        node={node}
                        depth={node.depth}
                        filterFunds={filterFunds}
                        canDelete={canWrite}
                        inactive={showInactive}
                        editing={editUnit?.id === node.id}
                        meta={
                          node.depth === 0 ? (
                            <span className="flex shrink-0 items-center gap-3 text-xs text-neutral-500">
                              {fs.length > 0 ? fs.join(" · ") : ""}
                              {/* Größenklasse als Tag wie in New campaign, feste Breite für eine saubere Spalte. */}
                              <span className="flex w-52 justify-start">
                                {node.pc_tier ? (
                                  <Badge tone={PC_TIER_TONES[node.pc_tier as PcTier]}>{PC_TIER_LABELS[node.pc_tier as PcTier]}</Badge>
                                ) : (
                                  <Badge tone="neutral">no size class → Minimum</Badge>
                                )}
                              </span>
                            </span>
                          ) : null
                        }
                        warn={
                          node.depth === 0 && node.kind === "company"
                            ? fs.length === 0
                              ? "no fund"
                              : !node.id_number
                                ? "identifier missing"
                                : undefined
                            : undefined
                        }
                      />
                      {panel(node, node.depth)}
                      </Fragment>
                    );
                  })}
                </ul>
              )}
            </CollapsibleCard>
          </>
        )}

        {canWrite && !error && (
          <CreateOrgUnitForm
            tab={tab}
            managers={managers}
            funds={funds}
            showInactive={showInactive}
            // Nach einem Fehler: Eingaben wieder vorbelegen (nicht im Nachfrage-Dialog bei gleichem Namen).
            prefill={params.error && !params.namematch && !params.exists ? params : {}}
            forceOpen={!!params.neu || !!params.error}
          />
        )}
        {canWrite && params.del && (() => {
          const target = (units ?? []).find((u) => u.id === params.del);
          if (!target) return null;
          const cancel = showInactive ? "/org?inactive=1" : "/org";
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="del-title"
              className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/40 px-4"
            >
              <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
                <h2 id="del-title" className="text-base font-semibold text-neutral-900">
                  Delete {KIND_LABELS[target.kind].toLowerCase()} “{target.name}”?
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                  {target.kind === "fund"
                    ? "This removes all portfolio companies from the fund and deletes its campaigns and additional KPIs including their answers. The companies themselves and their Invest Europe answers remain."
                    : target.kind === "manager"
                      ? "This deletes the manager's GP campaigns and answers. The managed funds remain and only lose the assignment."
                      : "This deletes all answers, open questions, fund assignments and reports of this unit."}{" "}
                  This cannot be undone.
                </p>
                <form action={deleteOrgUnitAction} className="mt-4 space-y-3">
                  <input type="hidden" name="id" value={target.id} />
                  <input type="hidden" name="back" value="list" />
                  <label htmlFor="confirm_name" className="block text-xs text-neutral-500">
                    Type the name to confirm: <strong className="text-neutral-800">{target.name}</strong>
                  </label>
                  <input
                    id="confirm_name"
                    name="confirm_name"
                    required
                    autoFocus
                    autoComplete="off"
                    className="h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm focus:border-neutral-500 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2 pt-1">
                    <ButtonLink href={cancel}>Cancel</ButtonLink>
                    <Button type="submit" variant="danger">Delete permanently</Button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
        {!canWrite && !error && (
          <Notice tone="info">
            Only admins create units. Your role: {session?.role ? ROLE_LABELS[session.role] : "none"}.
          </Notice>
        )}
      </div>
    </>
  );
}

type CreateTab = "manager" | "fund" | "company";

function ManagerBlock({
  manager,
  funds,
  holdings,
  fundTags,
  canDelete,
  inactive,
  editingId,
  panel,
}: {
  manager: OrgUnitRow;
  funds: OrgUnitRow[];
  holdings: FundHoldingRow[];
  fundTags: Map<string, string>;
  canDelete: boolean;
  inactive: boolean;
  editingId?: string;
  panel: (node: OrgUnitRow, depth: number) => ReactNode;
}) {
  return (
    <>
      <OrgRow
        node={manager}
        depth={0}
        canDelete={canDelete}
        inactive={inactive}
        editing={editingId === manager.id}
        meta={<span className="shrink-0 text-xs text-neutral-500">{funds.length} {funds.length === 1 ? "fund" : "funds"}</span>}
      />
      {panel(manager, 0)}
      {funds.map((f) => (
        <Fragment key={f.id}>
          <OrgRow
            node={f}
            depth={1}
            canDelete={canDelete}
            inactive={inactive}
            editing={editingId === f.id}
            meta={<FundMeta fund={f} holdings={holdings} tag={fundTags.get(f.id)} />}
          />
          {panel(f, 1)}
        </Fragment>
      ))}
    </>
  );
}

function FundMeta({ fund, holdings, tag }: { fund: OrgUnitRow; holdings: FundHoldingRow[]; tag?: string }) {
  const n = holdings.filter((h) => h.fund_id === fund.id).length;
  return (
    <span className="flex shrink-0 items-center gap-2 text-xs text-neutral-500">
      {tag && <Badge tone="neutral">{tag}</Badge>}
      {n} {n === 1 ? "portfolio company" : "portfolio companies"}
    </span>
  );
}

function OrgRow({
  node,
  depth,
  canDelete,
  inactive,
  meta,
  warn,
  editing = false,
  filterFunds,
}: {
  node: OrgUnitRow | OrgUnitNode;
  depth: number;
  /** Nur Portfoliofirmen: Fonds der Wurzel-Firma für den Fonds-Filter (OrgFundFilter). */
  filterFunds?: string;
  canDelete: boolean;
  inactive: boolean;
  /** Diese Zeile ist gerade aufgeklappt (Bearbeiten in der Liste). */
  editing?: boolean;
  meta?: React.ReactNode;
  warn?: string;
}) {
  return (
    <li
      id={`u-${node.id}`}
      data-org-funds={filterFunds}
      data-org-root={filterFunds !== undefined && depth === 0 ? "1" : undefined}
      className={`flex scroll-mt-24 items-center gap-3 px-5 py-2.5 ${editing ? "bg-neutral-50/70" : ""}`} style={{ paddingLeft: 20 + depth * 20 }}>
      {depth > 0 && (
        <span aria-hidden className="select-none text-neutral-300">
          └
        </span>
      )}
      {canDelete ? (
        <Link href={editing ? "/org" : `/org?edit=${node.id}#u-${node.id}`} scroll={false} className="min-w-0 flex-1 truncate text-sm text-neutral-900 hover:underline">
          {node.name}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-neutral-900">{node.name}</span>
      )}
      {meta}
      {node.parent_id && node.ownership_pct !== null && (
        <span className="shrink-0 text-xs text-neutral-500" title="Stake held by the parent unit">
          {node.ownership_pct}%
        </span>
      )}
      {node.country_code && (
        <span className="shrink-0 font-mono text-[11px] text-neutral-400">{node.country_code}</span>
      )}
      {warn && <Badge tone="amber">{warn}</Badge>}
      {!node.is_active && <Badge tone="muted">inactive</Badge>}
      <Badge tone={KIND_TONES[node.kind]}>{KIND_LABELS[node.kind]}</Badge>
      {canDelete && (
        <Link
          href={editing ? "/org" : `/org?edit=${node.id}#u-${node.id}`}
          scroll={false}
          className="shrink-0 rounded-md px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100"
        >
          {editing ? "Close" : "Edit"}
        </Link>
      )}
      {canDelete && (
        <Link
          href={`/org?${new URLSearchParams({ ...(inactive ? { inactive: "1" } : {}), del: node.id }).toString()}`}
          className="shrink-0 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50"
          aria-label={`Delete ${node.name}`}
        >
          Delete
        </Link>
      )}
    </li>
  );
}

const TAB_LABELS: Record<CreateTab, string> = {
  manager: "Manager (GP)",
  fund: "Fund",
  company: "Portfolio company",
};

/**
 * Anlegen — ein Formular je Art, umgeschaltet über die Adresse (?neu=…). So
 * zeigt jedes Formular nur die Felder, die für diese Art Sinn ergeben, und
 * bleibt trotzdem eine Server-Komponente ohne Client-JS. Untereinheiten
 * (Tochterfirma, Geschäftseinheit, Standort) entstehen auf der Seite des
 * Unternehmens, weil sie ohne Elterneinheit nicht existieren können.
 */
function CreateOrgUnitForm({
  tab,
  managers,
  funds,
  showInactive,
  prefill,
  forceOpen = false,
}: {
  tab: CreateTab;
  managers: OrgUnitRow[];
  funds: OrgUnitRow[];
  showInactive: boolean;
  prefill: {
    f_name?: string; f_short_name?: string; f_id_system?: string; f_id_number?: string; f_pc_tier?: string;
    f_country_code?: string; f_sector_nace?: string; fund_ids?: string;
  };
  /** Nach Klick auf einen Reiter oder einem Fehler immer offen. */
  forceOpen?: boolean;
}) {
  return (
    <CollapsibleCard
      sectionKey="create"
      forceOpen={forceOpen}
      title="Create"
      subtitle="Order: manager → fund → portfolio company. Subsidiaries, business units and sites are created on the company's page."
    >
      <div className="flex gap-1 border-b border-neutral-200 px-5" role="tablist">
        {(Object.keys(TAB_LABELS) as CreateTab[]).map((t) => (
          <Link
            key={t}
            role="tab"
            aria-selected={t === tab}
            href={`/org?${new URLSearchParams({ ...(showInactive ? { inactive: "1" } : {}), neu: t }).toString()}#neu`}
            scroll={false}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              t === tab ? "border-neutral-900 font-medium text-neutral-900" : "border-transparent text-neutral-500 hover:text-neutral-900"
            }`}
          >
            {TAB_LABELS[t]}
          </Link>
        ))}
      </div>
      <CardBody>
        <span id="neu" />
        {tab === "manager" && (
          <form action={createOrgUnitAction} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="kind" value="manager" />
            <Field id="name" label="Name of the management company" required>
              <Input id="name" name="name" required maxLength={200} placeholder="e.g. Example Capital Management GmbH" defaultValue={prefill.f_name} />
            </Field>
            <Field id="country_code" label="Country">
              <CountrySelect id="country_code" defaultValue={prefill.f_country_code} />
            </Field>
            {/* Welche Fonds ein Manager verwaltet, wird am Fonds festgelegt. */}
            {/* Weitere GPs des Hauses: gleicher Mandant, gemeinsames Team. */}
            <p className="text-xs text-neutral-500 sm:col-span-2">
              {managers.length > 0
                ? "Adds a further GP (management company) to your house, e.g. a second fund manager entity. Your team manages all your GPs together; pick the GP of each fund when you create or edit the fund."
                : "Your management company (GP). Further GPs of your house can be added here later."}
            </p>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit">{managers.length > 0 ? "Add GP" : "Create manager"}</Button>
            </div>
          </form>
        )}

        {tab === "fund" && (
          <form action={createOrgUnitAction} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="kind" value="fund" />
            <Field id="name" label="Fund name" required>
              <Input id="name" name="name" required maxLength={200} placeholder="e.g. VC Fund I" defaultValue={prefill.f_name} />
            </Field>
            <Field id="short_name" label="Short name" hint="Your own tag, e.g. Fund I — shown instead of the legal name in your lists. Only your team sees it.">
              <Input id="short_name" name="short_name" maxLength={20} placeholder="e.g. Fund I" defaultValue={prefill.f_short_name} />
            </Field>
            <Field id="manager_id" label="Manager (GP)" hint={managers.length === 0 ? "No manager yet — can be set later." : undefined}>
              <Select id="manager_id" name="manager_id" defaultValue={managers.length === 1 ? managers[0].id : ""}>
                <option value="">— none —</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </Field>
            <Field id="country_code" label="Country">
              <CountrySelect id="country_code" defaultValue={prefill.f_country_code} />
            </Field>
            <div className="flex items-end justify-end">
              <Button type="submit">Create fund</Button>
            </div>
            <p className="text-xs text-neutral-500 sm:col-span-2">
              Add the fund's own KPIs or further frameworks afterwards under{" "}
              <Link href="/frameworks" className="underline">Frameworks</Link>.
            </p>
          </form>
        )}

        {tab === "company" && (
          <form action={createOrgUnitAction} className="grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="kind" value="company" />
            <div className="sm:col-span-2">
              <Field id="name" label="Company name" required>
                <Input id="name" name="name" required maxLength={200} placeholder="e.g. PortCo A" defaultValue={prefill.f_name} />
              </Field>
            </div>
            <Field id="id_system" label="Identification system" required hint="As in question 0.1.2.1 of the Invest Europe template.">
              <Select id="id_system" name="id_system" required defaultValue={prefill.f_id_system ?? "EUID"}>
                {ID_SYSTEMS.map((s) => (
                  <option key={s.code} value={s.code}>{s.label}</option>
                ))}
              </Select>
            </Field>
            <Field
              id="id_number"
              label="Identifier"
              required
              hint="e.g. EUID DEK1101R.HRB12345 (register court + HRB) or LEI. Outside the EU without LEI or D-U-N-S: “Other” with the national register or tax number. The platform uses it to detect whether the company already exists."
            >
              <Input id="id_number" name="id_number" required maxLength={60} placeholder="DEK1101R.HRB12345" defaultValue={prefill.f_id_number} />
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-sm font-medium text-neutral-800">Shareholder funds</p>
              <p className="mb-2 text-xs text-neutral-500">
                Tick several if several funds hold the company — it still answers shared questions only once.
              </p>
              {funds.length === 0 ? (
                <p className="text-xs text-amber-700">No fund yet — create a fund first.</p>
              ) : (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {funds.map((f) => (
                    <label key={f.id} className="flex items-center gap-2 text-sm text-neutral-700">
                      <input
                        type="checkbox"
                        name="fund_ids"
                        value={f.id}
                        defaultChecked={(prefill.fund_ids ?? "").split(",").includes(f.id)}
                        className="h-4 w-4 rounded border-neutral-300"
                      />
                      {f.name}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <Field id="pc_tier" label="Size class (Invest Europe)" hint="Determines the scope of the questionnaire.">
              <Select id="pc_tier" name="pc_tier" defaultValue={prefill.f_pc_tier ?? "minimum"}>
                {PC_TIERS.map((t) => (
                  <option key={t} value={t}>{PC_TIER_LABELS[t]}</option>
                ))}
              </Select>
            </Field>
            <Field id="country_code" label="Country of domicile" hint="Same list as question 0.1.3 — relevant for SFDR and the EU Taxonomy.">
              <CountrySelect id="country_code" defaultValue={prefill.f_country_code} />
            </Field>
            <Field id="sector_nace" label="NACE Rev. 2.1 class" hint="Same list as question 0.1.6.">
              <NaceSelect id="sector_nace" defaultValue={prefill.f_sector_nace} />
            </Field>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit">Create portfolio company</Button>
            </div>
          </form>
        )}
      </CardBody>
    </CollapsibleCard>
  );
}
