"use client";

import { useState } from "react";

import { Button } from "@components/ui/button";
import { Input, Select } from "@components/ui/field";
import { DEPARTMENTS, OTHER_DEPARTMENT } from "@lib/team";

/**
 * Abteilung wählen: feste Liste, bei „Other" ein Feld für den eigenen Namen.
 * Schickt `department` (Auswahl) und `department_other` (freier Name).
 * autoSubmit (Team-Zeile, 2026-10-15): eine feste Abteilung speichert sofort beim
 * Auswählen; bei „Other" erscheint das Namensfeld mit einem eigenen „Save".
 */
export function DepartmentPicker({
  id,
  defaultValue,
  compact,
  labels,
  autoSubmit = false,
  saveLabel = "Save",
  rowControl,
}: {
  id: string;
  /** Gespeicherte Abteilung — nicht in der Liste → „Other" mit diesem Namen. */
  defaultValue?: string | null;
  compact?: boolean;
  labels: { none: string; other: string; otherPlaceholder: string };
  autoSubmit?: boolean;
  saveLabel?: string;
  /** Zeilenmodus (Team-Zeile): gleiche Höhe für Auswahl, Namensfeld und Save, feste Breiten. */
  rowControl?: string;
}) {
  const listed = !defaultValue || (DEPARTMENTS as readonly string[]).includes(defaultValue);
  const [choice, setChoice] = useState(defaultValue ? (listed ? defaultValue : OTHER_DEPARTMENT) : "");
  return (
    <div className={rowControl ? "flex items-center gap-2" : "flex flex-wrap gap-2"}>
      <Select id={id} name="department" value={choice} onChange={(e) => {
          const next = e.target.value;
          setChoice(next);
          if (autoSubmit && next !== OTHER_DEPARTMENT) e.currentTarget.form?.requestSubmit();
        }} compact={compact} className={rowControl ? `${rowControl} w-44` : compact ? "" : "min-w-0 flex-1"}>
        <option value="">{labels.none}</option>
        {DEPARTMENTS.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
        <option value={OTHER_DEPARTMENT}>{labels.other}</option>
      </Select>
      {choice === OTHER_DEPARTMENT && (
        <Input
          name="department_other"
          required
          maxLength={80}
          defaultValue={listed ? "" : (defaultValue ?? "")}
          placeholder={labels.otherPlaceholder}
          compact={compact}
          className={rowControl ? `${rowControl} w-40` : compact ? "w-40" : "min-w-0 flex-1"}
          aria-label={labels.otherPlaceholder}
        />
      )}
      {autoSubmit && choice === OTHER_DEPARTMENT && (
        <Button type="submit" variant="secondary" className={rowControl ? "!h-8 w-16 justify-center" : "h-8"}>
          {saveLabel}
        </Button>
      )}
    </div>
  );
}
