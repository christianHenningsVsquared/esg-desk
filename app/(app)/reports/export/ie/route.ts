import { NextResponse } from "next/server";

import { logAudit } from "@lib/db/audit";
import { getOrgUnit } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { fileSlug, ieAnswers, previousPeriod, sheetForUnit } from "@lib/export/ie-answers";
import { buildInvestEuropeWorkbook } from "@lib/export/invest-europe-xlsx";
import { MRF_IE_VERSION, buildMrfCsv, type MrfLevel } from "@lib/export/mrf";
import { ieVersionForPeriod } from "@lib/ie-version";
import { badRequest, withIeTemplate, exportSession, xlsxResponse } from "@lib/export/respond";

// Die Vorlage wird zur Laufzeit von der Platte gelesen — Node-Runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Invest Europe für eine Einheit (Firma, Fonds oder GP), freigegebene Antworten
 * inkl. eigener Korrekturen:
 *  - format=xlsx (Standard): das Blatt ihrer Ebene — Firmen nach Größenklasse,
 *    samt PAI-Zeilen —, aktuelle und vorige Periode.
 *  - format=mrf: Machine Readable Format (CSV, TODO 45).
 */
export async function GET(req: Request) {
  return withIeTemplate(() => handle(req));
}

async function handle(req: Request): Promise<Response> {
  const auth = await exportSession();
  if ("error" in auth) return auth.error;
  const url = new URL(req.url);
  const mrf = url.searchParams.get("format") === "mrf";
  const [unit, period] = await Promise.all([getOrgUnit(url.searchParams.get("unit") ?? ""), getPeriod(url.searchParams.get("period") ?? "")]);
  if (!unit.data) return badRequest("Unit not found.", 404);
  if (!period.data) return badRequest("Period not found.", 404);
  const sheet = sheetForUnit(unit.data);
  if (!sheet) return badRequest("Invest Europe has no sheet for this kind of unit.", 422);

  if (mrf) {
    const answers = await ieAnswers(unit.data, period.data.id, { version: MRF_IE_VERSION });
    if (!answers) return badRequest("Invest Europe framework not found.", 500);
    const level: MrfLevel = unit.data.kind === "fund" ? "fund" : unit.data.kind === "manager" ? "gp" : "pc";
    const res = buildMrfCsv(level, answers, Number(period.data.ends_on.slice(0, 4)));
    await logAudit({
      action: "export.invest_europe_mrf",
      entityType: "org_unit",
      entityId: unit.data.id,
      orgUnitId: unit.data.id,
      diff: { period: period.data.label, level, provided: res.provided, not_available: res.notAvailable, unmapped: res.unmapped.length },
    });
    return new NextResponse(res.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileSlug(unit.data.name, period.data.label, "Invest-Europe-MRF")}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Vorlage der Periode; die Vorperiode in derselben Fassung (Referenzen des Blatts).
  const [prev, version] = await Promise.all([previousPeriod(period.data), ieVersionForPeriod(period.data.id)]);
  const [answers, previous] = await Promise.all([
    ieAnswers(unit.data, period.data.id, { version }),
    prev ? ieAnswers(unit.data, prev.id, { version }) : Promise.resolve(null),
  ]);
  if (!answers) return badRequest(`Invest Europe ${version} template not installed.`, 500);

  const { buffer, reports } = await buildInvestEuropeWorkbook([{ sheet, answers: answers.answers, previous: previous?.answers }], undefined, version);
  await logAudit({
    action: "export.invest_europe_unit",
    entityType: "org_unit",
    entityId: unit.data.id,
    orgUnitId: unit.data.id,
    diff: { period: period.data.label, template: version, sheet, written: reports.reduce((a, r) => a + r.written, 0), pending: answers.pending, missing: answers.missing },
  });
  return xlsxResponse(buffer, fileSlug(unit.data.name, period.data.label, "Invest-Europe"));
}
