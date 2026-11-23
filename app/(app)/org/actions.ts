"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole, isOperator } from "@lib/auth/session";
import { isLocalDemo } from "@lib/local-demo";
import { createAdminClient } from "@lib/supabase/admin";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { departmentFrom, isUnitRole } from "@lib/team";
import { addMember, removeMember } from "@lib/db/members";
import { addHolding, removeHolding, updateHolding } from "@lib/db/holdings";
import { assignOpenItemsOfUnit } from "@lib/db/requests";
import { createOrgUnit, deleteOrgUnit, getOrgUnit, setFundsManager, setOrgUnitActive, slugify, updateOrgUnit, setFundTag, listFundTags, listHouseParents, houseManagerIds, tenantOfManager } from "@lib/db/org-units";
import { APP_ROLES, ORG_UNIT_KINDS, PC_TIERS, type AppRole, type OrgUnitKind, type PcTier } from "@lib/db/types";
import { ID_SYSTEM_OTHER_PENDING, isIdSystem, isIeCountry, normalizeId } from "@lib/company-id";
import { isNaceCode } from "@lib/nace";
import { demoGuard } from "@lib/demo-mode";

// Organisation & Portfolio ist englisch — auch die Meldungen.
const ID_TAKEN = "This identifier already belongs to another company on the platform.";
const ID_REQUIRED = "Identifier is required: system and number (e.g. EUID or LEI).";
/** Datenbankfehler beim Speichern der Kennung → verständliche Meldung. */
const idError = (message: string) =>
  message.includes("org_units_company_identifier")
    ? ID_TAKEN
    : message.includes("org_units_id_system_check")
      ? ID_SYSTEM_OTHER_PENDING
      : message;

/** Land und NACE nur aus den Invest-Europe-Listen (0.1.3 / 0.1.6); ein unveränderter Altwert bleibt erlaubt. */
function masterListProblem(country: string | null, nace: string | null, before?: { country_code: string | null; sector_nace: string | null }): string | null {
  if (country && country !== before?.country_code && !isIeCountry(country)) return "Please pick the country from the list.";
  if (nace && nace !== before?.sector_nace && !isNaceCode(nace)) return "Please pick the NACE class from the list.";
  return null;
}

/**
 * Fehler wandern als Query-Parameter zurück auf die Seite statt über
 * useActionState. Damit bleiben die Formulare Server-Komponenten und
 * funktionieren ohne Client-JS — die Seite hat sonst keinen Grund, interaktiv
 * zu sein.
 */
function fail(path: string, message: string): never {
  redirect(withParam(path, "error", message));
}

/** Ziel nach einer Aktion: die Liste „Organisation" mit aufgeklappter Zeile (früher /org/<id>). */
function unitPath(id: string): string {
  return `/org?edit=${encodeURIComponent(id)}#u-${id}`;
}

/** „back" aus dem Formular: ein Pfad (/access, /portfolio …) oder eine Einheit. */
function backPath(formData: FormData, fallbackId: string): string {
  const b = String(formData.get("back") ?? "");
  return b.startsWith("/") ? b : unitPath(b || fallbackId);
}

