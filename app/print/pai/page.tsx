import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PrintButton } from "@components/ui/print-button";
import { getSession, isTeamRole } from "@lib/auth/session";
import { getOrgUnit } from "@lib/db/org-units";
import { PAI_SECTIONS, listPaiTexts, type PaiText } from "@lib/db/pai-texts";
import { getPeriod, listPeriods } from "@lib/db/periods";
import { fundPai, type FundPai, type PaiRow } from "@lib/fund-calc";
import { PAI_TABLE_TITLE, paiDay, paiNum } from "@lib/pai-format";

export const dynamic = "force-dynamic";

/**
 * Druckansicht der PAI-Erklärung: Aufbau der SFDR-RTS-Vorlage
 * (Anhang I) — Kopf, Beschreibung der wichtigsten nachteiligen Auswirkungen
 * (Tabelle 1, gewählte Indikatoren aus 2 und 3, mit Erläuterung und Maßnahmen),
 * dann die Textabschnitte. „Print / save as PDF“ → Druckdialog des Browsers.
 * Bewusst außerhalb des App-Rahmens (kein Menü), A4 quer.
 */
export default async function PaiPrintPage({ searchParams }: { searchParams: Promise<{ fund?: string; period?: string }> }) {
  const sp = await searchParams;
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!isTeamRole(session.role)) notFound();

  const [fund, period, periods] = await Promise.all([getOrgUnit(sp.fund ?? ""), getPeriod(sp.period ?? ""), listPeriods()]);
  if (!fund.data || fund.data.kind !== "fund" || !period.data) notFound();
  const previous = (periods.data ?? []).filter((p) => p.ends_on < period.data!.starts_on).sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0] ?? null;
  const [cur, prev, texts, gp] = await Promise.all([
    fundPai(fund.data.id, period.data.id),
    previous ? fundPai(fund.data.id, previous.id) : Promise.resolve(null),
    listPaiTexts(fund.data.id, period.data.id),
    getOrgUnit(fund.data.manager_id ?? ""),
  ]);
  const t = texts.data ?? new Map<string, PaiText>();
  const back = `/pai?${new URLSearchParams({ fund: fund.data.id, period: period.data.id }).toString()}`;

  return (
    <div className="min-h-screen bg-neutral-100 print:bg-white">
      {/* A4 quer, schmale Ränder; Werkzeugleiste nicht mitdrucken. */}
      <style>{`@page { size: A4 landscape; margin: 12mm; } @media print { .no-print { display: none !important; } .sheet { box-shadow: none !important; margin: 0 !important; padding: 0 !important; max-width: none !important; } thead { display: table-header-group; } tr { break-inside: avoid; } }`}</style>
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-neutral-200 bg-white px-6 py-3">
        {/* Öffnet sich in eigenem Tab — die App bleibt im ursprünglichen Tab offen. */}
        <Link href={back} className="text-sm text-neutral-600 hover:underline">← PAI statement</Link>
        <span className="text-xs text-neutral-500">In the print dialog choose “Save as PDF”, landscape.</span>
        <PrintButton />
      </div>

      <article className="sheet mx-auto my-6 max-w-[1100px] bg-white p-10 text-[11px] leading-snug text-neutral-900 shadow-sm">
        <h1 className="text-lg font-semibold">Statement on principal adverse impacts of investment decisions on sustainability factors</h1>
        <table className="mt-3 text-[11px]">
          <tbody>
            <Meta label="Financial market participant" value={gp.data?.name ?? "—"} />
            <Meta label="Financial product" value={fund.data.name} />
            <Meta label="Reference period" value={`${paiDay(period.data.starts_on)} – ${paiDay(period.data.ends_on)} (${period.data.label})`} />
          </tbody>
        </table>

        {!cur ? (
          <p className="mt-6 text-sm">
            No values for {fund.data.name} in {period.data.label}: push the fair values and company values in Portfolio &amp; Scope first.
          </p>
        ) : (
          <>
            <h2 className="mt-6 text-sm font-semibold">Description of the principal adverse impacts on sustainability factors</h2>
            <Basis pai={cur} />
            {([1, 2, 3] as const).map((n) => {
              const rows = cur.rows.filter((r) => r.table === n);
              return rows.length === 0 ? null : (
                <Indicators key={n} title={PAI_TABLE_TITLE[n]} table={n} rows={rows} prev={prev} periodLabel={period.data!.label} prevLabel={previous?.label ?? null} texts={t} />
              );
            })}
          </>
        )}

        {PAI_SECTIONS.map((s) => (
          <section key={s.key} className="mt-5 break-inside-avoid">
            <h2 className="text-sm font-semibold">{s.title}</h2>
            <p className="mt-1 whitespace-pre-wrap">{t.get(s.key)?.explanation || "—"}</p>
          </section>
        ))}

        <p className="mt-8 text-[9px] text-neutral-400">
          Generated {new Date().toISOString().slice(0, 10)} from the ESG reporting tool. Impact = Σ (fair value ÷ company value × company metric)
          {cur?.averaged ? `, average of ${cur.dates.length} reporting dates` : ""}; company data as approved by the management company.
        </p>
      </article>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <td className="pr-4 align-top font-medium text-neutral-600">{label}:</td>
      <td>{value}</td>
    </tr>
  );
}

