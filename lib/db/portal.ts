// Firmensicht auf die eigene Erhebung (SPEC §2.2).
//
// Dieselben `request_items` wie unter /tasks, nur anders geschnitten: dort die
// persönliche Aufgabenliste über alle Einheiten, hier alles für **eine**
// Einheit, gruppiert und sortiert wie im Fragebogen. Ein Portfoliounternehmen
// denkt in seinem Fragebogen, nicht in Aufgaben.

import { esgDb, classifyDbError, type Loaded } from "./client";
import { listDatapoints, listMappingsByDatapoint } from "./frameworks";
import { isTierGuidance } from "./templates";
import { CHOICE_DISABLES, ZERO_DISABLES, choiceDisabled, choiceOf } from "../conditional";
import { parseFormula } from "../formula";
import { createAdminClient } from "../supabase/admin";
import type {
  DatapointHelp,
  MetricRow,
  MetricValueRow,
  OrgUnitRow,
  RequestItemRow,
  ValueStatus,
} from "./types";

export type PreviewState = "open" | "progress" | "received" | "again" | "approved" | "corrected" | "returned";

/** managerId/managerName: Mandant (Manager) des Fonds — Prüfungen gehören ihm. */
export type PortalFund = { id: string; name: string; managerName: string | null; managerId: string | null };

export type PortalQuestion = {
  item: RequestItemRow;
  /**
   * Weitere Positionen, die dieselbe Frage stellen — andere Fonds, dieselbe
   * Metrik, dieselbe Periode. Beantwortet werden sie alle zugleich: der Wert
   * hängt am Tripel Einheit×Metrik×Periode und existiert genau einmal.
   */
  alsoAsked: RequestItemRow[];
  /** Welche Fonds diese Frage stellen — Grundlage für „alle Fonds" vs. „nur Fonds 3". */
  askedBy: PortalFund[];
  metric: MetricRow;
  value: MetricValueRow | null;
  /** Aus dem Rahmenwerk: Referenz, Gliederung, Erhebungshinweis. */
  code: string | null;
  section: string[];
  guidance: string | null;
  /** Ausfüllhilfe aus der Vorlage (Definition, Hinweis, Links); null ohne. */
  help: DatapointHelp | null;
  sortOrder: number;
  /**
   * Fund & GP survey: Wert aus der Fondsrechnung (Portfolio & Scope, TODO 36).
   * overridden = eigene Eingabe weicht vom Rechenwert ab.
   */
  fundCalc?: { value: number | null; explanation: string; overridden: boolean };
  /** Belege zur Antwort (int_esg.evidence), gesetzt von der Seite, die den Fragebogen zeigt. */
  evidence?: import("./evidence").EvidenceRow[];
  /**
   * Folgefrage, die entfällt: Code der Elternfrage („0.1.13“), wenn diese mit
   * Nein beantwortet ist und die Frage mit „If …“ beginnt. Zählt dann weder
   * als offen noch im Fortschritt.
   */
  notApplicable: string | null;
  /**
   * Elternfrage einer „If …"-Folgefrage (metrics.key). Die KPI-Eingabe sperrt
   * die Folgefrage live, sobald dort „No" gewählt wird (ConditionalQuestions).
   */
  /**
   * Die Rechenregel der Kennzahl gilt hier nicht, weil ihre Eingänge in dieser
   * Erhebung nicht abgefragt werden (Größenklasse) — dann ist es ein normales
   * Eingabefeld. Beispiel: PAI 5.2 = 2.4.1 − 2.4.2, aber Minimum fragt 2.4.x nicht.
   */
  formulaOff: boolean;
  /**
   * Company preview (VC, 2026-10-09): Stand aus Sicht des eigenen Mandanten —
   * offen, in Arbeit (Entwurf, ohne Wert), erhalten, erneut erhalten, freigegeben,
   * mit Korrektur freigegeben, zurückgegeben; reviewHref führt zur Prüfseite.
   */
  preview?: { state: PreviewState; reviewHref: string | null };
  dependsOn: {
    key: string;
    code: string;
    activeWhen: "yes" | "no" | "nonzero" | "choice";
    /** Nur bei activeWhen = "choice": Antworten der Elternfrage, bei denen die Folgefrage entfällt. */
    disabledWhen?: string[];
  } | null;
};

