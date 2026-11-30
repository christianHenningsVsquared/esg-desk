import Link from "next/link";

import { SfdrClassSelect } from "@components/ui/sfdr-class-select";
import { SFDR_METRIC, paiOnFor } from "@lib/sfdr";
import type { ReactNode } from "react";

import { isTemplateFramework } from "@lib/metric-options";
import { isPaiCode } from "@lib/templates/sfdr-pai";
import { paiIndicatorList } from "@lib/templates/sfdr-pai-additional";
import { esgDb } from "@lib/db/client";
import { FrameworkMatrix, InactiveHoldings, type MatrixFramework } from "./FrameworkMatrix";
import { decodeExtras, frameworkEligibleForFund, resolveScope, unionLists } from "@lib/framework-matrix";
import { wizardCompaniesSelectAction, wizardFundAction, wizardGpAction, wizardLaunchAction, wizardPeriodAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge } from "@components/ui/badge";
import { RowGroupToggle } from "@components/ui/row-group-toggle";
import { SubmitButton } from "@components/ui/submit-button";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole, ROLE_LABELS } from "@lib/auth/session";
import { listDatapoints, listFrameworks } from "@lib/db/frameworks";
import { listHoldings, type HoldingWithCompany } from "@lib/db/holdings";
import { listHouseParents, listOrgUnits, tenantOfManager } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import { PC_TIER_LABELS, PC_TIER_TONES, type OrgUnitRow, type PcTier } from "@lib/db/types";
import { extraForTier } from "@lib/always-ask";
import { ieVersionForPeriod } from "@lib/ie-version";
import { IE_EDITIONS, IE_LATEST, type IeVersion } from "@lib/templates/invest-europe";
import { latestFte, tierName, type LatestFte } from "@lib/size-class";

export const dynamic = "force-dynamic";

const STEPS = [
  "Reporting period",
  "Manager (GP)",
  "Funds",
  "Companies & frameworks",
  "Deadline & options",
  "Sent",
] as const;

type SP = {
  /** fund: ein oder mehrere Fonds, kommagetrennt. ex: abgewählte Invest-Europe-Paare fondsId_firmenId; xm: angehakte Zusatz-Rahmenwerke (lib/framework-matrix.ts). */
  step?: string; period?: string; fund?: string; gp?: string; ex?: string; xm?: string;
  error?: string; added?: string; launched?: string; done?: string; mailed?: string; nocontact?: string;
};

const ids = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * Geführte Erhebung (§2.2). Von der Periode bis zum Versand in sechs Schritten.
 *
 * Der gesamte Zustand steht in der Adresse — keine Entwurfstabelle, keine
 * Session. Damit ist jeder Schritt teilbar, ein Reload verliert nichts, und
 * niemand muß aufräumen, wenn jemand mittendrin abbricht. Stammdaten legt der
 * Wizard nicht an; er wählt Manager, Fonds (mehrere) und Unternehmen (Teilmenge)
 * aus dem, was unter Organisation & Portfolio gepflegt ist.
 */
