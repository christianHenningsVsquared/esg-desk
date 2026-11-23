import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { listFunds } from "@lib/db/holdings";
import { PAI_SECTIONS, listPaiTexts } from "@lib/db/pai-texts";
import { listPeriods } from "@lib/db/periods";
import { fundPai } from "@lib/fund-calc";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TABLE_TITLE: Record<1 | 2 | 3, string> = {
  1: "Table 1 — Indicators applicable to investments in investee companies",
  2: "Table 2 — Additional climate and other environment-related indicators",
  3: "Table 3 — Additional social and employee, human rights, anti-corruption and anti-bribery indicators",
};

/** „31 Dec 2025" */
function day(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * PAI-Erklärung eines Fonds als Excel (TODO 43, 2026-10-09): Werte aus
 * lib/fund-calc.ts, Freitext aus pai_statement_texts. Gelesen mit den Rechten
 * des Nutzers — ein VC bekommt nur seine Fonds.
 */
export async function GET(req: Request) {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (session.role === "external_contributor") return NextResponse.json({ error: "Not available" }, { status: 403 });

  const url = new URL(req.url);
  const [funds, periods] = await Promise.all([listFunds(), listPeriods()]);
  const fund = (funds.data ?? []).find((f) => f.id === url.searchParams.get("fund"));
  const sorted = (periods.data ?? []).slice().sort((a, b) => b.ends_on.localeCompare(a.ends_on));
  const period = sorted.find((p) => p.id === url.searchParams.get("period"));
  if (!fund || !period) return NextResponse.json({ error: "Fund or period not found" }, { status: 404 });
  const previous = sorted.find((p) => p.ends_on < period.starts_on) ?? null;

  const [cur, prev, texts] = await Promise.all([
    fundPai(fund.id, period.id),
    previous ? fundPai(fund.id, previous.id) : Promise.resolve(null),
    listPaiTexts(fund.id, period.id),
  ]);
  if (!cur) return NextResponse.json({ error: `No fair values for ${fund.name} in ${period.label}` }, { status: 422 });
  const text = texts.data ?? new Map();

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("PAI statement");
  ws.columns = [
    { width: 44 }, { width: 52 }, { width: 22 }, { width: 14 }, { width: 14 }, { width: 26 }, { width: 44 }, { width: 44 },
  ];
  const bold = { bold: true } as const;
  ws.addRow(["Statement on principal adverse impacts of investment decisions on sustainability factors"]).font = { bold: true, size: 13 };
  ws.addRow([`${fund.name} — ${period.label}`]).font = bold;
  ws.addRow([
    cur.averaged
      ? `Average of ${cur.dates.length} reporting dates: ${cur.dates.map(day).join(", ")}`
      : `Reporting date ${day(cur.dates[0])} only`,
  ]);
  ws.addRow([
    `Value of all investments (fair value${cur.averaged ? ", average" : ""}): ${cur.totalValueEur === null ? "—" : (cur.totalValueEur / 1e6).toFixed(2)} M€. ` +
      "Attribution = fair value ÷ company value (EVIC); company data = approved annual answers; other currencies at the ECB reference rate of the period end.",
  ]);
  ws.addRow([]);

  for (const t of [1, 2, 3] as const) {
    const rows = cur.rows.filter((r) => r.table === t);
    ws.addRow([TABLE_TITLE[t]]).font = { bold: true, size: 12 };
    if (rows.length === 0) {
      ws.addRow(["No indicator of this table was asked in this period's campaigns of the fund."]);
      ws.addRow([]);
      continue;
    }
    const head = ws.addRow([
      "Adverse sustainability indicator", "Metric", "Unit", `Impact ${period.label}`, previous ? `Impact ${previous.label}` : "Previous year",
      "Coverage", "Explanation", "Actions taken, and actions planned and targets set for the next reference period",
    ]);
    head.font = bold;
    head.alignment = { wrapText: true, vertical: "top" };
    let theme = "";
    let indicator = "";
    for (const r of rows) {
      if (t === 1 && r.theme !== theme) {
        theme = r.theme;
        ws.addRow([theme]).font = { italic: true };
      }
      const before = prev?.rows.find((x) => x.id === r.id)?.value ?? null;
      const tx = text.get(r.id);
      const row = ws.addRow([
        r.indicator === indicator ? "" : r.indicator,
        r.metric + (r.note ? ` (${r.note})` : ""),
        r.unit,
        r.value === null ? "—" : Number(r.value.toFixed(4)),
        before === null ? "—" : Number(before.toFixed(4)),
        r.coverage.total === 0 ? "—" : `${r.coverage.companies}/${r.coverage.total} companies, ${Math.round(r.coverage.valuePct)} % of value`,
        tx?.explanation ?? "",
        tx?.actions ?? "",
      ]);
      row.alignment = { wrapText: true, vertical: "top" };
      indicator = r.indicator;
    }
    ws.addRow([]);
  }

  for (const sec of PAI_SECTIONS) {
    ws.addRow([sec.title]).font = bold;
    const row = ws.addRow([text.get(sec.key)?.explanation ?? ""]);
    ws.mergeCells(row.number, 1, row.number, 8);
    row.alignment = { wrapText: true, vertical: "top" };
    ws.addRow([]);
  }

  const buffer = await wb.xlsx.writeBuffer();
  await logAudit({ action: "pai_statement.export_xlsx", entityType: "org_unit", entityId: fund.id, orgUnitId: fund.id, diff: { period: period.label } });
  const slug = `${fund.name}_${period.label}_PAI-statement`.replace(/[^A-Za-z0-9_-]/g, "-");
  return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${slug}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
