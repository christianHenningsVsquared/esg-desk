import type { ReactNode } from "react";

import { requireInternal } from "@lib/auth/internal";

/** Interner Bereich — Portfoliokontakte werden in den Fragebogen umgeleitet (lib/auth/internal.ts). */
export default async function InternalLayout({ children }: { children: ReactNode }) {
  await requireInternal();
  return children;
}
