// Import (Firmenseite): gelesene Werte → Werte der App, abgeglichen mit dem
// Fragebogen der Firma. Umrechnung rückwärts wie im Export:
// Excel-Vorlage in ihren Einheiten (Beträge in Millionen, Energie in GWh) →
// Einheit der App über metric_datapoint_map.transform; MRF-Beträge sind voll,
// Energie in GWh. Ja/Nein und Auswahltexte → Auswahl der App.
import "server-only";

import { MASTER_KEYS } from "@lib/company-id";
import { CURRENCY_METRIC, CURRENCY_TOKEN } from "@lib/currency";
import { esgDb } from "@lib/db/client";
import { listDatapoints, listMappingsByDatapoint } from "@lib/db/frameworks";
import { loadPortal, type PortalQuestion } from "@lib/db/portal";
import { formatValue, parseValue, type TypedValue } from "@lib/db/values";
import { parseFormula } from "@lib/formula";
import type { ReadResult } from "@lib/import/read";
import { datapointsByRef } from "@lib/templates/invest-europe";

export type PreviewState = "fill" | "differs" | "same" | "invalid" | "calculated" | "master" | "notAsked";

/** Stammdaten (Name, Kennung, Land, NACE) importiert man nie — beim Einreichen flössen sie in die Stammdaten der Firma. */
const MASTER = new Set<string>(Object.values(MASTER_KEYS));
export type PreviewItem = {
  ref: string;
  question: string;
  /** Wert, wie man ihn ins Feld tippen würde (Punkt als Dezimalzeichen) — wird beim Übernehmen erneut geprüft. */
  raw: string;
  newDisplay: string;
  oldDisplay: string | null;
  state: PreviewState;
  reason?: string;
};

const norm = (s: string) => s.toLowerCase().replace(/[\s\-–—_.,()/]+/g, " ").trim();

/** Skalierung je Referenz (App-Einheit → Vorlage), z. B. kWh → GWh 1e-6, Betrag → Millionen 1e-6. */
export async function scales(): Promise<Map<string, number>> {
  const db = await esgDb();
  const { data } = await db.from("frameworks").select("id, key").in("key", ["invest_europe_pc", "sfdr_pai"]);
  const out = new Map<string, number>();
  for (const f of (data ?? []) as { id: string }[]) {
    const [dps, maps] = await Promise.all([listDatapoints(f.id), listMappingsByDatapoint(f.id)]);
    for (const dp of dps.data ?? []) {
      const scale = (maps.data?.[dp.id]?.[0]?.transform as { scale?: unknown } | null | undefined)?.scale;
      if (typeof scale === "number" && scale !== 0 && !out.has(dp.code)) out.set(dp.code, scale);
    }
  }
  return out;
}

/** Auswahl der App zu einem Text aus der Datei; null, wenn nichts eindeutig passt. */
export function matchChoice(value: string, choices: string[]): string | null {
  const v = /^y(es)?$/i.test(value) ? "Yes" : /^no?$/i.test(value) ? "No" : value;
  const n = norm(v);
  return (
    choices.find((c) => c === v) ??
    choices.find((c) => norm(c) === n) ??
    // NACE „K_62_10“ / „K.62.10“ ↔ „K.62.10 …“; Liste „EUID“ ↔ App „EUID (European …)“
    choices.find((c) => norm(c).startsWith(n + " ") || n.startsWith(norm(c) + " ")) ??
    null
  );
}

function typed(q: PortalQuestion, raw: string): { value: TypedValue } | { error: string } {
  const choices = Array.isArray(q.metric.choices) ? (q.metric.choices as string[]) : undefined;
  return parseValue(q.metric.value_type, raw, "en", choices);
}

const same = (a: TypedValue, b: TypedValue) =>
  JSON.stringify([a.value_number === null ? null : Number(a.value_number), a.value_text, a.value_bool, a.value_date, a.value_json]) ===
  JSON.stringify([b.value_number === null ? null : Number(b.value_number), b.value_text, b.value_bool, b.value_date, b.value_json]);

