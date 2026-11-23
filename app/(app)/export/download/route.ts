import { NextResponse } from "next/server";

import { companyMembership } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { getOrgUnit } from "@lib/db/org-units";
import { getPeriod } from "@lib/db/periods";
import { fileSlug, ieAnswers, previousPeriod, sheetForUnit } from "@lib/export/ie-answers";
import { buildInvestEuropeWorkbook } from "@lib/export/invest-europe-xlsx";
import { MRF_IE_VERSION, buildMrfCsv } from "@lib/export/mrf";
import { ieVersionForPeriod } from "@lib/ie-version";
import { badRequest, withIeTemplate, xlsxResponse } from "@lib/export/respond";

// Die Vorlage wird zur Laufzeit von der Platte gelesen — Node-Runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Export der eigenen Antworten einer Portfoliofirma (Firmenseite → Export, 2026-10-14):
 *  - format=xlsx (Standard): Blatt der Größenklasse samt PAI-Zeilen, aktuelle und vorige Periode
 *  - format=mrf: Machine Readable Format (CSV)
 *  - scope=submitted: nur Eingereichtes, sonst alle gespeicherten Antworten
 * Die Firma kommt immer aus der eigenen Mitgliedschaft, nie aus der Adresse. Nur Firmen-Admins.
 */
export async function GET(req: Request) {
  return withIeTemplate(() => handle(req));
}

async function handle(req: Request): Promise<Response> {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const m = session.role === "external_contributor" ? await companyMembership(session.userId) : null;
  if (!m || m.unitRole !== "admin") return NextResponse.json({ error: "Only admins of your company can export." }, { status: 403 });

  const url = new URL(req.url);
  const mrf = url.searchParams.get("format") === "mrf";
  const opts = { source: "own" as const, submittedOnly: url.searchParams.get("scope") === "submitted" };
  const [unit, period] = await Promise.all([getOrgUnit(m.orgUnitId), getPeriod(url.searchParams.get("period") ?? "")]);
  if (!unit.data) return badRequest("Company not found.", 404);
  if (!period.data) return badRequest("Period not found.", 404);
  const sheet = sheetForUnit(unit.data);
  if (!sheet) return badRequest("Invest Europe has no sheet for this company.", 422);

  if (mrf) {
    const answers = await ieAnswers(unit.data, period.data.id, { ...opts, version: MRF_IE_VERSION });
    if (!answers) return badRequest("Invest Europe framework not found.", 500);
    const res = buildMrfCsv("pc", answers, Number(period.data.ends_on.slice(0, 4)));
    await logAudit({
      action: "export.company_mrf",
      entityType: "org_unit",
      entityId: unit.data.id,
      orgUnitId: unit.data.id,
      diff: { period: period.data.label, provided: res.provided, not_available: res.notAvailable, scope: opts.submittedOnly ? "submitted" : "all" },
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
    ieAnswers(unit.data, period.data.id, { ...opts, version }),
    prev ? ieAnswers(unit.data, prev.id, { ...opts, version }) : Promise.resolve(null),
  ]);
  if (!answers) return badRequest(`Invest Europe ${version} template not installed.`, 500);
  const { buffer, reports } = await buildInvestEuropeWorkbook([{ sheet, answers: answers.answers, previous: previous?.answers }], undefined, version);
  await logAudit({
    action: "export.company_workbook",
    entityType: "org_unit",
    entityId: unit.data.id,
    orgUnitId: unit.data.id,
    diff: { period: period.data.label, template: version, sheet, written: reports.reduce((a, r) => a + r.written, 0), scope: opts.submittedOnly ? "submitted" : "all" },
  });
  return xlsxResponse(buffer, fileSlug(unit.data.name, period.data.label, "Invest-Europe"));
}
