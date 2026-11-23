// Vorlagen-Import (SPEC §2.3 + §2.7).
//
// Eine Vorlage bringt drei Dinge auf einmal mit: das Rahmenwerk mit seinen
// Datenpunkten, die passenden Metriken und das Mapping dazwischen. Ohne das
// dritte wäre der Import nutzlos — ein Datenpunkt ohne zugeordnete Metrik
// bleibt in jedem Bericht leer.
//
// Der Import ist idempotent auf Ebene der fachlichen Schlüssel: erneutes
// Importieren derselben Version legt nichts doppelt an. Das ist wichtig, weil
// der Import über die Oberfläche ausgelöst wird und ein Doppelklick sonst 300
// Metriken verdoppelte.

import { esgDb, classifyDbError, type EsgClient, type Loaded } from "./client";
import { INVEST_EUROPE_2025, INVEST_EUROPE_VERSION, type TemplateLevel } from "@lib/templates/invest-europe-2025";
import { INVEST_EUROPE_2026, INVEST_EUROPE_2026_VERSION } from "@lib/templates/invest-europe-2026";
import { splitSfdrPai } from "@lib/templates/sfdr-pai";
import { SFDR_ADDITIONAL_VERSION, SFDR_PAI_ADDITIONAL } from "@lib/templates/sfdr-pai-additional";
import type { FrameworkRow, MetricRow } from "./types";

export type TemplateCatalogEntry = {
  id: string;
  name: string;
  version: string;
  source: string;
  levels: TemplateLevel[];
};

/**
 * Verfügbare Vorlagen. Bewußt eine Liste im Code und keine Tabelle: eine
 * Vorlage ist versionierter Inhalt, der mit der App ausgeliefert und im Repo
 * reviewbar sein muß — nicht etwas, das jemand zur Laufzeit einpflegt.
 */
export const TEMPLATES: TemplateCatalogEntry[] = [
  {
    id: "invest_europe_2025",
    name: "Invest Europe ESG Reporting Template",
    version: INVEST_EUROPE_VERSION,
    source: "Invest Europe, Fassung 2025 (Arbeitsmappe im Repo, abgeleitet per scripts/extract-invest-europe.py)",
    levels: INVEST_EUROPE_2025,
  },
  // Neben der 2025er, nicht statt ihr: alte Zyklen und der Upload alter Mappen
  // brauchen sie weiter. Gleiche Rahmenwerk-Schlüssel, Fassung 2026; Fragen, die es
  // schon 2025 gab, teilen sich die Metrik (lib/templates/invest-europe.ts).
  {
    id: "invest_europe_2026",
    name: "Invest Europe ESG Reporting Template",
    version: INVEST_EUROPE_2026_VERSION,
    source: "Invest Europe, Fassung 2026 vom 20.10.2026 (lib/templates/invest-europe-2026.xlsx, abgeleitet per scripts/extract-invest-europe.py --version 2026)",
    levels: INVEST_EUROPE_2026,
  },
  {
    id: "sfdr_pai_additional_2022",
    name: "SFDR PAI — additional indicators (Tables 2 and 3)",
    version: SFDR_ADDITIONAL_VERSION,
    source: "Delegierte Verordnung (EU) 2022/1288, Anhang I, Tabellen 2 und 3 (Texte wörtlich, lib/templates/sfdr-pai-additional.ts)",
    levels: SFDR_PAI_ADDITIONAL,
  },
];

export function getTemplate(id: string): TemplateCatalogEntry | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

export type ImportResult = {
  frameworks: { key: string; name: string; datapoints: number; created: boolean }[];
  metricsCreated: number;
  metricsExisting: number;
  mappingsCreated: number;
};

/**
 * Vorlage importieren. Legt je Ebene ein Rahmenwerk an (PC, Fund, GP), dazu
 * die Datenpunkte, die Metriken und das 1:1-Mapping.
 *
 * Warum 1:1 Metrik je Datenpunkt: das Invest-Europe-Template ist ein
 * Fragebogen — jede Zeile wird direkt beantwortet, es gibt keine
 * dahinterliegende, mehrfach genutzte Kennzahl. Kommt später ein zweites
 * Rahmenwerk dazu, wird es auf **diese** Metriken gemappt statt neue anzulegen;
 * genau dafür ist die Mapping-Tabelle da.
 */