/**
 * Dieselbe Kennzahl an einer zweiten Stelle der Vorlage (PAI 1.1 = 2.2.3):
 * gefragt wird einmal, hier steht sie nur zur Ansicht — mit Verweis nach oben.
 * Zählt nicht im Fortschritt und schickt kein Feld mit.
 */
export type PortalMirror = {
  code: string;
  label: string;
  section: string[];
  sortOrder: number;
  /** Die gefragte Frage: metrics.key (für die Live-Anzeige), Code und Position (Sprungziel). */
  source: { key: string; code: string | null; itemId: string };
  metric: MetricRow;
  value: MetricValueRow | null;
  notApplicable: string | null;
};

export type PortalSection = {
  path: string[];
  /** Name des Rahmenwerks, wenn es fondseigen ist („Fonds 3 — Zusatz-KPIs"). */
  extraFramework: string | null;
  /** Manager des Fonds, dem die Zusatz-KPIs gehören („Example Capital") — Trenner im Fragebogen. */
  extraManager: string | null;
  questions: PortalQuestion[];
  mirrors: PortalMirror[];
};

/**
 * total: Pflichtfragen (ohne entfallene Folgefragen) · answered: davon mit
 * gespeicherter Antwort (auch Entwurf, auch „Not available") · submitted:
 * eingereicht oder freigegeben.
 */
type Progress = { total: number; answered: number; submitted: number; approved: number; rejected: number };

/**
 * Alles, was eine Einheit für eine Periode beantworten soll — über alle
 * anfragenden Fonds hinweg, jede Frage genau einmal.
 */
export type PortalPeriod = {
  periodId: string;
  periodLabel: string;
  funds: PortalFund[];
  dueOn: string | null;
  sections: PortalSection[];
  progress: Progress;
  progressByFund: (Progress & { fund: PortalFund })[];
};

type PortalRequest = {
  request_id: string;
  title: string;
  period_id: string;
  period_label: string;
  framework_id: string | null;
  fund_id: string;
  fund_name: string;
  manager_name: string | null;
  due_on: string | null;
  manager_id: string | null;
};

type Meta = { code: string; label: string; section: string[]; guidance: string | null; help: DatapointHelp | null; sortOrder: number };

/**
 * Der gemeinsame Fragebogen einer Einheit, je Periode.
 *
 * Früher eine Registerkarte je Kampagne, also je Fonds und Rahmenwerk. Hält
 * eine Firma drei Fonds als Gesellschafter, sah sie dieselben Invest-Europe-
 * Fragen dreimal. Jetzt: eine Liste je Periode, dedupliziert über die Metrik,
 * und an jeder Frage, wer sie stellt. Fragen aus einem fondseigenen
 * Rahmenwerk (Zusatz-KPIs) stehen in eigenen Abschnitten am Ende.
 *
 * Die Kampagnen kommen über int_esg.portal_requests(), nicht über
 * data_requests direkt: eine Kontaktperson der Firma sieht per RLS den Fonds
 * nicht und damit auch nicht dessen Kampagnen.
 */
