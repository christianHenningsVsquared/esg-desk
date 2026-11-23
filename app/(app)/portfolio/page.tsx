import Link from "next/link";

import { saveStakesAction } from "./actions";
import { TierSelect } from "./tier-select";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { Button, ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession, hasMinRole } from "@lib/auth/session";
import { listFunds, listHoldings, listStakes, listValuations } from "@lib/db/holdings";
import { pushDateValue, pushDatesFor } from "@lib/push-dates";
import { latestFte, tierName } from "@lib/size-class";
import { listPeriods } from "@lib/db/periods";
import { listFundTags } from "@lib/db/org-units";
import { safeReturn } from "@lib/return-to";

export const dynamic = "force-dynamic";

/** Quote mit zwei Nachkommastellen. */
function pct2(v: number | string | null): string {
  return v === null ? "" : Number(v).toFixed(2);
}

/** EUR → „1.25" (EUR Mio., zwei Nachkommastellen). */
function eurM(v: number | string | null): string {
  return v === null ? "" : (Number(v) / 1_000_000).toFixed(2);
}

/** „31 Dec 2025" */
function day(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * Reiter „Shareholding & Scope": Beteiligungsquote je Fonds und
 * Portfoliofirma, dazu die Größenklasse (Scope/FTE-Level) der Firma. Im Feld steht immer der zuletzt eingegebene Wert; „Push"
 * friert die Werte auf einen Jahresstichtag ein — Aggregationen dieser Periode
 * (und später PCAF) nutzen genau diese Werte.
 */
export default async function ShareholdingsPage({
  searchParams,
}: {
  searchParams: Promise<{ fund?: string; saved?: string; pushed?: string; scope?: string; error?: string; added?: string; return?: string }>;
}) {
  const sp = await searchParams;
  // Aus „New campaign" gekommen: Rücksprung anbieten und über alle Formulare mitnehmen.
  const returnTo = safeReturn(sp.return);
  const returnInput = returnTo ? <input type="hidden" name="return" value={returnTo} /> : null;
  const { session } = await getSession();
  const canWrite = hasMinRole(session?.role ?? null, "admin");
  // Scope ist Stammdaten der Firma — wie in Organisation & Portfolio nur für Admins.
  const canSetScope = hasMinRole(session?.role ?? null, "admin");

  const [funds, periods, fundTags] = await Promise.all([listFunds(), listPeriods(), listFundTags()]);
  const fund = (funds.data ?? []).find((f) => f.id === sp.fund) ?? funds.data?.[0] ?? null;
  // Eigenes Fonds-Kürzel statt des langen Firmennamens, sofern gesetzt (wie in Organisation, 2026-11-04).
  const fundLabel = (f: { id: string; name: string }) => fundTags.get(f.id) ?? f.name;
  const holdings = fund ? await listHoldings(fund.id) : { data: [], error: null };
  const rows = (holdings.data ?? []).slice().sort((a, b) => (a.company?.name ?? "").localeCompare(b.company?.name ?? ""));
  const [stakes, valuations, ftes] = await Promise.all([
    listStakes(rows.map((h) => h.id)),
    listValuations(rows.map((h) => h.id)),
    latestFte(rows.map((h) => h.company_id)),
  ]);

  // Stichtage: je Berichtsperiode das Jahresende (Shareholding + Werte) und die
  // Quartalsenden (nur Fair Value / Unternehmenswert), neueste zuerst.
  const yearly = (periods.data ?? []).slice().sort((a, b) => b.ends_on.localeCompare(a.ends_on));
  const dates = yearly.flatMap((p) => pushDatesFor(p));
  const pushedStakePeriods = new Set((stakes.data ?? []).map((s) => s.period_id));
  const pushedValueDates = new Set((valuations.data ?? []).map((v) => v.as_of));
  const isPushed = (d: (typeof dates)[number]) => pushedValueDates.has(d.date) || (d.yearEnd && pushedStakePeriods.has(d.periodId));
  // Spalten nur für schon gepushte Stichtage.
  const pushedDates = dates.filter(isPushed);
  const stakeOf = (holdingId: string, periodId: string) =>
    (stakes.data ?? []).find((s) => s.holding_id === holdingId && s.period_id === periodId);
  const valueOf = (holdingId: string, date: string) =>
    (valuations.data ?? []).find((v) => v.holding_id === holdingId && v.as_of === date);
  const today = new Date().toISOString().slice(0, 10);
  const defaultDate = dates.find((d) => d.date <= today) ?? dates[0];

  return (
    <>
      <PageHeader
        spec="2.1"
        title="Portfolio & Scope"
        subtitle="Portfolio, ownership, values and scope (size class) per fund. The fields always show the last value entered; push them to a reporting date so that the ESG reporting uses them."
        action={
          (funds.data ?? []).length > 0 ? (
            <form action="/portfolio" className="flex items-end gap-2">
              {returnInput}
              <div>
                <label htmlFor="fund" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Fund
                </label>
                <AutoSubmitSelect id="fund" name="fund" compact defaultValue={fund?.id} className="w-64">
                  {(funds.data ?? []).map((f) => (
                    <option key={f.id} value={f.id}>{fundLabel(f)}</option>
                  ))}
                </AutoSubmitSelect>
              </div>
            </form>
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6">
        {returnTo && (
          <Notice tone="info" title="Opened from New campaign">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Your campaign selection is kept. Save your changes here, then go back.</span>
              <ButtonLink href={returnTo} variant="primary">Back to New campaign</ButtonLink>
            </div>
          </Notice>
        )}
        {sp.error && <Notice tone="error" title="Not saved">{sp.error}</Notice>}
        {sp.saved && <Notice tone="success">{sp.saved === "0" ? "No changes." : `${sp.saved} ${sp.saved === "1" ? "change" : "changes"} saved.`}</Notice>}
        {sp.pushed && (
          <Notice tone="success">
            {sp.scope === "values" ? "Fair values and company values" : "Ownership, fair values and company values"} pushed to {day(sp.pushed)} —
            replaces any earlier push to that date; the reporting now uses these values.
          </Notice>
        )}
        {funds.error && <DbErrorNotice error={funds.error} />}
        {holdings.error && <DbErrorNotice error={holdings.error} />}

        {!fund ? (
          <Card>
            <EmptyState title="No funds yet">
              Create a fund under <Link href="/org?neu=fund#neu" className="underline">Organisation</Link> first.
            </EmptyState>
          </Card>
        ) : (
          <form action={saveStakesAction}>
            <input type="hidden" name="fund_id" value={fund.id} />
            {returnInput}
            <Card>
              <CardHeader
                title={`Portfolio of ${fundLabel(fund)}`}
                subtitle={`${rows.length} ${rows.length === 1 ? "company" : "companies"}. Fair value and company value in EUR m. Pushed reporting dates are shown on the right (ownership, then fair value / company value); a new push replaces the old one. Quarter ends carry the values only — the SFDR PAI statement averages them. Scope applies to the company for all its investors and to new campaigns.`}
              />
              {rows.length === 0 ? (
                <EmptyState title="No portfolio companies">
                  Companies are created and assigned to funds under <Link href="/org?neu=company#neu" className="underline">Organisation</Link>.
                </EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                        <th className="px-5 py-2 font-medium">Company</th>
                        <th className="px-3 py-2 font-medium">Scope (size class)</th>
                        <th className="px-3 py-2 font-medium">Current ownership</th>
                        <th className="px-3 py-2 font-medium" title="Current value of the fund's stake at the reporting date (NAV), in EUR m. Weights the fund's SFDR PAI indicators.">
                          Fair value
                        </th>
                        <th
                          className="px-3 py-2 font-medium"
                          title="Enterprise value including cash (EVIC) of the company: equity value plus debt, in EUR m. Fair value ÷ company value is the fund's share of the company's emissions (SFDR PAI 1 and 2) — not the same as the ownership because of liquidation preferences."
                        >
                          Company value (EVIC)
                        </th>
                        {pushedDates.map((d) => (
                          <th key={d.date} className="px-3 py-2 text-right font-medium">
                            {day(d.date)}
                            <span className="ml-1 normal-case tracking-normal text-neutral-400">
                              ({d.periodLabel}{d.yearEnd ? "" : `, Q${d.quarter}`})
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {rows.map((h) => (
                        <tr key={h.id}>
                          <td className="px-5 py-2.5">
                            <Link href={`/org?edit=${h.company_id}#u-${h.company_id}`} className="text-neutral-900 hover:underline">
                              {h.company?.name ?? h.company_id}
                            </Link>
                          </td>
                          <td className="px-3 py-2">
                            <label htmlFor={`tier_${h.company_id}`} className="sr-only">Scope of {h.company?.name}</label>
                            <TierSelect
                              id={`tier_${h.company_id}`}
                              name={`tier_${h.company_id}`}
                              defaultValue={h.company?.pc_tier ?? ""}
                              disabled={!canSetScope}
                            />
                            {/* TODO 11: zuletzt gemeldete FTE neben der Klasse; gelb, wenn sie zu einer anderen gehören. */}
                            {(() => {
                              const f = ftes.get(h.company_id);
                              if (!f) return null;
                              const off = f.suggested !== h.company?.pc_tier;
                              return (
                                <p className={`mt-1 text-[11px] ${off ? "text-amber-700" : "text-neutral-400"}`}>
                                  Last reported {f.fte.toLocaleString("en-GB")} FTE ({f.periodLabel}){off ? ` → ${tierName(f.suggested)}` : ""}
                                </p>
                              );
                            })()}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <label htmlFor={`pct_${h.id}`} className="sr-only">Ownership of {h.company?.name} in %</label>
                              <Input
                                id={`pct_${h.id}`}
                                name={`pct_${h.id}`}
                                compact
                                inputMode="decimal"
                                defaultValue={pct2(h.ownership_pct)}
                                placeholder="—"
                                disabled={!canWrite}
                                className="w-24 text-right"
                              />
                              <span className="text-xs text-neutral-400">%</span>
                            </div>
                          </td>
                          {(["fv", "cv"] as const).map((k) => (
                            <td key={k} className="px-3 py-2">
                              <div className="flex items-center gap-1.5">
                                <label htmlFor={`${k}_${h.id}`} className="sr-only">
                                  {k === "fv" ? "Fair value" : "Company value"} of {h.company?.name} in EUR m
                                </label>
                                <Input
                                  id={`${k}_${h.id}`}
                                  name={`${k}_${h.id}`}
                                  compact
                                  inputMode="decimal"
                                  defaultValue={eurM(k === "fv" ? h.fair_value_eur : h.company_value_eur)}
                                  placeholder="—"
                                  disabled={!canWrite}
                                  className="w-24 text-right"
                                />
                                <span className="text-xs text-neutral-400">€m</span>
                              </div>
                            </td>
                          ))}
                          {pushedDates.map((d) => {
                            const st = d.yearEnd ? stakeOf(h.id, d.periodId) : undefined;
                            const v = valueOf(h.id, d.date);
                            return (
                              <td key={d.date} className="px-3 py-2 text-right tabular-nums text-neutral-700">
                                {d.yearEnd &&
                                  (st ? (
                                    <div>{st.ownership_pct === null ? "—" : `${pct2(st.ownership_pct)} %`}</div>
                                  ) : (
                                    <div className="text-neutral-300">not pushed</div>
                                  ))}
                                {v ? (
                                  <div className="text-xs text-neutral-500">
                                    {v.fair_value_eur === null ? "—" : eurM(v.fair_value_eur)} / {v.company_value_eur === null ? "—" : eurM(v.company_value_eur)} €m
                                  </div>
                                ) : (
                                  <div className="text-xs text-neutral-300">values not pushed</div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {canWrite && rows.length > 0 && (
                <CardBody className="flex flex-wrap items-end justify-between gap-4 border-t border-neutral-100">
                  <Button type="submit" name="intent" value="save" variant="secondary">
                    Save
                  </Button>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label htmlFor="push_date" className="mb-1 block text-xs font-medium text-neutral-700">
                        Reporting date
                      </label>
                      <Select id="push_date" name="push_date" defaultValue={defaultDate ? pushDateValue(defaultDate) : undefined} className="w-96">
                        {dates.map((d) => (
                          <option key={pushDateValue(d)} value={pushDateValue(d)}>
                            {day(d.date)} ({d.periodLabel}, {d.yearEnd ? "year-end: all values" : `Q${d.quarter}: fair and company value only`})
                            {isPushed(d) ? " — replaces earlier push" : ""}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button type="submit" name="intent" value="push">
                      Push to reporting date
                    </Button>
                  </div>
                </CardBody>
              )}
            </Card>
          </form>
        )}
        {/* Zuordnen und Entfernen nur in Organisation — hier nur der Hinweis. */}
        {fund && canSetScope && (
          <p className="text-xs text-neutral-500">
            Which companies a fund holds is managed under <Link href="/org" className="underline">Organisation</Link> (edit a
            company and tick its funds).
          </p>
        )}
      </div>
    </>
  );
}
