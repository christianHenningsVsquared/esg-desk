// Werte (SPEC §2.2). Die Mitte des Modells: genau ein Wert pro Tripel
// Einheit × Metrik × Periode. Korrekturen überschreiben, sie hängen nicht an —
// der Unique-Index erzwingt es, und value_history hält den alten Stand fest.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type { ValueReviewRow, ValueVersionRow } from "./types";
import type { Locale } from "../i18n";
import { parseNumber } from "../number";
import { isNotAvailable } from "../not-available";
import type { MetricRow, MetricValueRow, ValueSource, ValueStatus, ValueType } from "./types";

const COLUMNS =
  "id, org_unit_id, metric_id, period_id, value_number, value_text, value_bool, value_date, value_json, unit, source, status, note, submitted_at, submitted_by, approved_at, approved_by, current_version_id, created_at, updated_at, created_by, updated_by";

/** Die getrennten Wertspalten, passend zum value_type der Metrik. */
export type TypedValue = Pick<
  MetricValueRow,
  "value_number" | "value_text" | "value_bool" | "value_date" | "value_json"
>;

/**
 * Freigeben mit Korrektur: Der VC legt an seiner Freigabe einen
 * eigenen Wert ab (value_reviews.corrected_*). Er gilt nur für diesen Mandanten —
 * alles, was freigegebene Werte liest (Berichte, Export, PAI, Vorjahr), überlagert
 * die Version damit.
 */
export const CORRECTION_COLUMNS = "corrected, corrected_number, corrected_text, corrected_bool, corrected_date, corrected_json";
export type Correction = {
  corrected?: boolean | null;
  corrected_number?: number | null;
  corrected_text?: string | null;
  corrected_bool?: boolean | null;
  corrected_date?: string | null;
  corrected_json?: unknown;
};

/** Die Korrektur als Wert; null ohne Korrektur. */
export function correctedValue(r: Correction): TypedValue | null {
  if (!r.corrected) return null;
  return {
    value_number: r.corrected_number === null || r.corrected_number === undefined ? null : Number(r.corrected_number),
    value_text: r.corrected_text ?? null,
    value_bool: r.corrected_bool ?? null,
    value_date: r.corrected_date ?? null,
    value_json: (r.corrected_json ?? null) as TypedValue["value_json"],
  };
}

/** Freigegebene Version mit der eigenen Korrektur überlagern (ohne Korrektur unverändert). */
export function applyCorrection<T extends object>(version: T, r: Correction): T {
  const c = correctedValue(r);
  return c ? { ...version, ...c } : version;
}

const EMPTY: TypedValue = {
  value_number: null,
  value_text: null,
  value_bool: null,
  value_date: null,
  value_json: null,
};

/**
 * Rohe Formulareingabe → die eine passende Wertspalte.
 *
 * Der CHECK in Abschnitt 3 verlangt, dass genau eine gesetzt ist; welche,
 * bestimmt metrics.value_type. Ein leerer String ist kein Wert — sonst legt
 * ein versehentlich abgeschicktes Formular einen leeren Datensatz an, der
 * später als „erfasst" zählt.
 */
export function parseValue(
  valueType: ValueType,
  raw: string,
  locale: Locale = "de",
  choices?: unknown,
): { value: TypedValue } | { error: string } {
  const en = locale === "en";
  const trimmed = raw.trim();
  if (!trimmed) return { error: en ? "No value given." : "Kein Wert angegeben." };

  switch (valueType) {
    case "number": {
      // Englische und deutsche Schreibweise, Tausendertrennzeichen (lib/number.ts).
      const n = parseNumber(trimmed, locale);
      if (n === null) return { error: en ? `"${raw}" is not a number.` : `„${raw}“ ist keine Zahl.` };
      return { value: { ...EMPTY, value_number: n } };
    }
    case "boolean": {
      const yes = ["true", "ja", "yes", "1"].includes(trimmed.toLowerCase());
      const no = ["false", "nein", "no", "0"].includes(trimmed.toLowerCase());
      if (!yes && !no) return { error: en ? `"${raw}" is not a yes/no value.` : `„${raw}“ ist kein Ja/Nein-Wert.` };
      return { value: { ...EMPTY, value_bool: yes } };
    }
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed))
        return { error: en ? "Date expected as YYYY-MM-DD." : "Datum im Format JJJJ-MM-TT erwartet." };
      return { value: { ...EMPTY, value_date: trimmed } };
    }
    case "choice":
      // Lange Listen kommen über ein Suchfeld, in das man auch Freitext tippen
      // kann — deshalb hier gegen die Liste prüfen, nicht nur im Browser.
      if (Array.isArray(choices) && choices.length > 0 && !choices.includes(trimmed))
        return { error: en ? `"${raw}" is not in the list.` : `„${raw}“ steht nicht in der Auswahlliste.` };
      return { value: { ...EMPTY, value_json: trimmed } };
    case "file":
      // Der Wert ist der Beleg selbst; die Datei landet in evidence, hier steht
      // nur die Referenz. Bis der Storage-Bucket existiert, ist das ein Pfad
      // als Text (db/README.md, offener Punkt).
      return { value: { ...EMPTY, value_json: { storage_path: trimmed } } };
    case "text":
    default:
      return { value: { ...EMPTY, value_text: trimmed } };
  }
}