export async function importTemplate(
  templateId: string,
  userId: string,
  client?: EsgClient,
): Promise<Loaded<ImportResult>> {
  const tpl = getTemplate(templateId);
  if (!tpl) return { data: null, error: { kind: "conflict", message: "Unbekannte Vorlage." } };

  // `client` ist der Testeinstieg: ohne ihn der Session-Client unter RLS, mit
  // ihm ein beliebiger — etwa Service-Role aus einem Skript.
  const db = client ?? (await esgDb());
  const result: ImportResult = { frameworks: [], metricsCreated: 0, metricsExisting: 0, mappingsCreated: 0 };

  // ─── Metriken zuerst: sie sind rahmenwerkübergreifend und werden von allen
  // drei Ebenen referenziert. Vorhandene bleiben unangetastet — ein erneuter
  // Import darf eine von Hand angepaßte Metrik nicht überschreiben.
  const allDps = tpl.levels.flatMap((l) => l.datapoints);
  const keys = [...new Set(allDps.map((d) => d.metricKey))];

  const existing = await db.from("metrics").select("id, key, value_type, choices").in("key", keys);
  if (existing.error) return { data: null, error: classifyDbError(existing.error) };
  const metricIdByKey = new Map((existing.data ?? []).map((m) => [(m as MetricRow).key, (m as MetricRow).id]));
  result.metricsExisting = metricIdByKey.size;

  // Eine neuere Fassung darf eine Auswahlliste nur verlängern (2026: „Other" bei
  // 0.1.2.1). Dann bekommt die vorhandene Metrik die längere Liste — alte Antworten
  // bleiben gültig. Alles andere an einer vorhandenen Metrik bleibt, wie es ist.
  for (const m of (existing.data ?? []) as Pick<MetricRow, "id" | "key" | "value_type" | "choices">[]) {
    const tplChoices = allDps.find((d) => d.metricKey === m.key && d.valueType === "choice")?.choices;
    const own = Array.isArray(m.choices) ? (m.choices as string[]) : null;
    if (m.value_type !== "choice" || !tplChoices || !own || tplChoices.length <= own.length) continue;
    if (!own.every((c, i) => tplChoices[i] === c)) continue;
    const upd = await db.from("metrics").update({ choices: tplChoices }).eq("id", m.id);
    if (upd.error) return { data: null, error: classifyDbError(upd.error) };
  }

  // Eine Metrik je Schlüssel, nicht je Datenpunkt: wiederholt die Vorlage eine
  // Frage (SFDR-PAI-Teil), zeigen beide Datenpunkte auf dieselbe Metrik.
  const seen = new Set<string>();
  const toCreate = allDps.filter((d) => {
    if (metricIdByKey.has(d.metricKey) || seen.has(d.metricKey)) return false;
    seen.add(d.metricKey);
    return true;
  });
  for (const chunk of chunks(toCreate, 200)) {
    const rows = chunk.map((d) => ({
      key: d.metricKey,
      name: d.label, // ungekürzt — PAI 11.1 hat 242 Zeichen und endete sonst mitten im Wort
      description: d.section.join(" › ") || null,
      category: d.category,
      value_type: d.valueType,
      // metrics_number_has_unit: eine Zahl ohne Einheit lehnt die DB ab.
      unit: d.valueType === "number" ? (d.unit ?? "count") : d.unit,
      aggregation: d.aggregation,
      formula: d.formula ?? null,
      choices: d.valueType === "choice" ? d.choices : null,
      is_custom: false,
      created_by: userId,
    }));
    const ins = await db.from("metrics").insert(rows).select("id, key");
    if (ins.error) return { data: null, error: classifyDbError(ins.error) };
    for (const m of ins.data ?? []) metricIdByKey.set((m as MetricRow).key, (m as MetricRow).id);
    result.metricsCreated += (ins.data ?? []).length;
  }

  // ─── Je Ebene ein Rahmenwerk plus Datenpunkte plus Mapping ───
  // Der SFDR-PAI-Teil der PC-Ebene wird ein eigenes Rahmenwerk (lib/templates/sfdr-pai.ts).
  for (const level of splitSfdrPai(tpl.levels)) {
    const fw = await db
      .from("frameworks")
      .upsert(
        {
          key: level.frameworkKey,
          name: level.name,
          version: tpl.version,
          is_active: true,
        },
        { onConflict: "key,version" },
      )
      .select("id, key, name, version, effective_from, is_active, owner_org_unit_id, created_at, updated_at")
      .single();
    if (fw.error) return { data: null, error: classifyDbError(fw.error) };
    const frameworkId = (fw.data as FrameworkRow).id;

    const before = await db
      .from("framework_datapoints")
      .select("id, code")
      .eq("framework_id", frameworkId);
    if (before.error) return { data: null, error: classifyDbError(before.error) };
    const dpIdByCode = new Map((before.data ?? []).map((d) => [(d as { code: string }).code, (d as { id: string }).id]));
    const wasEmpty = dpIdByCode.size === 0;

    for (const chunk of chunks(level.datapoints, 200)) {
      const rows = chunk.map((d) => ({
        framework_id: frameworkId,
        code: d.ref,
        label: d.label,
        // Die Tier-Marker gehören zum Datenpunkt, nicht zur Metrik: welche
        // Fragen ein Unternehmen beantworten muß, hängt an seiner Größe.
        guidance: tierGuidance(level, d.tiers) ?? null,
        help: d.help ?? null,
        section_path: d.section,
        value_type: d.valueType,
        unit: d.unit,
        // Auf PC-Ebene ist „Pflicht" größenabhängig; das Minimum-Set gilt für
        // alle. Was darüber hinausgeht, entscheidet die Kampagne.
        is_required: level.level === "pc" ? d.tiers.includes("minimum") : true,
        sort_order: d.sortOrder,
      }));
      const ins = await db
        .from("framework_datapoints")
        .upsert(rows, { onConflict: "framework_id,code" })
        .select("id, code");
      if (ins.error) return { data: null, error: classifyDbError(ins.error) };
      for (const d of ins.data ?? []) dpIdByCode.set((d as { code: string }).code, (d as { id: string }).id);
    }

    const maps = level.datapoints
      .map((d) => ({
        metric_id: metricIdByKey.get(d.metricKey),
        datapoint_id: dpIdByCode.get(d.ref),
        transform: d.exportScale ? { scale: d.exportScale } : null,
      }))
      .filter((m): m is { metric_id: string; datapoint_id: string; transform: { scale: number } | null } =>
        Boolean(m.metric_id && m.datapoint_id),
      );

    for (const chunk of chunks(maps, 200)) {
      const ins = await db
        .from("metric_datapoint_map")
        .upsert(chunk.map((m) => ({ ...m, created_by: userId })), {
          onConflict: "metric_id,datapoint_id",
          ignoreDuplicates: true,
        })
        .select("id");
      if (ins.error) return { data: null, error: classifyDbError(ins.error) };
      result.mappingsCreated += (ins.data ?? []).length;
    }

    result.frameworks.push({
      key: level.frameworkKey,
      name: level.name,
      datapoints: level.datapoints.length,
      created: wasEmpty,
    });
  }

  return { data: result, error: null };
}

/**
 * Erkennt den Größenklassen-Hinweis aus tierGuidance(). Der Wizard liest daraus,
 * welche Klasse welche Frage bekommt — für das antwortende Unternehmen ist er
 * aber ohne Nutzen und wird in der KPI-Eingabe nicht angezeigt.
 */
export function isTierGuidance(guidance: string | null): boolean {
  // Englisch seit 2026-10-09 (TODO 6); die deutschen Fassungen älterer Datenbanken gelten weiter.
  return !!guidance && /^(Size class:|SFDR PAI — regardless|Größenklasse:|SFDR-PAI)/.test(guidance);
}

/** Größenklassen als Hinweis am Datenpunkt — nur auf PC-Ebene belegt. */
function tierGuidance(level: TemplateLevel, tiers: string[]): string | null {
  if (level.level !== "pc") return null;
  if (tiers.length === 0) return "SFDR PAI — regardless of size class";
  return "Size class: " + tiers.join(", ");
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Welche Datenpunkte eine Größenklasse umfaßt — steuert die Kampagne. */
export function datapointsForTier(level: TemplateLevel, tier: "minimum" | "intermediate" | "full") {
  return level.datapoints.filter((d) => d.tiers.includes(tier) || d.tiers.length === 0);
}
