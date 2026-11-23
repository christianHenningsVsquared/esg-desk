// Freitext der PAI-Erklärung je Fonds und Periode (TODO 43, 2026-10-09).
// RLS: lesen im eigenen Mandanten, schreiben ab analyst auf dem Fonds.

import { esgDb, classifyDbError, type Loaded } from "./client";

export type PaiText = { explanation: string | null; actions: string | null };

/** Abschnitte der RTS-Vorlage (Annex I, Table 1), die nicht aus Firmendaten kommen. */
export const PAI_SECTIONS = [
  { key: "section:policies", title: "Description of policies to identify and prioritise principal adverse impacts on sustainability factors" },
  { key: "section:engagement", title: "Engagement policies" },
  { key: "section:standards", title: "References to international standards" },
  { key: "section:history", title: "Historical comparison" },
] as const;

export async function listPaiTexts(fundId: string, periodId: string): Promise<Loaded<Map<string, PaiText>>> {
  const db = await esgDb();
  const { data, error } = await db
    .from("pai_statement_texts")
    .select("item_key, explanation, actions")
    .eq("fund_id", fundId)
    .eq("period_id", periodId);
  if (error) return { data: null, error: classifyDbError(error) };
  const out = new Map<string, PaiText>();
  for (const r of (data ?? []) as { item_key: string; explanation: string | null; actions: string | null }[]) {
    out.set(r.item_key, { explanation: r.explanation, actions: r.actions });
  }
  return { data: out, error: null };
}

/** Texte speichern: gefüllte anlegen/ändern, leer gewordene entfernen. Gibt die Zahl der Änderungen zurück. */
export async function savePaiTexts(
  fundId: string,
  periodId: string,
  rows: { itemKey: string; explanation: string | null; actions: string | null }[],
): Promise<Loaded<number>> {
  const db = await esgDb();
  const filled = rows.filter((r) => r.explanation || r.actions);
  const empty = rows.filter((r) => !r.explanation && !r.actions).map((r) => r.itemKey);
  const now = new Date().toISOString();
  if (filled.length > 0) {
    const { error } = await db.from("pai_statement_texts").upsert(
      filled.map((r) => ({ fund_id: fundId, period_id: periodId, item_key: r.itemKey, explanation: r.explanation, actions: r.actions, updated_at: now })),
      { onConflict: "fund_id,period_id,item_key" },
    );
    if (error) return { data: null, error: classifyDbError(error) };
  }
  if (empty.length > 0) {
    const { error } = await db.from("pai_statement_texts").delete().eq("fund_id", fundId).eq("period_id", periodId).in("item_key", empty);
    if (error) return { data: null, error: classifyDbError(error) };
  }
  return { data: filled.length, error: null };
}
