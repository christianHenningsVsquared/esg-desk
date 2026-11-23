import { redirect } from "next/navigation";

/**
 * Die frühere Detailseite einer Einheit ist aufgeteilt:
 * Stammdaten, Untereinheiten und Historie bearbeitet man direkt in der Liste
 * „Organisation", Beteiligungen unter „Portfolio & Scope", Mitglieder und Rechte
 * unter „Team & Access". Alte Links landen auf der aufgeklappten Zeile.
 */
export default async function OrgUnitRedirect({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/org?edit=${encodeURIComponent(id)}#u-${id}`);
}
