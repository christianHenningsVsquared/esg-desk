"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { addMapping, createDatapoint, createFramework, deleteOwnedFramework, getFramework, listDatapoints, listMappingsByDatapoint, removeMapping } from "@lib/db/frameworks";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { createMetric, getMetric } from "@lib/db/metrics";
import { isTemplateFramework, metricAllowedIn } from "@lib/metric-options";
import { ESG_CATEGORIES, VALUE_TYPES, type EsgCategory, type ValueType } from "@lib/db/types";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

async function requireAnalyst(path: string) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) {
    fail(path, "Only admins can change frameworks and links.");
  }
  // Betreiber: nur lesen — gemeinsame Rahmenwerke ändern sich über den Code.
  if (isOperator(session)) fail(path, "Shared frameworks for all investors (Invest Europe, SFDR PAI) come with platform updates in the code — they are read-only here.");
  return session;
}

export async function createFrameworkAction(formData: FormData) {
  const session = await requireAnalyst("/frameworks");

  const name = String(formData.get("name") ?? "").trim();
  if (!name) fail("/frameworks", "Name is required.");
  const ownerOrgUnitId = String(formData.get("owner_org_unit_id") ?? "").trim() || null;
  // Rahmenwerke für alle Investoren entstehen nur im Code (Vorlagen, 2026-10-09) — hier nur eigene eines VC.
  if (!ownerOrgUnitId) fail("/frameworks", "Shared frameworks for all investors (Invest Europe, SFDR PAI) come with platform updates in the code — they are read-only here.");

  // Schlüssel und Version sind für Standards wichtig (vsme 2024 …); für eigene
  // Rahmenwerke genügt der Name — dann wird der Schlüssel daraus gebildet.
  const keyRaw = String(formData.get("key") ?? "").trim();
  const key =
    keyRaw ||
    name
      .toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^([^a-z])/, "k_$1")
      .slice(0, 40);
  // Eigene Rahmenwerke: Schlüssel je Besitzer eindeutig, damit zwei VCs mit gleichem Namen nicht kollidieren
  // (eine Kollisionsmeldung verriete sonst ein fremdes Rahmenwerk).
  const ownedKey = ownerOrgUnitId && !keyRaw ? `${key.slice(0, 32)}_${ownerOrgUnitId.slice(0, 6)}` : key;
  const result = await createFramework({
    key: ownedKey,
    name,
    version: String(formData.get("version") ?? "").trim() || String(new Date().getFullYear()),
    effectiveFrom: String(formData.get("effective_from") ?? "").trim() || undefined,
    ownerOrgUnitId,
  });

  if (result.error) fail("/frameworks", result.error.message);

  revalidatePath("/frameworks");
  redirect(`/frameworks/${result.data.id}`);
}

/**
 * Vorauswahl der SFDR-PAI-Zusatzindikatoren (Tabelle 2/3) für den eigenen Manager —
 * der Kampagnen-Assistent belegt damit die Auswahl vor.
 */
export async function setPaiDefaultsAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  const path = `/frameworks/${frameworkId}`;
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) fail(path, "Only admins of a manager can set the default selection.");
  const table = String(formData.get("table") ?? ""); // "T2" | "T3"
  if (table !== "T2" && table !== "T3") fail(path, "Unknown table.");
  const picked = formData.getAll("indicator").map(String).filter((x) => x.startsWith(`${table}.`));
  const db = await esgDb();
  const { data: mgr } = await db.from("org_units").select("pai_defaults").eq("id", session.tenantId!).maybeSingle();
  const keep = ((mgr as { pai_defaults: string[] | null } | null)?.pai_defaults ?? []).filter((x) => !x.startsWith(`${table}.`));
  const { error } = await db.from("org_units").update({ pai_defaults: [...keep, ...picked].sort() }).eq("id", session.tenantId!);
  if (error) fail(path, error.message);
  await logAudit({ action: "pai_defaults.set", entityType: "org_unit", entityId: session.tenantId!, orgUnitId: session.tenantId!, diff: { table, picked } });
  revalidatePath(path);
  redirect(`${path}?saved=1`);
}

