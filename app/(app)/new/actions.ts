"use server";

import { revalidatePath } from "next/cache";

import { alwaysAsked } from "@lib/always-ask";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { esgDb } from "@lib/db/client";
import { logAudit } from "@lib/db/audit";
import { listFrameworks, listDatapoints, listMappingsByDatapoint } from "@lib/db/frameworks";
import { listHoldings, type HoldingWithCompany } from "@lib/db/holdings";
import { listHouseParents, listOrgUnits, tenantOfManager } from "@lib/db/org-units";
import { findPreviousPeriod, listPeriods } from "@lib/db/periods";
import { ieVersionForPeriod, isIeFrameworkKey } from "@lib/ie-version";
import { isTemplateFramework } from "@lib/metric-options";
import { paiIndicatorOf } from "@lib/templates/sfdr-pai-additional";
import { autoAssignToContacts, createRequest, generateItems, linkExistingValues, seedSuggestionsFromPreviousPeriod, setRequestStatus } from "@lib/db/requests";
import { PC_TIERS, type OrgUnitRow, type PcTier } from "@lib/db/types";
import { notifySurveyLaunched } from "@lib/notify/notify";
import { parseValue, upsertValues, type TypedValue } from "@lib/db/values";
import { SFDR_CLASSES, SFDR_METRIC } from "@lib/sfdr";
import {
  IE_ROW, MAX_EXTRAS_PARAM_LENGTH, decodeExtras, encodeExtras, exclusionsFor, fundsOutsideManagers, invalidManagers, parseIdList, parseMatrixNames, resolveScope,
  type MatrixContext,
} from "@lib/framework-matrix";

/** Schritt-URL zusammensetzen — der gesamte Zustand steht in der Adresse. */
function step(n: number, params: Record<string, string | undefined>): string {
  const q = new URLSearchParams({ step: String(n) });
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return `/new?${q.toString()}`;
}

function fail(n: number, params: Record<string, string | undefined>, message: string): never {
  redirect(step(n, { ...params, error: message }));
}

async function requireAnalyst(n: number, params: Record<string, string | undefined>) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) {
    fail(n, params, "Only admins can start a campaign.");
  }
  return session;
}

// ─── Schritt 1: Periode ──────────────────────────────────────────────────

export async function wizardPeriodAction(formData: FormData) {
  await requireAnalyst(1, {});
  const period = String(formData.get("period_id") ?? "");
  if (!period) fail(1, {}, "Please select a period — new periods are created under Reporting periods.");
  redirect(step(2, { period }));
}

// ─── Schritt 2: Manager (GP) ─────────────────────────────────────────────
//
// Der Wizard legt keine Stammdaten an — Manager, Fonds, Unternehmen und
// Beteiligungen entstehen ausschließlich unter Organisation & Portfolio. Hier
// wird nur ausgewählt. Der Manager beantwortet das GP-Blatt einmal je Periode;
// ein zweiter Durchlauf für einen anderen Fonds desselben Managers verwendet
// die bestehende GP-Kampagne weiter (findOpenRequest).

export async function wizardGpAction(formData: FormData) {
  const period = String(formData.get("period") ?? "");
  await requireAnalyst(2, { period });

  if (String(formData.get("skip") ?? "") === "1") redirect(step(3, { period }));

  // Mehrere Manager möglich (Alex: GP 1 und GP 2 in einer Matrix); `gp` steht kommagetrennt in der Adresse.
  const gp = parseIdList(formData.getAll("gp_id").map(String).join(",")).join(",");
  if (!gp) fail(2, { period }, "Please select at least one manager.");
  redirect(step(3, { period, gp }));
}

// ─── Schritt 3: Fonds (mehrere) ──────────────────────────────────────────

export async function wizardFundAction(formData: FormData) {
  const period = String(formData.get("period") ?? "");
  const gp = String(formData.get("gp") ?? "") || undefined;
  await requireAnalyst(3, { period, gp });

  const funds = formData.getAll("fund_ids").map(String).filter(Boolean);
  if (funds.length === 0) fail(3, { period, gp }, "Please tick at least one fund.");
  redirect(step(4, { period, gp, fund: funds.join(",") }));
}

// ─── Schritt 4: Portfoliounternehmen und Rahmenwerke (Matrix) ─────────────