function withParam(path: string, key: string, value: string): string {
  const [base, hash] = path.split("#");
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ""}`;
}

function revalidateAll() {
  revalidatePath("/org");
  revalidatePath("/portfolio");
  revalidatePath("/access");
}

export async function createOrgUnitAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  const kindRaw = String(formData.get("kind") ?? "");
  const parentRaw = String(formData.get("parent_id") ?? "").trim();
  // Untereinheiten werden auf der Seite der Elterneinheit angelegt und landen
  // auch dort wieder; alles andere in der Übersicht, auf dem passenden Reiter.
  const back = parentRaw ? unitPath(parentRaw) : `/org?neu=${encodeURIComponent(kindRaw)}`;
  // Bei einem Fehler bleiben die Eingaben stehen: die Werte gehen als f_*
  // und fund_ids zurück an das Formular, statt dass man alles neu eintippen muss.
  function failTo(message: string): never {
    if (parentRaw) redirect(withParam(back, "error", message));
    const keep = new URLSearchParams({ neu: kindRaw, error: message });
    for (const k of ["name", "short_name", "id_system", "id_number", "pc_tier", "country_code", "sector_nace", "ownership_pct"]) {
      const v = String(formData.get(k) ?? "").trim();
      if (v) keep.set(`f_${k}`, v);
    }
    const funds = formData.getAll("fund_ids").map(String).filter(Boolean);
    if (funds.length) keep.set("fund_ids", funds.join(","));
    redirect(`/org?${keep.toString()}#neu`);
  }

  // Doppelte Schranke: RLS lässt einen contributor sowieso nicht schreiben
  // (Abschnitt 5), aber ein sprechender Satz ist besser als ein leeres 403.
  if (!hasMinRole(session.role, "admin")) failTo("Only admins can create units.");

  if (!ORG_UNIT_KINDS.includes(kindRaw as OrgUnitKind)) failTo("Unknown unit type.");
  const kind = kindRaw as OrgUnitKind;

  const name = String(formData.get("name") ?? "").trim();
  if (!name) failTo("Name is required.");
  const listProblem = masterListProblem(
    String(formData.get("country_code") ?? "").trim().toUpperCase() || null,
    String(formData.get("sector_nace") ?? "").trim() || null,
  );
  if (listProblem) failTo(listProblem);

  const ownershipRaw = String(formData.get("ownership_pct") ?? "").trim();
  let ownershipPct: number | null = null;
  if (ownershipRaw) {
    const parsed = Number(ownershipRaw.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) failTo("Ownership must be between 0 and 100.");
    ownershipPct = parsed;
  }
  const tierRaw = String(formData.get("pc_tier") ?? "");
  const isPortfolioCompany = kind === "company" && !parentRaw;

  // Mandanten-Umbau (2026-10-08): Manager legt der Betreiber an, Fonds gehören
  // zum eigenen Mandanten, Portfoliofirmen entstehen mit Beteiligung in einem
  // Schritt (create_company) — sonst wäre die Firma für den VC sofort unsichtbar.
  // Seit 2026-11-22 ein Mandanten-Admin legt weitere GPs seines Hauses an
  // (parent_manager_id = Mandant); neue Mandanten weiterhin nur der Betreiber.
  const addHouseGp = kind === "manager" && !isOperator(session);
  if (addHouseGp && !session.tenantId) failTo("Managers are created by the platform operator.");
  if (kind !== "manager" && !session.tenantId) failTo("Your account is not assigned to a manager.");
  // Fonds: GP aus dem eigenen Haus (Auswahl im Formular), sonst der Mandant selbst.
  let fundManagerId: string | null = session.tenantId;
  if (kind === "fund") {
    const wanted = String(formData.get("manager_id") ?? "");
    if (wanted && wanted !== session.tenantId) {
      if (!houseManagerIds(session.tenantId, await listHouseParents()).includes(wanted)) failTo("Choose one of your own GPs.");
      fundManagerId = wanted;
    }
  }
  if (isPortfolioCompany) {
    const fundIds = formData.getAll("fund_ids").map(String).filter(Boolean);
    if (fundIds.length === 0) failTo("Select at least one of your funds as shareholder.");
    // Schritt 3: Kennung ist Pflicht; gibt es die Firma schon, Beteiligung anbieten statt doppelt anlegen.
    const idSystem = String(formData.get("id_system") ?? "");
    const idNumber = String(formData.get("id_number") ?? "").trim();
    if (!isIdSystem(idSystem) || !normalizeId(idNumber)) failTo(ID_REQUIRED);
    const country = String(formData.get("country_code") ?? "").trim().toUpperCase() || null;
    const db = await esgDb();
    const { data: hits } = await db.rpc("company_lookup", { p_id_system: idSystem, p_id_number: idNumber, p_name: name, p_country: country });
    const rows = (hits ?? []) as { id: string; name: string; country_code: string | null; match: "identifier" | "name"; mine: boolean }[];
    const same = rows.find((r) => r.match === "identifier");
    if (same?.mine) failTo(`You already hold this company: “${same.name}” (same identifier).`);
    if (same) {
      redirect(
        `/org?${new URLSearchParams({ neu: "company", exists: same.id, exname: same.name, excountry: same.country_code ?? "", fund_ids: fundIds.join(",") }).toString()}#neu`,
      );
    }
    // Gleicher Name, andere Kennung (z. B. EUID vs. LEI): erst nachfragen, statt eine Dublette
    // anzulegen. „Andere Firma" schickt das Formular mit confirm_new=1 erneut.
    const byName = rows.filter((r) => r.match === "name");
    if (byName.length > 0 && formData.get("confirm_new") !== "1") {
      const keep = new URLSearchParams({
        neu: "company",
        namematch: JSON.stringify(byName.map((r) => ({ id: r.id, name: r.name, country: r.country_code, mine: r.mine }))),
        fund_ids: fundIds.join(","),
      });
      for (const k of ["name", "id_system", "id_number", "pc_tier", "country_code", "sector_nace", "ownership_pct"]) {
        const v = String(formData.get(k) ?? "").trim();
        if (v) keep.set(`f_${k}`, v);
      }
      redirect(`/org?${keep.toString()}#neu`);
    }
    const { data: id, error } = await db.rpc("create_company", {
      p_name: name,
      p_slug: String(formData.get("slug") ?? "").trim() || slugify(name),
      p_country: String(formData.get("country_code") ?? "").trim() || null,
      p_nace: String(formData.get("sector_nace") ?? "").trim() || null,
      p_tier: PC_TIERS.includes(tierRaw as PcTier) ? tierRaw : null,
      p_fund_ids: fundIds,
      p_pct: ownershipPct,
      p_id_system: idSystem,
      p_id_number: idNumber,
    });
    if (error) failTo(idError(error.message));
    await logAudit({ action: "org_unit.create", entityType: "org_unit", entityId: String(id), orgUnitId: String(id), diff: { name, kind, fund_ids: fundIds, id_system: idSystem, id_number: idNumber } });
    revalidatePath("/org");
    redirect(`/org?${new URLSearchParams({ created: name, neu: kind }).toString()}`);
  }

  const result = await createOrgUnit(
    {
      parentId: kind === "fund" || kind === "manager" ? null : parentRaw || null,
      kind,
      name,
      slug: String(formData.get("slug") ?? "").trim() || slugify(name),
      countryCode: String(formData.get("country_code") ?? "").trim() || undefined,
      sectorNace: String(formData.get("sector_nace") ?? "").trim() || undefined,
      // Bei Portfoliounternehmen steht die Quote je Fonds in fund_holdings.
      ownershipPct: isPortfolioCompany ? null : ownershipPct,
      pcTier: isPortfolioCompany && PC_TIERS.includes(tierRaw as PcTier) ? (tierRaw as PcTier) : null,
      managerId: kind === "fund" ? fundManagerId : null,
      parentManagerId: addHouseGp ? session.tenantId : null,
    },
    session.userId,
  );
  if (result.error) failTo(result.error.message);

  // Fonds-Kürzel (optional, nur für das eigene Team).
  if (kind === "fund" && String(formData.get("short_name") ?? "").trim()) {
    const tag = await setFundTag(result.data.id, String(formData.get("short_name")));
    if (tag.error) fail(unitPath(result.data.id), `“${name}” was created, but the short name was not saved: ${tag.error}`);
  }

  if (kind === "manager") {
    const fundIds = formData.getAll("fund_ids").map(String).filter(Boolean);
    const set = await setFundsManager(fundIds, result.data.id);
    if (set.error) fail(unitPath(result.data.id), `Created, but assigning the funds failed: ${set.error.message}`);
  }

  revalidatePath("/org");
  if (parentRaw) {
    revalidateAll();
    redirect(withParam(unitPath(parentRaw), "saved", "1"));
  }
  redirect(`/org?${new URLSearchParams({ created: result.data.name, neu: kind }).toString()}`);
}

