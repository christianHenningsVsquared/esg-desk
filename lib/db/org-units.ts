// Modul 2.1 — Organisations- & Portfoliostruktur. Datenzugriff.
//
// RLS filtert bereits auf int_esg.visible_org_units(); die Queries hier fragen
// nicht zusätzlich nach Sichtbarkeit. Was zurückkommt, darf der Aufrufer sehen.

import { esgDb, classifyDbError, type Loaded } from "./client";
import {
  canNest,
  type OrgUnitInsert,
  type OrgUnitKind,
  type OrgUnitHistoryRow,
  type OrgUnitRow,
  type PcTier,
} from "./types";

const COLUMNS =
  "id, parent_id, kind, name, slug, country_code, sector_nace, ownership_pct, core_investment_id, pc_tier, manager_id, id_system, id_number, email_domains, pai_defaults, always_ask, path, is_active, created_at, updated_at, created_by";

export type OrgUnitNode = OrgUnitRow & { children: OrgUnitNode[]; depth: number };

/**
 * Alle sichtbaren Einheiten, flach. Sortiert nach `name` innerhalb der Tiefe —
 * die Baumordnung macht `buildTree`, nicht die Datenbank: `path` ist ein
 * uuid[], dessen lexikografische Ordnung nichts über Namen aussagt.
 */
export async function listOrgUnits(opts?: { includeInactive?: boolean }): Promise<Loaded<OrgUnitRow[]>> {
  const db = await esgDb();
  let q = db.from("org_units").select(COLUMNS);
  if (!opts?.includeInactive) q = q.eq("is_active", true);

  const { data, error } = await q.order("kind").order("name");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as OrgUnitRow[], error: null };
}

/**
 * Flache Liste → Baum. Wurzeln sind Einheiten ohne parent_id **oder** solche,
 * deren Parent nicht in der Liste ist: bei einem external_contributor beginnt
 * der sichtbare Teilbaum mitten im Baum, und dessen Wurzel hätte sonst keinen
 * Platz im Ergebnis.
 */
export function buildTree(rows: OrgUnitRow[]): OrgUnitNode[] {
  const byId = new Map<string, OrgUnitNode>();
  for (const r of rows) byId.set(r.id, { ...r, children: [], depth: 0 });

  const roots: OrgUnitNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parent_id ? byId.get(node.parent_id) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const KIND_ORDER: Record<OrgUnitKind, number> = {
    manager: 0,
    fund: 1,
    company: 2,
    business_unit: 3,
    site: 4,
  };
  const sortRec = (nodes: OrgUnitNode[], depth: number) => {
    nodes.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name));
    for (const n of nodes) {
      n.depth = depth;
      sortRec(n.children, depth + 1);
    }
  };
  sortRec(roots, 0);
  return roots;
}

/** Baum → flache Liste in Anzeigereihenfolge (Preorder). */
export function flattenTree(nodes: OrgUnitNode[]): OrgUnitNode[] {
  const out: OrgUnitNode[] = [];
  const walk = (ns: OrgUnitNode[]) => {
    for (const n of ns) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export async function getOrgUnit(id: string): Promise<Loaded<OrgUnitRow | null>> {
  const db = await esgDb();
  const { data, error } = await db.from("org_units").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data as OrgUnitRow | null) ?? null, error: null };
}

/** Direkte Kinder einer Einheit. */
export async function listChildren(id: string): Promise<Loaded<OrgUnitRow[]>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .select(COLUMNS)
    .eq("parent_id", id)
    .order("kind")
    .order("name");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as OrgUnitRow[], error: null };
}

/**
 * Vorfahrenkette einer Einheit, Wurzel zuerst — für Breadcrumbs.
 * Liest `path` und holt die Zeilen in einem Query statt pro Ebene einzeln.
 */
export async function listAncestors(unit: OrgUnitRow): Promise<Loaded<OrgUnitRow[]>> {
  const ancestorIds = unit.path.filter((id) => id !== unit.id);
  if (ancestorIds.length === 0) return { data: [], error: null };

  const db = await esgDb();
  const { data, error } = await db.from("org_units").select(COLUMNS).in("id", ancestorIds);
  if (error) return { data: null, error: classifyDbError(error) };

  const byId = new Map((data ?? []).map((r) => [(r as OrgUnitRow).id, r as OrgUnitRow]));
  // In path-Reihenfolge zurückgeben; fehlende (nicht sichtbare) auslassen.
  return { data: ancestorIds.map((id) => byId.get(id)).filter((r): r is OrgUnitRow => !!r), error: null };
}

