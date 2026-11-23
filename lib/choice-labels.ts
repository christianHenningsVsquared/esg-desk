// Anzeigetext für Auswahlwerte. Gespeichert und exportiert wird immer der
// Wert aus der Vorlage (z. B. „K.62.10"), angezeigt wird, was ein Mensch
// lesen kann („K.62.10 – Computer programming activities").

import { NACE_R21_LABELS } from "./templates/nace-r21-labels";

export function choiceLabel(value: string): string {
  const nace = NACE_R21_LABELS[value];
  return nace ? `${value} – ${nace}` : value;
}
