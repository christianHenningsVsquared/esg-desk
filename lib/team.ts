// Team einer Portfoliofirma (Team-Reiter, 2026-10-08): Rollen in der
// Firma und Abteilungen. Rein, ohne Datenbankzugriff — Server und Formular
// nutzen dieselben Listen.

export const UNIT_ROLES = ["admin", "editor"] as const;
export type UnitRole = (typeof UNIT_ROLES)[number];

export function isUnitRole(v: unknown): v is UnitRole {
  return typeof v === "string" && (UNIT_ROLES as readonly string[]).includes(v);
}

/**
 * Abteilungen zur Auswahl. Passen zu den Fragebogen-Blöcken, damit die
 * Zuweisung später je Abschnitt schnell geht (Social → HR, Environmental →
 * Operations/ESG, Governance → Legal, Cyber → IT). „Other" mit eigenem Namen.
 */
export const DEPARTMENTS = [
  "Management",
  "Finance",
  "HR / People",
  "Operations",
  "Sustainability / ESG",
  "Legal / Compliance",
  "IT / Security",
] as const;

export const OTHER_DEPARTMENT = "Other";

/** Formularwerte → gespeicherte Abteilung (Listeneintrag oder freier Name), null = keine. */
export function departmentFrom(choice: string, other: string): string | null | { error: string } {
  const c = choice.trim();
  if (!c) return null;
  if ((DEPARTMENTS as readonly string[]).includes(c)) return c;
  if (c === OTHER_DEPARTMENT) {
    const name = other.trim().replace(/\s+/g, " ");
    if (!name) return { error: "Please enter the department name." };
    if (name.length > 80) return { error: "The department name is too long (max. 80 characters)." };
    return name;
  }
  return { error: "Unknown department." };
}

/** „Jane Doe" → „NG", ohne Namen aus der E-Mail („demouser@…" → „DE"). */
export function initialsOf(name: string | null | undefined, email: string): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] ?? email.split("@")[0] ?? "?").slice(0, 2).toUpperCase();
}
