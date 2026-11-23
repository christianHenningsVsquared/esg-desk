// Rahmenwerk x (Fonds, Firma)-Matrix der New campaign (Schritt 4).
//
// Reine Logik ohne Datenbank und ohne Next: Formularnamen lesen, den Zustand für die
// Adresse ein- und auslesen, jede eingereichte Zelle gegen die Stammdaten prüfen.
// Der Server vertraut dem Formular nie, `validateMatrix` läuft im Versand noch einmal.
//
// Zelle = (Rahmenwerk, Fonds, Firma). Die Zeile `ie` ist die Invest-Europe-Vorlage für
// Portfoliofirmen (Standard: alles angehakt); jede andere Zeile ist ein Zusatz-Rahmenwerk
// (Standard: nichts angehakt). Eine Firma, die in keiner Zeile angehakt ist, wird nicht gefragt.

/** Zeilenschlüssel der Invest-Europe-Vorlage (Portfoliofirmen). */
export const IE_ROW = "ie";

export type MatrixCell = { fw: string; fund: string; company: string };

/** Feldname des Kästchens: `m_<rahmenwerk>_<fonds>_<firma>`. Ids enthalten keinen Unterstrich. */
export function cellName(c: MatrixCell): string {
  return `m_${c.fw}_${c.fund}_${c.company}`;
}

export function parseCellName(name: string): MatrixCell | null {
  const parts = name.split("_");
  if (parts.length !== 4 || parts[0] !== "m" || !parts[1] || !parts[2] || !parts[3]) return null;
  return { fw: parts[1], fund: parts[2], company: parts[3] };
}

const key = (c: MatrixCell) => `${c.fw}|${c.fund}|${c.company}`;

/** Alle angehakten Kästchen aus den Formularfeldnamen; fremde Felder und Doppelte entfallen. */
export function parseMatrixNames(names: string[]): MatrixCell[] {
  const seen = new Set<string>();
  const out: MatrixCell[] = [];
  for (const n of names) {
    const c = parseCellName(n);
    if (!c || seen.has(key(c))) continue;
    seen.add(key(c));
    out.push(c);
  }
  return out;
}

// ─── Adresse ─────────────────────────────────────────────────────────────

/**
 * Die Invest-Europe-Zeile steht als Abwahl in der Adresse (`ex`, Paare fondsId_firmenId):
 * meist leer, und neu hinzugekommene Beteiligungen sind dann automatisch dabei.
 */
export function exclusionsFor(allPairs: string[], ieCells: MatrixCell[]): string[] {
  const ticked = new Set(ieCells.filter((c) => c.fw === IE_ROW).map((c) => `${c.fund}_${c.company}`));
  return [...new Set(allPairs)].filter((p) => !ticked.has(p));
}

/** Zusatz-Rahmenwerke stehen als Anwahl in der Adresse (`xm`): `rahmenwerk~fonds~firma.firma,...`. */
export function encodeExtras(cells: MatrixCell[]): string {
  const groups = new Map<string, Set<string>>();
  for (const c of cells) {
    if (c.fw === IE_ROW) continue;
    const g = `${c.fw}~${c.fund}`;
    if (!groups.has(g)) groups.set(g, new Set());
    groups.get(g)!.add(c.company);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, cs]) => `${g}~${[...cs].sort().join(".")}`)
    .join(",");
}

export function decodeExtras(s: string | undefined | null): MatrixCell[] {
  const out: MatrixCell[] = [];
  for (const group of (s ?? "").split(",")) {
    const [fw, fund, companies] = group.split("~");
    if (!fw || !fund || !companies) continue;
    for (const company of companies.split(".")) if (company) out.push({ fw, fund, company });
  }
  return out;
}

/** Grenze, ab der `xm` nicht mehr sicher in eine Adresse passt (Proxys kappen bei ca. 8 KB). */
export const MAX_EXTRAS_PARAM_LENGTH = 6000;

// ─── Berechtigung und Prüfung ────────────────────────────────────────────

/**
 * Darf das Zusatz-Rahmenwerk für diesen Fonds angehakt werden? Eigene des Fonds, eigene des
 * Managers (für alle seine Fonds) und gemeinsame, nicht fest verankerte (Vorlagen) für alle.
 */
export function frameworkEligibleForFund(
  fw: { ownerId: string | null; isTemplate: boolean },
  fund: { id: string; managerId: string | null },
): boolean {
  if (fw.ownerId === null) return !fw.isTemplate;
  return fw.ownerId === fund.id || (fund.managerId !== null && fw.ownerId === fund.managerId);
}

