import Link from "next/link";

import { Badge } from "@components/ui/badge";
import { MatrixToggle } from "@components/ui/matrix-toggle";
import { IE_ROW, cellName, frameworkEligibleForFund, type MatrixCell } from "@lib/framework-matrix";
import { PC_TIER_TONES, type OrgUnitRow, type PcTier } from "@lib/db/types";
import { tierName, type LatestFte } from "@lib/size-class";
import { tierRange, type IeVersion } from "@lib/templates/invest-europe";

export type MatrixFramework = {
  id: string; name: string; ownerId: string | null; isTemplate: boolean; count: number;
};

/**
 * Matrix Rahmenwerk x (Fonds, Firma). Zeilen: Invest-Europe-Vorlage für Portfoliofirmen (Standard:
 * alles angehakt), dann die wählbaren Zusatz-Rahmenwerke (Standard: nichts angehakt). Spalten:
 * Manager, Fonds, Firma; eine Firma in zwei Fonds steht unter jedem Fonds einzeln. Ein Zusatz-
 * Rahmenwerk lässt sich nur dort anhaken, wo es zulässig ist (fondseigen: nur dieser Fonds;
 * Manager-eigen: dessen Fonds; gemeinsam: alle). Kästchen heißen `m_<rahmenwerk>_<fonds>_<firma>`.
 * Die Kopfzellen (Manager, Fonds) und die Zeilentitel schalten ganze Gruppen.
 */
export function FrameworkMatrix({
  groups, frameworks, ieVersion, excluded, extraTicked, ftes,
}: {
  groups: { gp: { id: string; name: string }; funds: { fund: OrgUnitRow; companies: OrgUnitRow[] }[] }[];
  frameworks: MatrixFramework[];
  ieVersion: IeVersion;
  excluded: Set<string>;
  extraTicked: MatrixCell[];
  ftes: Map<string, LatestFte>;
}) {
  const ticked = new Set(extraTicked.map((c) => `${c.fw}|${c.fund}|${c.company}`));
  const rows: { id: string; label: string; hint: string }[] = [
    { id: IE_ROW, label: `Invest Europe ${ieVersion} — Portfolio Company`, hint: "size class sets the questions" },
    ...frameworks.map((f) => ({
      id: f.id,
      label: f.name,
      hint: `${f.count} questions per company · ${f.ownerId === null ? "shared" : "own framework"}`,
    })),
  ];
  const th = "border-b border-line px-2 py-1.5 text-left align-bottom text-label uppercase text-ink-muted";

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-body-sm">
        <thead className="bg-surface-sunken">
          <tr>
            <th rowSpan={3} className={`${th} sticky left-0 z-10 min-w-56 bg-surface-sunken pl-5`}>Framework</th>
            {groups.map((g) => (
              <th key={g.gp.id} colSpan={g.funds.reduce((a, f) => a + Math.max(f.companies.length, 1), 0)} className={`${th} border-l border-line`}>
                <MatrixToggle gp={g.gp.id} label={g.gp.name} />
              </th>
            ))}
          </tr>
          <tr>
            {groups.flatMap((g) =>
              g.funds.map(({ fund, companies }) => (
                <th key={fund.id} colSpan={Math.max(companies.length, 1)} className={`${th} border-l border-line normal-case text-ink`}>
                  <MatrixToggle fund={fund.id} gp={g.gp.id} label={fund.name} />
                </th>
              )),
            )}
          </tr>
          <tr>
            {groups.flatMap((g) =>
              g.funds.flatMap(({ fund, companies }) =>
                companies.length === 0
                  ? [<th key={`${fund.id}-none`} className={`${th} border-l border-line normal-case font-normal text-caution`}>no active companies</th>]
                  : companies.map((c, i) => {
                      const f = ftes.get(c.id);
                      const stale = f && f.suggested !== c.pc_tier;
                      return (
                        <th key={`${fund.id}-${c.id}`} className={`${th} min-w-32 max-w-40 normal-case font-normal text-ink ${i === 0 ? "border-l border-line" : ""}`}>
                          {/* Name umbrechen statt abschneiden (üblich zwei Zeilen; ohne die Sperrung der Kopfzeile passt mehr in die
                              Spalte); Größenklasse ohne FTE-Spanne, die steht im Tooltip (2026-11-26). */}
                          <span className="block break-words tracking-normal">{c.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1">
                            {c.pc_tier ? (
                              <span title={tierRange(c.pc_tier as PcTier, ieVersion)}>
                                <Badge tone={PC_TIER_TONES[c.pc_tier as PcTier]}>{tierName(c.pc_tier as PcTier)}</Badge>
                              </span>
                            ) : (
                              <Badge tone="neutral">no size class</Badge>
                            )}
                            {stale && (
                              <span
                                className="text-caution"
                                title={`Last reported ${f.fte.toLocaleString("en-GB")} FTE (${f.periodLabel}) → ${tierName(f.suggested)}. Change the size class under Portfolio & Scope.`}
                              >
                                check size
                              </span>
                            )}
                          </span>
                        </th>
                      );
                    }),
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const fw = row.id === IE_ROW ? null : frameworks.find((f) => f.id === row.id)!;
            return (
              <tr key={row.id} className="border-b border-line">
                <th scope="row" className="sticky left-0 z-10 bg-surface-raised py-2 pl-5 pr-3 text-left font-normal">
                  <MatrixToggle fw={row.id} label={row.label} className="font-medium text-ink" />
                  <span className="block text-ink-muted">{row.hint}</span>
                </th>
                {groups.flatMap((g) =>
                  g.funds.flatMap(({ fund, companies }) => {
                    if (companies.length === 0) return [<td key={`${fund.id}-none`} className="border-l border-line" />];
                    const eligible = fw === null || frameworkEligibleForFund(fw, { id: fund.id, managerId: fund.manager_id });
                    return companies.map((c, i) => {
                      const cell = { fw: row.id, fund: fund.id, company: c.id };
                      const border = i === 0 ? "border-l border-line" : "";
                      if (!eligible) {
                        return (
                          <td key={`${fund.id}-${c.id}`} className={`px-2 py-2 text-center text-ink-muted ${border}`} title="This framework belongs to another fund or manager.">
                            <span aria-hidden>–</span>
                            <span className="sr-only">not available for this fund</span>
                          </td>
                        );
                      }
                      const on = row.id === IE_ROW ? !excluded.has(`${fund.id}_${c.id}`) : ticked.has(`${row.id}|${fund.id}|${c.id}`);
                      return (
                        <td key={`${fund.id}-${c.id}`} className={`px-2 py-2 text-center ${border}`}>
                          <input
                            type="checkbox"
                            data-m
                            data-m-fw={row.id}
                            data-m-fund={fund.id}
                            data-m-gp={g.gp.id}
                            name={cellName(cell)}
                            defaultChecked={on}
                            aria-label={`${row.label}: ${c.name} (${fund.name})`}
                            className="h-4 w-4 rounded-sm border-line-strong"
                          />
                        </td>
                      );
                    });
                  }),
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function InactiveHoldings({ fund, names, href }: { fund: string; names: string[]; href: string }) {
  if (names.length === 0) return null;
  return (
    <p className="text-body-sm text-ink-muted">
      {fund}: cannot be asked (exited or inactive): {names.join(", ")}.{" "}
      <Link href={href} className="text-link underline-offset-2 hover:underline">Edit portfolio</Link>
    </p>
  );
}
