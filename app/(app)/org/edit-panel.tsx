import Link from "next/link";

import { createOrgUnitAction, setOrgUnitActiveAction, updateOrgUnitAction } from "./actions";
import { Badge } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Field, Input, Select } from "@components/ui/field";
import { CountrySelect, NaceSelect } from "@components/ui/master-selects";
import { ID_SYSTEMS, MASTER_FIELD_LABELS } from "@lib/company-id";
import { KIND_LABELS_EN } from "@lib/org-labels";
import { PC_TIERS, PC_TIER_LABELS, type OrgUnitHistoryRow, type OrgUnitRow } from "@lib/db/types";

/**
 * Bearbeiten direkt in der Liste „Organisation" — ersetzt
 * die frühere Detailseite /org/<id>. Stammdaten, bei Firmen dazu Untereinheiten
 * und die Stammdaten-Historie; Beteiligungen stehen in „Portfolio & Scope",
 * Mitglieder und Rechte in „Team & Access".
 */
export function EditPanel({
  unit: u,
  managers,
  subUnits,
  history,
  changedBy,
  depth,
  operator = false,
  fundTag = "",
}: {
  /** Betreiber: darf die erlaubten E-Mail-Domains eines Managers setzen. */
  operator?: boolean;
  /** Eigenes Kürzel des Fonds (nur Fonds). */
  fundTag?: string;
  unit: OrgUnitRow;
  managers: OrgUnitRow[];
  subUnits: OrgUnitRow[];
  history: OrgUnitHistoryRow[];
  changedBy: (h: OrgUnitHistoryRow) => string;
  depth: number;
}) {
  const isRootCompany = u.kind === "company" && !u.parent_id;
  const canHaveSubUnits = u.kind === "company" || u.kind === "business_unit";
  return (
    <li className="bg-neutral-50/70 px-5 py-4" style={{ paddingLeft: 20 + depth * 20 }}>
      <div className="rounded-xl border border-neutral-200 bg-white">
        <div className="flex items-center gap-3 border-b border-neutral-100 px-4 py-2.5">
          <p className="flex-1 text-sm font-semibold text-neutral-900">
            Edit {KIND_LABELS_EN[u.kind].toLowerCase()} · <span className="font-normal text-neutral-500">{u.name}</span>
          </p>
          <form action={setOrgUnitActiveAction}>
            <input type="hidden" name="id" value={u.id} />
            <input type="hidden" name="active" value={u.is_active ? "false" : "true"} />
            <Button type="submit" variant={u.is_active ? "danger" : "secondary"} className="h-8 px-3 text-xs">
              {u.is_active ? "Deactivate" : "Reactivate"}
            </Button>
          </form>
          <Link href="/org" scroll={false} className="text-xs text-neutral-500 hover:text-neutral-900 hover:underline">
            Close
          </Link>
        </div>

        <form action={updateOrgUnitAction} className="grid gap-4 p-4 sm:grid-cols-2">
          <input type="hidden" name="id" value={u.id} />
          <Field id="e_name" label="Name" required>
            <Input id="e_name" name="name" required maxLength={200} defaultValue={u.name} />
          </Field>
          <Field id="e_country" label={isRootCompany ? "Country of domicile" : "Country"}>
            <CountrySelect id="e_country" defaultValue={u.country_code} />
          </Field>
          {isRootCompany && (
            <>
              <Field id="e_idsys" label="Identification system" required>
                <Select id="e_idsys" name="id_system" required defaultValue={u.id_system ?? ""}>
                  <option value="" disabled>— select —</option>
                  {ID_SYSTEMS.map((s) => (
                    <option key={s.code} value={s.code}>{s.label}</option>
                  ))}
                </Select>
              </Field>
              <Field
                id="e_idnum"
                label="Identifier"
                required
                hint="Unique across the platform. A change applies to all investors in this company and is logged in the history."
              >
                <Input id="e_idnum" name="id_number" required maxLength={60} defaultValue={u.id_number ?? ""} placeholder="DEK1101R.HRB12345" />
              </Field>
            </>
          )}
          {u.kind === "company" && (
            <>
              <Field id="e_nace" label="NACE Rev. 2.1 class">
                <NaceSelect id="e_nace" defaultValue={u.sector_nace} />
              </Field>
              <Field id="e_tier" label="Size class (Invest Europe)" hint="Also editable under Portfolio & Scope.">
                <Select id="e_tier" name="pc_tier" defaultValue={u.pc_tier ?? ""}>
                  <option value="">— not set —</option>
                  {PC_TIERS.map((t) => (
                    <option key={t} value={t}>{PC_TIER_LABELS[t]}</option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          {u.kind === "fund" && (
            <Field id="e_short_name" label="Short name" hint="Your own tag, e.g. Fund I — shown instead of the legal name in your lists. Only your team sees it.">
              <Input id="e_short_name" name="short_name" maxLength={20} placeholder="e.g. Fund I" defaultValue={fundTag} />
            </Field>
          )}
          {u.kind === "fund" && (
            <Field id="e_manager" label="Manager (GP)" hint="Which manager manages this fund is set here only.">
              <Select id="e_manager" name="manager_id" defaultValue={u.manager_id ?? ""}>
                <option value="">— none —</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </Field>
          )}
          {u.kind === "manager" &&
            (operator ? (
              <Field id="e_domains" label="Allowed email domains" hint="Admins of this manager can only invite colleagues with these domains, e.g. example.com. Empty = no restriction.">
                <Input id="e_domains" name="email_domains" defaultValue={(u.email_domains ?? []).join(", ")} placeholder="example.com" />
              </Field>
            ) : (
              <Field id="e_domains_ro" label="Allowed email domains" hint="Set by the platform operator.">
                <Input id="e_domains_ro" disabled defaultValue={(u.email_domains ?? []).join(", ") || "no restriction"} />
              </Field>
            ))}
          {u.parent_id && (
            <Field id="e_pct" label="Stake held by the parent unit in %">
              <Input id="e_pct" name="ownership_pct" inputMode="decimal" defaultValue={u.ownership_pct ?? ""} />
            </Field>
          )}
          <div className="flex items-end justify-end sm:col-span-2">
            <Button type="submit">Save</Button>
          </div>
        </form>

        {canHaveSubUnits && (
          <div className="border-t border-neutral-100 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Sub-units</p>
            <p className="mb-2 text-xs text-neutral-500">
              Subsidiaries, business units and sites. Their values roll up into this company&apos;s figures.
            </p>
            {subUnits.length > 0 && (
              <ul className="mb-3 space-y-1">
                {subUnits.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-sm text-neutral-800">
                    <span>{c.name}</span>
                    <Badge tone="muted">{KIND_LABELS_EN[c.kind]}</Badge>
                    {c.ownership_pct !== null && <span className="text-xs text-neutral-500">{c.ownership_pct}%</span>}
                    {!c.is_active && <Badge tone="muted">inactive</Badge>}
                  </li>
                ))}
              </ul>
            )}
            <form action={createOrgUnitAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="parent_id" value={u.id} />
              <div className="w-48">
                <Field id="sub_kind" label="Type">
                  <Select id="sub_kind" name="kind" defaultValue="business_unit">
                    {u.kind === "company" && <option value="company">Subsidiary</option>}
                    <option value="business_unit">Business unit</option>
                    <option value="site">Site</option>
                  </Select>
                </Field>
              </div>
              <div className="w-60">
                <Field id="sub_name" label="Name" required>
                  <Input id="sub_name" name="name" required maxLength={200} />
                </Field>
              </div>
              <div className="w-32">
                <Field id="sub_pct" label="Stake in %">
                  <Input id="sub_pct" name="ownership_pct" inputMode="decimal" placeholder="100" />
                </Field>
              </div>
              <Button type="submit" variant="secondary">Add</Button>
            </form>
          </div>
        )}

        {isRootCompany && (
          <details className="border-t border-neutral-100 px-4 py-3">
            <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Master data history ({history.length})
            </summary>
            <p className="mt-1 text-xs text-neutral-500">
              Including corrections the company submits in the ESG survey. Changes by other investors show as “another investor”.
            </p>
            {history.length === 0 ? (
              <p className="mt-2 text-sm text-neutral-500">No changes yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-neutral-100">
                {history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="w-32 shrink-0 font-mono text-xs text-neutral-500">{h.changed_at.slice(0, 16).replace("T", " ")}</span>
                    <span className="w-28 shrink-0 font-medium text-neutral-800">{MASTER_FIELD_LABELS[h.field] ?? h.field}</span>
                    <span className="min-w-0 flex-1 text-neutral-700">
                      <span className="text-neutral-400 line-through">{h.old_value ?? "—"}</span> → {h.new_value ?? "—"}
                    </span>
                    <span className="text-xs text-neutral-500">
                      {changedBy(h)}
                      {h.source === "survey" ? " · from the ESG survey" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>
        )}
      </div>
    </li>
  );
}
