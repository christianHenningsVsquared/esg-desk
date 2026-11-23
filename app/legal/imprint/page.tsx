import type { Metadata } from "next";

import { LegalPage } from "@components/legal-page";
import { IMPRINT } from "@lib/legal";

export const metadata: Metadata = { title: "Imprint" };

export default function ImprintPage() {
  return <LegalPage title="Imprint" blocks={IMPRINT} />;
}
