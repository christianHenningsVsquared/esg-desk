// Zuweisung von Fragen an Personen oder Abteilungen (Zuweisungs-Reiter,
// 2026-10-08). Rein, ohne Datenbankzugriff.

/**
 * Fragen-Familien: Elternfrage und alle Folgefragen (If-yes, „0 → entfällt",
 * Auswahl-Regeln wie 2.2.1 → Scopes → PAI 1.x) werden immer gemeinsam
 * zugewiesen — sonst sähe ein Editor Folgefragen, deren Elternfrage er per
 * RLS gar nicht lesen darf, und das Ausgrauen liefe ins Leere.
 * Ergebnis: metrics.key → key der obersten Elternfrage.
 */
export function familyRoots(questions: { key: string; dependsOn: string | null }[]): Map<string, string> {
  const parentOf = new Map(questions.map((q) => [q.key, q.dependsOn]));
  const roots = new Map<string, string>();
  for (const q of questions) {
    let key = q.key;
    const seen = new Set<string>();
    for (let parent = parentOf.get(key); parent && parentOf.has(parent) && !seen.has(parent); parent = parentOf.get(key)) {
      seen.add(key);
      key = parent;
    }
    roots.set(q.key, key);
  }
  return roots;
}

/** Zuweisung als Formularwert: "" = niemand, "u:<userId>" = Person, "d:<Abteilung>" = Abteilung. */
export type AssignTarget = { userId: string | null; department: string | null };

export function encodeTarget(t: { assignee_id: string | null; assignee_department: string | null }): string {
  if (t.assignee_id) return `u:${t.assignee_id}`;
  if (t.assignee_department) return `d:${t.assignee_department}`;
  return "";
}

export function decodeTarget(v: string): AssignTarget | null {
  if (!v) return { userId: null, department: null };
  if (v.startsWith("u:") && v.length > 2) return { userId: v.slice(2), department: null };
  if (v.startsWith("d:")) {
    const d = v.slice(2).trim();
    return d && d.length <= 80 ? { userId: null, department: d } : null;
  }
  return null;
}

/**
 * Vorschlag „nach Abteilung" je Abschnitt (Gliederung der Vorlage). Der Admin
 * passt danach nur noch an. Reihenfolge der Regeln = Vorrang.
 */
const SUGGESTIONS: [RegExp, string][] = [
  [/company fundamentals/, "Finance"],
  [/sustainability management|responsibility for/, "Sustainability / ESG"],
  [/incidents/, "Legal / Compliance"],
  [/^regulatory/, "Legal / Compliance"],
  [/data security|cyber/, "IT / Security"],
  [/board/, "Management"],
  [/^governance/, "Management"],
  // \bdiversity: „biodiversity" gehört nicht zu HR.
  [/gender pay|pay equality|^social|\bdiversity|employment|employee|health|human rights/, "HR / People"],
  [/un global compact|ungc|oecd|lack of processes|violations/, "Legal / Compliance"],
  [/fossil fuel|controversial weapons/, "Management"],
  [/energy|water|waste|environmental management|emissions to water|hazardous/, "Operations"],
  [/ghg|climate|carbon|biodiversity|^environmental/, "Sustainability / ESG"],
];

export function suggestedDepartment(section: string[]): string {
  const path = section.join(" › ").toLowerCase();
  for (const [re, dep] of SUGGESTIONS) if (re.test(path)) return dep;
  return "Management";
}