/**
 * Der Fonds, unter dem eine Einheit hängt — oder sie selbst, wenn sie der
 * Fonds ist. Ein Unternehmen darf auch Wurzel sein (die GP-Gesellschaft hängt
 * in einem eigenen Baum, damit sie nicht in die Fondsaggregation fällt); dann
 * gibt es keinen Fonds und der Aufrufer muss auf die Einheit ausweichen.
 */
export async function fundFor(unit: OrgUnitRow): Promise<Loaded<OrgUnitRow | null>> {
  if (unit.kind === "fund") return { data: unit, error: null };
  const ancestors = await listAncestors(unit);
  if (ancestors.error) return { data: null, error: ancestors.error };
  return { data: ancestors.data.find((u) => u.kind === "fund") ?? null, error: null };
}

export type CreateOrgUnitInput = {
  parentId: string | null;
  kind: OrgUnitKind;
  name: string;
  slug: string;
  countryCode?: string;
  sectorNace?: string;
  ownershipPct?: number | null;
  pcTier?: PcTier | null;
  /** Nur bei Fonds. */
  managerId?: string | null;
  /** Nur bei Managern: weiterer GP eines Hauses, zeigt auf den Mandanten (db/2026-11-22-house-gps.sql). */
  parentManagerId?: string | null;
};

/**
 * Neue Einheit. Validiert dieselben Regeln, die Abschnitt 4 per Trigger
 * erzwingt — hier, damit der Nutzer einen Satz statt eines RAISE bekommt; dort,
 * weil ein Import oder eine API-Route diese Prüfung sonst umgehen könnte.
 */
export async function createOrgUnit(
  input: CreateOrgUnitInput,
  createdBy: string | null,
): Promise<Loaded<OrgUnitRow>> {
  if ((input.kind === "fund" || input.kind === "manager") && input.parentId) {
    return {
      data: null,
      error: { kind: "conflict", message: "Funds and managers have no parent unit." },
    };
  }
  if (input.parentManagerId && input.kind !== "manager") {
    return { data: null, error: { kind: "conflict", message: "Only a manager can belong to another manager's house." } };
  }
  if (input.managerId && input.kind !== "fund") {
    return { data: null, error: { kind: "conflict", message: "Only a fund has a manager." } };
  }
  // Ein Unternehmen ohne Elterneinheit ist zulässig und bedeutet: eigene
  // Wurzel. So steht die GP-Gesellschaft neben dem Fonds statt darunter und
  // verfälscht keine Portfolio-Aggregation. Geschäftseinheiten und Standorte
  // brauchen dagegen zwingend einen Platz im Baum.
  if (input.kind !== "fund" && input.kind !== "company" && input.kind !== "manager" && !input.parentId) {
    return {
      data: null,
      error: { kind: "conflict", message: `Für die Art „${input.kind}“ ist eine übergeordnete Einheit nötig.` },
    };
  }

  const db = await esgDb();

  if (input.parentId) {
    const parent = await getOrgUnit(input.parentId);
    if (parent.error) return { data: null, error: parent.error };
    if (!parent.data) {
      return { data: null, error: { kind: "conflict", message: "Parent unit not found." } };
    }
    if (!canNest(input.kind, parent.data.kind)) {
      return {
        data: null,
        error: {
          kind: "conflict",
          message: `„${input.kind}“ darf nicht unter „${parent.data.kind}“ liegen.`,
        },
      };
    }
  }

  // ID vorab vergeben und getrennt zurücklesen (Live-Fehler 2026-11-03): „insert … returning“
  // prüft die neue Zeile gegen die Lese-Regel, und tenant_units() sieht im selben Befehl den
  // neuen Fonds bzw. die neue Untereinheit noch nicht → „new row violates row-level security
  // policy“. Erst nach dem Insert gehört die Zeile sichtbar zum Mandanten.
  const id = crypto.randomUUID();
  const payload: OrgUnitInsert = {
    id,
    parent_id: input.parentId,
    kind: input.kind,
    name: input.name,
    slug: input.slug,
    country_code: input.countryCode?.toUpperCase() || null,
    sector_nace: input.sectorNace || null,
    ownership_pct: input.ownershipPct ?? null,
    pc_tier: input.pcTier ?? null,
    manager_id: input.kind === "fund" ? input.managerId ?? null : null,
    created_by: createdBy,
  };
  // Nur mitschicken, wenn gesetzt: ohne das Datenbank-Update fehlt die Spalte.
  const row = input.parentManagerId ? { ...payload, parent_manager_id: input.parentManagerId } : payload;

  const ins = await db.from("org_units").insert(row);
  if (ins.error) {
    if (/parent_manager_id/.test(ins.error.message)) {
      return { data: null, error: { kind: "conflict", message: HOUSE_GPS_PENDING } };
    }
    return { data: null, error: classifyDbError(ins.error) };
  }
  const { data, error } = await db.from("org_units").select(COLUMNS).eq("id", id).single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as OrgUnitRow, error: null };
}