/**
 * „Always ask“ (TODO 33, 2026-10-09): Invest-Europe-Fragen, die der eigene VC
 * jeder Firma stellt, unabhängig von der Größenklasse. Gespeichert am Manager.
 */
export async function setAlwaysAskAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  const path = `/frameworks/${frameworkId}`;
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || !session.tenantId) fail(path, "Only admins of a manager can set the questions asked of every company.");
  const picked = [...new Set(formData.getAll("code").map(String).filter((c) => /^[0-9][0-9.]*$/.test(c)))].sort();
  const db = await esgDb();
  const { error } = await db.from("org_units").update({ always_ask: picked }).eq("id", session.tenantId!);
  if (error) fail(path, error.message);
  await logAudit({ action: "always_ask.set", entityType: "org_unit", entityId: session.tenantId!, orgUnitId: session.tenantId!, diff: { codes: picked.join(", ") } });
  revalidatePath(path);
  revalidatePath("/new");
  redirect(`${path}?saved=1#always-ask`);
}

export async function createDatapointAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  if (!frameworkId) fail("/frameworks", "No framework given.");
  const path = `/frameworks/${frameworkId}`;
  await requireAnalyst(path);

  const valueType = String(formData.get("value_type") ?? "");
  if (!VALUE_TYPES.includes(valueType as ValueType)) fail(path, "Unknown data type.");

  const label = String(formData.get("label") ?? "").trim();
  if (!label) fail(path, "Label is required.");

  const sortRaw = String(formData.get("sort_order") ?? "").trim();
  const sortOrder = sortRaw ? Number(sortRaw) : 0;
  if (!Number.isFinite(sortOrder)) fail(path, "Sort order must be a number.");

  // Definition Pflicht, „How to answer“ optional — wie bei Invest Europe.
  const definition = String(formData.get("definition") ?? "").trim();
  if (!definition) fail(path, "Please give a definition of the question.");
  const howTo = String(formData.get("how_to") ?? "").trim() || null;

  const result = await createDatapoint({
    frameworkId,
    code: String(formData.get("code") ?? "").trim(),
    label,
    help: { definition, guidance: howTo },
    sectionPath: String(formData.get("section_path") ?? "").trim() || undefined,
    valueType: valueType as ValueType,
    unit: String(formData.get("unit") ?? "").trim() || undefined,
    isRequired: formData.get("is_required") === "on",
    sortOrder,
  });

  if (result.error) fail(path, result.error.message);

  revalidatePath(path);
}

export async function addMappingAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  const path = `/frameworks/${frameworkId}`;
  await requireAnalyst(path);

  const metricId = String(formData.get("metric_id") ?? "");
  const datapointId = String(formData.get("datapoint_id") ?? "");
  if (!metricId) fail(path, "No metric selected.");
  if (!datapointId) fail(path, "No question given.");

  // Dieselben Regeln wie im Formular, serverseitig: ein Datenpunkt, eine
  // Metrik; Datentyp passt; keine Zusatz-KPI eines anderen Fonds.
  const [fw, dps, metric] = await Promise.all([getFramework(frameworkId), listDatapoints(frameworkId), getMetric(metricId)]);
  if (fw.error || !fw.data) fail(path, fw.error?.message ?? "Framework not found.");
  if (isTemplateFramework(fw.data)) fail(path, "The built-in Invest Europe template is read-only.");
  if (dps.error) fail(path, dps.error.message);
  if (metric.error || !metric.data) fail(path, metric.error?.message ?? "Metric not found.");
  const dp = dps.data.find((d) => d.id === datapointId);
  if (!dp) fail(path, "The question does not belong to this framework.");
  if (dp.value_type !== metric.data.value_type) fail(path, "Data types of metric and question do not match.");
  if (!metricAllowedIn(metric.data, fw.data.owner_org_unit_id)) fail(path, "This metric belongs to another fund.");
  const mapped = await listMappingsByDatapoint(frameworkId);
  if (mapped.error) fail(path, mapped.error.message);
  if ((mapped.data[datapointId] ?? []).length > 0) {
    fail(path, "The question already has a metric. Remove the existing link first (×).");
  }

  const result = await addMapping({
    metricId,
    datapointId,
    note: String(formData.get("note") ?? "").trim() || undefined,
  });

  if (result.error) fail(path, result.error.message);

  revalidatePath(path);
  revalidatePath("/metrics");
}

