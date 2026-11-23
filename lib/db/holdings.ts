// Beteiligungen Fonds ↔ Portfoliounternehmen (n:m).
//
// Der Kern der Mehrfonds-Fähigkeit. Vorher war ein Unternehmen ein Kind seines
// Fonds im Baum — das trägt nur, solange jede Firma einem Fonds gehört. Halten
// zwei Fonds dieselbe Firma, gäbe es sie zweimal, mit zwei Fragebögen und zwei
// Datensätzen für dieselbe Realität.
//
// Mit einer Firma = einer Einheit erledigt sich „einmal eintragen, mehrfach
// teilen" von selbst: der Unique-Index auf
// metric_values(org_unit_id, metric_id, period_id) lässt gar keinen zweiten
// Wert zu.

import { esgDb, classifyDbError, type Loaded } from "./client";
import type {
  HoldingStakeRow, HoldingValuationRow, FundHoldingRow, OrgUnitRow } from "./types";

const COLUMNS =
  "id, fund_id, company_id, ownership_pct, fair_value_eur, company_value_eur, held_since, exited_on, is_active, created_at, updated_at, created_by";
const UNIT_COLUMNS =
  "id, parent_id, kind, name, slug, country_code, sector_nace, ownership_pct, core_investment_id, pc_tier, manager_id, id_system, id_number, email_domains, pai_defaults, path, is_active, created_at, updated_at, created_by";

export type HoldingWithCompany = FundHoldingRow & { company: OrgUnitRow | null };
export type HoldingWithFund = FundHoldingRow & { fund: OrgUnitRow | null };

/** Portfolio eines Fonds. Ersetzt die frühere Abfrage über `parent_id`. */
export async function listHoldings(
  fundId: string,
  opts?: { includeExited?: boolean },
): Promise<Loaded<HoldingWithCompany[]>> {
  const db = await esgDb();
  let q = db.from("fund_holdings").select(`${COLUMNS}, company:org_units!fund_holdings_company_id_fkey(${UNIT_COLUMNS})`).eq("fund_id", fundId);
  if (!opts?.includeExited) q = q.eq("is_active", true);

  const { data, error } = await q;
  if (error) return { data: null, error: classifyDbError(error) };

  type Joined = FundHoldingRow & { company: OrgUnitRow | null };
  const rows = (data ?? []) as unknown as Joined[];
  rows.sort((a, b) => (a.company?.name ?? "").localeCompare(b.company?.name ?? ""));
  return { data: rows, error: null };
}

/**
 * Welche Fonds halten diese Firma.
 *
 * RLS zeigt nur die eigenen: ein Fonds erfährt hierüber nicht, wer sonst noch
 * beteiligt ist. Die Beteiligungsstruktur eines Mitgesellschafters gehört ihm.
 */
export async function listFundsForCompany(companyId: string): Promise<Loaded<HoldingWithFund[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("fund_holdings")
    .select(`${COLUMNS}, fund:org_units!fund_holdings_fund_id_fkey(${UNIT_COLUMNS})`)
    .eq("company_id", companyId)
    .eq("is_active", true);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as unknown as HoldingWithFund[], error: null };
}

/** Alle aktiven Beteiligungen (für die Übersicht: welche Firma bei welchen Fonds). */
export async function listAllHoldings(): Promise<Loaded<FundHoldingRow[]>> {
  const db = await esgDb();
  const { data, error } = await db.from("fund_holdings").select(COLUMNS).eq("is_active", true);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as FundHoldingRow[], error: null };
}

/** Alle Fonds, die der Aufrufer sehen darf. */
export async function listFunds(): Promise<Loaded<OrgUnitRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .select(UNIT_COLUMNS)
    .eq("kind", "fund")
    .eq("is_active", true)
    .order("name");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as OrgUnitRow[], error: null };
}

/**
 * Unternehmen, die es schon gibt und die dieser Fonds noch nicht hält.
 *
 * Das ist der Weg, auf dem eine gemeinsam gehaltene Firma entsteht: Fonds B
 * ordnet die bestehende Firma zu, statt eine zweite anzulegen. Legt er doch
 * eine neue an, entstehen zwei Fragebögen für dieselbe Firma — genau das, was
 * das Modell verhindern soll. Deshalb steht die Zuordnung im Formular vor dem
 * Anlegen.
 */
export async function listAssignableCompanies(fundId: string): Promise<Loaded<OrgUnitRow[]>> {
  const db = await esgDb();
  const [all, held] = await Promise.all([
    db.from("org_units").select(UNIT_COLUMNS).eq("kind", "company").eq("is_active", true).order("name"),
    db.from("fund_holdings").select("company_id").eq("fund_id", fundId),
  ]);
  if (all.error) return { data: null, error: classifyDbError(all.error) };
  if (held.error) return { data: null, error: classifyDbError(held.error) };

  const taken = new Set((held.data ?? []).map((h) => (h as { company_id: string }).company_id));
  // Manager (GP) haben eine eigene Art und tauchen hier gar nicht erst auf.
  return {
    data: ((all.data ?? []) as OrgUnitRow[]).filter((c) => !taken.has(c.id)),
    error: null,
  };
}

