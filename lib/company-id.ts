// Firmenkennung und Stammdaten (Mandanten-Umbau Schritt 3, 2026-10-08).
//
// Eine Firma ist ein Objekt für alle VCs: Kennung = System + Nummer wie in der
// Invest-Europe-Vorlage (0.1.2.1 / 0.1.2), plattformweit eindeutig (DB-Index auf
// int_esg.norm_company_id). Die Fragen 0.1.1–0.1.3 und 0.1.6 im ESG survey werden aus den
// Stammdaten vorbelegt; reicht die Firma dort Korrekturen ein, fließen sie in die
// Stammdaten zurück (int_esg.update_company_master, Historie in org_unit_history).

import { isNaceCode } from "./nace";

export type IdSystem = "LEI" | "EUID" | "DUNS" | "BVD" | "PERMID" | "OTHER";

/** Reihenfolge = Auswahl im Formular; label = Antwortoption der IE-Frage 0.1.2.1. */
export const ID_SYSTEMS: { code: IdSystem; short: string; label: string; example: string }[] = [
  { code: "EUID", short: "EUID", label: "EUID (European Unique Identifier)", example: "DEK1101R.HRB12345" },
  { code: "LEI", short: "LEI", label: "Legal Entity Identifier (LEI)", example: "5299000J2N45DDNE4Y28" },
  { code: "DUNS", short: "D-U-N-S", label: "D-U-N-S Number (Data Universal Numbering System)", example: "31-541-4232" },
  { code: "BVD", short: "Bureau van Dijk", label: "Bureau van Dijk", example: "DE2010000581" },
  { code: "PERMID", short: "PermID", label: "PermID (Permanent Identifier)", example: "4295906830" },
  // Neu in der 2026er-Vorlage (0.1.2.1, 2026-11-04): z. B. US-Firma ohne LEI/D-U-N-S mit ihrer EIN.
  // Spalte org_units.id_system erlaubt „OTHER“ erst mit db/2026-11-04-id-system-other.sql.
  { code: "OTHER", short: "Other", label: "Other", example: "85-3883284" },
];

/** Meldung, solange die Datenbank „Other“ noch nicht kennt (Check-Constraint org_units_id_system_check). */
export const ID_SYSTEM_OTHER_PENDING =
  "“Other” becomes available once the database update is applied – please ask the platform operator.";

export function isIdSystem(x: string): x is IdSystem {
  return ID_SYSTEMS.some((s) => s.code === x);
}

export function idSystemShort(code: string | null): string {
  return ID_SYSTEMS.find((s) => s.code === code)?.short ?? code ?? "";
}

/** Wie int_esg.norm_company_id: nur Buchstaben/Ziffern, groß. */
export function normalizeId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/** Länder der IE-Fragen 0.1.3/0.1.4 ↔ ISO-2 (org_units.country_code). */
export const IE_COUNTRY_ISO: Record<string, string> = {
  Argentina: "AR", Australia: "AU", Austria: "AT", Belgium: "BE", Brazil: "BR", "Brunei Darussalam": "BN",
  Bulgaria: "BG", Cambodia: "KH", Canada: "CA", Chile: "CL", China: "CN", Colombia: "CO", "Costa Rica": "CR",
  Croatia: "HR", Cyprus: "CY", "Czech Republic": "CZ", Denmark: "DK", Estonia: "EE", Finland: "FI", France: "FR",
  Germany: "DE", Greece: "GR", "Hong Kong": "HK", Hungary: "HU", Iceland: "IS", India: "IN", Indonesia: "ID",
  Ireland: "IE", Israel: "IL", Italy: "IT", Japan: "JP", Kazakhstan: "KZ", "Korea, Rep.": "KR", Latvia: "LV",
  Liechtenstein: "LI", Lithuania: "LT", Luxembourg: "LU", Malaysia: "MY", Malta: "MT", Mexico: "MX", Morocco: "MA",
  Netherlands: "NL", "New Zealand": "NZ", Norway: "NO", Peru: "PE", Philippines: "PH", Poland: "PL", Portugal: "PT",
  Romania: "RO", "Russian Federation": "RU", "Saudi Arabia": "SA", Singapore: "SG", "Slovak Republic": "SK",
  Slovenia: "SI", "South Africa": "ZA", Spain: "ES", Sweden: "SE", Switzerland: "CH", Taiwan: "TW", Thailand: "TH",
  Tunisia: "TN", Turkey: "TR", "United Kingdom": "GB", "United States": "US", Vietnam: "VN",
  // ZZ = ISO-„unbekannt/benutzerdefiniert" — damit „Rest of World" zwischen Stammdaten und Survey hin und zurück passt.
  "Rest of World": "ZZ",
};

export function isIeCountry(iso: string): boolean {
  return Object.values(IE_COUNTRY_ISO).includes(iso.toUpperCase());
}

export function ieCountryOf(iso: string | null): string | null {
  if (!iso) return null;
  return Object.entries(IE_COUNTRY_ISO).find(([, c]) => c === iso.toUpperCase())?.[0] ?? null;
}

/** IE-Fragen, die aus den Stammdaten kommen. */
export const MASTER_KEYS = {
  name: "ie2025_pc_0_1_1",
  number: "ie2025_pc_0_1_2",
  system: "ie2025_pc_0_1_2_1",
  country: "ie2025_pc_0_1_3",
  nace: "ie2025_pc_0_1_6",
} as const;

/** Vorbelegung der Fragen 0.1.1–0.1.3 (Rohwerte wie im Eingabefeld). */
export function masterPrefill(unit: {
  kind: string;
  name: string;
  country_code: string | null;
  id_system: string | null;
  id_number: string | null;
  sector_nace: string | null;
}): Record<string, string> {
  if (unit.kind !== "company") return {};
  const out: Record<string, string> = { [MASTER_KEYS.name]: unit.name };
  if (unit.id_number) out[MASTER_KEYS.number] = unit.id_number;
  const sys = ID_SYSTEMS.find((s) => s.code === unit.id_system);
  if (sys) out[MASTER_KEYS.system] = sys.label;
  const country = ieCountryOf(unit.country_code);
  if (country) out[MASTER_KEYS.country] = country;
  if (unit.sector_nace && isNaceCode(unit.sector_nace)) out[MASTER_KEYS.nace] = unit.sector_nace;
  return out;
}

/** Feldnamen der Historie (org_unit_history.field). */
export const MASTER_FIELD_LABELS: Record<string, string> = {
  name: "Name",
  country_code: "Country",
  id_system: "ID system",
  id_number: "Identifier",
  sector_nace: "NACE",
  pc_tier: "Size class",
};
