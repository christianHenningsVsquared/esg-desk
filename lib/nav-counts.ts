import type { Session } from "@lib/auth/session";
import { hasMinRole } from "@lib/auth/session";
import { companyMembership } from "@lib/auth/company";
import { esgDb } from "@lib/db/client";
import { loadPortal } from "@lib/db/portal";
import { listItemsForReview, listMyItems } from "@lib/db/requests";

/**
 * Zähler hinter „My tasks“ und „Review“ — was für genau diesen Nutzer offen ist:
 * - Firmenkontakt, „My tasks“: zugewiesene Fragen ohne Antwort (entfallene
 *   Folgefragen zählen nicht, wie im Reiter) plus zugewiesene, die ein Investor
 *   zurückgewiesen hat.
 * - Firmen-Admin, „Review“: Antworten, deren aktuelle Version ein Investor
 *   zurückgewiesen hat (int_esg.returned_count).
 * - VC-Team, „Aufgaben“: Antworten in der eigenen Prüfliste plus offene eigene Positionen.
 */
export async function navCounts(session: Session, companyAdmin: boolean): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (session.role === "external_contributor") {
    const m = await companyMembership(session.userId);
    if (!m) return counts;
    const portal = await loadPortal(m.orgUnitId, { assignedTo: { userId: session.userId, department: m.department } });
    let open = 0;
    for (const p of portal.data ?? []) {
      for (const q of p.sections.flatMap((s) => s.questions)) {
        if (q.notApplicable) continue;
        if (!q.value || [q.item, ...q.alsoAsked].some((i) => i.status === "rejected")) open++;
      }
    }
    counts["/tasks"] = open;
    if (companyAdmin) {
      const { data } = await (await esgDb()).rpc("returned_count", { p_org_unit_id: m.orgUnitId });
      counts["/review"] = Number(data ?? 0);
    }
    return counts;
  }
  // Prüfen und freigeben nur Admins (Rollen 2026-10-09).
  if (hasMinRole(session.role, "admin")) {
    const [review, mine] = await Promise.all([listItemsForReview(), listMyItems(session.userId)]);
    const answers = new Set((review.data ?? []).map((i) => i.value_id ?? `item:${i.id}`));
    const ownOpen = (mine.data ?? []).filter((i) => i.status === "draft" || i.status === "rejected").length;
    counts["/tasks"] = answers.size + ownOpen;
  }
  return counts;
}
