import Link from "next/link";

import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { ButtonLink } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Textarea } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { SubmitButton } from "@components/ui/submit-button";
import { getSession, hasMinRole } from "@lib/auth/session";
import { PAI_SECTIONS, listPaiTexts, type PaiText } from "@lib/db/pai-texts";
import { savePaiTextsAction } from "./actions";
import { listFunds } from "@lib/db/holdings";
import { listPeriods } from "@lib/db/periods";
import { fundPai, type FundPai, type PaiRow } from "@lib/fund-calc";
import { PAI_TABLE_TITLE, paiDay, paiNum } from "@lib/pai-format";

export const dynamic = "force-dynamic";

// Gemeinsam mit der Druckansicht (/print/pai).
const day = paiDay;
const num = paiNum;
const TABLE_TITLE = PAI_TABLE_TITLE;

/**
 * SFDR-PAI-Erklärung je Fonds und Periode (TODO 36, 2026-10-09):
 * Tabelle 1 vollständig, aus Tabelle 2 und 3 die abgefragten Indikatoren.
 * Gerechnet aus Portfolio & Scope (Fair Value, Unternehmenswert je Stichtag)
 * und den vom eigenen Mandanten freigegebenen Firmenantworten — lib/fund-calc.ts.
 */
export default async function PaiStatementPage({
  searchParams,
}: {
  searchParams: Promise<{ fund?: string; period?: string; saved?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const { session } = await getSession();
  // Freitext (TODO 43) schreiben ab analyst — wie die übrigen Angaben des VC-Teams.
  const canEdit = hasMinRole(session?.role ?? null, "admin");
  const [funds, periods] = await Promise.all([listFunds(), listPeriods()]);
  const sorted = (periods.data ?? []).slice().sort((a, b) => b.ends_on.localeCompare(a.ends_on));
  const today = new Date().toISOString().slice(0, 10);
  const fund = (funds.data ?? []).find((f) => f.id === sp.fund) ?? funds.data?.[0] ?? null;
  const period = sorted.find((p) => p.id === sp.period) ?? sorted.find((p) => p.ends_on <= today) ?? sorted[0] ?? null;
  const previous = period ? sorted.find((p) => p.ends_on < period.starts_on) ?? null : null;

  const [cur, prev] = fund && period
    ? await Promise.all([fundPai(fund.id, period.id), previous ? fundPai(fund.id, previous.id) : Promise.resolve(null)])
    : [null, null];
  const texts = fund && period && cur ? (await listPaiTexts(fund.id, period.id)).data ?? new Map<string, PaiText>() : new Map<string, PaiText>();

  return (
    <>
      <PageHeader
        spec="2.8"
        title="PAI statement"
        subtitle="Principal adverse impacts per fund (SFDR RTS Annex I), calculated from Portfolio & Scope (fair value, company value per reporting date) and the company answers your team approved."
        action={
          (funds.data ?? []).length > 0 ? (
            <form action="/pai" className="flex items-end gap-2">
              <div>
                <label htmlFor="fund" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Fund
                </label>
                <AutoSubmitSelect id="fund" name="fund" compact defaultValue={fund?.id} className="w-56">
                  {(funds.data ?? []).map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </AutoSubmitSelect>
              </div>
              <div>
                <label htmlFor="period" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Period
                </label>
                <AutoSubmitSelect id="period" name="period" compact defaultValue={period?.id} className="w-32">
                  {sorted.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </AutoSubmitSelect>
              </div>
            </form>
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6">
        {funds.error && <DbErrorNotice error={funds.error} />}
        {sp.error && <Notice tone="error" title="Not saved">{sp.error}</Notice>}
        {sp.saved && <Notice tone="success">Statement texts saved.</Notice>}
        {!fund || !period ? (
          <Card>
            <EmptyState title="No fund or period yet">
              Funds are created under <Link href="/org" className="underline">Organisation</Link>, periods under{" "}
              <Link href="/periods" className="underline">Reporting periods</Link>.
            </EmptyState>
          </Card>
        ) : !cur ? (
          <Notice tone="warn" title={`No values for ${fund.name} in ${period.label}`}>
            The statement is calculated from the fair values and company values pushed in{" "}
            <Link href={`/portfolio?fund=${fund.id}`} className="underline">Portfolio &amp; Scope</Link>. Push them to the
            reporting date (and ideally to the quarter ends) of {period.label} first.
          </Notice>
        ) : (
          <form action={savePaiTextsAction} className="space-y-6">
            <input type="hidden" name="fund_id" value={fund.id} />
            <input type="hidden" name="period_id" value={period.id} />
            <Basis
              pai={cur}
              fundId={fund.id}
              exportHref={`/pai/xlsx?${new URLSearchParams({ fund: fund.id, period: period.id }).toString()}`}
              printHref={`/print/pai?${new URLSearchParams({ fund: fund.id, period: period.id }).toString()}`}
            />
            {([1, 2, 3] as const).map((t) => (
              <IndicatorTable
                key={t}
                table={t}
                rows={cur.rows.filter((r) => r.table === t)}
                prev={prev}
                periodLabel={period.label}
                prevLabel={previous?.label ?? null}
                texts={texts}
                canEdit={canEdit}
              />
            ))}
            <Card>
              <CardHeader title="Statement texts" subtitle="Sections of the RTS template (Annex I, Table 1) that do not come from company data." />
              <CardBody className="space-y-4">
                {PAI_SECTIONS.map((sec) => (
                  <div key={sec.key}>
                    <label htmlFor={`s:${sec.key}`} className="mb-1 block text-xs font-medium text-neutral-700">{sec.title}</label>
                    {canEdit ? (
                      <Textarea id={`s:${sec.key}`} name={`s:${sec.key}`} rows={3} defaultValue={texts.get(sec.key)?.explanation ?? ""} />
                    ) : (
                      <p className="whitespace-pre-wrap text-sm text-neutral-700">{texts.get(sec.key)?.explanation ?? "—"}</p>
                    )}
                  </div>
                ))}
              </CardBody>
              {canEdit && (
                <CardBody className="flex justify-end border-t border-neutral-100">
                  <SubmitButton pendingLabel="Saving …">Save texts</SubmitButton>
                </CardBody>
              )}
            </Card>
          </form>
        )}
      </div>
    </>
  );
}

function Basis({ pai, fundId, exportHref, printHref }: { pai: FundPai; fundId: string; exportHref: string; printHref: string }) {
  const gaps = [
    pai.gaps.noValuation.length > 0 && `No fair value at the last reporting date: ${pai.gaps.noValuation.join(", ")}.`,
    pai.gaps.noApprovedData.length > 0 && `No approved answers yet: ${pai.gaps.noApprovedData.join(", ")} — counted in the value of all investments, not in the indicators.`,
    pai.gaps.noFx.length > 0 && `No ECB rate for: ${pai.gaps.noFx.join(", ")} — amounts in that currency are left out.`,
  ].filter(Boolean) as string[];
  return (
    <Card>
      <CardHeader
        title="Basis"
        action={
          <div className="flex items-center gap-2">
            {/* Druckansicht im Aufbau der RTS-Vorlage → „Als PDF speichern“ (2026-10-09). */}
            <ButtonLink href={printHref} newTab>Print / PDF</ButtonLink>
            <ButtonLink href={exportHref}>Export (Excel)</ButtonLink>
          </div>
        }
        subtitle={
          pai.averaged
            ? `Average of ${pai.dates.length} reporting dates: ${pai.dates.map(day).join(", ")} (RTS Art. 6(3)).`
            : `Only the reporting date ${day(pai.dates[0])} — push the quarter ends in Portfolio & Scope to average over 31 Mar, 30 Jun, 30 Sep and 31 Dec.`
        }
      />
      <CardBody className="space-y-2 text-sm text-neutral-700">
        <p>
          Value of all investments (fair value{pai.averaged ? ", average" : ""}):{" "}
          <strong>{pai.totalValueEur === null ? "—" : `${(pai.totalValueEur / 1e6).toLocaleString("en-GB", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} M€`}</strong>.
          Company data: annual answers of {pai.periodLabel}, approved by your team; amounts in other currencies at the ECB reference rate of the
          period end. Attribution = fair value ÷ company value (EVIC) from{" "}
          <Link href={`/portfolio?fund=${fundId}`} className="underline">Portfolio &amp; Scope</Link>.
        </p>
        {gaps.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-800">
            {gaps.map((g) => <li key={g}>{g}</li>)}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}


function IndicatorTable({
  table, rows, prev, periodLabel, prevLabel, texts, canEdit,
}: {
  table: 1 | 2 | 3; rows: PaiRow[]; prev: FundPai | null; periodLabel: string; prevLabel: string | null;
  /** Freitext je Zeile (TODO 43). */
  texts: Map<string, PaiText>;
  canEdit: boolean;
}) {
  if (rows.length === 0) {
    return (
      <Card>
        <CardHeader title={TABLE_TITLE[table]} subtitle="No indicator of this table was asked in this period's campaigns of the fund." />
      </Card>
    );
  }
  const themes = [...new Set(rows.map((r) => r.theme))];
  return (
    <Card>
      <CardHeader
        title={TABLE_TITLE[table]}
        subtitle={table === 1 ? "All 14 mandatory indicators." : "The indicators asked in this period's campaigns of the fund, plus those Invest Europe always covers."}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
              <th className="px-5 py-2 font-medium">Adverse sustainability indicator</th>
              <th className="px-3 py-2 font-medium">Metric</th>
              <th className="px-3 py-2 text-right font-medium">Impact {periodLabel}</th>
              <th className="px-3 py-2 text-right font-medium">{prevLabel ? `Impact ${prevLabel}` : "Previous year"}</th>
              <th className="px-3 py-2 font-medium">Coverage</th>
              <th className="px-3 py-2 font-medium">Explanation</th>
              <th className="px-3 py-2 font-medium">Actions taken, planned and targets</th>
            </tr>
          </thead>
          {themes.map((theme) => (
            <tbody key={theme} className="divide-y divide-neutral-100">
              {table === 1 && (
                <tr className="bg-neutral-50">
                  <td colSpan={7} className="px-5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{theme}</td>
                </tr>
              )}
              {rows.filter((r) => r.theme === theme).map((r, i, arr) => {
                const before = prev?.rows.find((x) => x.id === r.id)?.value ?? null;
                const firstOfIndicator = i === 0 || arr[i - 1].indicator !== r.indicator;
                return (
                  <tr key={r.id} className="align-top">
                    <td className="px-5 py-2 text-neutral-900">{firstOfIndicator ? r.indicator : ""}</td>
                    <td className="px-3 py-2 text-neutral-700">
                      {r.metric}
                      <span className="ml-1.5 font-mono text-[11px] text-neutral-400">{r.unit === "%" ? "" : r.unit}</span>
                      {r.note && <span className="block text-[11px] text-neutral-400">{r.note}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium text-neutral-900">{num(r.value, r.unit)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-neutral-500">{num(before, r.unit)}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-xs text-neutral-500">
                      {r.coverage.total === 0
                        ? "—"
                        : `${r.coverage.companies}/${r.coverage.total} companies · ${Math.round(r.coverage.valuePct)} % of value`}
                    </td>
                    {(["e", "a"] as const).map((k) => {
                      const t = texts.get(r.id);
                      const v = (k === "e" ? t?.explanation : t?.actions) ?? "";
                      return (
                        <td key={k} className="min-w-56 px-3 py-2">
                          {canEdit ? (
                            <Textarea
                              name={`${k}:${r.id}`}
                              aria-label={`${k === "e" ? "Explanation" : "Actions"} for ${r.metric}`}
                              rows={2}
                              compact
                              defaultValue={v}
                              placeholder="—"
                            />
                          ) : (
                            <span className="whitespace-pre-wrap text-xs text-neutral-600">{v || "—"}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </Card>
  );
}