export async function loadPortal(
  orgUnitId: string,
  /** „My tasks": nur Fragen, die dieser Person zugewiesen sind — persönlich oder über ihre Abteilung. */
  opts?: { assignedTo?: { userId: string; department: string | null } },
): Promise<Loaded<PortalPeriod[]>> {
  const db = await esgDb();

  const { data: reqRows, error: reqErr } = await db.rpc("portal_requests", { p_org_unit_id: orgUnitId });
  if (reqErr) return { data: null, error: classifyDbError(reqErr) };
  const requests = (reqRows ?? []) as PortalRequest[];
  if (requests.length === 0) return { data: [], error: null };
  const reqById = new Map(requests.map((r) => [r.request_id, r]));

  const { data: itemRows, error: itemErr } = await db
    .from("request_items")
    .select("id, request_id, org_unit_id, metric_id, assignee_id, assignee_department, status, due_on, suggested_value, value_id, submitted_at, reviewed_at, reviewed_by, created_at, updated_at")
    .eq("org_unit_id", orgUnitId)
    .in("request_id", requests.map((r) => r.request_id));
  if (itemErr) return { data: null, error: classifyDbError(itemErr) };

  const mine = opts?.assignedTo;
  const items = ((itemRows ?? []) as RequestItemRow[]).filter(
    (i) => !mine || i.assignee_id === mine.userId || (mine.department !== null && i.assignee_department === mine.department),
  );
  if (items.length === 0) return { data: [], error: null };

  const frameworkIds = [...new Set(requests.map((r) => r.framework_id).filter(Boolean) as string[])];
  // Alles, was nur von den Positionen abhängt, gleichzeitig laden (Performance, 2026-10-09).
  // SFDR PAI immer mitladen: ältere Kampagnen (vor der Trennung 2026-10-08) fragen
  // PAI-Kennzahlen über Invest Europe ab — Gliederung und Code kommen dann von hier.
  // Tabelle 2/3 (sfdr_pai_t2/_t3) ebenso — sie hängen teils an Invest-Europe-Metriken.
  const [metricsRes, valuesRes, frameworksRes, paiRes] = await Promise.all([
    db.from("metrics").select("id, key, name, description, category, value_type, unit, aggregation, formula, is_custom, is_active, choices, owner_org_unit_id, created_at, updated_at, created_by")
      .in("id", [...new Set(items.map((i) => i.metric_id))]),
    db.from("metric_values").select("id, org_unit_id, metric_id, period_id, value_number, value_text, value_bool, value_date, value_json, unit, source, status, note, submitted_at, submitted_by, approved_at, approved_by, current_version_id, created_at, updated_at, created_by, updated_by")
      .eq("org_unit_id", orgUnitId),
    db.from("frameworks").select("id, key, name, version, owner_org_unit_id").in("id", frameworkIds),
    db.from("frameworks").select("id, key, name, version, owner_org_unit_id").like("key", "sfdr_pai%"),
  ]);
  for (const r of [metricsRes, valuesRes, frameworksRes, paiRes]) {
    if (r.error) return { data: null, error: classifyDbError(r.error) };
  }

  const metricById = new Map(((metricsRes.data ?? []) as MetricRow[]).map((m) => [m.id, m]));
  const valueByMetricPeriod = new Map(
    ((valuesRes.data ?? []) as MetricValueRow[]).map((v) => [`${v.metric_id}:${v.period_id}`, v]),
  );
  const fwById = new Map(
    ((frameworksRes.data ?? []) as { id: string; key: string; name: string; version: string; owner_org_unit_id: string | null }[])
      .map((f) => [f.id, f]),
  );
  // Alles außer der Invest-Europe-Vorlage steht in eigenen Abschnitten am Ende:
  // fondseigene Zusatz-KPIs und gemeinsame, selbst angelegte Rahmenwerke.
  const isExtra = (frameworkId: string | null) => {
    const f = frameworkId ? fwById.get(frameworkId) : undefined;
    return Boolean(f && !f.key.startsWith("invest_europe") && !f.key.startsWith("sfdr_pai"));
  };
  // Reihenfolge und Vorrang: Invest Europe, dann SFDR PAI, dann eigene Rahmenwerke.
  const rank = (frameworkId: string | null) => {
    const f = frameworkId ? fwById.get(frameworkId) : undefined;
    if (!f || f.key.startsWith("invest_europe")) return 0;
    return f.key.startsWith("sfdr_pai") ? 1 : 2;
  };

  // Gliederung je Rahmenwerk einmal auflösen, nicht je Frage.
  const metaByFramework = new Map<string, Map<string, Meta>>();
  // Weitere Datenpunkte derselben Metrik (SAME_AS in der Vorlage) → Ansichtszeilen.
  const mirrorsByFramework = new Map<string, Map<string, Meta[]>>();
  const paiFws = (paiRes.data ?? []) as { id: string; key: string; name: string; version: string; owner_org_unit_id: string | null }[];
  // Tabelle 1 in der Fassung der Invest-Europe-Kampagnen hier (2025/2026), sonst die neueste.
  const ieVersion = [...fwById.values()].find((f) => f.key === "invest_europe_pc")?.version;
  const paiT1 = paiFws.filter((f) => f.key === "sfdr_pai").sort((a, b) => b.version.localeCompare(a.version));
  const paiFw = paiT1.find((f) => f.version === ieVersion) ?? paiT1[0] ?? null;
  for (const f of paiFws) fwById.set(f.id, f);
  const metaFrameworkIds = [...frameworkIds, ...paiFws.map((f) => f.id).filter((id) => !frameworkIds.includes(id))];
  // Gliederung aller Rahmenwerke gleichzeitig laden — vorher nacheinander, ~0,5 s je Aufruf der Seite.
  const loaded = await Promise.all(
    metaFrameworkIds.map(async (frameworkId) => {
      const [dps, maps] = await Promise.all([listDatapoints(frameworkId), listMappingsByDatapoint(frameworkId)]);
      return { frameworkId, dps, maps };
    }),
  );
  for (const { frameworkId, dps, maps } of loaded) {
    if (dps.error) return { data: null, error: dps.error };
    if (maps.error) return { data: null, error: maps.error };
    const byMetric = new Map<string, Meta>();
    const more = new Map<string, Meta[]>();
    for (const dp of dps.data) {
      for (const m of maps.data[dp.id] ?? []) {
        const meta = { code: dp.code, label: dp.label, section: dp.section_path, guidance: dp.guidance, help: dp.help, sortOrder: dp.sort_order };
        if (!byMetric.has(m.metric.id)) byMetric.set(m.metric.id, meta);
        else more.set(m.metric.id, [...(more.get(m.metric.id) ?? []), meta]);
      }
    }
    metaByFramework.set(frameworkId, byMetric);
    mirrorsByFramework.set(frameworkId, more);
  }

  const out: PortalPeriod[] = [];
  for (const periodId of [...new Set(requests.map((r) => r.period_id))]) {
    const periodReqs = requests.filter((r) => r.period_id === periodId);
    const periodItems = items.filter((i) => reqById.get(i.request_id)?.period_id === periodId);
    if (periodItems.length === 0) continue;

    const funds: PortalFund[] = [];
    for (const r of periodReqs) {
      if (!funds.some((f) => f.id === r.fund_id)) funds.push({ id: r.fund_id, name: r.fund_name, managerName: r.manager_name, managerId: r.manager_id });
    }

    // Je Metrik eine Frage. Primäre Position ist die aus einem gemeinsamen
    // Rahmenwerk, damit Gliederung und Code von Invest Europe gewinnen.
    const byMetric = new Map<string, RequestItemRow[]>();
    for (const it of periodItems) {
      const list = byMetric.get(it.metric_id) ?? [];
      list.push(it);
      byMetric.set(it.metric_id, list);
    }

    const questions: (PortalQuestion & { frameworkId: string | null; askedFw?: Set<string> })[] = [];
    for (const [metricId, group] of byMetric) {
      const metric = metricById.get(metricId);
      if (!metric) continue;
      const sorted = [...group].sort(
        (a, b) => rank(reqById.get(a.request_id)?.framework_id ?? null) - rank(reqById.get(b.request_id)?.framework_id ?? null),
      );
      const [primary, ...rest] = sorted;
      let frameworkId = reqById.get(primary.request_id)?.framework_id ?? null;
      let meta = frameworkId ? metaByFramework.get(frameworkId)?.get(metricId) : undefined;
      // Kennzahl ohne Datenpunkt im Rahmenwerk der Kampagne (PAI aus einer älteren IE-Kampagne):
      // Gliederung und Code aus dem fest verankerten Rahmenwerk, das sie enthält.
      if (!meta && paiFw && metaByFramework.get(paiFw.id)?.has(metricId)) {
        meta = metaByFramework.get(paiFw.id)!.get(metricId);
        frameworkId = paiFw.id;
      }
      const askedBy: PortalFund[] = [];
      for (const it of sorted) {
        const r = reqById.get(it.request_id);
        if (r && !askedBy.some((f) => f.id === r.fund_id)) askedBy.push({ id: r.fund_id, name: r.fund_name, managerName: r.manager_name, managerId: r.manager_id });
      }
      questions.push({
        item: primary,
        alsoAsked: rest,
        askedBy,
        metric,
        value: valueByMetricPeriod.get(`${metricId}:${periodId}`) ?? null,
        code: meta?.code ?? null,
        section: meta?.section ?? [],
        // Größenklassen-Steuerung bleibt dem Wizard vorbehalten; die Firma sieht nur echte Ausfüllhilfen.
        guidance: meta?.guidance && !isTierGuidance(meta.guidance) ? meta.guidance : null,
        help: meta?.help ?? null,
        sortOrder: meta?.sortOrder ?? 0,
        notApplicable: null,
        formulaOff: false,
        dependsOn: null,
        frameworkId,
        askedFw: new Set(sorted.map((it) => reqById.get(it.request_id)?.framework_id).filter((x): x is string => Boolean(x))),
      });
    }

    // Rechenregeln, deren Eingänge in dieser Erhebung nicht abgefragt werden,
    // gelten nicht (→ Eingabefeld). Maßgeblich ist die ganze Erhebung der Firma,
    // nicht der für einen Editor sichtbare Teil — daher mit der Service-Rolle
    // (gelesen werden nur Kennzahl-Schlüssel, keine Werte).
    if (questions.some((q) => q.metric.formula)) {
      const asked = await askedMetricKeys(orgUnitId, periodReqs.map((r) => r.request_id));
      for (const q of questions) {
        const f = parseFormula(q.metric.formula);
        if (!f) continue;
        const needs = [...f.of, ...(f.op === "copy" ? [f.when.key] : [])];
        q.formulaOff = needs.some((k) => !asked.has(k));
      }
    }

    // Folgefragen „If yes …“ entfallen, wenn die Elternfrage mit Nein
    // beantwortet ist (0.1.13 → 0.1.13.1, PAI 10.1 → PAI 10.1.1).
    const byCode = new Map(questions.filter((q) => q.code).map((q) => [q.code!, q]));
    const saysNo = (q: PortalQuestion) => {
      const v = q.value;
      if (!v) return false;
      if (v.value_bool === false) return true;
      const t = typeof v.value_json === "string" ? v.value_json : v.value_text;
      return typeof t === "string" && /^\s*(nein|no)\b/i.test(t);
    };
    for (const q of questions) {
      if (!q.code || !/^\s*if\b/i.test(q.metric.name)) continue;
      const cut = q.code.lastIndexOf(".");
      if (cut <= 0) continue;
      const parent = byCode.get(q.code.slice(0, cut));
      if (!parent) continue;
      // „If no, please specify …" (Fund 0.2.5.1) gilt umgekehrt: nur bei Nein.
      const activeWhen = /^\s*if\s+no\b/i.test(q.metric.name) ? "no" : "yes";
      if (parent.metric.value_type === "boolean" || parent.metric.value_type === "choice") {
        q.dependsOn = { key: parent.metric.key, code: parent.code ?? "", activeWhen };
      }
      const answered = Boolean(parent.value);
      const no = saysNo(parent);
      if (activeWhen === "yes" ? no : answered && !no) q.notApplicable = parent.code;
    }

    // Folgefragen an einer Anzahl: bei 0 entfällt die Beschreibung (lib/conditional.ts).
    const byKey = new Map(questions.map((q) => [q.metric.key, q]));
    for (const q of questions) {
      const parent = byKey.get(ZERO_DISABLES[q.metric.key] ?? "");
      if (!parent) continue;
      q.dependsOn = { key: parent.metric.key, code: parent.code ?? "", activeWhen: "nonzero" };
      if (parent.value?.value_number === 0) q.notApplicable = parent.code;
    }

    // Folgefragen an einer Auswahl (GHG-Scopes an „Calculation of GHG emissions").
    for (const q of questions) {
      const rule = CHOICE_DISABLES[q.metric.key];
      const parent = rule ? byKey.get(rule.parent) : undefined;
      if (!rule || !parent) continue;
      q.dependsOn = { key: parent.metric.key, code: parent.code ?? "", activeWhen: "choice", disabledWhen: rule.disabledWhen };
      q.notApplicable = choiceDisabled(q.metric.key, choiceOf(parent.value)) ? parent.code : null;
    }

    // Kette: Entfällt die Elternfrage, entfällt auch ihre Folgefrage
    // (4.2.2.5 = Ja → 4.2.2.4 „Other" entfällt → 4.2.2.4.1 „please specify" auch).
    for (let changed = true; changed; ) {
      changed = false;
      for (const q of questions) {
        if (q.notApplicable || !q.dependsOn) continue;
        const parent = byKey.get(q.dependsOn.key);
        if (parent?.notApplicable) {
          q.notApplicable = parent.notApplicable;
          changed = true;
        }
      }
    }

    // Ansichtszeilen für weitere Fundstellen derselben Kennzahl — innerhalb eines
    // Rahmenwerks (SAME_AS) und, wenn PAIs abgefragt werden, die PAI-Fundstelle einer
    // Hauptfrage (PAI 1.1 = 2.2.3): verknüpfte Zeile im PAI-Teil statt doppelter Frage.
    const mirrors: (PortalMirror & { frameworkId: string | null })[] = [];
    // Tabelle 1: wenn PAIs abgefragt werden (auch über ältere IE-Kampagnen). Tabelle 2/3: nur
    // Indikatoren, die die Kampagne wirklich stellt (Auswahl je VC) — sonst keine Zeile.
    const paiAsked = Boolean(paiFw) && (periodReqs.some((r) => r.framework_id === paiFw!.id) || questions.some((q) => q.frameworkId === paiFw!.id));
    for (const fw of paiFws) {
      const paiMetas = metaByFramework.get(fw.id);
      for (const q of questions) {
        if (q.frameworkId === fw.id) continue;
        const m = paiMetas?.get(q.metric.id);
        if (!m) continue;
        if (fw.key === "sfdr_pai" ? !paiAsked : !q.askedFw?.has(fw.id)) continue;
        mirrors.push({
          code: m.code,
          label: m.label,
          section: m.section,
          sortOrder: m.sortOrder,
          source: { key: q.metric.key, code: q.code, itemId: q.item.id },
          metric: q.metric,
          value: q.value,
          notApplicable: q.notApplicable,
          frameworkId: fw.id,
        });
      }
    }
    for (const q of questions) {
      for (const m of (q.frameworkId ? mirrorsByFramework.get(q.frameworkId)?.get(q.metric.id) : undefined) ?? []) {
        mirrors.push({
          code: m.code,
          label: m.label,
          section: m.section,
          sortOrder: m.sortOrder,
          source: { key: q.metric.key, code: q.code, itemId: q.item.id },
          metric: q.metric,
          value: q.value,
          notApplicable: q.notApplicable,
          frameworkId: q.frameworkId,
        });
      }
    }

    // Gemeinsame Rahmenwerke zuerst, Zusatz-KPIs danach; innerhalb in der
    // Reihenfolge des Fragebogens.
    type Entry = { frameworkId: string | null; sortOrder: number; code: string | null; section: string[] };
    const order = (a: Entry, b: Entry) =>
      rank(a.frameworkId) - rank(b.frameworkId) ||
      (fwById.get(a.frameworkId ?? "")?.name ?? "").localeCompare(fwById.get(b.frameworkId ?? "")?.name ?? "") ||
      a.sortOrder - b.sortOrder ||
      (a.code ?? "").localeCompare(b.code ?? "");
    questions.sort(order);
    const entries = [
      ...questions.map((q) => ({ ...q, kind: "question" as const })),
      ...mirrors.map((m) => ({ ...m, kind: "mirror" as const })),
    ].sort(order);

    const sections: PortalSection[] = [];
    for (const e of entries) {
      const extraFramework = isExtra(e.frameworkId) ? (fwById.get(e.frameworkId!)?.name ?? null) : null;
      const owner = extraFramework ? fwById.get(e.frameworkId!)?.owner_org_unit_id : null;
      const extraManager = extraFramework
        ? (periodReqs.find((r) => r.fund_id === owner)?.manager_name ??
          periodReqs.find((r) => r.framework_id === e.frameworkId)?.manager_name ??
          null)
        : null;
      const key = `${extraFramework ?? ""}|${e.section.join(" › ")}`;
      let last = sections[sections.length - 1];
      if (!last || `${last.extraFramework ?? ""}|${last.path.join(" › ")}` !== key) {
        last = { path: e.section, extraFramework, extraManager, questions: [], mirrors: [] };
        sections.push(last);
      }
      if (e.kind === "question") {
        const { frameworkId: _fw, kind: _k, ...question } = e;
        last.questions.push(question);
      } else {
        const { frameworkId: _fw, kind: _k, ...mirror } = e;
        last.mirrors.push(mirror);
      }
    }

    const plain = questions.map(({ frameworkId: _fw, ...q }) => q);
    const dues = periodReqs.map((r) => r.due_on).filter(Boolean) as string[];

    out.push({
      periodId,
      periodLabel: periodReqs[0].period_label,
      funds,
      dueOn: dues.length > 0 ? dues.sort()[0] : null,
      sections,
      progress: countProgress(plain),
      progressByFund: funds.map((fund) => ({
        fund,
        ...countProgress(plain.filter((q) => q.askedBy.some((f) => f.id === fund.id))),
      })),
    });
  }

  return { data: out, error: null };
}