export async function removeMappingAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  const path = `/frameworks/${frameworkId}`;
  await requireAnalyst(path);

  const mapId = String(formData.get("map_id") ?? "");
  if (!mapId) fail(path, "No link given.");
  const fwRow = await getFramework(frameworkId);
  if (fwRow.data && isTemplateFramework(fwRow.data)) fail(path, "The built-in Invest Europe template is read-only.");

  const result = await removeMapping(mapId);
  if (result.error) fail(path, result.error.message);

  revalidatePath(path);
  revalidatePath("/metrics");
}

/**
 * Zusatz-KPI eines Fonds in einem Schritt: Metrik (fondseigen) + Datenpunkt im
 * fondseigenen Rahmenwerk + Zuordnung. Für gemeinsame Rahmenwerke bleibt der
 * ausführliche Weg (Datenpunkt anlegen, Metrik zuordnen), weil dort Codes aus
 * dem Standard kommen und Metriken geteilt werden.
 */
export async function addCustomKpiAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  if (!frameworkId) fail("/frameworks", "No framework given.");
  const path = `/frameworks/${frameworkId}`;
  const session = await requireAnalyst(path);

  const fw = await getFramework(frameworkId);
  if (fw.error) fail(path, fw.error.message);
  if (!fw.data) fail("/frameworks", "Framework not found.");
  if (isTemplateFramework(fw.data)) {
    fail(path, "The Invest Europe template stays unchanged — put your own KPIs into your own framework.");
  }

  const name = String(formData.get("name") ?? "").trim();
  if (!name) fail(path, "Label is required.");
  const valueType = String(formData.get("value_type") ?? "") as ValueType;
  if (!VALUE_TYPES.includes(valueType)) fail(path, "Unknown data type.");
  const category = String(formData.get("category") ?? "general") as EsgCategory;
  if (!ESG_CATEGORIES.includes(category)) fail(path, "Unknown category.");
  const unit = String(formData.get("unit") ?? "").trim() || undefined;
  // Definition Pflicht, „How to answer“ optional — wie bei Invest Europe.
  const definition = String(formData.get("definition") ?? "").trim();
  if (!definition) fail(path, "Please give a definition of the KPI.");
  const howTo = String(formData.get("how_to") ?? "").trim() || null;
  const section = String(formData.get("section_path") ?? "").trim() || "Additional KPIs";

  const existing = await listDatapoints(frameworkId);
  if (existing.error) fail(path, existing.error.message);
  const n = nextZ(existing.data);

  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const key = `${fw.data.key}_${n}_${slug || "kpi"}`.replace(/^([^a-z])/, "k$1");

  const metric = await createMetric(
    {
      key,
      name,
      description: definition,
      category,
      valueType,
      unit,
      aggregation: valueType === "number" ? "sum" : "none",
      isCustom: true,
      ownerOrgUnitId: fw.data.owner_org_unit_id,
    },
    session.userId,
  );
  if (metric.error) fail(path, metric.error.message);

  const dp = await createDatapoint({
    frameworkId,
    code: `Z${n}`,
    label: name,
    help: { definition, guidance: howTo },
    sectionPath: section,
    valueType,
    unit,
    isRequired: true,
    sortOrder: n,
  });
  if (dp.error) fail(path, dp.error.message);

  const map = await addMapping({ metricId: metric.data.id, datapointId: dp.data.id });
  if (map.error) fail(path, map.error.message);

  revalidatePath(path);
  revalidatePath("/metrics");
}

