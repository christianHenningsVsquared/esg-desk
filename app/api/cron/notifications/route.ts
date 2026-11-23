import { NextResponse } from "next/server";

import { deliverQueued } from "@lib/notify/outbox";
import { runDueReminders } from "@lib/notify/notify";

// Täglicher Lauf der E-Mail-Benachrichtigungen (TODO 16, 2026-10-09):
//   1. automatische Erinnerung 7 Tage vor der Frist (offene Kampagnen, Firmen ohne
//      vollständige Einreichung; je Firma und Frist nur einmal),
//   2. wartende Mails zustellen (Wiederholung nach Fehlern; älter als 3 Tage → verfallen).
// Den Zeitplan stellt der Betrieb (z. B. Vercel Cron oder ein Scheduler, einmal
// täglich morgens). Aufruf mit „Authorization: Bearer <CRON_SECRET>“ – Vercel Cron
// schickt den Header selbst, wenn CRON_SECRET gesetzt ist. Ohne CRON_SECRET ist
// der Lauf abgeschaltet.

export const dynamic = "force-dynamic";

async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const reminders = await runDueReminders();
  const delivery = await deliverQueued();
  return NextResponse.json({ ok: true, reminders, delivery });
}

export const GET = run;
export const POST = run;
