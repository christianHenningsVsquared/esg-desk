"use client";

import { useState } from "react";

type Props = {
  definition: string | null;
  guidance: string | null;
  links: string[];
  /** Nur bei berechneten Fragen: Rechenweg, eine Zeile je Eingang („− 3.1.1 Female FTE"). */
  calculation?: string[] | null;
  labels: { definition: string; guidance: string; links: string; calculation?: string };
};

/**
 * Ausfüllhilfe unter einer Frage: zwei kleine Schalter nebeneinander
 * („Definition", „How to answer"), der Inhalt klappt darunter auf. Beide zu,
 * solange niemand klickt — bei 180 Fragen zählt jede Zeile.
 */
export function HelpToggles({ definition, guidance, links, calculation, labels }: Props) {
  type Key = "definition" | "guidance" | "calculation";
  const [open, setOpen] = useState<Key | null>(null);
  const hasGuidance = Boolean(guidance) || links.length > 0;
  const hasCalc = Boolean(calculation && calculation.length > 0);
  if (!definition && !hasGuidance && !hasCalc) return null;

  const toggle = (key: Key, label: string) => (
    <button
      type="button"
      onClick={() => setOpen(open === key ? null : key)}
      aria-expanded={open === key}
      className={`inline-flex items-center gap-1 text-xs ${
        open === key ? "text-neutral-900" : "text-neutral-400 hover:text-neutral-700"
      }`}
    >
      <span aria-hidden className={`transition-transform ${open === key ? "rotate-90" : ""}`}>▸</span>
      {label}
    </button>
  );

  return (
    <div className="mt-1">
      <div className="flex flex-wrap gap-x-4">
        {definition && toggle("definition", labels.definition)}
        {hasGuidance && toggle("guidance", labels.guidance)}
        {hasCalc && toggle("calculation", labels.calculation ?? "How it's calculated")}
      </div>
      {open && (
        <div className="mt-1 space-y-1 rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-600">
          {open === "definition" && <p className="whitespace-pre-line">{definition}</p>}
          {open === "calculation" && calculation && (
            <div className="font-mono text-[11px] leading-5">
              {calculation.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          )}
          {open === "guidance" && guidance && <p className="whitespace-pre-line">{guidance}</p>}
          {open === "guidance" && links.length > 0 && (
            <p className="flex flex-wrap gap-x-3">
              <span className="font-medium">{labels.links}:</span>
              {links.map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer" className="truncate text-brand underline-offset-2 hover:underline">
                  {u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}
                </a>
              ))}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
