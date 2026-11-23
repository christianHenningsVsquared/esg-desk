import { NextResponse } from "next/server";

import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { EVIDENCE_BUCKET } from "@lib/db/evidence";
import { createClient } from "@lib/supabase/server";

export const runtime = "nodejs";

type Row = { id: string; value_id: string; storage_path: string; file_name: string };

async function load(id: string): Promise<Row | null> {
  const db = await esgDb();
  const { data } = await db.from("evidence").select("id, value_id, storage_path, file_name").eq("id", id).maybeSingle();
  return (data as Row | null) ?? null;
}

/** GET /api/evidence/<id> — Beleg herunterladen (kurzlebiger, signierter Link; RLS entscheidet). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const row = await load((await params).id);
  if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(row.storage_path, 60, { download: row.file_name });
  if (error || !data) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.redirect(data.signedUrl, 303);
}

/** DELETE /api/evidence/<id> — Beleg entfernen (nur, wer die Antwort schreiben darf; RLS). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const row = await load((await params).id);
  if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const db = await esgDb();
  const { data: gone, error } = await db.from("evidence").delete().eq("id", row.id).select("id");
  if (error || !gone?.length) return NextResponse.json({ error: "You can't remove this file." }, { status: 403 });
  const supabase = await createClient();
  await supabase.storage.from(EVIDENCE_BUCKET).remove([row.storage_path]);
  await logAudit({ action: "evidence.delete", entityType: "metric_value", entityId: row.value_id, diff: { file: row.file_name } });
  return NextResponse.json({ ok: true });
}
