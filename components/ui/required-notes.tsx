"use client";

import { useEffect } from "react";

import { parseNumber } from "@lib/number";

/**
 * Anmerkung wird Pflicht, sobald eine Zahl > 0 ist bzw. Ja/Nein auf „Yes" steht
 * (lib/conditional.ts, NOTE_REQUIRED_IF_POSITIVE). Die Felder tragen `data-note-if-positive`;
 * das Anmerkungsfeld derselben Frage (`[name=n_<item>]`) wird required und
 * bekommt einen Hinweis als Platzhalter. Der Server prüft dasselbe.
 */
export function RequiredNotes({ requiredLabel }: { requiredLabel: string }) {
  useEffect(() => {
    const apply = (input: HTMLInputElement | HTMLSelectElement) => {
      const id = input.name.slice(2);
      const note = input.closest("li")?.querySelector<HTMLTextAreaElement>(`[name="n_${id}"]`);
      if (!note) return;
      if (note.dataset.origPlaceholder === undefined) note.dataset.origPlaceholder = note.placeholder;
      const n = input instanceof HTMLSelectElement ? null : parseNumber(input.value);
      const needed = input instanceof HTMLSelectElement ? input.value === "ja" : n !== null && n > 0;
      note.required = needed;
      note.placeholder = needed ? requiredLabel : note.dataset.origPlaceholder;
    };
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-note-if-positive]").forEach(apply);
    const onInput = (e: Event) => {
      const t = e.target;
      if ((t instanceof HTMLInputElement || t instanceof HTMLSelectElement) && t.dataset.noteIfPositive !== undefined) apply(t);
    };
    document.addEventListener("input", onInput);
    document.addEventListener("change", onInput);
    return () => {
      document.removeEventListener("input", onInput);
      document.removeEventListener("change", onInput);
    };
  }, [requiredLabel]);
  return null;
}