export async function setOrgUnitActive(id: string, isActive: boolean): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("org_units").update({ is_active: isActive }).eq("id", id);
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

/**
 * Größenklasse für mehrere Einheiten auf einmal setzen — oder mit `null`
 * zurücknehmen.
 *
 * Eine gesetzte Klasse gilt im Wizard als bestätigt und friert die Zeile ein;
 * `null` gibt sie wieder frei. Damit braucht es kein zusätzliches
 * Bestätigungs-Flag: bestätigt wird genau das, was auch die Wirkung hat.
 */
export async function setPcTier(ids: string[], tier: PcTier | null): Promise<Loaded<number>> {
  if (ids.length === 0) {
    return { data: null, error: { kind: "conflict", message: "No unit selected." } };
  }
  const db = await esgDb();
  const { data, error } = await db.from("org_units").update({ pc_tier: tier }).in("id", ids).select("id");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []).length, error: null };
}

/** Mehrere Einheiten stilllegen oder reaktivieren. */
export async function setActiveMany(ids: string[], isActive: boolean): Promise<Loaded<number>> {
  if (ids.length === 0) {
    return { data: null, error: { kind: "conflict", message: "No unit selected." } };
  }
  const db = await esgDb();
  const { data, error } = await db.from("org_units").update({ is_active: isActive }).in("id", ids).select("id");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []).length, error: null };
}

/** Slug aus einem Namen — unique-Constraint bleibt die Instanz, die entscheidet. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** Einheit endgültig löschen, samt Teilbaum und allem, was daran hängt (siehe delete_org_unit). */
export async function deleteOrgUnit(
  id: string,
): Promise<Loaded<{ kind: string; units: number; values: number; requests: number }>> {
  const db = await esgDb();
  const { data, error } = await db.rpc("delete_org_unit", { p_org_unit_id: id });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as { kind: string; units: number; values: number; requests: number }, error: null };
}

/** Stammdaten einer Einheit ändern. Art und Platz im Baum bleiben, wie sie sind. */
export async function updateOrgUnit(
  id: string,
  patch: {
    name: string;
    countryCode: string | null;
    sectorNace: string | null;
    pcTier?: PcTier | null;
    ownershipPct?: number | null;
    /** Nur bei Fonds; null = kein Manager. */
    managerId?: string | null;
    /** Nur bei Portfoliofirmen (Schritt 3). */
    idSystem?: string | null;
    idNumber?: string | null;
    /** Nur Manager, nur Betreiber. */
    emailDomains?: string[] | null;
  },
): Promise<Loaded<OrgUnitRow>> {
  if (!patch.name.trim()) return { data: null, error: { kind: "conflict", message: "Name is required." } };
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .update({
      name: patch.name.trim(),
      country_code: patch.countryCode?.toUpperCase() || null,
      sector_nace: patch.sectorNace || null,
      ...(patch.pcTier !== undefined ? { pc_tier: patch.pcTier } : {}),
      ...(patch.ownershipPct !== undefined ? { ownership_pct: patch.ownershipPct } : {}),
      ...(patch.managerId !== undefined ? { manager_id: patch.managerId } : {}),
      ...(patch.idSystem !== undefined ? { id_system: patch.idSystem } : {}),
      ...(patch.idNumber !== undefined ? { id_number: patch.idNumber?.trim() || null } : {}),
      ...(patch.emailDomains !== undefined ? { email_domains: patch.emailDomains } : {}),
    })
    .eq("id", id)
    .select(COLUMNS)
    .single();
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: data as OrgUnitRow, error: null };
}

/** Manager (GP) eines oder mehrerer Fonds setzen bzw. mit `null` entfernen. */
export async function setFundsManager(fundIds: string[], managerId: string | null): Promise<Loaded<number>> {
  if (fundIds.length === 0) return { data: 0, error: null };
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .update({ manager_id: managerId })
    .in("id", fundIds)
    .eq("kind", "fund")
    .select("id");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []).length, error: null };
}