function Basis({ pai }: { pai: FundPai }) {
  return (
    <p className="mt-1 text-neutral-700">
      {pai.averaged
        ? `Impacts are the average of ${pai.dates.length} reporting dates (${pai.dates.map(paiDay).join(", ")}), RTS Art. 6(3).`
        : `Impacts as of ${paiDay(pai.dates[0])}.`}{" "}
      Value of all investments: {pai.totalValueEur === null ? "—" : `${(pai.totalValueEur / 1e6).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} M€`}.
      Attribution by fair value ÷ enterprise value including cash (EVIC); amounts in other currencies at the ECB reference rate of the period end.
    </p>
  );
}

function Indicators({
  title, table, rows, prev, periodLabel, prevLabel, texts,
}: { title: string; table: 1 | 2 | 3; rows: PaiRow[]; prev: FundPai | null; periodLabel: string; prevLabel: string | null; texts: Map<string, PaiText> }) {
  const themes = [...new Set(rows.map((r) => r.theme))];
  return (
    <section className="mt-4">
      <h3 className="mb-1 text-[12px] font-semibold">{title}</h3>
      <table className="w-full border-collapse text-[10px]">
        <thead>
          <tr className="bg-neutral-100 text-left">
            {["Adverse sustainability indicator", "Metric", `Impact ${periodLabel}`, prevLabel ? `Impact ${prevLabel}` : "Impact previous year", "Explanation", "Actions taken, and actions planned and targets set for the next reference period"].map((h, i) => (
              <th key={h} className={`border border-neutral-300 px-1.5 py-1 font-semibold ${i === 2 || i === 3 ? "text-right" : ""}`}>{h}</th>
            ))}
          </tr>
        </thead>
        {themes.map((theme) => (
          <tbody key={theme}>
            {table === 1 && (
              <tr>
                <td colSpan={6} className="border border-neutral-300 bg-neutral-50 px-1.5 py-1 font-semibold">{theme}</td>
              </tr>
            )}
            {rows.filter((r) => r.theme === theme).map((r, i, arr) => {
              const before = prev?.rows.find((x) => x.id === r.id)?.value ?? null;
              const first = i === 0 || arr[i - 1].indicator !== r.indicator;
              const tx = texts.get(r.id);
              return (
                <tr key={r.id} className="align-top">
                  <td className="w-[18%] border border-neutral-300 px-1.5 py-1">{first ? r.indicator : ""}</td>
                  <td className="w-[22%] border border-neutral-300 px-1.5 py-1">
                    {r.metric}
                    {r.unit && r.unit !== "%" && <span className="text-neutral-500"> ({r.unit})</span>}
                    {r.coverage.total > 0 && (
                      <span className="block text-[9px] text-neutral-500">
                        Coverage: {r.coverage.companies}/{r.coverage.total} companies, {Math.round(r.coverage.valuePct)} % of value
                      </span>
                    )}
                  </td>
                  <td className="w-[8%] border border-neutral-300 px-1.5 py-1 text-right tabular-nums">{paiNum(r.value, r.unit)}</td>
                  <td className="w-[8%] border border-neutral-300 px-1.5 py-1 text-right tabular-nums">{paiNum(before, r.unit)}</td>
                  <td className="w-[22%] whitespace-pre-wrap border border-neutral-300 px-1.5 py-1">{tx?.explanation || ""}</td>
                  <td className="w-[22%] whitespace-pre-wrap border border-neutral-300 px-1.5 py-1">{tx?.actions || ""}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </section>
  );
}
