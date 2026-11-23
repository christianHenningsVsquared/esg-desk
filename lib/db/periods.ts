// Berichtsperioden. Vorbedingung für jede Werterfassung — ein Wert hängt am
// Tripel Einheit × Metrik × Periode, also gibt es ohne Periode keinen Wert.
//
// Perioden je Mandant: Jeder VC legt seine Geschäftsjahre selbst
// an, benennt und sperrt sie. Im Hintergrund gibt es jedes Geschäftsjahr nur einmal
// (Katalog reporting_periods), damit eine Firma für alle Investoren einmal antwortet;
// gelesen wird über die View periods_v (Bezeichnung und Sperre des eigenen Mandanten).

import { esgDb, classifyDbError, type Loaded } from "./client";
import type { ReportingPeriodRow } from "./types";

const COLUMNS = "id, label, period_type, starts_on, ends_on, is_locked, created_at, updated_at";

export async function listPeriods(): Promise<Loaded<ReportingPeriodRow[]>> {
  const db = await esgDb();
  const { data, error } = await db.from("periods_v").select(COLUMNS).order("starts_on", { ascending: false });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as ReportingPeriodRow[], error: null };
}

export async function getPeriod(id: string): Promise<Loaded<ReportingPeriodRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("periods_v").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as ReportingPeriodRow | null) ?? null, error: null };
}

/**
 * Geschäftsjahr für den eigenen Mandanten anlegen (nur volle Jahre, Ende = Beginn
 * + 12 Monate − 1 Tag). Gibt es das Jahr schon bei einem anderen VC, übernimmt die
 * Datenbank denselben Katalogeintrag (int_esg.add_tenant_period).
 */
export async function createPeriod(input: { label: string; startsOn: string }): Promise<Loaded<{ id: string }>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("add_tenant_period", { p_label: input.label.trim(), p_starts_on: input.startsOn });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: { id: data as string }, error: null };
}

/**
 * Periode sperren oder öffnen. Eine gesperrte Periode nimmt keine Werte mehr
 * an — erzwungen vom Trigger assert_period_open(), nicht nur hier, weil sonst
 * ein CSV-Import oder eine API-Route daran vorbeischriebe.
 */
export async function setPeriodLocked(id: string, locked: boolean): Promise<Loaded<true>> {
  const db = await esgDb();
  // Nur die eigene Sperre (RLS: Admins des Mandanten) — andere VCs erheben weiter.
  const { data, error } = await db.from("tenant_periods").update({ is_locked: locked }).eq("period_id", id).select("period_id");
  if (error) return { data: null, error: classifyDbError(error) };
  if (!data || data.length === 0) return { data: null, error: { kind: "denied", message: "Only admins of your management company can lock this period." } };
  return { data: true, error: null };
}

/**
 * Periode umbenennen — nur die Bezeichnung des eigenen Mandanten
 * (tenant_periods.label, RLS: Admins des Mandanten). Zeitraum, Kampagnen und Werte bleiben;
 * andere VCs behalten ihre eigene Bezeichnung.
 */
export async function renamePeriod(id: string, label: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { data, error } = await db.from("tenant_periods").update({ label }).eq("period_id", id).select("period_id");
  if (error) {
    if (error.code === "23505") return { data: null, error: { kind: "conflict", message: `“${label}” is already the label of another period.`, code: error.code } };
    return { data: null, error: classifyDbError(error) };
  }
  if (!data || data.length === 0) return { data: null, error: { kind: "denied", message: "Only admins of your management company can rename this period." } };
  return { data: true, error: null };
}

/** Die zeitlich vorhergehende Periode gleichen Typs — Basis für Carry-forward. */
export function findPreviousPeriod(
  periods: ReportingPeriodRow[],
  current: ReportingPeriodRow,
): ReportingPeriodRow | null {
  return (
    periods
      .filter((p) => p.period_type === current.period_type && p.ends_on < current.starts_on)
      .sort((a, b) => b.ends_on.localeCompare(a.ends_on))[0] ?? null
  );
}

export type PeriodStats = { campaigns: number; openCampaigns: number; items: number; answered: number };

/**
 * Stand je Periode für die Übersicht: wie viele Kampagnen laufen, wie viele
 * Positionen beantwortet sind. Hilft vor dem Sperren — eine gesperrte Periode
 * nimmt keine Antworten mehr an.
 */
export async function getPeriodStats(periodId: string): Promise<Loaded<PeriodStats>> {
  const db = await esgDb();
  const [reqs, items, answered] = await Promise.all([
    db.from("data_requests").select("status").eq("period_id", periodId),
    db
      .from("request_items")
      .select("id, data_requests!inner(period_id)", { count: "exact", head: true })
      .eq("data_requests.period_id", periodId),
    db
      .from("request_items")
      .select("id, data_requests!inner(period_id)", { count: "exact", head: true })
      .eq("data_requests.period_id", periodId)
      .in("status", ["submitted", "in_review", "approved"]),
  ]);
  const err = reqs.error ?? items.error ?? answered.error;
  if (err) return { data: null, error: classifyDbError(err) };
  const rows = (reqs.data ?? []) as { status: string }[];
  return {
    data: {
      campaigns: rows.filter((r) => r.status !== "cancelled").length,
      openCampaigns: rows.filter((r) => r.status === "open" || r.status === "draft").length,
      items: items.count ?? 0,
      answered: answered.count ?? 0,
    },
    error: null,
  };
}
