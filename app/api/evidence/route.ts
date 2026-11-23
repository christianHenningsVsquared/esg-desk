import { createHash, randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { getSession } from "@lib/auth/session";
import { logAudit } from "@lib/db/audit";
import { esgDb } from "@lib/db/client";
import { EVIDENCE_BUCKET, EVIDENCE_MAX_BYTES } from "@lib/db/evidence";
import { createClient } from "@lib/supabase/server";

export const runtime = "nodejs";

/**
 * POST /api/evidence (multipart: value_id, file) — Beleg zu einer Antwort hochladen.
 * Mit der Sitzung des Nutzers: Storage- und Tabellen-RLS entscheiden, ob er an diese
 * Antwort Belege hängen darf (wer die Antwort schreiben darf).
 */
export async function POST(req: Request) {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const valueId = String(form?.get("value_id") ?? "");
  const file = form?.get("file");
  if (!valueId || !(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file." }, { status: 400 });
  if (file.size > EVIDENCE_MAX_BYTES) return NextResponse.json({ error: "The file is larger than 15 MB." }, { status: 400 });

  const db = await esgDb();
  const { data: value } = await db.from("metric_values").select("id, org_unit_id").eq("id", valueId).maybeSingle();
  if (!value) return NextResponse.json({ error: "Save an answer first, then attach the file." }, { status: 404 });

  const buf = Buffer.from(await file.arrayBuffer());
  const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-120) || "file";
  const path = `${(value as { org_unit_id: string }).org_unit_id}/${valueId}/${randomUUID()}-${safe}`;
  const supabase = await createClient();
  const up = await supabase.storage.from(EVIDENCE_BUCKET).upload(path, buf, { contentType: file.type || "application/octet-stream" });
  if (up.error) return NextResponse.json({ error: `Upload failed: ${up.error.message}` }, { status: 403 });

  const { data: row, error } = await db
    .from("evidence")
    .insert({
      value_id: valueId,
      file_name: file.name,
      mime_type: file.type || null,
      byte_size: file.size,
      storage_path: path,
      sha256: createHash("sha256").update(buf).digest("hex"),
      uploaded_by: session.userId,
    })
    .select("id")
    .single();
  if (error) {
    await supabase.storage.from(EVIDENCE_BUCKET).remove([path]);
    return NextResponse.json({ error: error.message }, { status: 403 });
  }
  await logAudit({ action: "evidence.upload", entityType: "metric_value", entityId: valueId, diff: { file: file.name, bytes: file.size } });
  return NextResponse.json({ id: (row as { id: string }).id });
}