/** Nächste freie Nummer für Z-Codes (Z1, Z2 …), auch nach gelöschten Datenpunkten. */
function nextZ(dps: { code: string }[]): number {
  const nums = dps.map((d) => /^Z(\d+)$/.exec(d.code)?.[1]).filter(Boolean).map(Number);
  return Math.max(dps.length, ...nums, 0) + 1;
}

/**
 * Bestehende Metrik (z. B. aus Invest Europe) in ein fondseigenes Rahmenwerk
 * übernehmen: neuer Datenpunkt Z{n} mit Typ/Einheit der Metrik + Zuordnung.
 * Keine neue Metrik — die Firma beantwortet die Frage nur einmal.
 */
export async function addExistingMetricAction(formData: FormData) {
  const frameworkId = String(formData.get("framework_id") ?? "");
  if (!frameworkId) fail("/frameworks", "No framework given.");
  const path = `/frameworks/${frameworkId}`;
  await requireAnalyst(path);

  const metricId = String(formData.get("metric_id") ?? "");
  if (!metricId) fail(path, "No metric selected.");

  const [fw, metric, existing, mapped] = await Promise.all([
    getFramework(frameworkId),
    getMetric(metricId),
    listDatapoints(frameworkId),
    listMappingsByDatapoint(frameworkId),
  ]);
  if (fw.error || !fw.data) fail(path, fw.error?.message ?? "Framework not found.");
  if (isTemplateFramework(fw.data)) fail(path, "Built-in frameworks stay unchanged.");
  if (metric.error || !metric.data) fail(path, metric.error?.message ?? "Metric not found.");
  if (!metricAllowedIn(metric.data, fw.data.owner_org_unit_id)) fail(path, "This metric belongs to another fund.");
  if (existing.error) fail(path, existing.error.message);
  if (mapped.error) fail(path, mapped.error.message);
  if (Object.values(mapped.data).some((l) => l.some((x) => x.metric.id === metricId))) {
    fail(path, "This metric is already part of this framework.");
  }

  const m = metric.data;
  const n = nextZ(existing.data);
  const dp = await createDatapoint({
    frameworkId,
    code: `Z${n}`,
    label: m.name,
    help: { definition: m.description ?? null, guidance: null },
    sectionPath: String(formData.get("section_path") ?? "").trim() || "Additional KPIs",
    valueType: m.value_type,
    unit: m.unit ?? undefined,
    isRequired: true,
    sortOrder: n,
  });
  if (dp.error) fail(path, dp.error.message);

  const map = await addMapping({ metricId: m.id, datapointId: dp.data.id });
  if (map.error) fail(path, map.error.message);

  revalidatePath(path);
  revalidatePath("/metrics");
}

/** Fondseigenes Rahmenwerk löschen (nur ungenutzt). */
export async function deleteFrameworkAction(formData: FormData) {
  const id = String(formData.get("framework_id") ?? "");
  await requireAnalyst("/frameworks");
  // Nur aus dem Bestätigungsdialog (2026-11-26); ohne Bestätigung dorthin statt zu löschen.
  if (formData.get("confirm") !== "yes") redirect(`/frameworks?del=${encodeURIComponent(id)}`);
  const fw = await getFramework(id);
  const res = await deleteOwnedFramework(id);
  if (res.error) fail("/frameworks", res.error.message);
  await logAudit({ action: "framework.delete", entityType: "framework", entityId: id, diff: { name: fw.data?.name, metrics: res.data.metrics } });
  revalidatePath("/frameworks");
  revalidatePath("/metrics");
  redirect(`/frameworks?deleted=${encodeURIComponent(fw.data?.name ?? "Framework")}`);
}