/** Schlüssel aller Kennzahlen, die die Erhebungen einer Firma abfragen (unabhängig von RLS/Zuweisung). */
async function askedMetricKeys(orgUnitId: string, requestIds: string[]): Promise<Set<string>> {
  const { data } = await createAdminClient()
    .schema("int_esg")
    .from("request_items")
    .select("metrics!inner(key)")
    .eq("org_unit_id", orgUnitId)
    .in("request_id", requestIds);
  return new Set(((data ?? []) as unknown as { metrics: { key: string } }[]).map((r) => r.metrics.key));
}

function countProgress(all: PortalQuestion[]) {
  const questions = all.filter((q) => !q.notApplicable);
  const has = (s: ValueStatus[]) => questions.filter((q) => s.includes(q.item.status)).length;
  return {
    total: questions.length,
    answered: questions.filter((q) => q.value !== null).length,
    submitted: has(["submitted", "in_review", "approved"]),
    approved: has(["approved"]),
    rejected: has(["rejected"]),
  };
}

/** Einheiten, für die jemand das Portal sehen darf — RLS filtert bereits. */
export async function listPortalUnits(): Promise<Loaded<OrgUnitRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .select("id, parent_id, kind, name, slug, country_code, sector_nace, ownership_pct, core_investment_id, pc_tier, manager_id, id_system, id_number, email_domains, pai_defaults, path, is_active, created_at, updated_at, created_by")
    .eq("is_active", true)
    .order("kind")
    .order("name");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as OrgUnitRow[], error: null };
}

