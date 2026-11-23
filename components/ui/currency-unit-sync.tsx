"use client";

import { useEffect } from "react";

import { CURRENCY_TOKEN } from "@lib/currency";

/**
 * Hält die Einheiten der Beträge („m (currency)") live auf der Währung, die im
 * Fragebogen bei 0.1.12 gewählt ist — ohne erst speichern zu müssen.
 *
 * Der Server rendert schon die gespeicherte Währung; dieser Baustein ersetzt
 * nur nach einer Änderung im Dropdown. Betroffene Elemente tragen ihre
 * Vorlage in `data-unit-template` (Text) bzw. `data-unit-template-placeholder`.
 */
export function CurrencyUnitSync({ unsetLabel }: { unsetLabel: string }) {
  useEffect(() => {
    const apply = (currency: string) => {
      const fill = (tpl: string) => tpl.replace(CURRENCY_TOKEN, currency || unsetLabel);
      document.querySelectorAll<HTMLElement>("[data-unit-template]").forEach((el) => {
        el.textContent = fill(el.dataset.unitTemplate ?? "");
      });
      document.querySelectorAll<HTMLInputElement>("[data-unit-template-placeholder]").forEach((el) => {
        el.placeholder = fill(el.dataset.unitTemplatePlaceholder ?? "");
      });
    };
    const onChange = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLSelectElement && t.dataset.currencySource !== undefined) apply(t.value);
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, [unsetLabel]);
  return null;
}
