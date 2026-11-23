// Zahleneingabe in beiden Schreibweisen. Portfoliounternehmen sehen die App auf
// Englisch (1,234.5), kopieren aber oft aus deutschen Excel-Dateien (1.234,5).
// Beides wird erkannt; nach dem Verlassen des Feldes zeigt die KPI-Eingabe die
// Zahl in der Schreibweise der Oberfläche an, damit sichtbar ist, was verstanden
// wurde (components/ui/number-normalizer.tsx).
//
// Regeln:
//   - Leerzeichen, Apostrophe (Schweiz: 1'234.5) und Währungs-/Prozentzeichen fallen weg.
//   - Kommen Punkt UND Komma vor, ist das zuletzt stehende das Dezimalzeichen.
//   - Nur ein Zeichen, mehrfach (1.234.567 / 1,234,567): Tausendertrennzeichen.
//   - Nur ein Zeichen, einmal, gefolgt von genau drei Ziffern (1,234 / 1.234):
//     mehrdeutig — entscheidet die Sprache der Oberfläche: Englisch liest
//     „1,234" als 1234 und „1.234" als 1.234, Deutsch umgekehrt.
//   - Sonst ist das eine Zeichen das Dezimalzeichen (2,5 / 2.5).

import type { Locale } from "./i18n";

export function parseNumber(raw: string, locale: Locale = "en"): number | null {
  let s = raw.trim().replace(/[\s'’€$£%]|EUR|CHF|USD|GBP/gi, "");
  if (!s) return null;
  const negative = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"));
  s = s.replace(/^[-(]|\)$/g, "");
  if (!/^[\d.,]+$/.test(s)) return null;

  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;
  let normalized: string;

  if (dots > 0 && commas > 0) {
    const decimal = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    if ((s.split(decimal).length - 1) > 1) return null;
    normalized = s.split(thousands).join("").replace(decimal, ".");
  } else if (dots + commas === 0) {
    normalized = s;
  } else {
    const sep = dots > 0 ? "." : ",";
    const count = dots + commas;
    const groupsOfThree = new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s);
    if (count > 1) {
      if (!groupsOfThree) return null;
      normalized = s.split(sep).join("");
    } else if (groupsOfThree) {
      // „1,234" bzw. „1.234": Sprache entscheidet.
      const thousandsSep = locale === "en" ? "," : ".";
      normalized = sep === thousandsSep ? s.replace(sep, "") : s.replace(sep, ".");
    } else {
      normalized = s.replace(sep, ".");
    }
  }

  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** Zahl so, wie die Oberfläche sie schreibt (für Eingabefelder und Anzeige). */
export function formatNumber(n: number, locale: Locale = "en"): string {
  return n.toLocaleString(locale === "en" ? "en-GB" : "de-DE", { maximumFractionDigits: 6 });
}
