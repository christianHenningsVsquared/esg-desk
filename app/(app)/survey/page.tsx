import { PortalView, type PortalSearchParams } from "../portal/portal-view";

/**
 * „Fund & GP survey": das VC-Team beantwortet Fondsebene und GP-Ebene selbst —
 * derselbe Fragebogen wie bei den Firmen, englisch, Umschalter nur über Fonds
 * und Manager, für die eine Kampagne existiert.
 */
export default async function FundGpSurveyPage({ searchParams }: { searchParams: Promise<PortalSearchParams> }) {
  return <PortalView searchParams={searchParams} view="vc" />;
}
