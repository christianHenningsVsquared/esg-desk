"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession, hasMinRole } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { listHoldings, pushStakes, pushValuations, updateHolding } from "@lib/db/holdings";
import { pushDatesFor } from "@lib/push-dates";
import { getPeriod } from "@lib/db/periods";
import { setCompanyTier } from "@lib/db/org-units";
import { PC_TIERS, type PcTier } from "@lib/db/types";
import { safeReturn } from "@lib/return-to";

/** Eingabe in EUR Mio. (zwei Nachkommastellen) → EUR; leer = null, ungültig = NaN. */
function eurMillions(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (t === "") return null;
  const m = Number(t);
  if (!Number.isFinite(m) || m < 0) return Number.NaN;
  return Math.round(m * 100) * 10_000;
}

function back(formData: FormData, fundId: string, params: Record<string, string>): never {
  const ret = safeReturn(formData.get("return"));
  redirect(`/portfolio?${new URLSearchParams({ fund: fundId, ...params, ...(ret ? { return: ret } : {}) }).toString()}`);
}

/**
 * Speichern der aktuellen Quoten eines Fonds (fund_holdings.ownership_pct =
 * zuletzt eingegebener Wert) und — mit intent=push — Einfrieren auf einen
 * Jahresstichtag (holding_stakes), den Aggregationen dieser Periode nutzen.
 */
export async function saveStakesAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const fundId = String(formData.get("fund_id") ?? "");
  if (!hasMinRole(session.role, "admin")) back(formData, fundId, { error: "Only admins can edit shareholdings." });
  const canSetScope = hasMinRole(session.role, "admin");
  const intent = String(formData.get("intent") ?? "save");

  const holdings = await listHoldings(fundId);
  if (holdings.error) back(formData, fundId, { error: holdings.error.message });

  const next: { holdingId: string; ownershipPct: number | null }[] = [];
  const values: { holdingId: string; fairValueEur: number | null; companyValueEur: number | null }[] = [];
  let changed = 0;
  for (const h of holdings.data) {
    const raw = String(formData.get(`pct_${h.id}`) ?? "").trim().replace(",", ".");
    // Zwei Nachkommastellen.
    const pct = raw === "" ? null : Math.round(Number(raw) * 100) / 100;
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) {
      back(formData, fundId, { error: `${h.company?.name ?? "Company"}: ownership must be between 0 and 100.` });
    }
    // Scope (Größenklasse) ist eine Eigenschaft der Firma, nicht der Beteiligung.
    const tierRaw = formData.get(`tier_${h.company_id}`);
    if (canSetScope && tierRaw !== null) {
      const tier = PC_TIERS.includes(String(tierRaw) as PcTier) ? (String(tierRaw) as PcTier) : null;
      if (tier !== (h.company?.pc_tier ?? null)) {
        const res = await setCompanyTier(h.company_id, tier);
        if (res.error) back(formData, fundId, { error: res.error.message });
        changed++;
      }
    }
    // Fair Value und Unternehmenswert (EVIC) in EUR Mio. — getrennt vom Shareholding,
    // weil Liquidationspräferenzen das Verhältnis verschieben.
    const fv = eurMillions(String(formData.get(`fv_${h.id}`) ?? ""));
    const cv = eurMillions(String(formData.get(`cv_${h.id}`) ?? ""));
    if (Number.isNaN(fv) || Number.isNaN(cv)) {
      back(formData, fundId, { error: `${h.company?.name ?? "Company"}: values must be positive numbers in EUR m.` });
    }
    if (fv !== null && cv !== null && fv > cv) {
      back(formData, fundId, { error: `${h.company?.name ?? "Company"}: the fair value of the fund's stake cannot exceed the company value.` });
    }
    next.push({ holdingId: h.id, ownershipPct: pct });
    values.push({ holdingId: h.id, fairValueEur: fv, companyValueEur: cv });
    const num = (v: number | string | null) => (v === null ? null : Number(v));
    if (num(h.ownership_pct) !== pct || num(h.fair_value_eur) !== fv || num(h.company_value_eur) !== cv) {
      const res = await updateHolding(h.id, { ownershipPct: pct, fairValueEur: fv, companyValueEur: cv });
      if (res.error) back(formData, fundId, { error: res.error.message });
      changed++;
    }
  }
  if (changed > 0) {
    revalidatePath("/org");
    await logAudit({ action: "fund_holding.update_stakes", entityType: "org_unit", entityId: fundId, orgUnitId: fundId, diff: { changed } });
  }

  if (intent === "push") {
    // "<periodId>|<YYYY-MM-DD>": Jahresende = Shareholding + Werte, Quartalsende = nur Werte.
    const [periodId, date] = String(formData.get("push_date") ?? "").split("|");
    const period = await getPeriod(periodId ?? "");
    if (period.error || !period.data) back(formData, fundId, { error: "Please select a reporting date." });
    if (period.data.is_locked) back(formData, fundId, { error: `${period.data.label} is locked — unlock it under Reporting periods to push.` });
    const target = pushDatesFor(period.data).find((d) => d.date === date);
    if (!target) back(formData, fundId, { error: "This date is not a quarter end of the reporting period." });
    if (target.yearEnd) {
      const res = await pushStakes(period.data.id, next, session.userId);
      if (res.error) back(formData, fundId, { error: res.error.message });
    }
    const resV = await pushValuations(target.date, values, session.userId);
    if (resV.error) back(formData, fundId, { error: resV.error.message });
    await logAudit({
      action: "fund_holding.push_stakes",
      entityType: "org_unit",
      entityId: fundId,
      orgUnitId: fundId,
      diff: { period: period.data.label, as_of: target.date, year_end: target.yearEnd, stakes: target.yearEnd ? next : undefined, values },
    });
    revalidatePath("/portfolio");
    back(formData, fundId, { pushed: target.date, scope: target.yearEnd ? "all" : "values" });
  }

  revalidatePath("/portfolio");
  back(formData, fundId, { saved: String(changed) });
}


/**
 * Größenklasse aus den gemeldeten FTE übernehmen (TODO 11) — Knopf in der
 * Review queue. Nur Admins, wie das Feld in Portfolio & Scope.
 */
export async function applyFteTierAction(formData: FormData) {
  const { session } = await getSession();
  if (!session) redirect("/auth/login");
  const backTo = String(formData.get("back") ?? "/portfolio");
  const safeBack = backTo.startsWith("/") && !backTo.startsWith("//") ? backTo : "/portfolio";
  const sep = safeBack.includes("?") ? "&" : "?";
  if (!hasMinRole(session.role, "admin")) redirect(`${safeBack}${sep}error=${encodeURIComponent("Only admins can change the size class.")}`);
  const companyId = String(formData.get("company_id") ?? "");
  const tierRaw = String(formData.get("tier") ?? "");
  if (!PC_TIERS.includes(tierRaw as PcTier)) redirect(`${safeBack}${sep}error=${encodeURIComponent("Unknown size class.")}`);
  const res = await setCompanyTier(companyId, tierRaw as PcTier);
  if (res.error) redirect(`${safeBack}${sep}error=${encodeURIComponent(res.error.message)}`);
  await logAudit({ action: "org_unit.set_tier_from_fte", entityType: "org_unit", entityId: companyId, orgUnitId: companyId, diff: { pc_tier: tierRaw } });
  revalidatePath("/portfolio");
  revalidatePath("/tasks");
  redirect(safeBack);
}