export async function addHolding(input: {
  fundId: string;
  companyId: string;
  ownershipPct?: number | null;
  heldSince?: string | null;
  createdBy: string;
}): Promise<Loaded<FundHoldingRow>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("fund_holdings")
    .insert({
      fund_id: input.fundId,
      company_id: input.companyId,
      ownership_pct: input.ownershipPct ?? null,
      held_since: input.heldSince || null,
      created_by: input.createdBy,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    const c = classifyDbError(error);
    if (c.code === "23505") {
      return { data: null, error: { ...c, message: "This fund already holds the company." } };
    }
    return { data: null, error: c };
  }
  return { data: data as FundHoldingRow, error: null };
}

export async function updateHolding(
  id: string,
  patch: {
    ownershipPct?: number | null;
    fairValueEur?: number | null;
    companyValueEur?: number | null;
    isActive?: boolean;
    exitedOn?: string | null;
  },
): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db
    .from("fund_holdings")
    .update({
      ...(patch.ownershipPct !== undefined ? { ownership_pct: patch.ownershipPct } : {}),
      ...(patch.fairValueEur !== undefined ? { fair_value_eur: patch.fairValueEur } : {}),
      ...(patch.companyValueEur !== undefined ? { company_value_eur: patch.companyValueEur } : {}),
      ...(patch.isActive !== undefined ? { is_active: patch.isActive } : {}),
      ...(patch.exitedOn !== undefined ? { exited_on: patch.exitedOn } : {}),
    })
    .eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/**
 * Beteiligung beenden statt löschen.
 *
 * Ein Exit ist Historie, kein Irrtum: die Werte der Halteperiode bleiben Teil
 * der Berichte des Fonds. Löschen würde sie aus der Aggregation entfernen und
 * damit einen bereits veröffentlichten Bericht rückwirkend verändern.
 */
export async function exitHolding(id: string, exitedOn: string): Promise<Loaded<true>> {
  return updateHolding(id, { isActive: false, exitedOn });
}

/**
 * Beteiligung entfernen — für Korrekturen beim Einrichten (falscher Fonds
 * angekreuzt). Ein echter Exit ist `exitHolding`, damit die Historie bleibt.
 */
export async function removeHolding(id: string): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("fund_holdings").delete().eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/** Gepushte Stichtagswerte der Beteiligungen eines Fonds (RLS: eigene Fonds). */
export async function listStakes(holdingIds: string[]): Promise<Loaded<HoldingStakeRow[]>> {
  if (holdingIds.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const { data, error } = await db
    .from("holding_stakes")
    .select("id, holding_id, period_id, ownership_pct, pushed_at, pushed_by")
    .in("holding_id", holdingIds);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as HoldingStakeRow[], error: null };
}

/** „Push": Quoten auf einen Stichtag (Berichtsperiode) einfrieren — ein erneuter Push überschreibt. */
export async function pushStakes(
  periodId: string,
  stakes: { holdingId: string; ownershipPct: number | null }[],
  userId: string,
): Promise<Loaded<number>> {
  if (stakes.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  const now = new Date().toISOString();
  const { error } = await db.from("holding_stakes").upsert(
    stakes.map((x) => ({ holding_id: x.holdingId, period_id: periodId, ownership_pct: x.ownershipPct, pushed_at: now, pushed_by: userId })),
    { onConflict: "holding_id,period_id" },
  );
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: stakes.length, error: null };
}

/** Gepushte Fair Values / Unternehmenswerte der Beteiligungen (RLS: eigene Fonds). */
export async function listValuations(holdingIds: string[]): Promise<Loaded<HoldingValuationRow[]>> {
  if (holdingIds.length === 0) return { data: [], error: null };
  const db = await esgDb();
  const { data, error } = await db
    .from("holding_valuations")
    .select("id, holding_id, as_of, fair_value_eur, company_value_eur, pushed_at, pushed_by")
    .in("holding_id", holdingIds);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as HoldingValuationRow[], error: null };
}

/** „Push" von Fair Value und Unternehmenswert auf ein Datum — ein erneuter Push überschreibt. */
export async function pushValuations(
  asOf: string,
  rows: { holdingId: string; fairValueEur: number | null; companyValueEur: number | null }[],
  userId: string,
): Promise<Loaded<number>> {
  if (rows.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  const now = new Date().toISOString();
  const { error } = await db.from("holding_valuations").upsert(
    rows.map((x) => ({
      holding_id: x.holdingId,
      as_of: asOf,
      fair_value_eur: x.fairValueEur,
      company_value_eur: x.companyValueEur,
      pushed_at: now,
      pushed_by: userId,
    })),
    { onConflict: "holding_id,as_of" },
  );
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: rows.length, error: null };
}
