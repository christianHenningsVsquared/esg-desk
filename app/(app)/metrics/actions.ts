"use server";

import { revalidatePath } from "next/cache";
import { isTemplateMetric } from "@lib/metric-options";
import { redirect } from "next/navigation";

import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { createMetric, deleteMetric, getMetric, setMetricActive } from "@lib/db/metrics";
import { importTemplate } from "@lib/db/templates";
import {
  AGGREGATION_METHODS,
  ESG_CATEGORIES,
  VALUE_TYPES,
  type AggregationMethod,
  type EsgCategory,
  type ValueType,
} from "@lib/db/types";

function fail(message: string): never {
  redirect(`/frameworks?view=metrics&error=${encodeURIComponent(message)}`);
}

export async function createMetricAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  // Eine Metrik oder ein Mapping zu ändern verändert, was jeder Bericht
  // ausgibt — deshalb analyst und nicht contributor. Spiegelt die Policy
  // metrics_write in Abschnitt 5.
  if (!hasMinRole(session.role, "admin") || isOperator(session)) {
    fail("Only admins can create metrics.");
  }

  const category = String(formData.get("category") ?? "");
  const valueType = String(formData.get("value_type") ?? "");
  const aggregation = String(formData.get("aggregation") ?? "");

  if (!ESG_CATEGORIES.includes(category as EsgCategory)) fail("Unknown category.");
  if (!VALUE_TYPES.includes(valueType as ValueType)) fail("Unknown data type.");
  if (!AGGREGATION_METHODS.includes(aggregation as AggregationMethod)) fail("Unknown roll-up rule.");

  const name = String(formData.get("name") ?? "").trim();
  if (!name) fail("Name is required.");

  const choicesRaw = String(formData.get("choices") ?? "").trim();

  const result = await createMetric(
    {
      key: String(formData.get("key") ?? "").trim(),
      name,
      description: String(formData.get("description") ?? "").trim() || undefined,
      category: category as EsgCategory,
      valueType: valueType as ValueType,
      unit: String(formData.get("unit") ?? "").trim() || undefined,
      aggregation: aggregation as AggregationMethod,
      isCustom: formData.get("is_custom") === "on",
      // Eine Option pro Zeile — Kommas kommen in Optionstexten zu oft vor.
      choices: choicesRaw ? choicesRaw.split("\n").map((s) => s.trim()).filter(Boolean) : undefined,
    },
    session.userId,
  );

  if (result.error) fail(result.error.message);

  revalidatePath("/frameworks");
  redirect("/frameworks?view=metrics&q=" + encodeURIComponent(result.data.key));
}

export async function setMetricActiveAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || isOperator(session)) {
    fail("Only admins can deactivate metrics.");
  }

  const id = String(formData.get("id") ?? "");
  if (!id) fail("No metric given.");
  const metric = await getMetric(id);
  if (metric.data && isTemplateMetric(metric.data)) fail("Metrics of the built-in Invest Europe template can't be changed here.");

  const result = await setMetricActive(id, String(formData.get("active") ?? "") === "true");
  if (result.error) fail(result.error.message);

  revalidatePath("/frameworks");
}

/**
 * Vorlage importieren (§2.3/§2.7). Legt Rahmenwerk, Datenpunkte, Metriken und
 * das Mapping in einem Zug an — ohne das Mapping bliebe jeder Datenpunkt im
 * Bericht leer.
 *
 * Analyst genügt nicht: der Import bringt dreistellig viele Metriken mit und
 * definiert, was die Berichte dieses Rahmenwerks überhaupt ausgeben können.
 */
export async function importTemplateAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || isOperator(session)) {
    fail("Only admins can import templates — it defines the metric library.");
  }

  const templateId = String(formData.get("template_id") ?? "");
  const result = await importTemplate(templateId, session.userId);
  if (result.error) fail(result.error.message);

  await logAudit({
    action: "template.import",
    entityType: "framework",
    entityId: templateId,
    diff: {
      frameworks: result.data.frameworks.map((f) => `${f.key}:${f.datapoints}`),
      metrics_created: result.data.metricsCreated,
      metrics_existing: result.data.metricsExisting,
      mappings_created: result.data.mappingsCreated,
    },
  });

  revalidatePath("/frameworks");
  redirect(
    `/frameworks?imported=${encodeURIComponent(
      `${result.data.metricsCreated} new metrics, ${result.data.metricsExisting} already present, ${result.data.mappingsCreated} links`,
    )}`,
  );
}

/** Eigene, ungenutzte Metrik löschen — etwa eine versehentlich angelegte. */
export async function deleteMetricAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin") || isOperator(session)) fail("Only admins of an investor can delete metrics.");
  const id = String(formData.get("id") ?? "");
  const metric = await getMetric(id);
  const res = await deleteMetric(id);
  if (res.error) fail(res.error.message);
  await logAudit({ action: "metric.delete", entityType: "metric", entityId: id, diff: { key: metric.data?.key, name: metric.data?.name } });
  revalidatePath("/frameworks");
  redirect(`/frameworks?view=metrics&deleted=${encodeURIComponent(metric.data?.name ?? "Metric")}`);
}
