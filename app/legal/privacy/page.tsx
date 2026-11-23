import type { Metadata } from "next";

import { LegalPage } from "@components/legal-page";
import { PRIVACY } from "@lib/legal";

export const metadata: Metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return <LegalPage title="Privacy notice" blocks={PRIVACY} showUpdated />;
}
