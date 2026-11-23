// Rücksprung aus Portfolio & Scope in „New campaign" (?return=/new?…): die
// Auswahl im Wizard steht in dessen Adresse und bleibt so über Save/Push
// erhalten. Nur eigene /new-Adressen — kein offener Redirect.
export function safeReturn(raw: unknown): string | null {
  const r = typeof raw === "string" ? raw : "";
  return r === "/new" || r.startsWith("/new?") ? r : null;
}
