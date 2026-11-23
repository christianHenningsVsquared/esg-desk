"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { canSubmitSurvey, companyMembership, setTaskDone } from "@lib/auth/company";
import { getSession } from "@lib/auth/session";
import { applyFormulas } from "@lib/db/calculated";
import { applySurveyCalc } from "@lib/survey-calc";
import { esgDb } from "@lib/db/client";
import { loadPortal, type PortalQuestion } from "@lib/db/portal";
import { syncCompanyMaster } from "@lib/db/company-master";
import { setItemStatus, setItemsStatus } from "@lib/db/requests";
import type { MetricRow, MetricValueRow, ValueStatus } from "@lib/db/types";
import { deleteValue, listValuesByIds, parseValue, submitValues, upsertValue, upsertValues, type TypedValue } from "@lib/db/values";
import { localeFor } from "@lib/i18n";
import { notAvailableNeedsReason } from "@lib/not-available";
import { NOTE_REQUIRED_IF_POSITIVE } from "@lib/conditional";
import { notifySubmitted } from "@lib/notify/notify";

/** Zurück in den Reiter, aus dem gespeichert wurde: „ESG survey" (/portal) oder „My tasks" (/tasks). */
function back(as: string | undefined, params: Record<string, string> = {}, hash = "", base = "/portal"): string {
  const q = new URLSearchParams(params);
  if (as) q.set("as", as);
  const s = q.toString();
  return `${base}${s ? `?${s}` : ""}${hash}`;
}

function fail(as: string | undefined, message: string, base = "/portal"): never {
  redirect(back(as, { error: message }, "", base));
}

const EMPTY: TypedValue = { value_number: null, value_text: null, value_bool: null, value_date: null, value_json: null };
const NOT_AVAILABLE: TypedValue = { ...EMPTY, value_json: { not_available: true } };
const NOT_APPLICABLE: TypedValue = { ...EMPTY, value_json: { not_available: true, reason: "conditional" } };

function sameValue(a: MetricValueRow, b: TypedValue): boolean {
  return (
    (a.value_number === null ? null : Number(a.value_number)) === b.value_number &&
    a.value_text === b.value_text &&
    a.value_bool === b.value_bool &&
    a.value_date === b.value_date &&
    JSON.stringify(a.value_json ?? null) === JSON.stringify(b.value_json ?? null)
  );
}

type Item = { id: string; metric_id: string; org_unit_id: string; status: ValueStatus; value_id: string | null };

/**
 * Alle geänderten Felder eines Fragebogens als Entwurf speichern — ohne
 * Weiterleitung, damit es auch das automatische Speichern nutzen kann.
 * Unveränderte Felder werden nicht neu geschrieben (sonst fiele ein schon
 * eingereichter Wert bei jedem Speichern auf Entwurf zurück).
 */