/** Manager eines Fonds setzen oder entfernen — von der Fonds- oder Managerseite aus. */
export async function setFundManagerAction(formData: FormData) {
  const back = String(formData.get("back") ?? "");
  const path = backPath(formData, back);
  await requireAdmin(path);
  const fundId = String(formData.get("fund_id") ?? "");
  if (!fundId) fail(path, "Please select a fund.");
  const managerId = String(formData.get("manager_id") ?? "") || null;
  const res = await setFundsManager([fundId], managerId);
  if (res.error) fail(path, res.error.message);
  await logAudit({ action: "fund.manager", entityType: "org_unit", entityId: fundId, orgUnitId: fundId, diff: { manager_id: managerId } });
  revalidatePath("/org");
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

export async function setOrgUnitActiveAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) {
    fail("/org", "Only admins can deactivate units.");
  }

  const id = String(formData.get("id") ?? "");
  const active = String(formData.get("active") ?? "") === "true";
  if (!id) fail("/org", "No unit given.");

  const result = await setOrgUnitActive(id, active);
  if (result.error) fail(unitPath(id), result.error.message);

  revalidateAll();
}

/**
 * Mitglied auf einer Einheit anlegen (§2.19). Die Mitgliedschaft gilt für den
 * gesamten Teilbaum darunter — ein Analyst auf Fondsebene braucht eine Zeile,
 * nicht eine je Portfoliofirma.
 *
 * Rechtevergabe bleibt Admin-Sache und ist nicht an den Teilbaum delegierbar:
 * sonst könnte ein Analyst mit einer Einheit sich Mitstreiter beschaffen.
 */