/** Stammdaten-Historie einer Firma, neueste zuerst (RLS: nur sichtbare Einheiten). */
export async function listOrgUnitHistory(orgUnitId: string): Promise<Loaded<OrgUnitHistoryRow[]>> {
  const db = await esgDb();
  // Über die Funktion statt die Tabelle: Änderungen anderer VCs kommen maskiert
  // (changed_by leer, changed_by_tenant = Platzhalter), siehe db/schema.sql.
  const { data, error } = await db.rpc("org_unit_history_for", { p_org_unit_id: orgUnitId });
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: (data ?? []) as OrgUnitHistoryRow[], error: null };
}

/** Größenklasse (Scope) einer Portfoliofirma setzen — Stammdaten für alle Investoren, Historie per Trigger. */
export async function setCompanyTier(companyId: string, tier: PcTier | null): Promise<Loaded<true>> {
  const db = await esgDb();
  const { error } = await db.from("org_units").update({ pc_tier: tier }).eq("id", companyId).eq("kind", "company");
  if (error) return { data: null, error: classifyDbError(error) };
  return { data: true, error: null };
}

// ─── Fonds-Kürzel ─────────────────────────────────────
// Eigenes Kürzel je Fonds („Fund II“), nur für das eigene Team: steht in den Listen statt des
// langen Firmennamens. Spalte org_units.short_name (db/2026-11-04-fund-short-name.sql). Solange
// die Spalte in einer Datenbank noch fehlt, liefert listFundTags eine leere Liste – die Seiten
// zeigen dann wie bisher den Namen.

export const FUND_TAG_MAX = 20;

/** Fonds-ID → Kürzel (nur gesetzte). */
export async function listFundTags(): Promise<Map<string, string>> {
  const db = await esgDb();
  const { data, error } = await db.from("org_units").select("id, short_name").eq("kind", "fund").not("short_name", "is", null);
  if (error) return new Map();
  return new Map(((data ?? []) as { id: string; short_name: string }[]).map((r) => [r.id, r.short_name]));
}

/** Kürzel setzen oder entfernen (null). Prüft Länge und Eindeutigkeit unter den eigenen Fonds. */
export async function setFundTag(id: string, raw: string | null): Promise<{ error: string | null }> {
  const tag = raw?.trim().replace(/\s+/g, " ") || null;
  if (tag && tag.length > FUND_TAG_MAX) return { error: `The short name can have at most ${FUND_TAG_MAX} characters.` };
  if (tag) {
    const taken = [...(await listFundTags()).entries()].some(([fid, t]) => fid !== id && t.toLowerCase() === tag.toLowerCase());
    if (taken) return { error: `“${tag}” is already the short name of another fund.` };
  }
  const db = await esgDb();
  const { error } = await db.from("org_units").update({ short_name: tag }).eq("id", id).eq("kind", "fund");
  if (error) {
    return {
      error: /short_name/.test(error.message)
        ? "Short names become available once the database update is applied – please ask the platform operator."
        : error.message,
    };
  }
  return { error: null };
}

// ─── Mehrere GPs je Mandant (2026-11-22) ───────────────────
// Ein Haus (Mandant = Wurzel-Manager) kann weitere GPs haben; sie zeigen mit
// org_units.parent_manager_id auf den Mandanten (db/2026-11-22-house-gps.sql). Solange die Spalte
// in einer Datenbank fehlt, liefert listHouseParents eine leere Liste: dann hat jedes Haus wie
// bisher genau einen GP.

export const HOUSE_GPS_PENDING =
  "Additional GPs become available once the database update db/2026-11-22-house-gps.sql is applied – please ask the platform operator.";

/** Manager-ID → Mandant, nur für weitere GPs eines Hauses. */
export async function listHouseParents(): Promise<Map<string, string>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("org_units")
    .select("id, parent_manager_id")
    .eq("kind", "manager")
    .not("parent_manager_id", "is", null);
  if (error) return new Map();
  return new Map(((data ?? []) as { id: string; parent_manager_id: string }[]).map((r) => [r.id, r.parent_manager_id]));
}

/** Alle GPs des Hauses `tenantId`: der Mandant selbst und seine weiteren GPs. */
export function houseManagerIds(tenantId: string | null, parents: Map<string, string>): string[] {
  if (!tenantId) return [];
  return [tenantId, ...[...parents.entries()].filter(([, p]) => p === tenantId).map(([id]) => id)];
}

/** Mandant eines Managers: sein Dach oder er selbst. */
export function tenantOfManager(managerId: string, parents: Map<string, string>): string {
  return parents.get(managerId) ?? managerId;
}
