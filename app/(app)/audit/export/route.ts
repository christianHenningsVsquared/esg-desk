import ExcelJS from "exceljs";
import { NextResponse } from "next/server";

import { AUDIT_AREAS } from "@lib/audit-labels";
import { auditFilters, loadAudit } from "@lib/audit-view";
import { getSession, hasMinRole } from "@lib/auth/session";
import { xlsxResponse } from "@lib/export/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Audit log als Excel — mit denselben Filtern wie die Seite, bis 20 000 Einträge. */
export async function GET(req: Request) {
  const { session } = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!(hasMinRole(session.role, "admin") || session.role === "auditor")) return NextResponse.json({ error: "Not available" }, { status: 403 });

  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const { entries, error } = await loadAudit(auditFilters(sp, 20000));
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Audit log", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "When (UTC)", key: "when", width: 18 },
    { header: "Who", key: "who", width: 26 },
    { header: "Area", key: "area", width: 22 },
    { header: "What", key: "what", width: 40 },
    { header: "Where", key: "where", width: 24 },
    { header: "Details", key: "details", width: 80 },
    { header: "Action code", key: "action", width: 28 },
  ];
  for (const e of entries) {
    ws.addRow({ ...e, when: e.when.slice(0, 19).replace("T", " "), area: AUDIT_AREAS.find((a) => a.key === e.area)?.label ?? "Other" });
  }
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, entries.length + 1), column: 7 } };
  const buf = await wb.xlsx.writeBuffer();
  return xlsxResponse(Buffer.from(buf as unknown as Uint8Array), `Audit-log_${new Date().toISOString().slice(0, 10)}`);
}
