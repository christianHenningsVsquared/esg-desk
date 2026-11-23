// Belege zu Antworten (SPEC §2.17): Datei im privaten Storage-Bucket „esg-evidence",
// Metadaten in int_esg.evidence. Pfad: <org_unit_id>/<value_id>/<uuid>-<dateiname>.
// Sichtbarkeit folgt der Antwort (RLS auf evidence und storage.objects).
import { esgDb } from "./client";

export const EVIDENCE_BUCKET = "esg-evidence";
export const EVIDENCE_MAX_BYTES = 15 * 1024 * 1024;

export type EvidenceRow = {
  id: string;
  value_id: string;
  file_name: string;
  mime_type: string | null;
  byte_size: number | null;
  uploaded_at: string;
};

/** Belege je Antwort (value_id → Liste, älteste zuerst). */
export async function listEvidence(valueIds: string[]): Promise<Map<string, EvidenceRow[]>> {
  const out = new Map<string, EvidenceRow[]>();
  if (valueIds.length === 0) return out;
  const db = await esgDb();
  const { data } = await db
    .from("evidence")
    .select("id, value_id, file_name, mime_type, byte_size, uploaded_at")
    .in("value_id", valueIds)
    .order("uploaded_at");
  for (const e of (data ?? []) as EvidenceRow[]) {
    const list = out.get(e.value_id) ?? [];
    list.push(e);
    out.set(e.value_id, list);
  }
  return out;
}
