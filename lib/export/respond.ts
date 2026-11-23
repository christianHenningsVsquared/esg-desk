// Gemeinsames für die Export-Routen unter /reports/export (Reports, 2026-10-09).
import "server-only";

import { NextResponse } from "next/server";

import { IeTemplateMissingError } from "@lib/templates/ie-files";
import { getSession, isTeamRole, type Session } from "@lib/auth/session";

/** Exporte sind VC-intern: jede Rolle im Team (auch Editor, Auditor), keine Portfoliokontakte. */
export async function exportSession(): Promise<{ session: Session } | { error: NextResponse }> {
  const { session } = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  if (!isTeamRole(session.role) || !session.tenantId) return { error: NextResponse.json({ error: "Not available" }, { status: 403 }) };
  return { session };
}

/** Runs an export handler; a missing Invest Europe workbook / spec becomes a clear 501 instead of a crash. */
export async function withIeTemplate(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof IeTemplateMissingError) return badRequest(e.message, 501);
    throw e;
  }
}

export function badRequest(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export function xlsxResponse(buffer: Buffer, filename: string, headers: Record<string, string> = {}): NextResponse {
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
