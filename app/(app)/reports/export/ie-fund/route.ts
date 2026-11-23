import JSZip from "jszip";
import { NextResponse } from "next/server";

import { logAudit } from "@lib/db/audit";
import { getOrgUnit } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { fileSlug, fundCompanies, ieAnswers, previousPeriod, sheetForUnit } from "@lib/export/ie-answers";
import { buildInvestEuropeWorkbook, type FillRequest } from "@lib/export/invest-europe-xlsx";
import { MRF_IE_VERSION, buildMrfCsv } from "@lib/export/mrf";
import { ieVersionForPeriod } from "@lib/ie-version";
import { badRequest, withIeTemplate, exportSession, xlsxResponse } from "@lib/export/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Kennung der Firma — beim Anonymisieren leer (Blatt 4). */
const IDENTIFYING = ["0.1.1", "0.1.2", "0.1.2.1"];

/**
 * Invest Europe für einen ganzen Fonds:
 *  - format=xlsx (Standard): die Mappe wie im Original — Blatt 4 je Portfoliofirma
 *    eine Spalte (inkl. PAI-Zeilen; anon=1 → PC #1 … ohne Name/Kennung), Blatt 5
 *    Fondsebene, Blatt 6 GP-Ebene, aktuelle und vorige Periode.
 *  - format=zip: dieselbe Mappe plus je Firma ihre eigene Mappe (TODO 46).
 *  - format=mrf: Machine Readable Format — ZIP mit je einer CSV für GP, Fonds und Firma (TODO 45).
 */
export async function GET(req: Request) {
  return withIeTemplate(() => handle(req));
}

async function handle(req: Request): Promise<Response> {
  const auth = await exportSession();
  if ("error" in auth) return auth.error;
  const url = new URL(req.url);
  const format = ["zip", "mrf"].includes(url.searchParams.get("format") ?? "") ? (url.searchParams.get("format") as "zip" | "mrf") : "xlsx";
  const anon = url.searchParams.get("anon") === "1" && format !== "mrf";
  const [fund, period] = await Promise.all([getOrgUnit(url.searchParams.get("fund") ?? ""), getPeriod(url.searchParams.get("period") ?? "")]);
  if (!fund.data || fund.data.kind !== "fund" || fund.data.manager_id !== auth.session.tenantId) return badRequest("Fund not found.", 404);
  if (!period.data) return badRequest("Period not found.", 404);
  const p = period.data;

  const [companies, prev, gp, periodVersion] = await Promise.all([
    fundCompanies(fund.data.id, p.id),
    previousPeriod(p),
    getOrgUnit(fund.data.manager_id ?? ""),
    ieVersionForPeriod(p.id),
  ]);
  // Mappe in der Fassung der Periode; MRF 2025/26 nennt die Fragen nach der 2025er-Vorlage.
  // Die Vorperiode wird in derselben Fassung gelesen (Referenzen des Blatts).
  const version = format === "mrf" ? MRF_IE_VERSION : periodVersion;
  const [perCompany, fundNow, fundPrev, gpNow, gpPrev] = await Promise.all([
    Promise.all(companies.map((c) => ieAnswers(c, p.id, { version }))),
    ieAnswers(fund.data, p.id, { version }),
    prev ? ieAnswers(fund.data, prev.id, { version }) : Promise.resolve(null),
    gp.data ? ieAnswers(gp.data, p.id, { version }) : Promise.resolve(null),
    gp.data && prev ? ieAnswers(gp.data, prev.id, { version }) : Promise.resolve(null),
  ]);
  const base = fileSlug(fund.data.name, p.label, "Invest-Europe");

  // ── Machine Readable Format: je Einheit eine CSV ────────────────────────
  if (format === "mrf") {
    const year = Number(p.ends_on.slice(0, 4));
    const zip = new JSZip();
    let unmapped = 0;
    const add = (name: string, level: "pc" | "fund" | "gp", a: typeof fundNow) => {
      if (!a) return;
      const res = buildMrfCsv(level, a, year);
      unmapped += res.unmapped.length;
      zip.file(`${fileSlug(name, p.label, "MRF")}.csv`, res.csv);
    };
    if (gp.data) add(`GP_${gp.data.name}`, "gp", gpNow);
    add(`Fund_${fund.data.name}`, "fund", fundNow);
    companies.forEach((c, i) => add(c.name, "pc", perCompany[i]));
    const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    await logAudit({
      action: "export.invest_europe_mrf_fund",
      entityType: "org_unit",
      entityId: fund.data.id,
      orgUnitId: fund.data.id,
      diff: { period: p.label, companies: companies.length, unmapped },
    });
    return zipResponse(buf, `${base}-MRF`);
  }

  // ── Fondsmappe (Blatt 4, 5, 6) ──────────────────────────────────────────
  const fills: FillRequest[] = [];
  if (fundNow) fills.push({ sheet: "fund", answers: fundNow.answers, previous: fundPrev?.answers });
  if (gpNow) fills.push({ sheet: "gp", answers: gpNow.answers, previous: gpPrev?.answers });
  const aggregated = companies.map((c, i) => {
    const answers = new Map(perCompany[i]?.answers ?? []);
    if (anon) for (const ref of IDENTIFYING) answers.delete(ref);
    return { header: anon ? `PC #${i + 1}` : c.name, answers };
  });
  const { buffer, reports } = await buildInvestEuropeWorkbook(fills, aggregated, periodVersion);
  const fileName = `${base}_${anon ? "anonymised" : "full"}`;

  if (format === "xlsx") {
    await logAudit({
      action: "export.invest_europe_fund",
      entityType: "org_unit",
      entityId: fund.data.id,
      orgUnitId: fund.data.id,
      diff: { period: p.label, template: periodVersion, companies: companies.length, anonymised: anon, written: reports.reduce((a, r) => a + r.written, 0) },
    });
    return xlsxResponse(buffer, fileName);
  }

  // ── ZIP: Fondsmappe + je Firma ihre eigene Mappe ────────────────────────
  const zip = new JSZip();
  zip.file(`${fileName}.xlsx`, buffer);
  const prevCompany = prev ? await Promise.all(companies.map((c) => ieAnswers(c, prev.id, { version: periodVersion }))) : [];
  for (const [i, c] of companies.entries()) {
    const sheet = sheetForUnit(c);
    const a = perCompany[i];
    if (!sheet || !a) continue;
    // Anonymisiert: auch in den Einzelmappen ohne Name und Kennung.
    const strip = (m: Map<string, unknown> | undefined) => {
      const out = new Map(m ?? []);
      if (anon) for (const ref of IDENTIFYING) out.delete(ref);
      return out as typeof a.answers;
    };
    const wb = await buildInvestEuropeWorkbook([{ sheet, answers: strip(a.answers), previous: prevCompany[i] ? strip(prevCompany[i]!.answers) : undefined }], undefined, periodVersion);
    zip.file(`companies/${anon ? `PC-${i + 1}` : fileSlug(c.name)}_${fileSlug(p.label)}_Invest-Europe.xlsx`, wb.buffer);
  }
  const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  await logAudit({
    action: "export.invest_europe_fund_zip",
    entityType: "org_unit",
    entityId: fund.data.id,
    orgUnitId: fund.data.id,
    diff: { period: p.label, companies: companies.length, anonymised: anon },
  });
  return zipResponse(buf, fileName);
}

function zipResponse(buf: Buffer, name: string): NextResponse {
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
