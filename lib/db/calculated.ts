// Berechnete Metriken beim Speichern eines Fragebogen-Abschnitts nachziehen.
//
// Die Firma gibt nur die Eingänge ein (z. B. Umsatz gesamt und innerhalb EU);
// der berechnete Wert (außerhalb EU) wird hier aus den gespeicherten Werten
// derselben Einheit und Periode gebildet und wie eine Antwort abgelegt —
// Quelle „calculated", gleicher Status wie der Abschnitt. So landet er in
// Prüfung, Bericht und Export wie jeder andere Wert.
//
// Läuft mit der Service-Rolle über ALLE Fragen der Firma in der Periode
// (Zuweisungs-Reiter, 2026-10-08): ein Editor sieht per RLS nur seine Fragen,
// berechnet werden muss aber auch, was aus Eingaben anderer entsteht (FTE
// gesamt → männliche FTE). Gelesen werden nur gespeicherte Werte der Firma,
// geschrieben nur berechnete — dem Editor wird dabei nichts angezeigt.

import { createAdminClient } from "@lib/supabase/admin";
import { evaluateFormula, formulaActive, formulaInputs, parseFormula, type Formula } from "../formula";
import { CHOICE_DISABLES, choiceDisabled, choiceOf } from "../conditional";
import { isNotAvailable } from "../not-available";
import type { Locale } from "../i18n";

type Item = { id: string; metric_id: string; org_unit_id: string; status: string };
type Metric = { id: string; key: string; name: string; unit: string | null; formula: unknown };
type ValueRow = {
  metric_id: string;
  value_number: number | null;
  value_json: unknown;
  value_bool: boolean | null;
  source: string;
  status: string;
  note: string | null;
};
type Db = ReturnType<ReturnType<typeof createAdminClient>["schema"]>;

/** Positionen einer Kennzahl (mehrere Fonds fragen dieselbe) auf Status/Wert setzen. */
async function linkItems(db: Db, items: Item[], status: "draft" | "submitted", valueId: string | null) {
  await db
    .from("request_items")
    .update({ status, value_id: valueId, submitted_at: status === "submitted" ? new Date().toISOString() : undefined })
    .in("id", items.map((i) => i.id));
}

/** Berechneten Wert entfernen (Eingang geleert oder Übernahme abgekoppelt). */
async function removeCalculated(db: Db, items: Item[], orgUnitId: string, metricId: string, periodId: string) {
  const { data } = await db
    .from("metric_values")
    .select("id")
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId)
    .eq("metric_id", metricId)
    .maybeSingle();
  const row = data as { id: string } | null;
  if (!row) return;
  await db.from("metric_values").delete().eq("id", row.id);
  await linkItems(db, items, "draft", null);
}

/** „Excludes 2.2.5 (not available / not applicable)" — Codes aus der Vorlage. */
async function excludedNote(db: Db, keys: string[], locale: Locale): Promise<string> {
  const { data } = await db
    .from("metrics")
    .select("key, metric_datapoint_map(framework_datapoints(code, sort_order))")
    .in("key", keys);
  type Row = { key: string; metric_datapoint_map: { framework_datapoints: { code: string; sort_order: number } | null }[] };
  const codeByKey = new Map(
    ((data ?? []) as unknown as Row[]).map((m) => {
      const dps = m.metric_datapoint_map.map((x) => x.framework_datapoints).filter(Boolean) as { code: string; sort_order: number }[];
      dps.sort((a, b) => a.sort_order - b.sort_order);
      return [m.key, dps[0]?.code ?? m.key];
    }),
  );
  const codes = keys.map((k) => codeByKey.get(k) ?? k).join(", ");
  return locale === "en"
    ? `Excludes ${codes} (not available / not applicable)`
    : `Ohne ${codes} (nicht verfügbar / entfällt)`;
}