export default async function WizardPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const current = Math.min(Math.max(Number(sp.step ?? 1) || 1, 1), 6);

  const { session } = await getSession();
  const canRun = hasMinRole(session?.role ?? null, "admin");

  const [periods, units, frameworks, houseParents] = await Promise.all([listPeriods(), listOrgUnits({ includeInactive: true }), listFrameworks(), listHouseParents()]);
  const err = periods.error ?? units.error ?? frameworks.error;

  const period = periods.data?.find((p) => p.id === sp.period) ?? null;
  // Mehrere Manager (Schritt 2): `gp` ist kommagetrennt, in der Reihenfolge der Auswahl.
  const gps = ids(sp.gp)
    .map((id) => units.data?.find((u) => u.id === id && u.kind === "manager"))
    .filter((u): u is OrgUnitRow => Boolean(u));
  const gpParam = gps.map((g) => g.id).join(",");
  const funds = ids(sp.fund)
    .map((id) => units.data?.find((u) => u.id === id && u.kind === "fund"))
    .filter((f): f is OrgUnitRow => Boolean(f));
  const excluded = new Set(ids(sp.ex));
  // Portfolio je Fonds aus den Beteiligungen.
  const portfolios = current >= 4 && current <= 5
    ? await Promise.all(
        funds.map(async (f) => ({ fund: f, holdings: (await listHoldings(f.id, { includeExited: true })).data ?? [] })),
      )
    : [];
  // Fassung der Invest-Europe-Vorlage für die gewählte Periode (FY2026 → 2026, laufende Kampagne gewinnt).
  const ieVersion: IeVersion = period ? await ieVersionForPeriod(period.id) : IE_LATEST;
  const templateImported = (frameworks.data ?? []).some((f) => f.key === "invest_europe_pc" && f.version === ieVersion);
  // TODO 11: zuletzt gemeldete FTE je Firma — Hinweis, wenn sie zu einer anderen Größenklasse gehören.
  const ftes = current === 4 ? await latestFte([...new Set(portfolios.flatMap((p) => p.holdings.map((h) => h.company_id)))]) : new Map<string, LatestFte>();
  // Zusatz-Rahmenwerke für die Matrix (Schritt 4) und die Übersicht (Schritt 5): die fondseigenen und
  // Manager-eigenen der gewählten Fonds und die gemeinsamen, selbst angelegten (alles außer den Vorlagen).
  const ownFrameworks: MatrixFramework[] = current === 4 || current === 5
    ? (
        await Promise.all(
          (frameworks.data ?? [])
            .filter((f) =>
              f.is_active &&
              funds.some((x) => frameworkEligibleForFund({ ownerId: f.owner_org_unit_id, isTemplate: isTemplateFramework(f) }, { id: x.id, managerId: x.manager_id })),
            )
            .map(async (f) => ({
              id: f.id,
              name: f.name,
              ownerId: f.owner_org_unit_id,
              isTemplate: isTemplateFramework(f),
              count: (await listDatapoints(f.id)).data?.length ?? 0,
            })),
        )
      ).filter((f) => f.count > 0)
    : [];
  const fundParam = funds.map((f) => f.id).join(",");
  // SFDR PAI: Schalter je Fonds, vorbelegt aus der zuletzt erfassten SFDR-Einstufung (Fondsfrage 1.1.1).
  const paiFramework = (frameworks.data ?? []).find((f) => f.key === "sfdr_pai" && f.version === ieVersion && f.is_active) ?? null;
  const sfdrClass = current === 5 && paiFramework ? await latestSfdrClass(funds.map((f) => f.id)) : new Map<string, string>();

  return (
    <>
      <PageHeader
        spec="2.2"
        title="New campaign"
        subtitle="Select the reporting period, manager, funds and portfolio companies, set the scope and send. This creates the campaigns."
        action={<ButtonLink href="/requests">All campaigns</ButtonLink>}
      />

      <div className="space-y-6 px-6 py-6">
        <Stepper current={current} period={period?.id} fund={fundParam || undefined} gp={gpParam || undefined} ex={sp.ex} xm={sp.xm} />

        {sp.error && (
          <Notice tone="error" title="Failed">
            {sp.error}
          </Notice>
        )}
        {err && <DbErrorNotice error={err} />}
        {!canRun && !err && (
          <Notice tone="info">
            Only admins start campaigns. Your role: {session?.role ? ROLE_LABELS[session.role] : "none"}.
          </Notice>
        )}

        {!err && canRun && current === 1 && <StepPeriod periods={periods.data ?? []} selected={sp.period} />}
        {!err && canRun && current === 2 && (
          <StepGp period={sp.period} selected={ids(sp.gp)} candidates={(units.data ?? []).filter((u) => u.kind === "manager" && u.is_active)} />
        )}
        {!err && canRun && current === 3 && (
          <StepFund period={sp.period} gps={gps} units={units.data ?? []} selected={ids(sp.fund)} />
        )}
        {!err && canRun && current === 4 && (
          <StepCompanies
            period={sp.period} gp={gpParam || undefined} fundParam={fundParam} ex={sp.ex} xm={sp.xm} portfolios={portfolios} excluded={excluded} ftes={ftes}
            units={units.data ?? []} frameworks={ownFrameworks} ieVersion={ieVersion}
          />
        )}
        {!err && canRun && current === 5 && (
          <StepScope
            period={sp.period} fundParam={fundParam} gp={gpParam || undefined} ex={sp.ex} xm={sp.xm}
            periodLabel={period?.label ?? ""} gps={gps}
            managerOf={Object.fromEntries(funds.map((f) => [f.id, f.manager_id]))}
            portfolios={portfolios.map((p) => ({
              fund: p.fund,
              companies: p.holdings
                .filter((h) => h.is_active && h.company?.is_active)
                .map((h) => h.company as OrgUnitRow),
            }))}
            templateImported={templateImported}
            ieVersion={ieVersion}
            ownFrameworks={ownFrameworks}
            hasPai={Boolean(paiFramework)}
            sfdrClass={Object.fromEntries(sfdrClass)}
            paiDefaults={unionLists((units.data ?? []).filter((u) => u.kind === "manager" && funds.some((f) => f.manager_id && tenantOfManager(f.manager_id, houseParents) === u.id)).map((u) => u.pai_defaults ?? []))}
            alwaysAskOf={Object.fromEntries((units.data ?? []).filter((u) => u.kind === "manager").map((u) => [u.id, (units.data ?? []).find((h) => h.id === tenantOfManager(u.id, houseParents))?.always_ask ?? []]))}
          />
        )}
        {current === 6 && <StepDone launched={sp.launched} mailed={sp.mailed} noContact={sp.nocontact} />}
      </div>
    </>
  );
}

/**
 * Schrittleiste. Erreichbare Schritte sind Links — der Zustand steht ohnehin
 * in der Adresse, also genügt es, Periode/Fonds/GP mitzunehmen. Erreichbar
 * heißt: die Voraussetzungen stehen in der URL (Schritt 2–3 brauchen eine
 * Periode, 4–5 zusätzlich einen Fonds). Nach dem Versand (6) ist die Leiste
 * nur noch Anzeige; eine neue Erhebung beginnt wieder bei 1.
 */
/**
 * Adresse eines Schritts mit allem bisher Gewählten — für Schrittleiste und
 * „Back“ (2026-10-09: zurück, ohne neu anzufangen). Die Zielseite belegt
 * ihre Auswahl daraus vor.
 */
function stepHref(n: number, s: { period?: string; gp?: string; fund?: string; ex?: string; xm?: string }): string {
  const q = new URLSearchParams({ step: String(n) });
  if (s.period) q.set("period", s.period);
  if (s.gp && n >= 2) q.set("gp", s.gp);
  if (s.fund && n >= 3) q.set("fund", s.fund);
  if (s.ex && n >= 4) q.set("ex", s.ex);
  if (s.xm && n >= 4) q.set("xm", s.xm);
  return `/new?${q.toString()}`;
}

