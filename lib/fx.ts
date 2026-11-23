// EZB-Referenzkurse für die PAI-Rechnung auf Fondsebene (TODO 36, 2026-10-09).
//
// Firmen berichten Beträge (Umsatz 0.1.11, Strafen T3.17.2, Umsätze je Sektor
// PAI 6.x.2) in ihrer Berichtswährung (0.1.12). Die Fondsrechnung braucht EUR:
// umgerechnet wird zum Stichtag mit dem EZB-Referenzkurs des letzten
// Bankarbeitstags davor. Kurse liegen in int_esg.fx_rates; fehlende lädt
// diese Datei aus der EZB-Schnittstelle nach (Service-Rolle, öffentliche Daten).

import "server-only";

import { createAdminClient } from "@lib/supabase/admin";

const ECB = "https://data-api.ecb.europa.eu/service/data/EXR";

/** Kurs = Einheiten der Währung je 1 EUR, mit dem Datum, von dem er stammt. */
export type FxRate = { currency: string; rateDate: string; perEur: number };

function isoMinusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/** Kurse aus der Tabelle: je Währung der letzte Kurs am oder vor dem Datum (höchstens 10 Tage alt). */
async function fromTable(currencies: string[], date: string): Promise<Map<string, FxRate>> {
  const db = createAdminClient().schema("int_esg");
  const { data } = await db
    .from("fx_rates")
    .select("currency, rate_date, per_eur")
    .in("currency", currencies)
    .lte("rate_date", date)
    .gte("rate_date", isoMinusDays(date, 10))
    .order("rate_date", { ascending: false });
  const out = new Map<string, FxRate>();
  for (const r of (data ?? []) as { currency: string; rate_date: string; per_eur: number }[]) {
    if (!out.has(r.currency)) out.set(r.currency, { currency: r.currency, rateDate: r.rate_date, perEur: Number(r.per_eur) });
  }
  return out;
}

/**
 * Tageskurse der letzten 10 Tage vor dem Datum bei der EZB holen, ablegen und
 * zurückgeben. Zurückgeben statt neu lesen: Next.js fasst gleiche Abfragen in
 * einer Seitenanfrage zusammen — ein zweites Lesen der Tabelle bekäme die alte,
 * leere Antwort (beim ersten Aufruf fehlte so der Kurs).
 */
type Row = { currency: string; rate_date: string; per_eur: number };
async function fetchFromEcb(currencies: string[], date: string): Promise<Row[]> {
  const url = `${ECB}/D.${currencies.join("+")}.EUR.SP00.A?startPeriod=${isoMinusDays(date, 10)}&endPeriod=${date}&format=csvdata`;
  let text: string;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    text = await res.text();
  } catch {
    return []; // EZB nicht erreichbar: die Rechnung meldet die fehlende Umrechnung
  }
  const [head, ...lines] = text.trim().split("\n");
  const cols = head.split(",");
  const iCur = cols.indexOf("CURRENCY");
  const iDate = cols.indexOf("TIME_PERIOD");
  const iVal = cols.indexOf("OBS_VALUE");
  if (iCur < 0 || iDate < 0 || iVal < 0) return [];
  const rows = lines
    .map((l) => l.split(","))
    .map((c) => ({ currency: c[iCur], rate_date: c[iDate], per_eur: Number(c[iVal]) }))
    .filter((r) => /^[A-Z]{3}$/.test(r.currency) && /^\d{4}-\d{2}-\d{2}$/.test(r.rate_date) && r.per_eur > 0);
  if (rows.length === 0) return [];
  const db = createAdminClient().schema("int_esg");
  await db.from("fx_rates").upsert(rows.map((r) => ({ ...r, source: "ECB" })), { onConflict: "currency,rate_date" });
  return rows;
}

/**
 * EZB-Kurse zum Stichtag (letzter Bankarbeitstag am oder vor dem Datum).
 * EUR ist immer 1. Währungen ohne Kurs fehlen in der Antwort.
 */
export async function eurRates(currencies: string[], date: string): Promise<Map<string, FxRate>> {
  const wanted = [...new Set(currencies.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c) && c !== "EUR"))];
  const out = new Map<string, FxRate>([["EUR", { currency: "EUR", rateDate: date, perEur: 1 }]]);
  if (wanted.length === 0) return out;
  const found = await fromTable(wanted, date);
  const missing = wanted.filter((c) => !found.has(c));
  if (missing.length > 0) {
    // Je Währung der jüngste Kurs am oder vor dem Datum.
    const fetched = (await fetchFromEcb(missing, date)).filter((r) => r.rate_date <= date).sort((a, b) => b.rate_date.localeCompare(a.rate_date));
    for (const r of fetched) {
      if (!found.has(r.currency)) found.set(r.currency, { currency: r.currency, rateDate: r.rate_date, perEur: r.per_eur });
    }
  }
  for (const [c, r] of found) out.set(c, r);
  return out;
}

/** Betrag in EUR; null, wenn Währung unbekannt oder ohne Kurs. */
export function toEur(amount: number, currency: string | null, rates: Map<string, FxRate>): number | null {
  const r = rates.get((currency ?? "EUR").trim().toUpperCase());
  return r ? amount / r.perEur : null;
}
