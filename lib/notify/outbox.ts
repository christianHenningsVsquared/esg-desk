// E-Mail-Warteschlange (TODO 16, 2026-10-09). Jede Mail der App wird
// zuerst in int_esg.email_outbox geschrieben und dann an den Mail-Anbieter
// gegeben. Anbieter ist Resend (wie die Anmelde-Links, /api/auth/magic-link),
// sobald RESEND_API_KEY und RESEND_FROM_EMAIL gesetzt sind. Ohne Anbieter bleibt
// die Mail „queued“ und steht im Email log – so lässt sich alles schon prüfen,
// bevor der Betrieb den Versand anschließt.
//
// Geschrieben wird mit der Service-Rolle: Empfänger sind oft in einem anderen
// Bereich als der Auslöser (VC → Firma, Firma → VC). Wer was lesen darf,
// regelt RLS über visible_to/platform.
import "server-only";

import { BRAND_CONFIG as BRAND, BRAND_COLOR } from "@lib/branding/brand-config";
import { createAdminClient } from "@lib/supabase/admin";

export type MailKind = "survey_launched" | "reminder" | "submitted" | "returned" | "invite";

export type Mail = {
  kind: MailKind;
  to: { email: string; name: string | null };
  subject: string;
  /** Klartext, Absätze durch Leerzeilen getrennt. Die HTML-Fassung entsteht beim Versand. */
  text: string;
  action?: { url: string; label: string };
  /** Mandant, dessen Admins die Mail im Email log sehen (null: niemand im Mandanten). */
  visibleTo: string | null;
  /** Betreiber sieht die Mail (Einladungen durch den Betreiber). */
  platform?: boolean;
  orgUnitId?: string | null;
  periodId?: string | null;
  requestId?: string | null;
  /** Gleicher Schlüssel + gleiche Adresse → nur einmal (z. B. eine Erinnerung je Firma und Tag). */
  dedupeKey?: string | null;
  createdBy?: string | null;
};

/** Öffentliche Adresse der App für Links in Mails. */
export function appUrl(path = "/"): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Ist ein Mail-Anbieter angeschlossen? */
export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

/** Datum für Mails: „31 March 2026“. */
export function mailDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Mails in die Warteschlange legen und gleich zustellen (wenn ein Anbieter da ist).
 * Doppelte (gleicher dedupeKey und Empfänger) werden still übersprungen.
 * Gibt zurück, wie viele neu angelegt wurden. Schlägt nie laut fehl – eine Mail
 * darf die fachliche Aktion nicht zurückrollen.
 */
