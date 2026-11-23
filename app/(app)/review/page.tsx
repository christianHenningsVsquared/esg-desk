import { PortalView, type PortalSearchParams } from "../portal/portal-view";

/** „Review": zurückgewiesene Antworten als neue offene Punkte, Wartendes und Freigegebenes gesammelt (Firmen-Admins). */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<PortalSearchParams> }) {
  return <PortalView searchParams={searchParams} view="review" />;
}
