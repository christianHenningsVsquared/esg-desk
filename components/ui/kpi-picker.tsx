"use client";

import { useMemo, useState } from "react";

export type KpiItem = { key: string; code: string; name: string; group: string };

/**
 * Freie KPI-Auswahl für den Datenexport: Suche über Code und
 * Frage, Haken je Kennzahl (name="kpi"). Sobald etwas gewählt ist, stellt sie das
 * Feld „Questions" (scopeSelectId) auf „Selected KPIs".
 */
export function KpiPicker({ items, scopeSelectId }: { items: KpiItem[]; scopeSelectId: string }) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => `${i.code} ${i.name}`.toLowerCase().includes(q)) : items;
  }, [items, query]);
  const groups = [...new Set(visible.map((i) => i.group))];

  const update = (next: Set<string>) => {
    setPicked(next);
    const scope = document.getElementById(scopeSelectId) as HTMLSelectElement | null;
    if (scope && next.size > 0) scope.value = "custom";
  };
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    update(next);
  };

  return (
    <details className="rounded-lg border border-neutral-200">
      <summary className="cursor-pointer px-3 py-2 text-sm text-neutral-700 hover:bg-neutral-50">
        Choose KPIs {picked.size > 0 ? <span className="font-medium text-neutral-900">· {picked.size} selected</span> : <span className="text-neutral-500">(for “Selected KPIs”)</span>}
      </summary>
      <div className="space-y-2 border-t border-neutral-200 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="kpi_search" className="sr-only">Search KPIs</label>
          <input
            id="kpi_search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search code or question, e.g. 2.2.3 or Scope 1"
            className="min-w-64 flex-1 rounded-lg border border-neutral-200 px-2 py-1 text-sm focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/10"
          />
          <button type="button" onClick={() => update(new Set([...picked, ...visible.map((i) => i.key)]))} className="text-xs text-neutral-600 hover:underline">
            Select all shown
          </button>
          <button type="button" onClick={() => update(new Set())} className="text-xs text-neutral-600 hover:underline">
            Clear
          </button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {groups.map((g) => (
            <div key={g} className="mb-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">{g}</p>
              {visible
                .filter((i) => i.group === g)
                .map((i) => (
                  <label key={i.key} className="flex items-start gap-2 py-0.5 text-sm text-neutral-800">
                    <input type="checkbox" checked={picked.has(i.key)} onChange={() => toggle(i.key)} className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300" />
                    {i.code && <code className="shrink-0 font-mono text-[11px] text-neutral-400">{i.code}</code>}
                    <span>{i.name}</span>
                  </label>
                ))}
            </div>
          ))}
          {visible.length === 0 && <p className="text-sm text-neutral-500">No KPI matches.</p>}
        </div>
        {/* Gewählte auch dann mitschicken, wenn die Suche sie gerade ausblendet. */}
        {[...picked].map((k) => (
          <input key={k} type="hidden" name="kpi" value={k} />
        ))}
      </div>
    </details>
  );
}