/** „Back" neben „Continue" — gleicher Knopf in allen Schritten. */
function BackLink({ href }: { href: string }) {
  return <ButtonLink href={href}>Back</ButtonLink>;
}

function Stepper({ current, period, fund, gp, ex, xm }: { current: number; period?: string; fund?: string; gp?: string; ex?: string; xm?: string }) {
  // 2 (Manager) und 3 (Fonds) brauchen nur die Periode, ab 4 auch den Fonds.
  const reachable = (n: number) =>
    current !== 6 && n !== current && n !== 6 && (n === 1 || ((n === 2 || n === 3) && !!period) || (n >= 4 && !!period && !!fund));
  const href = (n: number) => stepHref(n, { period, gp, fund, ex, xm });
  return (
    <nav aria-label="Steps">
      <ol className="flex flex-wrap gap-x-2 gap-y-1 text-xs">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const state = n < current ? "done" : n === current ? "now" : "todo";
          const text = `${n}. ${label}`;
          return (
            <li key={label} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className="text-neutral-300">›</span>}
              {reachable(n) ? (
                <Link
                  href={href(n)}
                  className={`rounded px-1 -mx-1 underline-offset-2 hover:bg-neutral-100 hover:text-neutral-900 hover:underline ${
                    state === "done" ? "text-neutral-600" : "text-neutral-500"
                  }`}
                >
                  {text}
                </Link>
              ) : (
                <span
                  aria-current={state === "now" ? "step" : undefined}
                  className={state === "now" ? "font-semibold text-neutral-900" : "text-neutral-300"}
                >
                  {text}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ─── 1 ───────────────────────────────────────────────────────────────────

function StepPeriod({ periods, selected }: { periods: { id: string; label: string; is_locked: boolean; ends_on: string }[]; selected?: string }) {
  const open = periods.filter((p) => !p.is_locked);
  // Vorauswahl: die zuletzt abgeschlossene Periode (berichtet wird rückblickend),
  // nicht einfach die neueste — sonst landet man im Herbst 2026 bei FY2026.
  const today = new Date().toISOString().slice(0, 10);
  const preset = open.filter((p) => p.ends_on < today).sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0] ?? open[0];
  return (
    <Card>
      <CardHeader
        title="1. Reporting period"
        subtitle="Periods apply to everyone — all funds and portfolio companies report on the same period. Locked periods cannot be selected."
      />
      <CardBody className="space-y-4">
        {open.length === 0 ? (
          <Notice tone="warn" title="No open period">
            Create a period once under <Link href="/periods" className="underline">Reporting periods</Link>, then
            come back here.
          </Notice>
        ) : (
          <form action={wizardPeriodAction} className="flex flex-wrap items-end gap-3">
            <div className="w-72">
              <Field id="period_id" label="Period">
                <Select id="period_id" name="period_id" defaultValue={open.some((p) => p.id === selected) ? selected : preset.id}>
                  {open.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button type="submit" variant="primary">Continue</Button>
          </form>
        )}
        <p className="text-xs text-neutral-500">
          New period? Create it under <Link href="/periods" className="underline">Reporting periods</Link>.
        </p>
      </CardBody>
    </Card>
  );
}

// ─── 3 ───────────────────────────────────────────────────────────────────

function StepFund({
  period, gps, units, selected,
}: { period?: string; gps: OrgUnitRow[]; units: OrgUnitRow[]; selected: string[] }) {
  const gpIds = gps.map((g) => g.id);
  const gpLabel = gps.map((g) => g.name).join(", ");
  const gp = gps.length > 0;
  const funds = units.filter((u) => u.kind === "fund" && u.is_active && (gp ? gpIds.includes(u.manager_id ?? "") : true));
  // Gruppiert nach Manager (in der Reihenfolge der Auswahl); ohne Manager nach Verwaltungsgesellschaft der Fonds.
  const byManager = (gp ? gps : units.filter((u) => u.kind === "manager"))
    .map((m) => ({ m: m as OrgUnitRow | null, funds: funds.filter((f) => f.manager_id === m.id) }))
    .filter((g) => g.funds.length > 0);
  const noManager = funds.filter((f) => !units.some((u) => u.kind === "manager" && u.id === f.manager_id));
  if (noManager.length > 0) byManager.push({ m: null, funds: noManager });
  const preset = selected.length > 0 ? new Set(selected) : new Set(funds.map((f) => f.id));
  return (
    <Card>
      <CardHeader
        title="3. Funds"
        subtitle={
          gp
            ? `Funds of ${gpLabel} that ask in this campaign. Each selected fund answers its fund level; its portfolio companies follow in step 4.`
            : "Funds that ask in this campaign. Each selected fund answers its fund level; its portfolio companies follow in step 4."
        }
      />
      <CardBody className="space-y-4">
        {funds.length === 0 ? (
          <Notice tone="warn" title={gp ? `${gpLabel} manage${gps.length === 1 ? "s" : ""} no fund yet` : "No fund yet"}>
            Create funds once under{" "}
            <Link href="/org?neu=fund#neu" className="underline">
              Organisation
            </Link>
            {gp ? " and assign them to the manager there" : ""}, then come back here.
          </Notice>
        ) : (
          <form action={wizardFundAction} className="space-y-4">
            <input type="hidden" name="period" value={period} />
            <input type="hidden" name="gp" value={gpIds.join(",")} />
            <div className="space-y-4">
              {byManager.map(({ m, funds: fs }) => (
                <div key={m?.id ?? "none"} className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{m?.name ?? "No manager"}</p>
                  {fs.map((f) => (
                    <label key={f.id} className="flex items-center gap-2 text-sm text-neutral-800">
                      <input
                        type="checkbox"
                        name="fund_ids"
                        value={f.id}
                        defaultChecked={preset.has(f.id)}
                        className="h-4 w-4 rounded border-neutral-300"
                      />
                      {f.name}
                    </label>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <BackLink href={stepHref(2, { period, gp: gpIds.join(",") || undefined })} />
              <Button type="submit" variant="primary">Continue</Button>
            </div>
          </form>
        )}
        <MasterDataHint />
      </CardBody>
    </Card>
  );
}

/**
 * Portfolio & Scope mit Rücksprung: die Seite zeigt „Back to New campaign" und
 * behält ihn über Save/Push hinweg — sonst war die Auswahl verloren.
 */
function portfolioHref(returnTo?: string, fundId?: string): string {
  const q = new URLSearchParams();
  if (fundId) q.set("fund", fundId);
  if (returnTo) q.set("return", returnTo);
  const s = q.toString();
  return s ? `/portfolio?${s}` : "/portfolio";
}

/** Stammdaten entstehen an genau einer Stelle — der Wizard wählt nur aus. */
function MasterDataHint({ returnTo }: { returnTo?: string }) {
  return (
    <p className="text-xs text-neutral-500">
      Managers, funds and companies are maintained under <Link href="/org" className="underline">Organisation</Link>,
      portfolio companies and size classes under <Link href={portfolioHref(returnTo)} className="underline">Portfolio &amp; Scope</Link>. The
      campaign only selects from them.
    </p>
  );
}

// ─── 4 ───────────────────────────────────────────────────────────────────

function StepCompanies({
  period, gp, fundParam, ex, xm, portfolios, excluded, ftes, units, frameworks, ieVersion,
}: {
  period?: string; gp?: string; fundParam: string; ex?: string; xm?: string;
  ftes: Map<string, LatestFte>;
  portfolios: { fund: OrgUnitRow; holdings: HoldingWithCompany[] }[];
  excluded: Set<string>;
  units: OrgUnitRow[];
  frameworks: MatrixFramework[];
  ieVersion: IeVersion;
}) {
  const activeOf = (hs: HoldingWithCompany[]) => hs.filter((h) => h.is_active && h.company?.is_active);
  const anyActive = portfolios.some((p) => activeOf(p.holdings).length > 0);
  const noTier = new Set(
    portfolios.flatMap((p) => activeOf(p.holdings).filter((h) => !h.company?.pc_tier).map((h) => h.company!.name)),
  );

  const here = stepHref(4, { period, gp, fund: fundParam, ex, xm });

  // Spalten: Manager, Fonds, Firma. Eine Firma in zwei Fonds steht unter jedem Fonds einzeln.
  const groups: { gp: { id: string; name: string }; funds: { fund: OrgUnitRow; companies: OrgUnitRow[] }[] }[] = [];
  for (const { fund, holdings } of portfolios) {
    const gpId = fund.manager_id ?? "none";
    let g = groups.find((x) => x.gp.id === gpId);
    if (!g) {
      g = { gp: { id: gpId, name: units.find((u) => u.id === fund.manager_id)?.name ?? "No manager" }, funds: [] };
      groups.push(g);
    }
    g.funds.push({ fund, companies: activeOf(holdings).map((h) => h.company as OrgUnitRow) });
  }

  return (
    <form action={wizardCompaniesSelectAction} className="space-y-6">
      <input type="hidden" name="period" value={period} />
      <input type="hidden" name="gp" value={gp ?? ""} />
      <input type="hidden" name="fund" value={fundParam} />
      {portfolios.flatMap(({ fund, holdings }) =>
        activeOf(holdings).map((h) => <input key={`${fund.id}_${h.company_id}`} type="hidden" name="all" value={`${fund.id}_${h.company_id}`} />),
      )}
      <Card>
        <CardHeader
          title="4. Companies & frameworks"
          subtitle="Tick which framework is asked of which company, per fund. Invest Europe is on for everyone, additional frameworks are off until you tick them. Click a manager, fund or framework name to tick or untick the whole group. A company ticked nowhere is not asked."
        />
        {anyActive ? (
          <FrameworkMatrix
            groups={groups} frameworks={frameworks} ieVersion={ieVersion}
            excluded={excluded} extraTicked={decodeExtras(xm)} ftes={ftes}
          />
        ) : (
          <EmptyState title="No active portfolio companies">
            Add portfolio companies under <Link href={portfolioHref(here)} className="underline">Portfolio &amp; Scope</Link>.
          </EmptyState>
        )}
        <CardBody className="space-y-1 border-t border-line">
          {portfolios.map(({ fund, holdings }) => (
            <InactiveHoldings
              key={fund.id} fund={fund.name} href={portfolioHref(here, fund.id)}
              names={holdings.filter((h) => !(h.is_active && h.company?.is_active)).map((h) => h.company?.name).filter((n): n is string => Boolean(n))}
            />
          ))}
        </CardBody>
      </Card>

      {noTier.size > 0 && (
        <Notice tone="warn" title={`${noTier.size} without size class`}>
          {[...noTier].join(", ")} — without a size class the Minimum scope applies. Set it under{" "}
          <Link href={portfolioHref(here)} className="underline">Portfolio &amp; Scope</Link>.
        </Notice>
      )}

      <div className="flex items-center justify-between gap-4">
        <MasterDataHint returnTo={here} />
        <div className="flex shrink-0 gap-2">
          <BackLink href={stepHref(3, { period, gp, fund: fundParam })} />
          {anyActive && <Button type="submit" variant="primary" className="whitespace-nowrap">Continue to deadline &amp; options</Button>}
        </div>
      </div>
    </form>
  );
}

// ─── 2 ───────────────────────────────────────────────────────────────────

function StepGp({ period, selected, candidates }: { period?: string; selected: string[]; candidates: OrgUnitRow[] }) {
  // Vorauswahl: alle aktiven Manager (bei Rückkehr die bisherige Auswahl).
  const preset = new Set(selected.length > 0 ? selected : candidates.map((c) => c.id));
  return (
    <Card>
      <CardHeader
        title="2. Managers (GP)"
        subtitle="The campaign runs top-down: managers → funds → portfolio companies. Tick one or more managers; each answers the Invest Europe sheet “GP level” once per period, even if it manages several funds."
      />
      <CardBody className="space-y-5">
        {candidates.length === 0 ? (
          <Notice tone="info" title="No manager yet">
            Managers are created once under{" "}
            <Link href="/org?neu=manager#neu" className="underline">Organisation</Link>. You can also continue
            without a manager — then the GP level is skipped.
          </Notice>
        ) : (
          <form action={wizardGpAction} className="space-y-4">
            <input type="hidden" name="period" value={period} />
            <div className="space-y-2">
              {candidates.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm text-neutral-800">
                  <input type="checkbox" name="gp_id" value={c.id} defaultChecked={preset.has(c.id)} className="h-4 w-4 rounded border-neutral-300" />
                  {c.name}
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <BackLink href={stepHref(1, { period })} />
              <Button type="submit" variant="primary">Continue</Button>
            </div>
          </form>
        )}

        <form action={wizardGpAction} className="border-t border-neutral-100 pt-4">
          <input type="hidden" name="period" value={period} />
          <input type="hidden" name="skip" value="1" />
          <button type="submit" className="text-sm text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline">
            Continue without manager — skip the GP level this time
          </button>
        </form>
        <MasterDataHint />
      </CardBody>
    </Card>
  );
}

// ─── 5 ───────────────────────────────────────────────────────────────────

function StepScope({
  period, fundParam, gp, ex, xm, periodLabel, gps, managerOf, portfolios, templateImported, ieVersion, ownFrameworks, hasPai, sfdrClass, paiDefaults, alwaysAskOf,
}: {
  /** Fassung der Invest-Europe-Vorlage dieser Periode — Fragenzahl und FTE-Grenze. */
  ieVersion: IeVersion;
  /** „Always ask“ je Manager (TODO 33): Invest-Europe-Codes, die jede Firma des Managers zusätzlich gefragt wird. */
  alwaysAskOf: Record<string, string[]>;
  /** Gewählte Manager (Schritt 2) und Manager je Fonds. */
  gps: OrgUnitRow[];
  managerOf: Record<string, string | null>;
  /** Vorauswahl der Zusatzindikatoren (Tabelle 2/3) des Managers, z. B. ["T2.4", "T3.9"]. */
  paiDefaults: string[];
  /** SFDR PAI als eigenes Rahmenwerk vorhanden → Schalter je Fonds. */
  hasPai: boolean;
  /** Zuletzt erfasste SFDR-Einstufung je Fonds (Fondsfrage 1.1.1). */
  sfdrClass: Record<string, string>;
  period?: string; fundParam: string; gp?: string; ex?: string; xm?: string;
  periodLabel: string;
  /** Aktive Firmen je Fonds (vor der Abwahl in der Matrix). */
  portfolios: { fund: OrgUnitRow; companies: OrgUnitRow[] }[];
  templateImported: boolean;
  ownFrameworks: MatrixFramework[];
}) {
  const edition = IE_EDITIONS[ieVersion];
  const pcLevel = edition.levels.find((l) => l.level === "pc")!;
  const fundLevel = edition.levels.find((l) => l.level === "fund")!;
  const gpLevel = edition.levels.find((l) => l.level === "gp")!;

  const askOf = (fundId: string) => alwaysAskOf[managerOf[fundId] ?? ""] ?? [];
  const countFor = (tier: PcTier, alwaysAsk: string[]) =>
    // Ohne den SFDR-PAI-Teil — der ist seit 2026-10-08 ein eigenes Rahmenwerk (Schalter je Fonds).
    pcLevel.datapoints.filter((d) => !isPaiCode(d.ref) && d.tiers.includes(tier)).length + extraForTier(tier, alwaysAsk, ieVersion);

  // Umfang aus der Matrix (Schritt 4): Invest-Europe-Zeile = Firmen ohne Abwahl, dazu die angehakten
  // Zusatz-Rahmenwerke. Dieselbe Prüfung wie im Versand (lib/framework-matrix.ts).
  const scope = resolveScope({
    ctx: {
      funds: portfolios.map((p) => ({ id: p.fund.id, managerId: p.fund.manager_id })),
      holdings: Object.fromEntries(portfolios.map((p) => [p.fund.id, p.companies.map((c) => c.id)])),
      frameworks: Object.fromEntries(ownFrameworks.map((f) => [f.id, { ownerId: f.ownerId, isTemplate: f.isTemplate }])),
    },
    excluded: new Set(ids(ex)),
    extras: decodeExtras(xm),
  });
  const companyOf = new Map<string, OrgUnitRow>();
  for (const p of portfolios) for (const c of p.companies) companyOf.set(c.id, c);
  const ieCompanies = (fundId: string) => (scope.ieByFund.get(fundId) ?? []).map((id) => companyOf.get(id)!).filter(Boolean);
  const extrasOf = (fundId: string) =>
    ownFrameworks
      .map((f) => ({ f, companies: scope.extraByFw.get(f.id)?.get(fundId) ?? [] }))
      .filter((x) => x.companies.length > 0);

  // Eine Firma, die von mehreren gewählten Fonds befragt wird, beantwortet Invest Europe
  // trotzdem nur einmal — gezählt wird sie deshalb einmal.
  const distinct = new Map<string, OrgUnitRow>();
  for (const p of portfolios) for (const c of ieCompanies(p.fund.id)) distinct.set(c.id, c);
  const askedAnywhere = new Set<string>();
  for (const set of scope.askedByFund.values()) set.forEach((id) => askedAnywhere.add(id));
  // Eine Firma, die zu mehreren Managern gehört, zählt mit dem Umfang des ersten Fonds, der sie fragt.
  const askOfCompany = new Map<string, string[]>();
  for (const p of portfolios) for (const c of ieCompanies(p.fund.id)) if (!askOfCompany.has(c.id)) askOfCompany.set(c.id, askOf(p.fund.id));
  const pcTotal = [...distinct.values()].reduce((a, c) => a + countFor((c.pc_tier ?? "minimum") as PcTier, askOfCompany.get(c.id) ?? []), 0);
  const extraTotal = ownFrameworks.reduce(
    (a, f) => a + f.count * [...(scope.extraByFw.get(f.id)?.values() ?? [])].reduce((n, cs) => n + cs.length, 0),
    0,
  );
  const fundsAsked = portfolios.filter((p) => (scope.askedByFund.get(p.fund.id)?.size ?? 0) > 0).length;
  const total = pcTotal + fundLevel.datapoints.length * fundsAsked + gps.length * gpLevel.datapoints.length + extraTotal;
  const nothing = askedAnywhere.size === 0;

  if (!templateImported) {
    return (
      <Notice tone="warn" title="Template missing">
        The Invest Europe template is not installed, so there are no questions to send. It comes with the platform —
        please contact the platform operator.
      </Notice>
    );
  }

  const paiFunds = hasPai ? portfolios.map(({ fund: f }) => ({ fund: f, cls: sfdrClass[f.id] ?? null })) : [];
  const th = "px-3 py-2 font-medium";
  const sub = "mb-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-500";

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="5. Deadline & options"
          subtitle="Each fund gets its own campaigns (portfolio companies, fund level, additional frameworks as ticked in step 4), plus the GP level once. A company still answers shared questions only once."
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                <th className={`${th} pl-5`}>Asked</th>
                <th className={th}>Size class</th>
                <th className={`${th} pr-5 text-right`}>Questions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {gps.length === 0 && (
                <tr>
                  <td className="px-5 py-2 font-medium text-neutral-900">GP level</td>
                  <td className="px-3 py-2 text-xs text-neutral-400">no manager selected</td>
                  <td className="px-5 py-2 text-right tabular-nums text-neutral-700">—</td>
                </tr>
              )}
              {gps.map((g) => (
                <tr key={g.id}>
                  <td className="px-5 py-2 font-medium text-neutral-900">GP level — {g.name}</td>
                  <td className="px-3 py-2 text-xs text-neutral-400">once per period</td>
                  <td className="px-5 py-2 text-right tabular-nums text-neutral-700">{gpLevel.datapoints.length}</td>
                </tr>
              ))}
              {portfolios.map(({ fund }) => {
                const companies = ieCompanies(fund.id);
                const fundExtras = extrasOf(fund.id);
                const asked = scope.askedByFund.get(fund.id)?.size ?? 0;
                if (asked === 0) return [];
                return [
                  <tr key={fund.id} className="bg-neutral-50/70">
                    <td className="px-5 py-2">
                      {/* Firmen des Fonds auf-/zuklappbar, standardmäßig zu. */}
                      <RowGroupToggle group={`fund-${fund.id}`} label={fund.name} />
                      <span className="ml-2 text-xs text-neutral-500">
                        {asked} {asked === 1 ? "company" : "companies"}
                        {fundExtras.length > 0 ? ` · ${fundExtras.length} additional ${fundExtras.length === 1 ? "framework" : "frameworks"}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs text-neutral-400">fund level</td>
                    <td className="px-5 py-2 text-right tabular-nums text-neutral-700">{fundLevel.datapoints.length}</td>
                  </tr>,
                  ...companies.map((c) => {
                    const tier = (c.pc_tier ?? "minimum") as PcTier;
                    return (
                      <tr key={`${fund.id}-${c.id}`} data-row-group={`fund-${fund.id}`} hidden>
                        <td className="py-2 pl-9 pr-3 text-neutral-700">{c.name}</td>
                        <td className="px-3 py-2">
                          {c.pc_tier ? (
                            <Badge tone={PC_TIER_TONES[tier]}>{PC_TIER_LABELS[tier]}</Badge>
                          ) : (
                            <Badge tone="neutral">no size class → Minimum</Badge>
                          )}
                        </td>
                        <td className="px-5 py-2 text-right tabular-nums text-neutral-700">
                          {countFor(tier, askOf(fund.id))}
                          {extraForTier(tier, askOf(fund.id), ieVersion) > 0 && (
                            <span className="ml-1 text-[11px] text-blue-700" title="Asked of every company by your investor (Frameworks & metrics → Invest Europe — Portfolio Company → Always ask)">
                              incl. +{extraForTier(tier, askOf(fund.id), ieVersion)} always asked
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  }),
                  ...fundExtras.map(({ f, companies: cs }) => (
                    <tr key={`${fund.id}-x-${f.id}`} data-row-group={`fund-${fund.id}`} hidden>
                      <td className="py-2 pl-9 pr-3 text-neutral-700">
                        {f.name}
                        <span className="ml-2 text-xs text-neutral-500">{cs.map((id) => companyOf.get(id)?.name).filter(Boolean).join(", ")}</span>
                      </td>
                      <td className="px-3 py-2 text-xs text-neutral-400">additional framework, {cs.length} {cs.length === 1 ? "company" : "companies"}</td>
                      <td className="px-5 py-2 text-right tabular-nums text-neutral-700">{f.count} per company</td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-neutral-200">
                <td colSpan={2} className="px-5 py-2.5 text-neutral-700">
                  Total for <strong>{periodLabel}</strong>
                  <span className="text-neutral-500">
                    {" "}— {askedAnywhere.size} {askedAnywhere.size === 1 ? "company" : "companies"}, {fundsAsked} {fundsAsked === 1 ? "fund" : "funds"}
                    {hasPai ? ", without SFDR PAIs" : ""}
                  </span>
                </td>
                <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-neutral-900">≈ {total}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      <Card>
        <CardHeader title="Send" />
        <form action={wizardLaunchAction}>
          <input type="hidden" name="period" value={period} />
          <input type="hidden" name="fund" value={fundParam} />
          <input type="hidden" name="gp" value={gp ?? ""} />
          <input type="hidden" name="ex" value={ex ?? ""} />
          <input type="hidden" name="xm" value={xm ?? ""} />

          <CardBody className="space-y-6">
            <section>
              <p className={sub}>Campaign</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="title" label="Campaign title">
                  <Input id="title" name="title" defaultValue="ESG survey" maxLength={120} />
                </Field>
                <Field id="due_on" label="Deadline">
                  <Input id="due_on" name="due_on" type="date" />
                </Field>
              </div>
            </section>

            <section className="border-t border-neutral-100 pt-5">
              <p className={sub}>Included</p>
              <div className="space-y-3">
                {gps.map((g) => (
                  <Check key={g.id} id={`include_gp_${g.id}`} name={`include_gp_${g.id}`} label={`GP questions to ${g.name}`}>
                    If a GP campaign for {g.name} is already running in this period, it is reused instead of created twice.
                  </Check>
                ))}
                <Check id="carry_forward" name="carry_forward" label="Suggest last period's values">
                  Only pre-fills the input field. No value is set, nothing counts as answered.
                </Check>
              </div>
            </section>

            {hasPai && (
              <section className="border-t border-neutral-100 pt-5">
                <p className={sub}>SFDR PAIs</p>
                <p className="mb-3 text-xs text-neutral-500">
                  Choose per fund which tables are asked. Table 1 (all mandatory PAIs) goes to the portfolio companies
                  regardless of size class; metrics Invest Europe already asks (e.g. Scope 1) are answered only once.
                  Pre-selected from the fund&apos;s SFDR classification (fund question 1.1.1): on for Article 8 and 9 and when
                  not recorded yet, off for Article 6. Not recorded yet? Choose it in the table — it is saved as the fund&apos;s
                  answer to 1.1.1 when you send the campaign.
                </p>
                <div className="overflow-x-auto rounded-lg border border-neutral-200">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                        <th className="px-3 py-2 font-medium">Fund</th>
                        <th className="px-3 py-2 font-medium">SFDR classification</th>
                        <th className="px-3 py-2 text-center font-medium">Table 1</th>
                        <th className="px-3 py-2 text-center font-medium">Table 2</th>
                        <th className="px-3 py-2 text-center font-medium">Table 3</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {paiFunds.map(({ fund: f, cls }) => {
                        const on = paiOnFor(cls);
                        return (
                          <tr key={f.id}>
                            <td className="px-3 py-2 text-neutral-800">{f.name}</td>
                            <td className="px-3 py-2">
                              {cls ? <Badge tone="blue">{cls}</Badge> : <SfdrClassSelect fundId={f.id} fundName={f.name} />}
                            </td>
                            {([["pai", "Table 1"], ["pai_t2", "Table 2"], ["pai_t3", "Table 3"]] as const).map(([prefix, label]) => (
                              <td key={prefix} className="px-3 py-2 text-center">
                                <label htmlFor={`${prefix}_${f.id}`} className="sr-only">{label} for {f.name}</label>
                                <input
                                  id={`${prefix}_${f.id}`}
                                  name={`${prefix}_${f.id}`}
                                  type="checkbox"
                                  defaultChecked={on}
                                  className="h-4 w-4 rounded border-neutral-300"
                                />
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50/60 p-4">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-neutral-800">Additional PAI indicators (Tables 2 and 3)</p>
                    <p className="text-[11px] text-neutral-500">
                      <span className="text-emerald-700">green</span> = no extra question, covered by Invest Europe ·{" "}
                      <span className="text-amber-700">from Intermediate</span> = extra question only for companies under {edition.minimumBelowFte} FTE
                    </p>
                  </div>
                  <p className="mb-3 text-xs text-neutral-500">
                    Choose at least one environmental (Table 2) and one social (Table 3) indicator for the PAI statement. The
                    selection applies to every fund with Table 2 or 3 ticked above. Pre-selected: your default selection
                    (Frameworks &amp; metrics → SFDR PAI Table 2/3) and everything Invest Europe already covers.
                  </p>
                  <div className="grid gap-x-8 gap-y-1 lg:grid-cols-2">
                    {(["sfdr_pai_t2", "sfdr_pai_t3"] as const).map((key) => (
                      <div key={key}>
                        <p className={sub}>{key === "sfdr_pai_t2" ? "Table 2 – Environment" : "Table 3 – Social"}</p>
                        {paiIndicatorList(key).map((ind) => (
                          <label key={ind.id} className="flex items-start gap-2 py-0.5 text-xs text-neutral-700">
                            <input type="checkbox" name="pai_ind" value={ind.id} defaultChecked={ind.ie === "all" || paiDefaults.includes(ind.id)} className="mt-0.5 h-3.5 w-3.5 rounded border-neutral-300" />
                            <span className={ind.ie === "all" ? "text-emerald-800" : ""}>
                              <span className="font-mono text-neutral-400">{ind.id}</span> {ind.name}
                              {ind.ie === "from_intermediate" && <span className="ml-1.5 text-amber-700">from Intermediate</span>}
                            </span>
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </CardBody>

          <CardBody className="flex flex-wrap items-center justify-between gap-4 border-t border-neutral-100">
            <p className="max-w-2xl text-xs text-neutral-500">
              “Send campaign” opens the campaigns, makes the questions visible to the companies and e-mails their admins.
              For past data, “Create without sending” sets up the campaigns closed and without e-mails, then lets you
              upload a filled Invest Europe workbook.
            </p>
            <div className="flex shrink-0 gap-2">
              <BackLink href={stepHref(4, { period, gp, fund: fundParam, ex, xm })} />
              <SubmitButton disabled={nothing} name="mode" value="import" variant="secondary" pendingLabel="Creating …">
                Create without sending — import data
              </SubmitButton>
              <SubmitButton disabled={nothing} pendingLabel="Sending …">Send campaign</SubmitButton>
            </div>
          </CardBody>
        </form>
      </Card>
    </div>
  );
}

/** Ankreuzfeld mit Erläuterung darunter — einheitlich für alle Optionen im Schritt „Send“. */
function Check({ id, name, value, label, children }: { id: string; name: string; value?: string; label: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-sm text-neutral-800">
      <input id={id} name={name} value={value} type="checkbox" defaultChecked className="mt-0.5 h-4 w-4 rounded border-neutral-300" />
      <span>
        {label}
        <span className="block text-xs text-neutral-500">{children}</span>
      </span>
    </label>
  );
}


// ─── 6 ───────────────────────────────────────────────────────────────────

function StepDone({ launched, mailed, noContact }: { launched?: string; mailed?: string; noContact?: string }) {
  const missing = (noContact ?? "").split("|").filter(Boolean);
  const counts = (launched ?? "").split(",").filter(Boolean);
  const total = counts.reduce((a, c) => a + (Number(c) || 0), 0);
  return (
    <Card>
      <CardHeader title="6. Sent" />
      <CardBody className="space-y-4">
        <Notice tone="success" title="Campaign is running">
          {counts.length} {counts.length === 1 ? "campaign" : "campaigns"} created and opened, {total} questions sent.
        </Notice>
        <p className="text-sm leading-relaxed text-neutral-600">
          The company admins can now answer and assign questions to their colleagues. Submitted answers appear
          in your review queue.
          {mailed !== undefined && (
            <>
              {" "}
              {Number(mailed) === 1 ? "1 email" : `${Number(mailed) || 0} emails`} to company admins (see{" "}
              <Link href="/emails" className="underline">Email log</Link>).
            </>
          )}
        </p>
        {missing.length > 0 && (
          <Notice tone="warn" title="No company admin yet">
            {missing.join(", ")} {missing.length === 1 ? "has" : "have"} no company admin, so nobody was notified. Invite one
            under Team &amp; Access → Portfolio contacts – the questions are waiting for them.
          </Notice>
        )}
        <div className="flex gap-2">
          <ButtonLink href="/requests" variant="primary">Go to campaigns</ButtonLink>
          <ButtonLink href="/tasks">Review queue</ButtonLink>
        </div>
      </CardBody>
    </Card>
  );
}

/** Zuletzt erfasste SFDR-Einstufung je Fonds (Fondsfrage 1.1.1 „Article 6/8/9 …"). */
async function latestSfdrClass(fundIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (fundIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("metric_values")
    .select("org_unit_id, value_json, metrics!inner(key), reporting_periods!inner(ends_on)")
    .eq("metrics.key", SFDR_METRIC)
    .in("org_unit_id", fundIds);
  const rows = ((data ?? []) as unknown as { org_unit_id: string; value_json: unknown; reporting_periods: { ends_on: string } }[])
    .filter((r) => typeof r.value_json === "string")
    .sort((a, b) => b.reporting_periods.ends_on.localeCompare(a.reporting_periods.ends_on));
  for (const r of rows) if (!out.has(r.org_unit_id)) out.set(r.org_unit_id, r.value_json as string);
  return out;
}