export async function buildImportPreview(unitId: string, periodId: string, read: ReadResult) {
  const [portal, scale] = await Promise.all([loadPortal(unitId), scales()]);
  const pp = portal.data?.find((p) => p.periodId === periodId);
  const questions = pp?.sections.flatMap((s) => s.questions) ?? [];
  const byCode = new Map(questions.filter((q) => q.code).map((q) => [q.code!, q]));
  // Mappe einer anderen Fassung als der Fragebogen (2025er Datei, 2026er Zyklus oder
  // umgekehrt): Referenz → Kennzahl über die Vorlage der Datei, dann die Frage mit
  // dieser Kennzahl. Umnummerierte Fragen (GP 0.1.3.x → 0.2.1.x) landen so richtig.
  const fileRefs = read.version ? datapointsByRef(read.version, "pc") : null;
  const byKey = new Map(questions.map((q) => [q.metric.key, q]));
  const currencyQ = questions.find((q) => q.metric.key === CURRENCY_METRIC);
  const currency = typeof currencyQ?.value?.value_json === "string" ? currencyQ.value.value_json : null;

  const items: PreviewItem[] = [];
  for (const r of read.rows) {
    const key = fileRefs?.get(r.ref)?.metricKey;
    const atCode = byCode.get(r.ref);
    const q = key && atCode?.metric.key !== key ? byKey.get(key) : atCode;
    if (!q) {
      items.push({ ref: r.ref, question: "", raw: String(r.value), newDisplay: String(r.value), oldDisplay: null, state: "notAsked" });
      continue;
    }
    const unit = q.metric.unit?.replace(CURRENCY_TOKEN, currency ?? "currency") ?? null;
    const base = { ref: r.ref, question: q.metric.name };
    if (MASTER.has(q.metric.key)) {
      items.push({ ...base, raw: String(r.value), newDisplay: String(r.value), oldDisplay: q.value ? formatValue(q.value, { unit }, "en") : null, state: "master", reason: "Managed in your company's master data — not imported" });
      continue;
    }
    const f = q.formulaOff ? null : parseFormula(q.metric.formula);
    if (f && f.op !== "copy") {
      items.push({ ...base, raw: String(r.value), newDisplay: String(r.value), oldDisplay: null, state: "calculated", reason: "Calculated by the survey from other answers" });
      continue;
    }

    // In App-Einheiten umrechnen: Excel immer über die Skalierung der Vorlage; MRF nur, wo es
    // nicht um Beträge geht (Beträge sind dort voll, Energie in GWh wie in der Vorlage).
    let raw: string;
    if (q.metric.value_type === "number") {
      const n = typeof r.value === "number" ? r.value : Number(String(r.value).replace(/\s/g, ""));
      if (Number.isNaN(n)) {
        items.push({ ...base, raw: String(r.value), newDisplay: String(r.value), oldDisplay: null, state: "invalid", reason: "Not a number" });
        continue;
      }
      const s = scale.get(r.ref);
      const inverse = s && !(read.format === "mrf" && /currency/i.test(r.unit ?? ""));
      raw = String(inverse ? Number((n / s!).toPrecision(12)) : n);
    } else if (q.metric.value_type === "choice") {
      const choices = Array.isArray(q.metric.choices) ? (q.metric.choices as string[]) : [];
      const hit = choices.length ? matchChoice(String(r.value), choices) : String(r.value);
      if (!hit) {
        items.push({ ...base, raw: String(r.value), newDisplay: String(r.value), oldDisplay: null, state: "invalid", reason: "Not one of the options of this question" });
        continue;
      }
      raw = hit;
    } else if (q.metric.value_type === "boolean") {
      raw = /^(y|yes|true|1|ja)$/i.test(String(r.value)) ? "yes" : /^(n|no|false|0|nein)$/i.test(String(r.value)) ? "no" : String(r.value);
    } else {
      raw = String(r.value);
    }

    const parsed = typed(q, raw);
    if ("error" in parsed) {
      items.push({ ...base, raw, newDisplay: String(r.value), oldDisplay: null, state: "invalid", reason: parsed.error });
      continue;
    }
    const newDisplay = formatValue(parsed.value, { unit }, "en");
    const old = q.value;
    if (!old) items.push({ ...base, raw, newDisplay, oldDisplay: null, state: "fill" });
    else {
      const oldDisplay = formatValue(old, { unit }, "en");
      items.push({ ...base, raw, newDisplay, oldDisplay, state: same(parsed.value, old) ? "same" : "differs" });
    }
  }
  const count = (s: PreviewState) => items.filter((i) => i.state === s).length;
  return {
    items,
    counts: { fill: count("fill"), differs: count("differs"), same: count("same"), invalid: count("invalid"), calculated: count("calculated"), master: count("master"), notAsked: count("notAsked") },
    periodLabel: pp?.periodLabel ?? "",
  };
}
