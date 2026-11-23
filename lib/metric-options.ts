import type { MetricRow } from "@lib/db/types";

/**
 * Metriken für Auswahllisten aufbereiten: gruppiert nach Herkunft und im
 * Invest-Europe-Fall nach Kapitel sortiert (2.4.1 vor 2.10), statt 300
 * Einträge alphabetisch nach englischem Namen.
 */

const IE_SCOPES: Record<string, string> = {
  pc: "Invest Europe · Portfolio company",
  fund: "Invest Europe · Fund",
  gp: "Invest Europe · GP",
};

export type MetricOption = { id: string; label: string };
export type MetricGroup = { label: string; options: MetricOption[] };

function parse(m: MetricRow): { group: string; code: number[]; codeLabel: string | null } {
  const ie = /^ie\d{4}_(pc|fund|gp)_(pai_)?([0-9_]+)$/.exec(m.key);
  if (ie) {
    const parts = ie[3].split("_").filter(Boolean).map(Number);
    // PAI-Anhang hinter die Kapitel sortieren
    const code = ie[2] ? [1000, ...parts] : parts;
    return { group: IE_SCOPES[ie[1]], code, codeLabel: `${ie[2] ? "PAI " : ""}${parts.join(".")}` };
  }
  if (m.owner_org_unit_id) return { group: "Additional KPIs of this fund", code: [], codeLabel: null };
  return { group: "Other shared metrics", code: [], codeLabel: null };
}

function cmpCode(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

const GROUP_ORDER = [IE_SCOPES.pc, IE_SCOPES.fund, IE_SCOPES.gp, "Zusatz-KPIs dieses Fonds", "Sonstige gemeinsame Metriken"];

export function groupMetricOptions(metrics: MetricRow[]): MetricGroup[] {
  const rows = metrics.map((m) => ({ m, ...parse(m) }));
  rows.sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
      cmpCode(a.code, b.code) ||
      a.m.name.localeCompare(b.m.name, "de"),
  );
  const groups: MetricGroup[] = [];
  for (const r of rows) {
    let g = groups.find((x) => x.label === r.group);
    if (!g) groups.push((g = { label: r.group, options: [] }));
    const name = r.m.name.length > 90 ? `${r.m.name.slice(0, 87)}…` : r.m.name;
    g.options.push({
      id: r.m.id,
      label: `${r.codeLabel ? `${r.codeLabel} · ` : ""}${name}${r.m.unit ? ` (${r.m.unit})` : ""}`,
    });
  }
  return groups;
}

/** Darf diese Metrik in diesem Rahmenwerk verwendet werden? */
export function metricAllowedIn(m: MetricRow, frameworkOwner: string | null): boolean {
  return m.owner_org_unit_id === null || m.owner_org_unit_id === frameworkOwner;
}

/**
 * Fest verankerte Vorlagen (Invest Europe inkl. SFDR-PAI-Teil) kommen mit dem
 * Code und werden in der Oberfläche nicht verändert:
 * keine Deaktivierung von Vorlagen-Metriken, keine Änderung ihrer Zuordnungen.
 * Updates kommen als Code-Update (TODO 37).
 */
export function isTemplateMetric(m: Pick<MetricRow, "key">): boolean {
  return /^(ie|sfdr)\d{4}_/.test(m.key);
}

export function isTemplateFramework(f: { key: string }): boolean {
  return f.key.startsWith("invest_europe") || f.key.startsWith("sfdr_pai");
}
