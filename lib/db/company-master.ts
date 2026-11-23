import { esgDb } from "./client";
import { IE_COUNTRY_ISO, ID_SYSTEM_OTHER_PENDING, ID_SYSTEMS, MASTER_KEYS } from "@lib/company-id";
import { isNaceCode } from "@lib/nace";

type Row = { value_text: string | null; value_json: unknown; metrics: { key: string } };

/**
 * Korrekturen der Firma aus dem ESG survey (0.1.1 Name, 0.1.2 Kennung,
 * 0.1.2.1 System, 0.1.3 Land, 0.1.6 NACE) beim Einreichen in die Stammdaten übernehmen —
 * ein Objekt für alle VCs, Historie per Trigger (Quelle „survey"). Gibt einen
 * Fehlertext zurück, wenn es nicht ging (z. B. Kennung schon vergeben), sonst null.
 */
export async function syncCompanyMaster(orgUnitId: string, periodId: string, en: boolean): Promise<string | null> {
  const db = await esgDb();
  const { data: unit } = await db.from("org_units").select("kind, parent_id").eq("id", orgUnitId).maybeSingle();
  const u = unit as { kind: string; parent_id: string | null } | null;
  if (!u || u.kind !== "company" || u.parent_id) return null;

  const { data } = await db
    .from("metric_values")
    .select("value_text, value_json, metrics!inner(key)")
    .eq("org_unit_id", orgUnitId)
    .eq("period_id", periodId)
    .in("metrics.key", Object.values(MASTER_KEYS));
  const byKey = new Map(((data ?? []) as unknown as Row[]).map((r) => [r.metrics.key, r]));
  // Text steht in value_text, eine Auswahl in value_json (String); „N/A" ist ein Objekt → nichts übernehmen.
  const text = (key: string): string | null => {
    const v = byKey.get(key);
    if (!v) return null;
    if (typeof v.value_json === "string") return v.value_json;
    if (v.value_json && typeof v.value_json === "object") return null;
    return v.value_text?.trim() || null;
  };
  const name = text(MASTER_KEYS.name);
  const number = text(MASTER_KEYS.number);
  const system = ID_SYSTEMS.find((s) => s.label === text(MASTER_KEYS.system))?.code ?? null;
  const countryLabel = text(MASTER_KEYS.country);
  const country = countryLabel ? (IE_COUNTRY_ISO[countryLabel] ?? null) : null;
  const naceRaw = text(MASTER_KEYS.nace);
  const nace = naceRaw && isNaceCode(naceRaw) ? naceRaw : null;
  if (!name && !number && !system && !country && !nace) return null;

  const { error } = await db.rpc("update_company_master", {
    p_org_unit_id: orgUnitId,
    p_name: name,
    p_country: country,
    p_id_system: system,
    p_id_number: number,
    p_nace: nace,
  });
  if (!error) return null;
  if (error.message.includes("org_units_company_identifier")) {
    return en
      ? "the identifier in 0.1.2 already belongs to another company on the platform — please check it"
      : "die Kennung aus 0.1.2 gehört schon zu einer anderen Firma auf der Plattform — bitte prüfen";
  }
  if (error.message.includes("org_units_id_system_check")) return ID_SYSTEM_OTHER_PENDING;
  return error.message;
}