/** Wert einer Metrik lesbar machen — für Listen, Berichte und die Historie. */
export function formatValue(
  value: Partial<TypedValue>,
  metric?: Pick<MetricRow, "unit">,
  locale: Locale = "de",
): string {
  if (isNotAvailable(value)) return locale === "en" ? "Not available" : "nicht verfügbar";
  if (value.value_number !== null && value.value_number !== undefined) {
    const n = value.value_number.toLocaleString(locale === "en" ? "en-GB" : "de-DE", { maximumFractionDigits: 4 });
    return metric?.unit ? `${n} ${metric.unit}` : n;
  }
  if (value.value_bool !== null && value.value_bool !== undefined) {
    if (locale === "en") return value.value_bool ? "yes" : "no";
    return value.value_bool ? "ja" : "nein";
  }
  if (value.value_date) return value.value_date;
  if (value.value_text) return value.value_text;
  if (value.value_json !== null && value.value_json !== undefined) {
    return typeof value.value_json === "string" ? value.value_json : JSON.stringify(value.value_json);
  }
  return "—";
}

export async function getValue(
  orgUnitId: string,
  metricId: string,
  periodId: string,
): Promise<Loaded<MetricValueRow | null>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("metric_values")
    .select(COLUMNS)
    .eq("org_unit_id", orgUnitId)
    .eq("metric_id", metricId)
    .eq("period_id", periodId)
    .maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as MetricValueRow | null) ?? null, error: null };
}

export async function getValueById(id: string): Promise<Loaded<MetricValueRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("metric_values").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as MetricValueRow | null) ?? null, error: null };
}

/**
 * Wert setzen — Insert oder Update auf dem Tripel. Bewusst `upsert` mit
 * onConflict auf den Unique-Index statt select-dann-insert: zwei gleichzeitige
 * Einreichungen derselben Zelle würden sonst als Unique-Verletzung scheitern
 * statt sich zu überschreiben.
 */
export async function upsertValue(input: {
  orgUnitId: string;
  metricId: string;
  periodId: string;
  value: TypedValue;
  unit?: string | null;
  source: ValueSource;
  status: ValueStatus;
  note?: string | null;
  userId: string;
}): Promise<Loaded<MetricValueRow>> {
  const db = await esgDb();
  const now = new Date().toISOString();
  const submitted = input.status !== "draft";

  const { data, error } = await db
    .from("metric_values")
    .upsert(
      {
        org_unit_id: input.orgUnitId,
        metric_id: input.metricId,
        period_id: input.periodId,
        ...input.value,
        unit: input.unit ?? null,
        source: input.source,
        status: input.status,
        note: input.note ?? null,
        submitted_at: submitted ? now : null,
        submitted_by: submitted ? input.userId : null,
        // Freigabe hat einen eigenen Weg (approveValue); hier nie setzen,
        // sonst umgeht ein Contributor über das Erfassungsformular die
        // Analyst-Schranke aus der Policy.
        approved_at: null,
        approved_by: null,
        updated_by: input.userId,
        updated_at: now,
      },
      { onConflict: "org_unit_id,metric_id,period_id" },
    )
    .select(COLUMNS)
    .single();

  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as MetricValueRow, error: null };
}

/** Mehrere Werte in einem Aufruf anlegen/ändern (TODO 31) — Felder wie upsertValue. */
export async function upsertValues(
  rows: {
    orgUnitId: string;
    metricId: string;
    periodId: string;
    value: TypedValue;
    unit?: string | null;
    source: ValueSource;
    status: ValueStatus;
    note?: string | null;
    userId: string;
  }[],
): Promise<Loaded<MetricValueRow[]>> {
  if (rows.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("metric_values")
    .upsert(
      rows.map((input) => {
        const submitted = input.status !== "draft";
        return {
          org_unit_id: input.orgUnitId,
          metric_id: input.metricId,
          period_id: input.periodId,
          ...input.value,
          unit: input.unit ?? null,
          source: input.source,
          status: input.status,
          note: input.note ?? null,
          submitted_at: submitted ? now : null,
          submitted_by: submitted ? input.userId : null,
          approved_at: null,
          approved_by: null,
          updated_by: input.userId,
          updated_at: now,
        };
      }),
      { onConflict: "org_unit_id,metric_id,period_id" },
    )
    .select(COLUMNS);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as MetricValueRow[], error: null };
}

