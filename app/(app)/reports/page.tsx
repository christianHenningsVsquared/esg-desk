import Link from "next/link";

import { PageHeader } from "@components/layout/app-shell";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { Field, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { getSession } from "@lib/auth/session";
import { listFunds, listHoldings } from "@lib/db/holdings";
import { houseManagerIds, listHouseParents, listOrgUnits } from "@lib/db/org-units";
import { listPeriods } from "@lib/db/periods";
import { DATA_SCOPES } from "@lib/export/data-export";
import { listMetrics } from "@lib/db/metrics";
import { KpiPicker, type KpiItem } from "@components/ui/kpi-picker";

export const dynamic = "force-dynamic";

/**
 * Reports: Exporte direkt aus den freigegebenen Antworten des
 * eigenen Mandanten (inkl. Korrekturen) statt Berichtsobjekten mit Snapshot —
 * die Mappe selbst ist das Dokument, das an LPs geht. Jeder Export steht im Audit log.
 *  1. Invest Europe für eine Einheit (Firma nach Größenklasse inkl. PAI, Fonds, GP)
 *  2. Invest Europe für einen ganzen Fonds (Blatt 4 je Firma eine Spalte, 5, 6)
 *  3. Datenexport ohne Sonderformat (eine Zeile je Firma und Frage)
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { session } = await getSession();

  const [periodsRes, fundsRes, unitsRes, metricsRes] = await Promise.all([listPeriods(), listFunds(), listOrgUnits(), listMetrics()]);
  // Freie KPI-Auswahl: Kennzahlen der Portfoliofirmen (Invest Europe, SFDR PAI, eigene Zusatz-KPIs).
  const kpiItems = kpiList(metricsRes.data ?? []);
  const periods = periodsRes.data ?? [];
  const house = houseManagerIds(session?.tenantId ?? null, await listHouseParents());
  const funds = (fundsRes.data ?? []).filter((f) => house.includes(f.manager_id ?? "")).sort((a, b) => a.name.localeCompare(b.name));
  const units = unitsRes.data ?? [];
  const gp = units.find((u) => u.id === session?.tenantId) ?? null;
  // Portfoliofirmen je Fonds (für die Gruppen in den Auswahllisten).
  const holdings = await Promise.all(funds.map((f) => listHoldings(f.id)));
  const companiesByFund = funds.map((f, i) => ({
    fund: f,
    companies: (holdings[i].data ?? [])
      .map((h) => units.find((u) => u.id === h.company_id))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
  const allCompanies = [...new Map(companiesByFund.flatMap((g) => g.companies).map((c) => [c.id, c])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const latest = periods[0]?.id ?? "";

  const periodSelect = (id: string) => (
    <Field id={id} label="Period" required>
      <Select id={id} name="period" required defaultValue={latest}>
        {periods.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </Select>
    </Field>
  );

  return (
    <>
      <PageHeader
        spec="2.8"
        title="Reports"
        subtitle="Exports straight from the answers you approved (including your corrections). Every export is recorded in the audit log."
      />

      <div className="space-y-6 px-6 py-6">
        {sp.error && <Notice tone="error" title="Failed">{sp.error}</Notice>}
        {periods.length === 0 && (
          <Notice tone="warn" title="No reporting period yet">
            Create one under <Link href="/periods" className="underline">Reporting periods</Link>.
          </Notice>
        )}

        <Card>
          <CardHeader
            title="Invest Europe template — whole fund"
            subtitle="The original workbook as Invest Europe designed it: sheet 4 with one column per portfolio company (all metrics incl. the SFDR PAI rows), sheet 5 fund level, sheet 6 GP level — current and previous period. Or the official machine-readable format (MRF 2025/26, CSV) for import into other ESG platforms."
          />
          <CardBody>
            <form method="get" action="/reports/export/ie-fund" className="grid gap-4 sm:grid-cols-3 sm:items-end">
              <Field id="f_fund" label="Fund" required>
                <Select id="f_fund" name="fund" required defaultValue={funds[0]?.id ?? ""}>
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </Select>
              </Field>
              {periodSelect("f_period")}
              <Field id="f_format" label="Format">
                <Select id="f_format" name="format" defaultValue="xlsx">
                  <option value="xlsx">Fund workbook (xlsx)</option>
                  <option value="zip">Fund workbook + each company&apos;s own workbook (zip)</option>
                  <option value="mrf">Machine-readable format — CSV per GP, fund, company (zip)</option>
                </Select>
              </Field>
              <label className="flex items-center gap-2 pb-2.5 text-sm text-neutral-700 sm:col-span-2">
                <input type="checkbox" name="anon" value="1" className="h-4 w-4 rounded border-neutral-300" />
                Anonymised (PC #1, PC #2 … without company name and identifier — workbooks only)
              </label>
              <div className="flex justify-end">
                <Button type="submit" disabled={funds.length === 0 || periods.length === 0}>Download</Button>
              </div>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Invest Europe template — single company, fund or GP"
            subtitle="The original workbook with the one sheet that applies: a portfolio company on the sheet of its size class (Minimum, Intermediate, Full) incl. the SFDR PAI rows it was asked, a fund on sheet 5, the GP on sheet 6."
          />
          <CardBody>
            <form method="get" action="/reports/export/ie" className="grid gap-4 sm:grid-cols-3 sm:items-end">
              <Field id="u_unit" label="Company, fund or GP" required>
                <Select id="u_unit" name="unit" required defaultValue={allCompanies[0]?.id ?? ""}>
                  {companiesByFund.map((g) => (
                    <optgroup key={g.fund.id} label={`Portfolio companies — ${g.fund.name}`}>
                      {g.companies.map((c) => (
                        <option key={`${g.fund.id}-${c.id}`} value={c.id}>{c.name}</option>
                      ))}
                    </optgroup>
                  ))}
                  <optgroup label="Funds">
                    {funds.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </optgroup>
                  {gp && (
                    <optgroup label="GP">
                      <option value={gp.id}>{gp.name}</option>
                    </optgroup>
                  )}
                </Select>
              </Field>
              {periodSelect("u_period")}
              <Field id="u_format" label="Format">
                <Select id="u_format" name="format" defaultValue="xlsx">
                  <option value="xlsx">Workbook (xlsx)</option>
                  <option value="mrf">Machine-readable format (CSV)</option>
                </Select>
              </Field>
              <div className="flex justify-end sm:col-span-3">
                <Button type="submit" disabled={periods.length === 0}>Download</Button>
              </div>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Data export"
            subtitle="A plain Excel table without special formatting: one row per company and question — company, section, code, question, value, unit, status and comments. Numbers stay numbers. Pick “Selected KPIs” to export only the KPIs you choose."
          />
          <CardBody>
            <form method="get" action="/reports/export/data" className="grid gap-4 sm:grid-cols-3 sm:items-end">
              <Field id="d_fund" label="Fund">
                <Select id="d_fund" name="fund" defaultValue="">
                  <option value="">All my funds</option>
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </Select>
              </Field>
              <Field id="d_company" label="Company">
                <Select id="d_company" name="company" defaultValue="">
                  <option value="">All companies of the fund</option>
                  {allCompanies.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              </Field>
              {periodSelect("d_period")}
              <Field id="d_scope" label="Questions">
                <Select id="d_scope" name="scope" defaultValue="all">
                  {DATA_SCOPES.map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </Select>
              </Field>
              <Field id="d_values" label="Values">
                <Select id="d_values" name="values" defaultValue="approved">
                  <option value="approved">Approved only</option>
                  <option value="received">Approved + received, not yet approved</option>
                </Select>
              </Field>
              <div className="sm:col-span-3">
                <KpiPicker items={kpiItems} scopeSelectId="d_scope" />
              </div>
              <div className="flex justify-end sm:col-span-3">
                <Button type="submit" disabled={periods.length === 0}>Download data (xlsx)</Button>
              </div>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="SFDR PAI statement"
            subtitle="The principal adverse impact statement per fund (fair value / company value attribution, Tables 1–3, texts) has its own page with its own Excel export."
          />
          <CardBody>
            <Link href="/pai" className="text-sm font-medium text-neutral-900 underline-offset-2 hover:underline">Open PAI statement →</Link>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

/** Kennzahlen der Portfoliofirmen für die freie Auswahl, nach Rahmenwerk gruppiert und nach Code sortiert. */
function kpiList(metrics: { key: string; name: string; owner_org_unit_id: string | null }[]): KpiItem[] {
  const items: KpiItem[] = [];
  for (const m of metrics) {
    if (m.key.startsWith("ie2025_fund_") || m.key.startsWith("ie2025_gp_")) continue;
    const pai = /^ie2025_pc_pai_(.+)$/.exec(m.key) ?? /^sfdr2022_(t\d_.+)$/.exec(m.key);
    const ie = /^ie2025_pc_(.+)$/.exec(m.key);
    if (pai) items.push({ key: m.key, code: `PAI ${pai[1].replace(/_/g, ".").toUpperCase()}`, name: m.name, group: "SFDR PAI" });
    else if (ie) items.push({ key: m.key, code: ie[1].replace(/_/g, "."), name: m.name, group: "Invest Europe" });
    else if (m.owner_org_unit_id) items.push({ key: m.key, code: "", name: m.name, group: "Additional KPIs" });
  }
  const num = (c: string) => c.replace(/^PAI /, "").split(".").map((p) => p.padStart(4, "0")).join(".");
  const order = ["Invest Europe", "SFDR PAI", "Additional KPIs"];
  return items.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || num(a.code).localeCompare(num(b.code)) || a.name.localeCompare(b.name));
}