export type MatrixContext = {
  /** Im Assistenten gewählte Fonds. */
  funds: { id: string; managerId: string | null }[];
  /** Aktive Beteiligungen je Fonds: Firmen-Ids (Beteiligung und Firma aktiv). */
  holdings: Record<string, string[]>;
  /** Zusatz-Rahmenwerke, die zur Auswahl stehen (aktiv, mit Fragen), nach Id. */
  frameworks: Record<string, { ownerId: string | null; isTemplate: boolean }>;
};

export type RejectReason = "fund_not_selected" | "company_not_held" | "framework_not_eligible";

export function validateMatrix(
  cells: MatrixCell[],
  ctx: MatrixContext,
): { valid: MatrixCell[]; rejected: { cell: MatrixCell; reason: RejectReason }[] } {
  const fundById = new Map(ctx.funds.map((f) => [f.id, f]));
  const held = new Map(Object.entries(ctx.holdings).map(([f, cs]) => [f, new Set(cs)]));
  const valid: MatrixCell[] = [];
  const rejected: { cell: MatrixCell; reason: RejectReason }[] = [];
  for (const cell of cells) {
    const fund = fundById.get(cell.fund);
    let reason: RejectReason | null = null;
    if (!fund) reason = "fund_not_selected";
    else if (!held.get(cell.fund)?.has(cell.company)) reason = "company_not_held";
    else if (cell.fw !== IE_ROW) {
      const fw = ctx.frameworks[cell.fw];
      if (!fw || !frameworkEligibleForFund(fw, fund)) reason = "framework_not_eligible";
    }
    if (reason) rejected.push({ cell, reason });
    else valid.push(cell);
  }
  return { valid, rejected };
}

/**
 * Versandumfang: Invest-Europe-Zeile = aktive Beteiligungen der gewählten Fonds minus Abwahl
 * (`excluded`, Paare fondsId_firmenId), dazu die angehakten Zusatzzellen. Alles läuft durch
 * `validateMatrix`; `rejected` ist nicht leer, wenn das Formular veraltet oder manipuliert war.
 */
export function resolveScope(input: { ctx: MatrixContext; excluded: Set<string>; extras: MatrixCell[] }) {
  const ie: MatrixCell[] = [];
  for (const f of input.ctx.funds) {
    for (const company of input.ctx.holdings[f.id] ?? []) {
      if (!input.excluded.has(`${f.id}_${company}`)) ie.push({ fw: IE_ROW, fund: f.id, company });
    }
  }
  const { valid, rejected } = validateMatrix([...ie, ...input.extras], input.ctx);

  const ieByFund = new Map<string, string[]>();
  const extraByFw = new Map<string, Map<string, string[]>>();
  const askedByFund = new Map<string, Set<string>>();
  for (const c of valid) {
    let target = ieByFund;
    if (c.fw !== IE_ROW) {
      if (!extraByFw.has(c.fw)) extraByFw.set(c.fw, new Map());
      target = extraByFw.get(c.fw)!;
    }
    target.set(c.fund, [...(target.get(c.fund) ?? []), c.company]);
    if (!askedByFund.has(c.fund)) askedByFund.set(c.fund, new Set());
    askedByFund.get(c.fund)!.add(c.company);
  }
  return { ieByFund, extraByFw, askedByFund, rejected };
}

// ─── Manager (GP) ────────────────────────────────────────────────────────

/** Kommagetrennte Id-Liste aus der Adresse (`gp`, `fund`, `ex`), ohne Leere und Doppelte. */
export function parseIdList(v: string | null | undefined): string[] {
  return [...new Set((v ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
}

/**
 * Fonds, die zu keinem der gewählten Manager gehören. Ohne gewählten Manager ("Continue without
 * manager") ist jeder Fonds zulässig, dann bleibt die Liste leer.
 */
export function fundsOutsideManagers(
  funds: { id: string; managerId: string | null }[],
  managerIds: string[],
): string[] {
  if (managerIds.length === 0) return [];
  const sel = new Set(managerIds);
  return funds.filter((f) => !f.managerId || !sel.has(f.managerId)).map((f) => f.id);
}

/** Manager-Ids, die weder bekannt noch aktiv noch vom Typ Manager sind. */
export function invalidManagers(
  managerIds: string[],
  units: { id: string; kind: string; is_active: boolean }[],
): string[] {
  const ok = new Set(units.filter((u) => u.kind === "manager" && u.is_active).map((u) => u.id));
  return managerIds.filter((id) => !ok.has(id));
}

/** Vereinigung mehrerer Listen (z. B. PAI-Standardindikatoren der Manager), stabil sortiert. */
export function unionLists(lists: string[][]): string[] {
  return [...new Set(lists.flat())].sort();
}