/**
 * Freigeben oder ablehnen. Nur freigegebene Werte fließen in einen Bericht —
 * die Policy in Abschnitt 5 verlangt dafür mindestens `analyst`.
 */
export async function reviewValue(
  valueId: string,
  decision: "approved" | "rejected",
  _userId: string,
  comment: string | null = null,
): Promise<Loaded<MetricValueRow>> {
  // Schritt 2: Entscheidung des eigenen Mandanten an der aktuellen Version
  // (int_esg.review_version) — der Wert selbst bleibt „eingereicht".
  const db = await esgDb();
  const { error } = await db.rpc("review_version", { p_value_id: valueId, p_decision: decision, p_comment: comment });
  if (error) return { data: null, error: classifyDbError(error) };
  const after = await getValueById(valueId);
  if (after.error) return { data: null, error: after.error };
  if (!after.data) return { data: null, error: { kind: "conflict", message: "Wert nicht gefunden." } };
  return { data: after.data, error: null };
}

/** Alle Werte einer Einheit in einer Periode, für die Detailansicht. */
export async function listValuesForUnit(
  orgUnitId: string,
  periodId: string,
): Promise<Loaded<MetricValueRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("metric_values")
    .select(COLUMNS)
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as MetricValueRow[], error: null };
}

/**
 * Aggregation über den Teilbaum — ruft int_esg.rollup_metric(). Die
 * Baumrekursion gehört in SQL; in TypeScript wäre das ein Query pro Ebene.
 */
export async function rollup(
  orgUnitId: string,
  metricId: string,
  periodId: string,
): Promise<Loaded<number | null>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("rollup_metric", {
    p_org_unit: orgUnitId,
    p_metric: metricId,
    p_period: periodId,
  });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as number | null) ?? null, error: null };
}

export async function rollupCoverage(
  orgUnitId: string,
  metricId: string,
  periodId: string,
): Promise<Loaded<{ approved: number; pending: number; units: number }>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("rollup_coverage", {
    p_org_unit: orgUnitId,
    p_metric: metricId,
    p_period: periodId,
  });
  if (error) return { data: null, error: classifyDbError(error) };
  const row = Array.isArray(data) ? data[0] : data;
  return {
    data: (row as { approved: number; pending: number; units: number }) ?? { approved: 0, pending: 0, units: 0 },
    error: null,
  };
}

/** Werte nach IDs (für die Prüfliste). */
export async function listValuesByIds(ids: string[]): Promise<Loaded<MetricValueRow[]>> {
  if (ids.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const out: MetricValueRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from("metric_values").select(COLUMNS).in("id", ids.slice(i, i + 200));
    if (error) return { data: null, error: classifyDbError(error) };
    out.push(...((data ?? []) as MetricValueRow[]));
  }
  return { data: out, error: null };
}

/**
 * Prüfentscheidung für mehrere Werte auf einmal — und für alle Positionen,
 * die an diesen Werten hängen. Ein Wert beantwortet oft mehrere Positionen
 * (dieselbe Frage von mehreren Fonds); freigegeben wird die Antwort, nicht
 * jede Kopie einzeln.
 */
