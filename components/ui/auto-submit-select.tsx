"use client";

import type { ComponentProps } from "react";

import { Select } from "@components/ui/field";

/**
 * Auswahl, die ihr Formular beim Ändern sofort abschickt — für Umschalter wie
 * „Respond as" / „Ansicht als", die sonst einen zusätzlichen „Switch"-Knopf
 * bräuchten.
 */
export function AutoSubmitSelect(props: ComponentProps<typeof Select>) {
  return <Select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