/**
 * Fonds und Manager mit eigener Erhebung (Fondsebene bzw. GP-Ebene) — für
 * „Fund & GP survey": nur Einheiten, die laut Kampagne selbst antworten.
 */
export async function listOwnSurveyUnits(): Promise<Loaded<OrgUnitRow[]>> {
  const units = await listPortalUnits();
  if (units.error) return units;
  const candidates = units.data.filter((u) => u.kind === "fund" || u.kind === "manager");
  if (candidates.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const { data, error } = await db
    .from("request_items")
    .select("org_unit_id")
    .in("org_unit_id", candidates.map((u) => u.id));
  if (error) return { data: null, error: classifyDbError(error) };
  const asked = new Set(((data ?? []) as { org_unit_id: string }[]).map((r) => r.org_unit_id));
  // Manager zuerst (GP), dann Fonds — jeweils alphabetisch.
  return {
    data: candidates
      .filter((u) => asked.has(u.id))
      .sort((a, b) => Number(a.kind !== "manager") - Number(b.kind !== "manager") || a.name.localeCompare(b.name)),
    error: null,
  };
}

/** Die eigene Einheit einer externen Kontaktperson: ihre Mitgliedschaft. */
export async function findOwnOrgUnit(userId: string): Promise<Loaded<string | null>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_unit_members")
    .select("org_unit_id")
    .eq("user_id", userId)
    .order("created_at") // dieselbe Firma wie im Team-Reiter (app/(app)/team/actions.ts)
    .limit(1)
    .maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as { org_unit_id: string } | null)?.org_unit_id ?? null, error: null };
}

/**
 * Kennzahlen, an denen die Firma gerade arbeitet (gespeicherter Entwurf) — nur die
 * IDs, nicht die Werte: Entwürfe sieht das VC-Team nicht (int_esg.draft_metric_ids).
 */
export async function draftMetricIds(orgUnitId: string, periodId: string): Promise<Set<string>> {
  const db = await esgDb();
  const { data } = await db.rpc("draft_metric_ids", { p_org_unit_id: orgUnitId, p_period_id: periodId });
  return new Set(((data ?? []) as unknown[]).map((x) => String(x)));
}