export async function reviewValues(
  valueIds: string[],
  decision: "approved" | "rejected",
  _userId: string,
  comment: string | null = null,
): Promise<Loaded<number>> {
  // Schritt 2: je Wert int_esg.review_version — Entscheidung des eigenen
  // Mandanten an der aktuellen Version, Ablehnung nur mit Begründung; die
  // Positionen des Mandanten spiegeln sie, der Wert bleibt „eingereicht".
  if (valueIds.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  let n = 0;
  for (const id of valueIds) {
    const { error } = await db.rpc("review_version", { p_value_id: id, p_decision: decision, p_comment: comment });
    if (error) return { data: null, error: classifyDbError(error) };
    n++;
  }
  return { data: n, error: null };
}

/**
 * Gespeicherte Antworten einreichen (Entwurf/zurückgewiesen → eingereicht).
 * Freigegebene bleiben unangetastet. Für „Submit survey" in der KPI-Eingabe.
 */
export async function submitValues(valueIds: string[], _userId: string): Promise<Loaded<number>> {
  // Schritt 2: int_esg.submit_values friert jeden Wert als Version ein (nur bei
  // Änderung gegenüber der letzten) und setzt ihn auf „eingereicht".
  if (valueIds.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  const { data, error } = await db.rpc("submit_values", { p_value_ids: valueIds });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: Number(data ?? 0), error: null };
}

/** Versionen eines Werts, neueste zuerst. */
export async function listVersions(valueId: string): Promise<Loaded<ValueVersionRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("value_versions")
    .select("id, value_id, org_unit_id, metric_id, period_id, version_no, value_number, value_text, value_bool, value_date, value_json, unit, note, source, submitted_at, submitted_by")
    .eq("value_id", valueId)
    .order("version_no", { ascending: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as ValueVersionRow[], error: null };
}

/**
 * Prüfungen zu allen Werten einer Einheit und Periode — Portfoliokontakte sehen
 * alle Investoren, intern nur den eigenen Mandanten (Regel in der Funktion).
 */
export async function listReviewsForUnit(orgUnitId: string, periodId: string): Promise<Loaded<ValueReviewRow[]>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("value_reviews_for_unit", { p_org_unit_id: orgUnitId, p_period_id: periodId });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as ValueReviewRow[], error: null };
}

/**
 * Vom eigenen Mandanten freigegebene Versionen (je Wert die neueste) einer
 * Einheit und Periode — Export und Berichte lesen genau diese.
 */
export async function approvedVersionsForUnit(orgUnitId: string, periodId: string): Promise<Loaded<Map<string, ValueVersionRow>>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("value_reviews")
    .select(`decision, ${CORRECTION_COLUMNS}, value_versions!inner(id, value_id, org_unit_id, metric_id, period_id, version_no, value_number, value_text, value_bool, value_date, value_json, unit, note, source, submitted_at, submitted_by)`)
    .eq("decision", "approved")
    .eq("value_versions.org_unit_id", orgUnitId)
    .eq("value_versions.period_id", periodId);
  if (error) return { data: null, error: classifyDbError(error) };
  const best = new Map<string, ValueVersionRow>();
  for (const row of (data ?? []) as unknown as ({ value_versions: ValueVersionRow } & Correction)[]) {
    const v = applyCorrection(row.value_versions, row);
    const cur = best.get(v.value_id);
    if (!cur || cur.version_no < v.version_no) best.set(v.value_id, v);
  }
  return { data: best, error: null };
}

/** Mandanteneigener Wert (int_esg.tenant_values) — vom VC importiert, gilt nur für ihn. */
export type TenantValue = TypedValue & { metric_id: string; org_unit_id: string; unit: string | null; note: string | null; source: string; source_file: string | null };

/**
 * Mandanteneigene Werte einer oder mehrerer Einheiten in einer Periode, je Einheit
 * nach Kennzahl (RLS: nur der eigene Mandant). Berichte, PAI und Export nehmen sie,
 * wo es keine vom Mandanten freigegebene Antwort der Firma gibt. Fehlt die Tabelle
 * (Schema noch nicht angewendet), ist das Ergebnis leer statt eines Fehlers.
 */
export async function tenantValuesFor(orgUnitIds: string[], periodId: string): Promise<Map<string, Map<string, TenantValue>>> {
  const out = new Map<string, Map<string, TenantValue>>();
  if (orgUnitIds.length === 0) return out;
  const db = await esgDb();
  const { data, error } = await db
    .from("tenant_values")
    .select("org_unit_id, metric_id, value_number, value_text, value_bool, value_date, value_json, unit, note, source, source_file")
    .in("org_unit_id", orgUnitIds)
    .eq("period_id", periodId);
  if (error) return out;
  for (const v of (data ?? []) as TenantValue[]) {
    const m = out.get(v.org_unit_id) ?? new Map<string, TenantValue>();
    m.set(v.metric_id, v);
    out.set(v.org_unit_id, m);
  }
  return out;
}

/** Freigeben mit Korrektur (int_esg.correct_value): eigener Wert + Pflichtbegründung, nur für den eigenen Mandanten. */
export async function correctValue(valueId: string, value: TypedValue, comment: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.rpc("correct_value", {
    p_value_id: valueId,
    p_number: value.value_number,
    p_text: value.value_text,
    p_bool: value.value_bool,
    p_date: value.value_date,
    p_json: value.value_json,
    p_comment: comment,
  });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/** Eine Antwort entfernen (Feld geleert, „N/A" abgewählt). RLS: Datengeber nur Entwürfe. */
export async function deleteValue(valueId: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("metric_values").delete().eq("id", valueId);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}