async function saveDraft(formData: FormData): Promise<{
  saved: number;
  problems: string[];
  itemIds: string[];
  periodId: string;
  unitId: string | null;
  userId: string;
  locale: "de" | "en";
}> {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  // „Fund & GP survey" ist durchgehend englisch — auch die Meldungen des Servers.
  const locale = formData.get("view") === "vc" ? "en" : localeFor(session.role);
  const en = locale === "en";
  const itemIds = formData.getAll("item_ids").map(String).filter(Boolean);
  const periodId = String(formData.get("period_id") ?? "");
  if (!periodId) return { saved: 0, problems: [en ? "No period given." : "Keine Periode angegeben."], itemIds, periodId, unitId: null, userId: session.userId, locale };

  const db = await esgDb();
  const { data: itemRows, error: itemErr } = await db
    .from("request_items")
    .select("id, metric_id, org_unit_id, status, value_id")
    .in("id", itemIds);
  if (itemErr) return { saved: 0, problems: [itemErr.message], itemIds, periodId, unitId: null, userId: session.userId, locale };
  const items = (itemRows ?? []) as Item[];
  const values = await listValuesByIds(items.map((i) => i.value_id).filter((v): v is string => Boolean(v)));
  const valueById = new Map((values.data ?? []).map((v) => [v.id, v]));
  const { data: metricRows } = await db
    .from("metrics")
    .select("id, key, name, value_type, unit, choices, formula")
    .in("id", [...new Set(items.map((i) => i.metric_id))]);
  const metricById = new Map(((metricRows ?? []) as MetricRow[]).map((m) => [m.id, m]));

  let saved = 0;
  const problems: string[] = [];

  for (const item of items) {
    const metric = metricById.get(item.metric_id);
    if (!metric) continue;
    const na = formData.get(`na_${item.id}`) === "on";
    // Berechnete und gesperrte (entfallene) Fragen schicken kein Feld mit.
    if (!na && !formData.has(`v_${item.id}`)) continue;
    const raw = String(formData.get(`v_${item.id}`) ?? "").trim();
    const note = String(formData.get(`n_${item.id}`) ?? "").trim();
    if (!na && !raw) {
      // Leeres Feld: noch nicht beantwortet. War vorher etwas gespeichert (z. B.
      // „N/A" wieder abgewählt oder Wert gelöscht), wird die Antwort entfernt.
      const existing = item.value_id ? valueById.get(item.value_id) : undefined;
      if (existing) {
        const del = await deleteValue(existing.id);
        if (del.error) problems.push(`${metric.name}: ${del.error.message}`);
        else {
          for (const id of [item.id, ...String(formData.get(`a_${item.id}`) ?? "").split(",").filter(Boolean)]) {
            await setItemStatus(id, "draft", { valueId: null });
          }
          saved++;
        }
      }
      continue;
    }
    // „Not available" nur mit Begründung — sonst wissen die VCs nicht, warum.
    if (na && !note && notAvailableNeedsReason(metric.key)) {
      problems.push(en ? `${metric.name}: please give a reason for “Not available”` : `${metric.name}: Begründung für „nicht verfügbar“ fehlt`);
      continue;
    }

    let typed: TypedValue;
    if (na) typed = NOT_AVAILABLE;
    else {
      const parsed = parseValue(metric.value_type, raw, locale, metric.choices);
      if ("error" in parsed) {
        problems.push(`${metric.name}: ${parsed.error}`);
        continue;
      }
      typed = parsed.value;
      // z. B. Todesfälle > 0: ohne Erläuterung nicht speichern.
      // z. B. Todesfälle > 0 oder „Major open litigations" = Yes: ohne Erläuterung nicht speichern.
      const positive = typed.value_bool === true || (typed.value_number ?? 0) > 0;
      if (NOTE_REQUIRED_IF_POSITIVE.has(metric.key) && positive && !note) {
        problems.push(en ? `${metric.name}: please explain in the comment` : `${metric.name}: bitte im Kommentar erläutern`);
        continue;
      }
    }

    const existing = item.value_id ? valueById.get(item.value_id) : undefined;
    if (existing && sameValue(existing, typed) && (existing.note ?? "") === note) continue;

    const value = await upsertValue({
      orgUnitId: item.org_unit_id,
      metricId: item.metric_id,
      periodId,
      value: typed,
      unit: metric.unit,
      source: "questionnaire",
      status: "draft",
      note: note || null,
      userId: session.userId,
    });
    if (value.error) {
      problems.push(`${metric.name}: ${value.error.message}`);
      continue;
    }
    const linked = await setItemStatus(item.id, "draft", { valueId: value.data.id });
    if (linked.error) problems.push(`${metric.name}: ${linked.error.message}`);
    else saved++;

    // Mehrere Fonds fragen dieselbe Metrik: der Wert existiert nur einmal, ihre
    // Positionen hängen am selben Wert.
    for (const otherId of String(formData.get(`a_${item.id}`) ?? "").split(",").filter(Boolean)) {
      await setItemStatus(otherId, "draft", { valueId: value.data.id });
    }
  }

  // Erst nach den Eingaben: die Formeln lesen die gerade gespeicherten Werte.
  // Über alle Fragen der Firma, nicht nur die sichtbaren — ein Editor ändert
  // z. B. FTE, berechnet wird auch „männliche FTE" eines Kollegen.
  const unitId = items[0]?.org_unit_id ?? null;
  const calc = unitId
    ? await applyFormulas({ orgUnitId: unitId, periodId, submit: false, userId: session.userId, locale })
    : { updated: 0, problems: [] as string[] };
  problems.push(...calc.problems);
  saved += calc.updated;
  // Fund & GP survey: Fragen aus der Fondsrechnung (Portfolio & Scope) nachziehen;
  // „Back to calculation" (recalc) verwirft eine eigene Eingabe (TODO 36).
  if (unitId && formData.get("view") === "vc") {
    const fc = await applySurveyCalc({ orgUnitId: unitId, periodId, userId: session.userId, recalc: String(formData.get("recalc") ?? "") || null });
    problems.push(...fc.problems);
    saved += fc.updated;
  }

  // „Mark as done" gilt für den Stand beim Melden — eine spätere Änderung öffnet wieder.
  if (saved > 0 && unitId) await setTaskDone(unitId, periodId, session.userId, false);


  return { saved, problems, itemIds, periodId, unitId: items[0]?.org_unit_id ?? null, userId: session.userId, locale };
}