export async function applyFormulas(input: {
  /** Firma, deren berechnete Fragen nachgezogen werden — vom Aufrufer aus seinen sichtbaren Positionen. */
  orgUnitId: string;
  periodId: string;
  submit: boolean;
  userId: string;
  locale: Locale;
}): Promise<{ updated: number; problems: string[] }> {
  const problems: string[] = [];
  const db = createAdminClient().schema("int_esg");

  const { data: items } = await db
    .from("request_items")
    .select("id, metric_id, org_unit_id, status, data_requests!inner(period_id)")
    .eq("org_unit_id", input.orgUnitId)
    .eq("data_requests.period_id", input.periodId);
  const all = (items ?? []) as unknown as Item[];
  // Abgefragte Kennzahlen dieser Erhebung: Regeln mit nicht abgefragten Eingängen
  // gelten nicht (Größenklasse, z. B. PAI 5.2 bei Minimum) — dort bleibt die Eingabe.
  const askedIds = new Set(all.map((i) => i.metric_id));
  const open = all.filter((i) => i.status !== "approved");
  if (open.length === 0) return { updated: 0, problems };
  // Je Kennzahl einmal rechnen; alle Positionen (Fonds) hängen am selben Wert.
  const itemsByMetric = new Map<string, Item[]>();
  for (const i of open) itemsByMetric.set(i.metric_id, [...(itemsByMetric.get(i.metric_id) ?? []), i]);

  const { data: calcMetrics } = await db
    .from("metrics")
    .select("id, key, name, unit, formula")
    .in("id", [...new Set(open.map((i) => i.metric_id))])
    .not("formula", "is", null);
  const calcById = new Map(((calcMetrics ?? []) as Metric[]).map((m) => [m.id, m]));
  if (calcById.size === 0) return { updated: 0, problems };

  let updated = 0;
  for (const [metricId, group] of itemsByMetric) {
    const item = group[0];
    const metric = calcById.get(metricId);
    const formula = metric ? parseFormula(metric.formula) : null;
    if (!metric || !formula) continue;

    // Neben den Eingängen: die Auswahlfrage einer Übernahme und die
    // Elternfragen, die einen Summanden entfallen lassen können.
    const keys = [
      ...formulaInputs(formula),
      ...(formula.op === "copy" ? [formula.when.key] : []),
      ...formula.of.map((k) => CHOICE_DISABLES[k]?.parent).filter((k): k is string => Boolean(k)),
    ];
    const { data: inputs } = await db.from("metrics").select("id, key").in("key", keys);
    const keyById = new Map(((inputs ?? []) as { id: string; key: string }[]).map((m) => [m.id, m.key]));
    const idByKey = new Map([...keyById].map(([id, k]) => [k, id]));
    const needs = [...formula.of, ...(formula.op === "copy" ? [formula.when.key] : [])];
    if (needs.some((k) => !askedIds.has(idByKey.get(k) ?? ""))) continue;
    const { data: vals } = await db
      .from("metric_values")
      .select("metric_id, value_number, value_json, value_bool, source, status, note")
      .eq("org_unit_id", item.org_unit_id)
      .eq("period_id", input.periodId)
      .in("metric_id", [...keyById.keys(), metric.id]);
    const rows = (vals ?? []) as ValueRow[];
    const current = rows.find((v) => v.metric_id === metric.id);
    const valByKey = new Map<string, ValueRow>();
    for (const v of rows) if (v.metric_id !== metric.id) valByKey.set(keyById.get(v.metric_id) ?? "", v);

    // Übernahme abgekoppelt (andere Auswahl): ein früher übernommener Wert gilt
    // nicht mehr, die Frage ist wieder ein normales Eingabefeld.
    if (!formulaActive(formula, choiceOf(valByKey.get(formula.op === "copy" ? formula.when.key : "")))) {
      if (current && current.source === "calculated" && current.status !== "approved") {
        await removeCalculated(db, group, item.org_unit_id, metric.id, input.periodId);
        updated++;
      }
      continue;
    }

    // Summe des Vorhandenen: nicht verfügbare und entfallene Summanden zählen nicht.
    let active: Formula = formula;
    let excluded: string[] = [];
    let inputNotAvailable = false;
    if (formula.op === "sum" && formula.skipUnavailable) {
      excluded = formula.of.filter(
        (k) =>
          isNotAvailable(valByKey.get(k) ?? null) ||
          choiceDisabled(k, choiceOf(valByKey.get(CHOICE_DISABLES[k]?.parent ?? ""))),
      );
      const rest = formula.of.filter((k) => !excluded.includes(k));
      if (rest.length === 0) inputNotAvailable = true;
      else active = { op: "sum", of: rest };
    } else {
      // Ist ein Eingang „Not available", ist es das Ergebnis auch.
      inputNotAvailable = formula.of.some((k) => isNotAvailable(valByKey.get(k) ?? null));
    }
    const byKey: Record<string, number | null> = {};
    for (const [k, v] of valByKey) byKey[k] = v.value_number === null ? null : Number(v.value_number);

    const result = inputNotAvailable ? null : evaluateFormula(active, byKey);
    if (result && result.kind === "missing") {
      // Eingang wieder geleert: ein früher berechneter Wert gilt nicht mehr.
      if (current && current.status !== "approved") {
        await removeCalculated(db, group, item.org_unit_id, metric.id, input.periodId);
        updated++;
      }
      continue;
    }
    if (result && result.kind === "negative") {
      problems.push(
        input.locale === "en"
          ? `${metric.name}: the parts add up to more than the total`
          : `${metric.name}: die Teilwerte sind größer als der Gesamtwert`,
      );
      continue;
    }

    const next = result
      ? { value_number: result.value, value_text: null, value_bool: null, value_date: null, value_json: null }
      : { value_number: null, value_text: null, value_bool: null, value_date: null, value_json: { not_available: true } };
    // Fehlende Summanden stehen als Vermerk am Wert (Prüfung, Bericht).
    const note = result && excluded.length > 0 ? await excludedNote(db, excluded, input.locale) : null;
    // Unverändert → nicht neu schreiben (sonst fiele ein eingereichter Wert auf Entwurf zurück).
    if (
      current &&
      current.source === "calculated" &&
      (result ? Number(current.value_number) === result.value : isNotAvailable(current)) &&
      (current.note ?? null) === note
    ) continue;

    const status = input.submit ? "submitted" : "draft";
    const now = new Date().toISOString();
    const saved = await db
      .from("metric_values")
      .upsert(
        {
          org_unit_id: item.org_unit_id,
          metric_id: metric.id,
          period_id: input.periodId,
          ...next,
          unit: metric.unit,
          source: "calculated",
          status,
          note,
          submitted_at: input.submit ? now : null,
          submitted_by: input.submit ? input.userId : null,
          approved_at: null,
          approved_by: null,
          updated_by: input.userId,
          updated_at: now,
        },
        { onConflict: "org_unit_id,metric_id,period_id" },
      )
      .select("id")
      .single();
    if (saved.error) {
      problems.push(`${metric.name}: ${saved.error.message}`);
      continue;
    }
    await linkItems(db, group, status, (saved.data as { id: string }).id);
    updated++;
  }
  return { updated, problems };
}