/**
 * Speichert die Matrix Rahmenwerk x (Fonds, Firma). Felder `m_<rahmenwerk>_<fonds>_<firma>`
 * (Zeile `ie` = Invest-Europe-Vorlage). Die Invest-Europe-Zeile steht als Abwahl in der
 * Adresse (`ex`, Paare fondsId_firmenId — meist leer, neue Beteiligungen sind automatisch
 * dabei), die Zusatz-Rahmenwerke als Anwahl (`xm`). Geprüft wird erst im Versand, gegen die
 * Datenbank; hier nur, dass überhaupt etwas angehakt ist.
 */
export async function wizardCompaniesSelectAction(formData: FormData) {
  const period = String(formData.get("period") ?? "");
  const gp = String(formData.get("gp") ?? "") || undefined;
  const fund = String(formData.get("fund") ?? "");
  await requireAnalyst(4, { period, gp, fund });

  const all = formData.getAll("all").map(String);
  const cells = parseMatrixNames([...formData.keys()]);
  if (cells.length === 0) fail(4, { period, gp, fund }, "Please tick at least one company in at least one framework.");
  const ex = exclusionsFor(all, cells).join(",");
  const xm = encodeExtras(cells);
  if (xm.length > MAX_EXTRAS_PARAM_LENGTH) {
    fail(4, { period, gp, fund }, "Too many additional-framework selections for one step. Send them in two rounds (untick some rows, launch, then run the wizard again for the rest).");
  }
  redirect(step(5, { period, gp, fund, ex: ex || undefined, xm: xm || undefined }));
}

// ─── Schritt 5: Erhebung erzeugen und versenden ──────────────────────────

/**
 * Erzeugt die Kampagnen und ihre Positionen.
 *
 * Drei getrennte Kampagnen statt einer, weil sie unterschiedliche Adressaten
 * und Fragebögen haben: die Portfoliounternehmen, der Fonds und die
 * GP-Gesellschaft. Genau die Aufteilung, die das Invest-Europe-Template mit
 * seinen drei Blattgruppen vorgibt.
 *
 * Der Umfang je Unternehmen folgt seiner Größenklasse (Fragenzahl je Fassung, siehe
 * New campaign) — plus die SFDR-PAI-Punkte, die für alle gelten.
 */
