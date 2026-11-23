"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "./button";

/**
 * Absende-Knopf mit Ladezustand: gesperrt und mit eigenem Text, solange das
 * Formular läuft. Verhindert Doppelklicks, die sonst z. B. mehrere
 * Berichtsfassungen anlegten (TODO 4), und zeigt, dass etwas passiert.
 */
export function SubmitButton({
  pendingLabel,
  children,
  disabled,
  ...props
}: ComponentProps<typeof Button> & { pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={disabled || pending} aria-busy={pending} {...props}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
