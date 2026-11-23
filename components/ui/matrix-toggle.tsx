"use client";

/**
 * Kopfzeilen-Schalter der Rahmenwerk-Matrix (New campaign, Schritt 4). Setzt alle passenden,
 * nicht gesperrten Kästchen der umgebenden Tabelle auf einmal: sind schon alle angehakt,
 * werden sie abgewählt, sonst alle angehakt. Die Kästchen bleiben unkontrolliert (die Server
 * Action liest das Formular), deshalb arbeitet der Schalter über data-Attribute im DOM.
 */
export function MatrixToggle({
  fw, fund, gp, label, className = "",
}: {
  /** Nur diese Zeile (Rahmenwerk) … */
  fw?: string;
  /** … nur diesen Fonds … */
  fund?: string;
  /** … oder diesen Manager. Kombinierbar. */
  gp?: string;
  label: string;
  className?: string;
}) {
  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    const table = e.currentTarget.closest("table");
    if (!table) return;
    const sel = ["input[data-m]:not(:disabled)"];
    if (fw) sel.push(`[data-m-fw="${fw}"]`);
    if (fund) sel.push(`[data-m-fund="${fund}"]`);
    if (gp) sel.push(`[data-m-gp="${gp}"]`);
    const boxes = [...table.querySelectorAll<HTMLInputElement>(sel.join(""))];
    const next = !boxes.every((b) => b.checked);
    boxes.forEach((b) => { b.checked = next; });
  }
  return (
    <button
      type="button"
      onClick={toggle}
      title="Tick or untick all"
      className={`text-left hover:text-brand hover:underline underline-offset-2 ${className}`}
    >
      {label}
    </button>
  );
}
