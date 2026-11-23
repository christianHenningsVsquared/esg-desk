"use client";

import { Button } from "@components/ui/button";

/** Druckdialog des Browsers — dort „Als PDF speichern“ (PAI statement, 2026-10-09). */
export function PrintButton({ label = "Print / save as PDF" }: { label?: string }) {
  return (
    <Button type="button" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
