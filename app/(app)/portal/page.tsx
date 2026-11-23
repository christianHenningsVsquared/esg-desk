import { PortalView, type PortalSearchParams } from "./portal-view";

/** „ESG survey": der ganze Fragebogen (Firmen-Admins, VC-Vorschau). */
export default async function PortalPage({ searchParams }: { searchParams: Promise<PortalSearchParams> }) {
  return <PortalView searchParams={searchParams} view="survey" />;
}