export async function addMemberAction(formData: FormData) {
  demoGuard("/org");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  const orgUnitId = String(formData.get("org_unit_id") ?? "");
  const path = backPath(formData, orgUnitId);
  if (!hasMinRole(session.role, "admin")) fail(path, "Only admins can grant access.");

  const userId = String(formData.get("user_id") ?? "");
  const role = String(formData.get("role") ?? "");
  if (!userId) fail(path, "No person selected.");
  if (!APP_ROLES.includes(role as AppRole)) fail(path, "Unknown role.");

  const result = await addMember({
    orgUnitId,
    userId,
    role: role as AppRole,
    createdBy: session.userId,
  });
  if (result.error) fail(path, result.error.message);
  // Firmenkontakte nicht: dort weist der Firmen-Admin im Reiter „Assignments" zu.
  if (role === "contributor") {
    await assignOpenItemsOfUnit(orgUnitId, userId);
  }

  await logAudit({
    action: "member.add",
    entityType: "org_unit_member",
    entityId: userId,
    orgUnitId,
    diff: { role },
  });
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/** Firmenrolle (Admin/Editor) eines Firmenkontakts umstellen — z. B. wenn der Admin ausfällt. */
export async function setUnitRoleAction(formData: FormData) {
  demoGuard("/org");
  const orgUnitId = String(formData.get("org_unit_id") ?? "");
  const path = backPath(formData, orgUnitId);
  await requireAdmin(path);
  const memberId = String(formData.get("member_id") ?? "");
  const unitRole = String(formData.get("unit_role") ?? "");
  if (!isUnitRole(unitRole)) fail(path, "Unknown company role.");
  const db = await esgDb();
  const { data: changed, error } = await db
    .from("org_unit_members")
    .update({ unit_role: unitRole })
    .eq("id", memberId)
    .eq("org_unit_id", orgUnitId)
    .select("id");
  if (error) fail(path, error.message);
  // RLS: Kontakte, die ein anderer Investor oder die Firma selbst eingeladen hat, bleiben unberührt.
  if ((changed ?? []).length === 0) fail(path, "This contact was invited by someone else – only they or the company admin can change it.");
  await logAudit({ action: "member.unit_role", entityType: "org_unit_member", entityId: memberId, orgUnitId, diff: { unit_role: unitRole } });
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

export async function removeMemberAction(formData: FormData) {
  demoGuard("/org");
  const { session } = await getSession();
  if (!session) redirect("/auth/login");

  const orgUnitId = String(formData.get("org_unit_id") ?? "");
  const path = backPath(formData, orgUnitId);
  if (!hasMinRole(session.role, "admin")) fail(path, "Only admins can revoke access.");

  const memberId = String(formData.get("member_id") ?? "");
  if (!memberId) fail(path, "No assignment given.");

  const result = await removeMember(memberId);
  if (result.error) fail(path, result.error.message);

  await logAudit({ action: "member.remove", entityType: "org_unit_member", entityId: memberId, orgUnitId });
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/**
 * Einheit endgültig löschen. Anders als Deaktivieren: Werte, Positionen,
 * Beteiligungen und Berichte der Einheit sind danach weg, bei einem Fonds
 * zusätzlich seine Erhebungen und Zusatz-KPIs. Deshalb Bestätigung per Name.
 */
export async function deleteOrgUnitAction(formData: FormData) {
  demoGuard("/org");
  const id = String(formData.get("id") ?? "");
  // Aus der Liste (Popup) zurück in die Liste, sonst auf die Detailseite.
  const path = formData.get("back") === "list" ? "/org" : unitPath(id);
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) fail(path, "Only admins can delete units.");

  const unit = await getOrgUnit(id);
  if (unit.error) fail(path, unit.error.message);
  if (!unit.data) fail("/org", "Unit not found.");

  const typed = String(formData.get("confirm_name") ?? "").trim();
  if (typed !== unit.data.name) {
    fail(path, `To delete, type the exact name: “${unit.data.name}”.`);
  }

  const res = await deleteOrgUnit(id);
  if (res.error) fail(path, res.error.message);

  await logAudit({
    action: "org_unit.delete",
    entityType: "org_unit",
    entityId: id,
    diff: { name: unit.data.name, ...res.data },
  });

  revalidatePath("/org");
  revalidatePath("/portal");
  revalidatePath("/requests");
  redirect(`/org?deleted=${encodeURIComponent(unit.data.name)}`);
}

function parsePct(raw: string, path: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 100) fail(path, "Ownership must be between 0 and 100.");
  return n;
}

async function requireAdmin(path: string) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  if (!hasMinRole(session.role, "admin")) fail(path, "Only admins can edit.");
  return session;
}

