// Stichtage für „Push" in Portfolio & Scope.
//
// Shareholding gilt je Berichtsperiode (Jahresende). Fair Value und
// Unternehmenswert braucht die SFDR-PAI-Erklärung zusätzlich zu den
// Quartalsenden innerhalb der Periode (Mittel über 31.3., 30.6., 30.9., 31.12.).

export type PushDate = { periodId: string; periodLabel: string; date: string; yearEnd: boolean; quarter: number | null };

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Quartalsenden einer Periode (ohne das Periodenende) plus das Periodenende. Neueste zuerst. */
export function pushDatesFor(period: { id: string; label: string; starts_on: string; ends_on: string }): PushDate[] {
  const start = new Date(`${period.starts_on}T00:00:00Z`);
  const out: PushDate[] = [];
  for (let k = 1; k < 12; k++) {
    // letzter Tag des Monats vor (Start + 3k Monate)
    const d = iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3 * k, 0)));
    if (d >= period.ends_on) break;
    out.push({ periodId: period.id, periodLabel: period.label, date: d, yearEnd: false, quarter: k });
  }
  out.push({ periodId: period.id, periodLabel: period.label, date: period.ends_on, yearEnd: true, quarter: out.length > 0 ? out.length + 1 : null });
  return out.reverse();
}

/** Wert für das Auswahlfeld: "<periodId>|<YYYY-MM-DD>". */
export function pushDateValue(d: PushDate): string {
  return `${d.periodId}|${d.date}`;
}
