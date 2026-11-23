"use client";

import { useEffect } from "react";

import type { Locale } from "@lib/i18n";
import { formatNumber, parseNumber } from "@lib/number";

/**
 * Zahlenfelder (`data-number-locale`) nach dem Verlassen in die Schreibweise der
 * Oberfläche bringen: „1.234,5" eingefügt → „1,234.5" angezeigt. So sieht die
 * Firma sofort, wie die App die Zahl verstanden hat. Nicht lesbare Eingaben
 * werden rot markiert; der Server lehnt sie beim Speichern ohnehin ab.
 */
export function NumberNormalizer() {
  useEffect(() => {
    const onBlur = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || !el.dataset.numberLocale) return;
      const raw = el.value.trim();
      if (!raw) {
        el.removeAttribute("aria-invalid");
        return;
      }
      const locale = el.dataset.numberLocale as Locale;
      const n = parseNumber(raw, locale);
      if (n === null) {
        el.setAttribute("aria-invalid", "true");
        return;
      }
      el.removeAttribute("aria-invalid");
      const formatted = formatNumber(n, locale);
      if (formatted !== el.value) {
        el.value = formatted;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    document.addEventListener("focusout", onBlur);
    return () => document.removeEventListener("focusout", onBlur);
  }, []);
  return null;
}
