import Link from "next/link";

import { correctValueAction, reviewValuesAction } from "../requests/actions";
import { Button } from "@components/ui/button";
import { Input, Select } from "@components/ui/field";
import type { MetricRow, MetricValueRow } from "@lib/db/types";

/**
 * Freigeben bzw. zurückgeben (mit Pflichtgrund — die Firma sieht ihn an der
 * Frage). Für Übersicht und Prüfseite der Review queue.
 */
export function ReviewButton({
  valueIds,
  decision,
  label,
  back,
  variant,
}: {
  valueIds: string;
  decision: "approved" | "rejected";
  label: string;
  back: string;
  variant?: "primary" | "secondary";
}) {
  return (
    <form action={reviewValuesAction} className="flex items-center gap-1.5">
      <input type="hidden" name="value_ids" value={valueIds} />
      <input type="hidden" name="decision" value={decision} />
      <input type="hidden" name="back" value={back} />
      {decision === "rejected" && (
        <Input name="comment" compact required placeholder="Reason (required)" aria-label="Reason for returning" className="h-9 w-72" />
      )}
      <Button
        type="submit"
        variant={decision === "approved" ? (variant ?? "secondary") : "danger"}
        // Gleiche Höhe wie das Begründungsfeld (h-9 = Standard der Knöpfe), gleiche Breite für beide.
        className={variant === "primary" ? "" : "w-24"}
      >
        {label}
      </Button>
    </form>
  );
}

/**
 * Freigeben mit Korrektur: richtiger Wert + Begründung (Pflicht).
 * Gilt nur für den eigenen Mandanten; die Firma sieht die Korrektur an der Frage.
 * Eingabe je Typ wie im Fragebogen (Zahl, Ja/Nein, Auswahl, Datum, Text).
 */
export function CorrectForm({
  valueId, metric, value, unit, back, cancelHref,
}: {
  valueId: string;
  metric: Pick<MetricRow, "value_type" | "choices">;
  value: MetricValueRow;
  /** Einheit zur Anzeige (Währung schon ersetzt), null ohne. */
  unit: string | null;
  back: string;
  cancelHref: string;
}) {
  const choices = Array.isArray(metric.choices) ? (metric.choices as string[]) : [];
  const currentText =
    value.value_number !== null ? String(value.value_number)
    : value.value_text ?? (typeof value.value_json === "string" ? value.value_json : "") ?? "";
  return (
    <form action={correctValueAction} className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 p-2">
      <input type="hidden" name="value_id" value={valueId} />
      <input type="hidden" name="back" value={back} />
      {metric.value_type === "boolean" ? (
        <Select name="value" compact required defaultValue={value.value_bool === null ? "" : value.value_bool ? "yes" : "no"} aria-label="Corrected value" className="h-9 w-40">
          <option value="" disabled>— choose —</option>
          <option value="yes">yes</option>
          <option value="no">no</option>
        </Select>
      ) : metric.value_type === "choice" && choices.length > 0 ? (
        <Select name="value" compact required defaultValue={typeof value.value_json === "string" ? value.value_json : ""} aria-label="Corrected value" className="h-9 w-72">
          <option value="" disabled>— choose —</option>
          {choices.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
      ) : metric.value_type === "date" ? (
        <Input name="value" type="date" compact required defaultValue={value.value_date ?? ""} aria-label="Corrected value" className="h-9 w-44" />
      ) : (
        <Input
          name="value"
          compact
          required
          defaultValue={currentText}
          inputMode={metric.value_type === "number" ? "decimal" : undefined}
          placeholder={metric.value_type === "number" ? `Corrected value${unit ? ` (${unit})` : ""}` : "Corrected answer"}
          aria-label="Corrected value"
          className="h-9 w-56"
        />
      )}
      {unit && metric.value_type === "number" && <span className="text-xs text-neutral-500">{unit}</span>}
      <Input name="comment" compact required placeholder="Reason (required)" aria-label="Reason for the correction" className="h-9 w-72" />
      <Button type="submit" variant="primary">Approve corrected</Button>
      <Link href={cancelHref} className="px-1 text-xs text-neutral-500 hover:underline">Cancel</Link>
    </form>
  );
}