/** Fehlende Pflichtantworten (entfallene Folgefragen zählen nicht). */
async function loadSurvey(unitId: string, periodId: string, opts?: Parameters<typeof loadPortal>[1]) {
  const portal = await loadPortal(unitId, opts);
  const period = portal.data?.find((p) => p.periodId === periodId) ?? null;
  const questions: PortalQuestion[] = period ? period.sections.flatMap((s) => s.questions) : [];
  const missing = questions.filter((q) => !q.notApplicable && !q.value);
  return { period, questions, missing };
}

/**
 * Speichern und Einreichen der KPI-Eingabe (Entscheidung 2026-10-07):
 * - mode=draft („Save"): alle geänderten Felder als Entwurf.
 * - mode=check („Submit survey", 1. Stufe): speichern, Vollständigkeit prüfen.
 *   Fehlt etwas → Liste der offenen Fragen; sonst → Bestätigung.
 * - mode=final („Yes, submit", 2. Stufe): noch einmal prüfen, dann alles einreichen.
 */
export async function savePortalAction(formData: FormData) {
  const as = String(formData.get("as") ?? "") || undefined;
  const mode = String(formData.get("mode") ?? "draft");
  const view = formData.get("view");
  const base = view === "tasks" ? "/tasks" : view === "vc" ? "/survey" : view === "review" ? "/review" : "/portal";
  const r = await saveDraft(formData);
  const en = r.locale === "en";

  revalidatePath("/portal");
  revalidatePath("/requests");
  revalidatePath("/tasks");

  if (r.problems.length > 0) {
    fail(
      as,
      en
        ? `${r.problems.length} fields not saved — ${r.problems.slice(0, 3).join(" · ")}`
        : `${r.problems.length} Felder nicht gespeichert — ${r.problems.slice(0, 3).join(" · ")}`,
      base,
    );
  }
  // „Mark as done" (My tasks): eigener Teil vollständig? Dann melden — eingereicht wird nicht.
  if (mode === "done") {
    if (!r.unitId) fail(as, en ? "Nothing to mark as done." : "Nichts zu melden.", base);
    const own = await companyMembership(r.userId);
    const mine = await loadSurvey(r.unitId, r.periodId, { assignedTo: { userId: r.userId, department: own?.department ?? null } });
    if (mine.missing.length > 0) {
      redirect(back(as, { missing: String(mine.missing.length), first: mine.missing[0].item.id }, "", base));
    }
    await setTaskDone(r.unitId, r.periodId, r.userId, true);
    redirect(back(as, { done: "1" }, "", base));
  }
  if (mode !== "check" && mode !== "final" && mode !== "resubmit") redirect(back(as, { saved: String(r.saved), mode: "draft" }, "", base));

  // Eingereicht wird gesammelt vom Firmen-Admin.
  const { session: me } = await getSession();
  if (!me || !(await canSubmitSurvey(me))) {
    fail(as, en ? "Only admins of your company can submit the survey." : "Nur Firmen-Admins reichen die Erhebung ein.", base);
  }

  if (!r.unitId) fail(as, en ? "Nothing to submit." : "Nichts einzureichen.", base);

  // „Resubmit corrections" (Reiter Review): nur die zurückgewiesenen Antworten dieser Seite.
  if (mode === "resubmit") {
    const { questions: all } = await loadSurvey(r.unitId, r.periodId);
    const ids = new Set(r.itemIds);
    const qs = all.filter((q) => ids.has(q.item.id) && q.value);
    const sub = await submitValues(qs.map((q) => q.value!.id), r.userId);
    if (sub.error) fail(as, sub.error.message, base);
    if (sub.data === 0) {
      fail(
        as,
        en
          ? "Nothing changed — correct the answer or explain it in the comment, then resubmit."
          : "Nichts geändert — Antwort korrigieren oder im Kommentar erläutern, dann erneut einreichen.",
        base,
      );
    }
    revalidatePath("/review");
    revalidatePath("/portal");
    revalidatePath("/tasks");
    await notifySubmitted({ companyId: r.unitId, periodId: r.periodId, resubmitted: true, createdBy: r.userId });
    const master = await syncCompanyMaster(r.unitId, r.periodId, en);
    if (master) fail(as, en ? `Resubmitted, but master data not updated: ${master}` : `Eingereicht, Stammdaten aber nicht übernommen: ${master}`, base);
    redirect(back(as, { resubmitted: String(sub.data) }, "", base));
  }

  const { period, questions, missing } = await loadSurvey(r.unitId, r.periodId);
  if (!period) fail(as, en ? "Survey not found." : "Erhebung nicht gefunden.", base);
  if (missing.length > 0) {
    redirect(back(as, { missing: String(missing.length), first: missing[0].item.id }, "", base));
  }
  if (mode === "check") redirect(back(as, { confirm: "1" }, "", base));

  const session = { userId: r.userId };
  const periodId = r.periodId;
  // Entfallene Folgefragen bekommen ausdrücklich „not applicable" — dann ist
  // auch für den Export klar, dass sie bewusst leer sind.
  // Gesammelt in einem Aufruf statt je Frage (TODO 31: „Submit survey" dauerte ~30 s).
  const naQuestions = questions.filter((x) => x.notApplicable && !x.value);
  if (naQuestions.length > 0) {
    const naValues = await upsertValues(
      naQuestions.map((q) => ({
        orgUnitId: q.item.org_unit_id,
        metricId: q.metric.id,
        periodId,
        value: NOT_APPLICABLE,
        unit: q.metric.unit,
        source: "questionnaire" as const,
        status: "draft" as const,
        note: null,
        userId: session.userId,
      })),
    );
    if (!naValues.error) {
      const byMetric = new Map(naValues.data.map((v) => [v.metric_id, v]));
      for (const q of naQuestions) q.value = byMetric.get(q.metric.id) ?? null;
      await setItemsStatus(
        naQuestions.filter((q) => q.value).flatMap((q) => [q.item, ...q.alsoAsked].map((it) => ({ itemId: it.id, valueId: q.value!.id }))),
        "draft",
      );
    }
  }

  const open = questions.filter((q) => q.value);
  const sub = await submitValues(open.map((q) => q.value!.id), session.userId);
  if (sub.error) fail(as, sub.error.message, base);
  // Neue Versionen setzen alle Positionen selbst zurück (submit_values); hier nur
  // noch offene Entwürfe — Geprüftes bleibt, wie der Investor es entschieden hat.
  const drafts = open.flatMap((q) =>
    [q.item, ...q.alsoAsked].filter((it) => it.status === "draft").map((it) => ({ itemId: it.id, valueId: q.value!.id })),
  );
  const linked = await setItemsStatus(drafts, "submitted");
  if (linked.error) fail(as, linked.error.message, base);

  revalidatePath("/portal");
  revalidatePath("/requests");
  revalidatePath("/tasks");
  // Mail an die Admins jedes fragenden VC (TODO 16).
  await notifySubmitted({ companyId: r.unitId, periodId: r.periodId, resubmitted: false, createdBy: r.userId });
  // Schritt 3: Name, Kennung und Land aus 0.1.1–0.1.3 gelten für alle VCs (Stammdaten, mit Historie).
  const master = await syncCompanyMaster(r.unitId, r.periodId, en);
  if (master) fail(as, en ? `Submitted, but master data not updated: ${master}` : `Eingereicht, Stammdaten aber nicht übernommen: ${master}`, base);
  redirect(back(as, { submitted: String(open.length) }, "", base));
}

/**
 * Automatisches Speichern aus dem Browser (AutoSave): wie „Save", aber ohne
 * Weiterleitung. Gibt den neuen Fortschritt zurück, damit die Leiste oben
 * mitläuft.
 */
export async function autosavePortalAction(
  formData: FormData,
): Promise<{ saved: number; problems: string[]; answered: number | null; total: number | null }> {
  const r = await saveDraft(formData);
  if (!r.unitId) return { saved: r.saved, problems: r.problems, answered: null, total: null };
  const { period } = await loadSurvey(r.unitId, r.periodId);
  revalidatePath("/requests");
  return {
    saved: r.saved,
    problems: r.problems,
    answered: period?.progress.answered ?? null,
    total: period?.progress.total ?? null,
  };
}


