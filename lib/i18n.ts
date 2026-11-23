// Sprache je Rolle. Entscheidung 2026-10-07: Portfoliounternehmen sehen
// die App komplett auf Englisch — die Fragen sind ohnehin englisch, und viele
// Startups sprechen kein Deutsch. Intern bleibt es vorerst bei Deutsch.
//
// Bewusst kein i18n-Framework: zwei Sprachen, eine Handvoll Seiten. Jede
// betroffene Seite hält ihre Texte in einem TEXT-Objekt mit `de` und `en`
// und wählt per `localeFor(role)`.

import type { AppRole } from "./db/types";

export type Locale = "de" | "en";

export function localeFor(role: AppRole | null): Locale {
  return role === "external_contributor" ? "en" : "de";
}
