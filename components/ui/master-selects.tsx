import { Select } from "./field";
import { IE_COUNTRY_ISO } from "@lib/company-id";
import { choiceLabel } from "@lib/choice-labels";
import { NACE_CODES, NACE_SECTIONS } from "@lib/nace";

/**
 * Stammdaten-Auswahlen mit genau den Listen der Invest-Europe-Fragen (0.1.3
 * Land, 0.1.6 NACE Rev. 2.1) — sonst passt die Vorbelegung im ESG survey nicht.
 * Ein alter Wert außerhalb der Liste bleibt als eigene Option sichtbar, damit
 * Speichern ihn nicht stillschweigend löscht.
 */
/** Länder, die oben in der Auswahl stehen. */
const TOP_COUNTRIES = ["DE"];

export function CountrySelect({
  id, name = "country_code", defaultValue, required,
}: { id: string; name?: string; defaultValue?: string | null; required?: boolean }) {
  const entries = Object.entries(IE_COUNTRY_ISO);
  const current = defaultValue ?? "";
  const known = !current || entries.some(([, iso]) => iso === current);
  // Deutschland ganz oben, weil es am häufigsten gebraucht wird; danach alle alphabetisch.
  const top = entries.filter(([, iso]) => TOP_COUNTRIES.includes(iso));
  return (
    <Select id={id} name={name} defaultValue={current} required={required}>
      <option value="">— select —</option>
      {!known && <option value={current}>{current} (not in the Invest Europe list)</option>}
      {top.map(([label, iso]) => (
        <option key={`top-${iso}`} value={iso}>{label}</option>
      ))}
      <option disabled>──────────</option>
      {entries.filter(([, iso]) => !TOP_COUNTRIES.includes(iso)).map(([label, iso]) => (
        <option key={iso} value={iso}>{label}</option>
      ))}
    </Select>
  );
}

export function NaceSelect({
  id, name = "sector_nace", defaultValue, required,
}: { id: string; name?: string; defaultValue?: string | null; required?: boolean }) {
  const current = defaultValue ?? "";
  const known = !current || NACE_CODES.includes(current);
  return (
    <Select id={id} name={name} defaultValue={current} required={required}>
      <option value="">— select —</option>
      {!known && <option value={current}>{current} (old format — please pick the NACE Rev. 2.1 class)</option>}
      {Object.entries(NACE_SECTIONS).map(([letter, title]) => (
        <optgroup key={letter} label={`${letter} — ${title}`}>
          {NACE_CODES.filter((c) => c.startsWith(`${letter}.`)).map((c) => (
            // Mit Bezeichnung wie im Fragebogen (0.1.6), gespeichert wird nur der Code.
            <option key={c} value={c}>{choiceLabel(c)}</option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}