export async function enqueueMails(mails: Mail[]): Promise<{ queued: number; skipped: number }> {
  const unique = new Map<string, Mail>();
  mails.forEach((m, i) => {
    const email = m.to.email.trim().toLowerCase();
    if (!email) return;
    unique.set(`${m.dedupeKey ?? `#${i}`}|${email}`, { ...m, to: { ...m.to, email } });
  });
  if (unique.size === 0) return { queued: 0, skipped: mails.length };
  try {
    const admin = createAdminClient();
    const rows = [...unique.values()].map((m) => ({
      kind: m.kind,
      visible_to: m.visibleTo,
      platform: m.platform ?? false,
      org_unit_id: m.orgUnitId ?? null,
      period_id: m.periodId ?? null,
      request_id: m.requestId ?? null,
      to_email: m.to.email,
      to_name: m.to.name,
      subject: m.subject,
      body_text: m.text,
      action_url: m.action?.url ?? null,
      action_label: m.action?.label ?? null,
      dedupe_key: m.dedupeKey ?? null,
      created_by: m.createdBy ?? null,
    }));
    const { data, error } = await admin
      .schema("int_esg")
      .from("email_outbox")
      .upsert(rows, { onConflict: "dedupe_key,to_email", ignoreDuplicates: true })
      .select("id");
    if (error) {
      console.error("[mail] not queued", error.message);
      return { queued: 0, skipped: mails.length };
    }
    const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
    if (ids.length > 0) await deliverQueued({ ids });
    return { queued: ids.length, skipped: mails.length - ids.length };
  } catch (e) {
    console.error("[mail] not queued", e instanceof Error ? e.message : e);
    return { queued: 0, skipped: mails.length };
  }
}

type OutboxRow = {
  id: string;
  to_email: string;
  to_name: string | null;
  subject: string;
  body_text: string;
  action_url: string | null;
  action_label: string | null;
  attempts: number;
};

/** Ältere wartende Mails gehen nicht mehr raus (sonst käme nach dem Anschließen ein alter Stapel). */
const MAX_AGE_DAYS = 3;
const MAX_ATTEMPTS = 5;

/**
 * Wartende Mails zustellen – direkt nach dem Anlegen (ids) oder durch den
 * täglichen Lauf (/api/cron/notifications) für Wiederholungen.
 */
export async function deliverQueued(
  opts: { ids?: string[]; limit?: number } = {},
): Promise<{ configured: boolean; sent: number; failed: number; expired: number }> {
  const result = { configured: mailConfigured(), sent: 0, failed: 0, expired: 0 };
  if (!result.configured) return result;
  const admin = createAdminClient();
  const outbox = () => admin.schema("int_esg").from("email_outbox");

  const cutoff = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  if (!opts.ids) {
    const exp = await outbox()
      .update({ status: "failed", last_error: `Not sent within ${MAX_AGE_DAYS} days – expired.` })
      .eq("status", "queued")
      .lt("created_at", cutoff)
      .select("id");
    result.expired = exp.data?.length ?? 0;
  }

  let q = outbox()
    .select("id, to_email, to_name, subject, body_text, action_url, action_label, attempts")
    .eq("status", "queued")
    .gte("created_at", cutoff)
    .lt("attempts", MAX_ATTEMPTS)
    .order("created_at")
    .limit(opts.limit ?? 200);
  if (opts.ids) q = q.in("id", opts.ids);
  const { data } = await q;

  for (const row of (data ?? []) as OutboxRow[]) {
    const err = await sendViaResend(row);
    const attempts = row.attempts + 1;
    if (err) {
      result.failed++;
      await outbox().update({ attempts, last_error: err, status: attempts >= MAX_ATTEMPTS ? "failed" : "queued" }).eq("id", row.id);
    } else {
      result.sent++;
      await outbox().update({ status: "sent", attempts, last_error: null, sent_at: new Date().toISOString() }).eq("id", row.id);
    }
  }
  return result;
}

async function sendViaResend(row: OutboxRow): Promise<string | null> {
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `${BRAND.name} <${process.env.RESEND_FROM_EMAIL}>`,
        to: [row.to_name ? `${row.to_name.replace(/[<>"]/g, "")} <${row.to_email}>` : row.to_email],
        subject: row.subject,
        text: plainText(row),
        html: mailHtml(row),
      }),
    });
    if (!r.ok) return `Resend ${r.status}: ${(await r.text()).slice(0, 500)}`;
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Klartext mit Link am Ende. */
export function plainText(row: Pick<OutboxRow, "body_text" | "action_url" | "action_label">): string {
  return row.action_url ? `${row.body_text}\n\n${row.action_label ?? "Open"}: ${row.action_url}` : row.body_text;
}

/** HTML-Fassung im Stil der Anmelde-Mail (/api/auth/magic-link). */
export function mailHtml(row: Pick<OutboxRow, "subject" | "body_text" | "action_url" | "action_label">): string {
  const paras = row.body_text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#374151;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");
  const button = row.action_url
    ? `<a href="${escapeHtml(row.action_url)}" style="display:inline-block;margin-top:8px;background:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">${escapeHtml(row.action_label ?? "Open")} &rarr;</a>`
    : "";
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0b0f19;">
  <div style="max-width:560px;margin:40px auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;">
    <div style="font-size:14px;color:#6b7280;margin-bottom:24px;">${escapeHtml(BRAND.name)}</div>
    <h1 style="margin:0 0 16px;font-size:20px;">${escapeHtml(row.subject)}</h1>
    ${paras}${button}
  </div>
  <div style="text-align:center;font-size:11px;color:#9ca3af;margin-bottom:40px;">&copy; ${new Date().getFullYear()} ${escapeHtml(BRAND.legal)}</div>
</body></html>`;
}