/** Stammdaten bearbeiten: Name, Land, NACE, Größenklasse (Firma), Quote (Tochter). */
export async function updateOrgUnitAction(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const path = unitPath(id);
  const me = await requireAdmin(path);
  const unit = await getOrgUnit(id);
  if (unit.error || !unit.data) fail("/org", "Unit not found.");

  const tierRaw = String(formData.get("pc_tier") ?? "");
  // Portfoliofirma: Kennung ist beim Bearbeiten Pflicht (Schritt 3) — gilt für alle beteiligten VCs.
  const isRootCompany = unit.data.kind === "company" && !unit.data.parent_id;
  const idSystem = String(formData.get("id_system") ?? "");
  const idNumber = String(formData.get("id_number") ?? "").trim();
  if (isRootCompany && (!isIdSystem(idSystem) || !normalizeId(idNumber))) fail(path, ID_REQUIRED);
  const listProblem = masterListProblem(
    String(formData.get("country_code") ?? "").trim().toUpperCase() || null,
    String(formData.get("sector_nace") ?? "").trim() || null,
    unit.data,
  );
  if (listProblem) fail(path, listProblem);
  const res = await updateOrgUnit(id, {
    name: String(formData.get("name") ?? ""),
    countryCode: String(formData.get("country_code") ?? "").trim() || null,
    sectorNace: String(formData.get("sector_nace") ?? "").trim() || null,
    pcTier: unit.data.kind === "company"
      ? (PC_TIERS.includes(tierRaw as PcTier) ? (tierRaw as PcTier) : null)
      : undefined,
    ownershipPct: unit.data.parent_id ? parsePct(String(formData.get("ownership_pct") ?? ""), path) : undefined,
    managerId: unit.data.kind === "fund" ? String(formData.get("manager_id") ?? "") || null : undefined,
    ...(isRootCompany ? { idSystem, idNumber } : {}),
    // Erlaubte E-Mail-Domains des Mandanten setzt nur der Betreiber.
    ...(unit.data.kind === "manager" && isOperator(me) && formData.has("email_domains")
      ? {
          emailDomains: String(formData.get("email_domains") ?? "")
            .split(/[\s,;]+/)
            .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
            .filter(Boolean),
        }
      : {}),
  });
  if (res.error) fail(path, idError(res.error.message));
  // Kürzel nur schreiben, wenn es sich geändert hat – so bleibt Speichern auch in einer Datenbank
  // ohne die Spalte short_name möglich (vor dem Update).
  if (unit.data.kind === "fund" && formData.has("short_name")) {
    const next = String(formData.get("short_name") ?? "").trim();
    const current = (await listFundTags()).get(id) ?? "";
    if (next !== current) {
      const tag = await setFundTag(id, next);
      if (tag.error) fail(path, tag.error);
    }
  }

  await logAudit({ action: "org_unit.update", entityType: "org_unit", entityId: id, orgUnitId: id, diff: { name: res.data.name } });
  revalidatePath("/org");
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/**
 * „Firma existiert bereits → Beteiligung hinzufügen" (Schritt 3): eigene Fonds
 * an eine vorhandene Firma hängen. Danach ist sie für den eigenen Mandanten
 * sichtbar; Antworten kommen über die eigene Kampagne (link_existing_values).
 */
export async function addCompanyHoldingAction(formData: FormData) {
  await requireAdmin("/org");
  const companyId = String(formData.get("company_id") ?? "");
  const fundIds = String(formData.get("fund_ids") ?? "").split(",").filter(Boolean);
  const pct = parsePct(String(formData.get("ownership_pct") ?? ""), "/org");
  const db = await esgDb();
  const { data, error } = await db.rpc("add_company_holding", { p_company_id: companyId, p_fund_ids: fundIds, p_pct: pct });
  if (error) fail("/org", error.message);
  // via=name: Zuordnung über den Namen bestätigt, nicht über die Kennung — im Audit-Log sichtbar.
  const via = formData.get("via") === "name" ? { matched_by: "name" } : {};
  await logAudit({ action: "fund_holding.add_existing_company", entityType: "org_unit", entityId: companyId, orgUnitId: companyId, diff: { fund_ids: fundIds, added: data, ...via } });
  revalidatePath("/org");
  redirect(withParam(unitPath(companyId), "saved", "1"));
}

/** Beteiligung hinzufügen — von der Firmen- oder der Fondsseite aus. */
export async function addHoldingAction(formData: FormData) {
  const back = String(formData.get("back") ?? "");
  const path = backPath(formData, back);
  const session = await requireAdmin(path);
  const fundId = String(formData.get("fund_id") ?? "");
  const companyId = String(formData.get("company_id") ?? "");
  if (!fundId || !companyId) fail(path, "Please select a fund or company.");
  const res = await addHolding({
    fundId,
    companyId,
    ownershipPct: parsePct(String(formData.get("ownership_pct") ?? ""), path),
    createdBy: session.userId,
  });
  if (res.error) fail(path, res.error.message);
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/** Quote einer Beteiligung ändern. */
export async function updateHoldingAction(formData: FormData) {
  const back = String(formData.get("back") ?? "");
  const path = backPath(formData, back);
  await requireAdmin(path);
  const res = await updateHolding(String(formData.get("holding_id") ?? ""), {
    ownershipPct: parsePct(String(formData.get("ownership_pct") ?? ""), path),
  });
  if (res.error) fail(path, res.error.message);
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/** Beteiligung entfernen (Korrektur, kein Exit). */
export async function removeHoldingAction(formData: FormData) {
  const back = String(formData.get("back") ?? "");
  const path = backPath(formData, back);
  await requireAdmin(path);
  const res = await removeHolding(String(formData.get("holding_id") ?? ""));
  if (res.error) fail(path, res.error.message);
  revalidateAll();
  redirect(withParam(path, "saved", "1"));
}

/**
 * Zugang mit E-Mail und Passwort anlegen (bzw. Passwort neu setzen) und der
 * Einheit zuordnen — nur in der lokalen Demo.
 *
 * Im Betrieb kommen Konten und App-Rollen aus der zentralen IAM, nicht aus
 * dieser App; ein Formular, das Passwörter vergibt, gehört dort nicht hin.
 * Für die Demo ist es der kürzeste Weg, das Tool aus Sicht einer Firma zu sehen.
 */
export async function createLoginAction(formData: FormData) {
  demoGuard("/org");
  const orgUnitId = String(formData.get("org_unit_id") ?? "");
  const path = backPath(formData, orgUnitId);
  const session = await requireAdmin(path);
  if (!isLocalDemo()) fail(path, "Password logins can only be created in the local demo — in production via central user management.");

  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const fullName = String(formData.get("full_name") ?? "").trim() || null;
  const role = String(formData.get("role") ?? "") as AppRole;
  // Firmenrolle (Team-Reiter): das VC-Team lädt in der Regel den ersten Admin ein.
  const unitRole = String(formData.get("unit_role") ?? "admin");
  const department = departmentFrom(String(formData.get("department") ?? ""), String(formData.get("department_other") ?? ""));
  if (!isUnitRole(unitRole)) fail(path, "Unknown company role.");
  if (department && typeof department === "object") fail(path, department.error);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(path, "Please enter a valid email address.");
  if (password.length < 8) fail(path, "The password needs at least 8 characters.");
  if (!APP_ROLES.includes(role)) fail(path, "Unknown role.");

  const admin = createAdminClient();

  // Konto anlegen oder — gibt es die Adresse schon — Passwort/Name setzen.
  let userId: string | null = null;
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: fullName ? { full_name: fullName } : {},
  });
  if (created.data.user) {
    userId = created.data.user.id;
  } else {
    const list = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existing = list.data?.users.find((x) => x.email?.toLowerCase() === email);
    if (!existing) fail(path, created.error?.message ?? "Account could not be created.");
    userId = existing.id;
    const upd = await admin.auth.admin.updateUserById(userId, {
      password,
      ...(fullName ? { user_metadata: { ...existing.user_metadata, full_name: fullName } } : {}),
    });
    if (upd.error) fail(path, upd.error.message);
  }

  // App-Zugang (IAM). Eine höhere bestehende Rolle bleibt — die Mitgliedschaft
  // unten schränkt ein, sie erweitert nie.
  const iam = admin.schema("iam").from("user_app_access");
  const grant = await iam.select("id, role_key").eq("user_id", userId).eq("app_key", "esg").maybeSingle();
  let appRole: AppRole = role;
  if (!grant.data) {
    const ins = await iam.insert({ user_id: userId, app_key: "esg", role_key: role });
    if (ins.error) fail(path, `IAM: ${ins.error.message}`);
  } else if (!hasMinRole(grant.data.role_key as AppRole, role)) {
    const up = await iam.update({ role_key: role, status: "active" }).eq("id", grant.data.id);
    if (up.error) fail(path, `IAM: ${up.error.message}`);
  } else {
    appRole = grant.data.role_key as AppRole;
  }

  // Mandant interner Rollen: der Manager der Einheit (Manager selbst, Manager des
  // Fonds, sonst der eigene). Portfoliokontakte haben keinen (Mandanten-Umbau 2026-10-08).
  const unitRow = await getOrgUnit(orgUnitId);
  const u = unitRow.data;
  const parents = await listHouseParents();
  const tenantId =
    role === "external_contributor"
      ? null
      : (() => {
          // Weitere GPs eines Hauses: Mandant ist das Dach (2026-11-22).
          const m = u?.kind === "manager" ? u.id : u?.kind === "fund" ? u.manager_id : null;
          return m ? tenantOfManager(m, parents) : session.tenantId;
        })();
  if (role !== "external_contributor" && !tenantId) fail(path, "Internal roles need a manager (tenant).");
  if (tenantId) {
    const sc = await iam.update({ scope_id: tenantId }).eq("user_id", userId).eq("app_key", "esg");
    if (sc.error) fail(path, `IAM: ${sc.error.message}`);
  }

  // Spiegelzeile in int_esg.users (sonst erst beim ersten Login) und Mitgliedschaft.
  const esg = admin.schema("int_esg");
  const mirror = await esg
    .from("users")
    .upsert({ id: userId, email, full_name: fullName, app_role: appRole, is_active: true, tenant_id: tenantId }, { onConflict: "id" });
  if (mirror.error) fail(path, mirror.error.message);
  const member = await esg
    .from("org_unit_members")
    .upsert(
      { org_unit_id: orgUnitId, user_id: userId, role, unit_role: unitRole, department: department as string | null, created_by: session.userId },
      { onConflict: "org_unit_id,user_id" },
    );
  if (member.error) fail(path, member.error.message);
  // Firmenkontakte nicht: dort weist der Firmen-Admin im Reiter „Assignments" zu.
  if (role === "contributor") {
    const taken = await assignOpenItemsOfUnit(orgUnitId, userId);
    if (taken.error) fail(path, taken.error.message);
  }

  await logAudit({ action: "member.login", entityType: "org_unit_member", entityId: userId, orgUnitId, diff: { email, role, unit_role: unitRole, department } });
  revalidateAll();
  redirect(withParam(path, "login", email));
}