export async function wizardLaunchAction(formData: FormData) {
  const period = String(formData.get("period") ?? "");
  const fundParam = String(formData.get("fund") ?? "");
  const gpParam = String(formData.get("gp") ?? "");
  const exParam = String(formData.get("ex") ?? "");
  const xmParam = String(formData.get("xm") ?? "");
  const params = { period, fund: fundParam, gp: gpParam || undefined, ex: exParam || undefined, xm: xmParam || undefined };
  const session = await requireAnalyst(5, params);

  const fundIds = fundParam.split(",").filter(Boolean);
  const excluded = new Set(exParam.split(",").filter(Boolean));
  // GP-Fragen je gewähltem Manager, nur mit gesetztem Haken (include_gp_<id>).
  const gpIds = parseIdList(gpParam);
  const gpAsked = gpIds.filter((id) => formData.get(`include_gp_${id}`) === "on");

  const dueOn = String(formData.get("due_on") ?? "") || null;
  // „Create for import“: Kampagnen geschlossen anlegen, keine Mails —
  // die Firmen sehen nichts; danach füllt der Import aus der Invest-Europe-Mappe die Werte.
  const importMode = formData.get("mode") === "import";
  const carry = formData.get("carry_forward") === "on";
  const titlePrefix = String(formData.get("title") ?? "").trim() || "ESG survey";

  const [frameworks, units, periods, houseParents] = await Promise.all([listFrameworks(), listOrgUnits(), listPeriods(), listHouseParents()]);
  if (frameworks.error) fail(5, params, frameworks.error.message);
  if (units.error) fail(5, params, units.error.message);

  // Invest Europe (und der PAI-Teil) in der Fassung der Periode — die 2025er bleibt für
  // alte Zyklen, neue bekommen die neueste (lib/ie-version.ts). Alle anderen Rahmenwerke:
  // die neueste Fassung. listFrameworks sortiert absteigend, also gewinnt der erste Treffer.
  const ieVersion = await ieVersionForPeriod(period);
  const fwByKey = new Map<string, (typeof frameworks.data)[number]>();
  for (const f of frameworks.data) {
    if (isIeFrameworkKey(f.key) && f.version !== ieVersion) continue;
    if (!fwByKey.has(f.key)) fwByKey.set(f.key, f);
  }
  const periodLabel = periods.data?.find((p) => p.id === period)?.label ?? "";
  const unitName = new Map(units.data.map((u) => [u.id, u.name]));

  // Manager und Fonds prüfen: jeder gewählte Manager ist ein aktiver Manager, jeder Fonds gehört zu einem davon.
  const badGp = invalidManagers(gpIds, units.data);
  if (badGp.length > 0) fail(5, params, "A selected manager does not exist or is inactive. Go back to step 2 and select again.");
  const fundUnits = fundIds.map((id) => units.data.find((u) => u.id === id && u.kind === "fund"));
  if (fundUnits.some((u) => !u)) fail(5, params, "A selected fund does not exist. Go back to step 3 and select again.");
  const outside = fundsOutsideManagers(fundUnits.map((u) => ({ id: u!.id, managerId: u!.manager_id })), gpIds);
  if (outside.length > 0) {
    fail(5, params, `Fund ${outside.map((id) => unitName.get(id) ?? id).join(", ")} does not belong to a selected manager. Go back to step 2 or 3.`);
  }

  // Umfang: Matrix Rahmenwerk x (Fonds, Firma), jede Zelle gegen die Stammdaten geprüft.
  const holdingsByFund = new Map<string, HoldingWithCompany[]>();
  for (const fund of fundIds) {
    const h = await listHoldings(fund);
    if (h.error) fail(5, params, h.error.message);
    holdingsByFund.set(fund, h.data);
  }
  const selectableFws = frameworks.data.filter((f) => f.is_active);
  const scopeCtx: MatrixContext = {
    funds: fundIds
      .map((id) => units.data.find((u) => u.id === id && u.kind === "fund"))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .map((u) => ({ id: u.id, managerId: u.manager_id })),
    holdings: Object.fromEntries(
      fundIds.map((fund) => [
        fund,
        (holdingsByFund.get(fund) ?? []).filter((h) => h.is_active && h.company?.is_active).map((h) => h.company_id),
      ]),
    ),
    frameworks: Object.fromEntries(selectableFws.map((f) => [f.id, { ownerId: f.owner_org_unit_id, isTemplate: isTemplateFramework(f) }])),
  };
  const scope = resolveScope({ ctx: scopeCtx, excluded, extras: decodeExtras(xmParam) });
  if (scope.rejected.length > 0) {
    fail(5, params, `${scope.rejected.length} selection(s) are no longer valid (fund not selected, company no longer held by the fund, or framework not available for the fund). Go back to step 4 and select again.`);
  }
  const companyById = new Map<string, OrgUnitRow>();
  for (const hs of holdingsByFund.values()) for (const h of hs) if (h.company) companyById.set(h.company_id, h.company);

  const pcFw = fwByKey.get("invest_europe_pc");
  const paiFw = fwByKey.get("sfdr_pai");
  // Zusatzindikatoren (Tabelle 2/3), gewählt im Assistenten — gelten für alle Fonds mit PAIs.
  const paiIndicators = new Set(formData.getAll("pai_ind").map(String));
  const paiExtraFws = ["sfdr_pai_t2", "sfdr_pai_t3"].map((k) => fwByKey.get(k)).filter((f): f is NonNullable<typeof f> => Boolean(f));
  if (!pcFw) fail(5, params, `The Invest Europe ${ieVersion} template (invest_europe_pc) is not installed — please contact the platform operator.`);
  const [metricsByDatapoint, dps] = await Promise.all([listMappingsByDatapoint(pcFw.id), listDatapoints(pcFw.id)]);
  if (metricsByDatapoint.error) fail(5, params, metricsByDatapoint.error.message);
  if (dps.error) fail(5, params, dps.error.message);

  // SFDR-Einstufung, in Schritt 5 nachgetragen (nur Fonds ohne erfasste): als Antwort auf
  // Fondsfrage 1.1.1 dieser Periode, Entwurf — die Fondskampagne zeigt sie dann schon ausgefüllt.
  const sfdrSet = fundIds
    .map((id) => ({ id, cls: String(formData.get(`sfdr_${id}`) ?? "") }))
    .filter((r) => (SFDR_CLASSES as readonly string[]).includes(r.cls));
  if (sfdrSet.length > 0) {
    const { data: m } = await (await esgDb()).from("metrics").select("id").eq("key", SFDR_METRIC).maybeSingle();
    if (!m) fail(5, params, "The fund question 1.1.1 (SFDR classification) is not installed.");
    const res = await upsertValues(
      sfdrSet.map((r) => ({
        orgUnitId: r.id, metricId: (m as { id: string }).id, periodId: period,
        value: (parseValue("choice", r.cls, "en", [...SFDR_CLASSES]) as { value: TypedValue }).value, source: "manual" as const, status: "draft" as const, userId: session.userId,
      })),
    );
    if (res.error) fail(5, params, res.error.message);
    for (const r of sfdrSet) {
      await logAudit({ action: "fund.sfdr_class", entityType: "org_unit", entityId: r.id, orgUnitId: r.id, diff: { period_id: period, sfdr: r.cls } });
    }
  }

  // Datenpunkt → Größenklassen, aus dem beim Import gesetzten Hinweistext.
  const tiersOf = (guidance: string | null): PcTier[] => {
    if (!guidance) return [];
    // PAI-Teil steht seit 2026-10-08 im Rahmenwerk sfdr_pai (Hinweis englisch seit 2026-10-09, alte Fassung „SFDR-PAI“).
    if (guidance.startsWith("SFDR-PAI") || guidance.startsWith("SFDR PAI")) return [];
    return PC_TIERS.filter((t) => guidance.includes(t));
  };

  const created: { requestId: string; title: string; items: number }[] = [];
  const asked = new Set<string>();
  // Firma → Fonds, über die sie gefragt wird (für die Start-Mail).
  const fundsOf = new Map<string, string[]>();

  for (const fund of fundIds) {
    const fundName = unitName.get(fund) ?? "Fund";
    // Invest-Europe-Zeile; Firmen, die nur in Zusatz-Rahmenwerken angehakt sind, werden trotzdem gefragt.
    const companies = (scope.ieByFund.get(fund) ?? []).map((id) => companyById.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
    const askedHere = [...(scope.askedByFund.get(fund) ?? [])];
    if (askedHere.length === 0) continue;
    askedHere.forEach((id) => {
      asked.add(id);
      fundsOf.set(id, [...(fundsOf.get(id) ?? []), fundName]);
    });

    // ── Portfoliounternehmen ── (nur die in der Invest-Europe-Zeile angehakten; keine leere Kampagne)
    if (companies.length > 0) {
    const existingPc = await findOpenRequest({ periodId: period, frameworkId: pcFw.id, orgUnitId: fund });
    const pcReq = existingPc
      ? ({ data: existingPc, error: null } as const)
      : await createRequest({
          title: `${titlePrefix} ${periodLabel} — ${fundName} — Portfolio companies`,
          periodId: period,
          frameworkId: pcFw.id,
          scopeOrgUnitId: fund,
          dueOn,
          createdBy: session.userId,
        });
    if (pcReq.error) fail(5, params, pcReq.error.message);

    let pcItems = 0;
    // „Always ask“ des VC (TODO 33): zusätzlich zur Größenklasse, Folgefragen inklusive.
    // Einstellung des Hauses: weitere GPs (2026-11-22) erben sie vom Mandanten.
    const managerId = units.data.find((u) => u.id === fund)?.manager_id;
    const houseId = managerId ? tenantOfManager(managerId, houseParents) : null;
    const alwaysAsk = units.data.find((u) => u.id === houseId)?.always_ask ?? [];
    for (const company of companies) {
      const tier = (company.pc_tier ?? "minimum") as PcTier;
      const metricIds = dps.data
        .filter((d) => tiersOf(d.guidance).includes(tier) || (tiersOf(d.guidance).length > 0 && alwaysAsked(d.code, alwaysAsk)))
        .flatMap((d) => (metricsByDatapoint.data[d.id] ?? []).map((m) => m.metric.id));
      if (metricIds.length === 0) continue;
      const gen = await generateItems({ requestId: pcReq.data.id, orgUnitIds: [company.id], metricIds: [...new Set(metricIds)], dueOn });
      if (gen.error) fail(5, params, gen.error.message);
      pcItems += gen.data;
    }
    // Schon vorhandene Antworten (z. B. für einen anderen Investor) sofort verknüpfen — Schritt 2, späte Kampagne.
    await linkExistingValues(pcReq.data.id);
    created.push({ requestId: pcReq.data.id, title: pcReq.data.title, items: pcItems });
    }

    // ── SFDR PAI ── eigenes Rahmenwerk, je Fonds per Schalter (vorbelegt aus der SFDR-Einstufung).
    // Alle PAI-Fragen unabhängig von der Größenklasse; gemeinsame Kennzahlen (PAI 1.1 = 2.2.3)
    // beantwortet die Firma weiterhin nur einmal.
    if (companies.length > 0 && paiFw && formData.get(`pai_${fund}`) === "on") {
      const [pdps, pmaps] = await Promise.all([listDatapoints(paiFw.id), listMappingsByDatapoint(paiFw.id)]);
      if (pdps.error) fail(5, params, pdps.error.message);
      if (pmaps.error) fail(5, params, pmaps.error.message);
      const paiMetricIds = [...new Set(pdps.data.flatMap((d) => (pmaps.data[d.id] ?? []).map((m) => m.metric.id)))];
      if (paiMetricIds.length > 0) {
        const existingPai = await findOpenRequest({ periodId: period, frameworkId: paiFw.id, orgUnitId: fund });
        const paiReq = existingPai
          ? ({ data: existingPai, error: null } as const)
          : await createRequest({
              title: `${titlePrefix} ${periodLabel} — ${fundName} — SFDR PAI`,
              periodId: period,
              frameworkId: paiFw.id,
              scopeOrgUnitId: fund,
              dueOn,
              createdBy: session.userId,
            });
        if (paiReq.error) fail(5, params, paiReq.error.message);
        const gen = await generateItems({ requestId: paiReq.data.id, orgUnitIds: companies.map((c) => c.id), metricIds: paiMetricIds, dueOn });
        if (gen.error) fail(5, params, gen.error.message);
        await linkExistingValues(paiReq.data.id);
        created.push({ requestId: paiReq.data.id, title: paiReq.data.title, items: gen.data });
      }
    }

    // Tabelle 2/3: je Fonds eigener Schalter (pai_t2_/pai_t3_, 2026-10-09); die Indikatorauswahl
    // ist für alle Fonds gleich. Nur die gewählten Indikatoren, je Tabelle eine Kampagne.
    for (const xfw of companies.length > 0 ? paiExtraFws : []) {
      if (formData.get(`pai_${xfw.key === "sfdr_pai_t2" ? "t2" : "t3"}_${fund}`) !== "on") continue;
      const [xdps, xmaps] = await Promise.all([listDatapoints(xfw.id), listMappingsByDatapoint(xfw.id)]);
      if (xdps.error) fail(5, params, xdps.error.message);
      if (xmaps.error) fail(5, params, xmaps.error.message);
      const xMetricIds = [
        ...new Set(
          xdps.data
            .filter((d) => paiIndicators.has(paiIndicatorOf(d.code) ?? ""))
            .flatMap((d) => (xmaps.data[d.id] ?? []).map((m) => m.metric.id)),
        ),
      ];
      if (xMetricIds.length === 0) continue;
      const existingX = await findOpenRequest({ periodId: period, frameworkId: xfw.id, orgUnitId: fund });
      const xReq = existingX
        ? ({ data: existingX, error: null } as const)
        : await createRequest({
            title: `${titlePrefix} ${periodLabel} — ${fundName} — ${xfw.key === "sfdr_pai_t2" ? "SFDR PAI Table 2" : "SFDR PAI Table 3"}`,
            periodId: period,
            frameworkId: xfw.id,
            scopeOrgUnitId: fund,
            dueOn,
            createdBy: session.userId,
          });
      if (xReq.error) fail(5, params, xReq.error.message);
      const gen = await generateItems({ requestId: xReq.data.id, orgUnitIds: companies.map((c) => c.id), metricIds: xMetricIds, dueOn });
      if (gen.error) fail(5, params, gen.error.message);
      await linkExistingValues(xReq.data.id);
      created.push({ requestId: xReq.data.id, title: xReq.data.title, items: gen.data });
    }

    // ── Weitere Rahmenwerke ── fondseigene Zusatz-KPIs und gemeinsame, selbst angelegte
    // Rahmenwerke; je Fonds eine eigene Kampagne, nur mit den in der Matrix angehakten Firmen.
    const extraFws = selectableFws.filter((f) => scope.extraByFw.get(f.id)?.has(fund));
    for (const efw of extraFws) {
      const [edps, emaps] = await Promise.all([listDatapoints(efw.id), listMappingsByDatapoint(efw.id)]);
      if (edps.error) fail(5, params, edps.error.message);
      if (emaps.error) fail(5, params, emaps.error.message);
      const metricIds = [...new Set(edps.data.flatMap((d) => (emaps.data[d.id] ?? []).map((m) => m.metric.id)))];
      if (metricIds.length === 0) continue; // leeres Zusatz-Rahmenwerk: keine leere Kampagne

      const existing = await findOpenRequest({ periodId: period, frameworkId: efw.id, orgUnitId: fund });
      const req = existing
        ? ({ data: existing, error: null } as const)
        : await createRequest({
            title: efw.owner_org_unit_id ? `${titlePrefix} ${periodLabel} — ${efw.name}` : `${titlePrefix} ${periodLabel} — ${fundName} — ${efw.name}`,
            periodId: period,
            frameworkId: efw.id,
            scopeOrgUnitId: fund,
            dueOn,
            createdBy: session.userId,
          });
      if (req.error) fail(5, params, req.error.message);
      const gen = await generateItems({ requestId: req.data.id, orgUnitIds: scope.extraByFw.get(efw.id)?.get(fund) ?? [], metricIds, dueOn });
      if (gen.error) fail(5, params, gen.error.message);
      await linkExistingValues(req.data.id);
      created.push({ requestId: req.data.id, title: req.data.title, items: gen.data });
    }

    // ── Fondsebene ──
    const fundFw = fwByKey.get("invest_europe_fund");
    if (fundFw) {
      const r = await createLevelRequest({
        title: `${titlePrefix} ${periodLabel} — ${fundName} — Fund level`,
        periodId: period, frameworkId: fundFw.id, orgUnitId: fund, dueOn, userId: session.userId,
      });
      if (r.error) fail(5, params, r.error.message);
      created.push(r.data);
    }
  }

  if (created.length === 0) fail(5, params, "No active portfolio companies selected.");

  // ── GP-Ebene, einmal je gewähltem Manager ──
  for (const gp of gpAsked) {
    const gpFw = fwByKey.get("invest_europe_gp");
    if (gpFw) {
      const r = await createLevelRequest({
        title: `${titlePrefix} ${periodLabel} — ${unitName.get(gp) ?? "GP"} — GP level`,
        periodId: period, frameworkId: gpFw.id, orgUnitId: gp, dueOn, userId: session.userId,
      });
      if (r.error) fail(5, params, r.error.message);
      created.push(r.data);
    }
  }

  // ── Vorperiode übernehmen, öffnen ──
  const cur = periods.data?.find((p) => p.id === period);
  const prev = cur && periods.data ? findPreviousPeriod(periods.data, cur) : null;
  for (const c of created) {
    if (carry && prev) await seedSuggestionsFromPreviousPeriod({ requestId: c.requestId, previousPeriodId: prev.id });
    // Zuständig ist der Kontakt der jeweiligen Firma — niemand muß hunderte
    // Positionen einzeln zuweisen. Firmen ohne Kontakt bleiben unzugewiesen
    // und übernehmen ihre Positionen, sobald ein Zugang angelegt wird.
    const assigned = await autoAssignToContacts(c.requestId);
    if (assigned.error) fail(5, params, assigned.error.message);
    const opened = await setRequestStatus(c.requestId, importMode ? "closed" : "open");
    if (opened.error) fail(5, params, opened.error.message);
  }

  await logAudit({
    action: "wizard.launch",
    entityType: "data_request",
    entityId: created.map((c) => c.requestId).join(","),
    orgUnitId: fundIds[0],
    diff: { period: periodLabel, funds: fundIds.length, companies: asked.size, requests: created.length, items: created.reduce((a, c) => a + c.items, 0), ...(importMode ? { mode: "import" } : {}) },
  });

  if (importMode) {
    revalidatePath("/requests");
    redirect(`/new/import?${new URLSearchParams({ period, fund: fundParam }).toString()}`);
  }

  // Mail an die Firmen-Admins (TODO 16): je Firma und Periode einmal.
  const tenantId = session.tenantId ?? units.data.find((u) => u.id === fundIds[0])?.manager_id ?? null;
  const mailed = tenantId
    ? await notifySurveyLaunched({ tenantId, periodId: period, dueOn, companies: fundsOf, createdBy: session.userId })
    : { queued: 0, skipped: 0, noContact: [] as string[] };

  revalidatePath("/requests");
  redirect(
    step(6, {
      period,
      fund: fundParam,
      gp: gpParam || undefined,
      launched: created.map((c) => `${c.items}`).join(","),
      mailed: String(mailed.queued),
      nocontact: mailed.noContact.join("|") || undefined,
    }),
  );
}

/**
 * Bestehende offene Kampagne derselben Kombination finden.
 *
 * Ohne diese Prüfung legt ein zweiter Durchlauf des Wizards für dieselbe
 * Periode einen kompletten zweiten Kampagnensatz an — beim Invest-Europe-
 * Umfang sind das über 3.000 doppelte Positionen, und niemand weiß danach,
 * welche der beiden die gültige ist. Genau das ist beim ersten echten Einsatz
 * passiert.
 *
 * Wiederverwenden statt scheitern: den Wizard erneut zu durchlaufen ist der
 * normale Weg, eine Erhebung um neu hinzugekommene Unternehmen zu erweitern.
 * `generateItems` ergänzt dann nur die fehlenden Positionen.
 *
 * Auch geschlossene zählen (2026-10-14): „Create without sending — import data“ legt
 * Kampagnen geschlossen an; zweimal gestartet entstand sonst ein zweiter Satz. Wird
 * eine geschlossene wiederverwendet und normal gesendet, öffnet der Versand sie wieder.
 */
async function findOpenRequest(input: {
  periodId: string; frameworkId: string; orgUnitId: string;
}) {
  const db = await esgDb();
  const { data } = await db
    .from("data_requests")
    .select("id, title, period_id, framework_id, scope_org_unit_id, status")
    .eq("period_id", input.periodId)
    .eq("framework_id", input.frameworkId)
    .eq("scope_org_unit_id", input.orgUnitId)
    .in("status", ["draft", "open", "closed"])
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return (data as { id: string; title: string } | null) ?? null;
}

async function createLevelRequest(input: {
  title: string; periodId: string; frameworkId: string; orgUnitId: string;
  dueOn: string | null; userId: string;
}) {
  const existing = await findOpenRequest({
    periodId: input.periodId, frameworkId: input.frameworkId, orgUnitId: input.orgUnitId,
  });
  const req = existing
    ? ({ data: existing, error: null } as const)
    : await createRequest({
        title: input.title, periodId: input.periodId, frameworkId: input.frameworkId,
        scopeOrgUnitId: input.orgUnitId, dueOn: input.dueOn, createdBy: input.userId,
      });
  if (req.error) return { data: null, error: req.error } as const;

  const [dps, maps] = await Promise.all([listDatapoints(input.frameworkId), listMappingsByDatapoint(input.frameworkId)]);
  if (dps.error) return { data: null, error: dps.error } as const;
  if (maps.error) return { data: null, error: maps.error } as const;

  const metricIds = [...new Set(dps.data.flatMap((d) => (maps.data[d.id] ?? []).map((m) => m.metric.id)))];
  const gen = await generateItems({ requestId: req.data.id, orgUnitIds: [input.orgUnitId], metricIds, dueOn: input.dueOn });
  if (gen.error) return { data: null, error: gen.error } as const;
  // Späte Kampagne: vorhandene Antworten sofort verknüpfen (Schritt 2).
  await linkExistingValues(req.data.id);

  return { data: { requestId: req.data.id, title: req.data.title, items: gen.data }, error: null } as const;
}

/** Für Schritt 2: vorhandene Manager (GP). */
export async function findGpCandidates() {
  const units = await listOrgUnits();
  if (units.error) return [];
  return units.data.filter((u) => u.kind === "manager");
}
