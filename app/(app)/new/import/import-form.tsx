"use client";

import { useActionState } from "react";

import { analyzeTenantImportAction, applyTenantImportAction, type ImportBlock, type TenantAnalyzeState } from "./actions";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { SubmitButton } from "@components/ui/submit-button";

const STATES: Record<string, { label: string; tone: BadgeTone }> = {
  fill: { label: "New", tone: "green" },
  differs: { label: "Changed", tone: "amber" },
  same: { label: "Same", tone: "muted" },
  covered: { label: "Company answer used", tone: "muted" },
  invalid: { label: "Not importable", tone: "red" },
  calculated: { label: "Calculated", tone: "muted" },
  master: { label: "Master data", tone: "muted" },
  unknown: { label: "Unknown reference", tone: "muted" },
  duplicate: { label: "Duplicate", tone: "muted" },
};
const ORDER = ["fill", "differs", "invalid", "covered", "same", "duplicate", "master", "calculated", "unknown"];

/**
 * Import durch den VC: Mappe hochladen → je Firma (Spalte aus
 * Blatt 4), Fonds und GP zuordnen und prüfen → als eigene Daten übernehmen.
 */
export function TenantImportForm({ periodId, fundParam }: { periodId: string; fundParam: string }) {
  const [state, analyze] = useActionState<TenantAnalyzeState, FormData>(analyzeTenantImportAction, null);
  const preview = state && !("error" in state) ? state : null;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Upload"
          subtitle="The filled Invest Europe 2025 workbook of the fund — sheet 4 (one column per portfolio company), sheet 5 (fund level) and sheet 6 (GP level) are read. Nothing is saved until you confirm."
        />
        <CardBody>
          <form action={analyze} className="flex flex-wrap items-end gap-4">
            <input type="hidden" name="period" value={periodId} />
            <input type="hidden" name="fund" value={fundParam} />
            <div className="min-w-72 flex-1">
              <Field id="file" label="Workbook" required>
                <Input id="file" name="file" type="file" accept=".xlsx,.xlsm" required />
              </Field>
            </div>
            <SubmitButton pendingLabel="Reading …">Check file</SubmitButton>
          </form>
        </CardBody>
      </Card>

      {state && "error" in state && <Notice tone="error" title="Can't import this file">{state.error}</Notice>}

      {preview && (
        <form action={applyTenantImportAction} className="space-y-4">
          <input type="hidden" name="period" value={preview.periodId} />
          <input type="hidden" name="fund" value={preview.fundParam} />
          <input type="hidden" name="file_name" value={preview.fileName} />
          <Card>
            <CardHeader
              title={`Preview — ${preview.fileName}`}
              subtitle={`${preview.periodLabel} · ${preview.blocks.filter((b) => b.unitId).length} of ${preview.blocks.length} columns matched. Check the assignment; unmatched columns are skipped unless you pick a company. Imported values count as approved for your reports, PAI and exports — the companies and other investors don't see them.`}
            />
            <div className="divide-y divide-neutral-100">
              {preview.blocks.map((b) => (
                <BlockRow key={b.key} block={b} preview={preview} />
              ))}
            </div>
            <CardBody className="flex items-center justify-end gap-3 border-t border-neutral-100">
              <span className="text-xs text-neutral-500">Imports the “New” and “Changed” values of the ticked rows.</span>
              <SubmitButton pendingLabel="Importing …">Import selected</SubmitButton>
            </CardBody>
          </Card>
        </form>
      )}
    </div>
  );
}

function BlockRow({ block: b, preview }: { block: ImportBlock; preview: NonNullable<Exclude<TenantAnalyzeState, { error: string }>> }) {
  const take = b.items.filter((i) => (i.state === "fill" || i.state === "differs") && i.metricId);
  const options =
    b.level === "pc"
      ? preview.companies
      : b.level === "fund"
        ? preview.funds
        : preview.gp
          ? [preview.gp]
          : [];
  return (
    <div className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="checkbox"
          name="take"
          value={b.key}
          defaultChecked={Boolean(b.unitId) && take.length > 0}
          disabled={take.length === 0}
          aria-label={`Import ${b.name ?? b.label}`}
          className="h-4 w-4 rounded border-neutral-300"
        />
        <input type="hidden" name={`rows:${b.key}`} value={JSON.stringify(take.map((i) => [i.metricId, i.raw]))} />
        <span className="w-16 shrink-0 font-mono text-[11px] text-neutral-400">{b.label}</span>
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-medium text-neutral-900">{b.name ?? (b.level === "pc" ? "—" : b.label)}</span>
          {b.identifier && <span className="ml-2 text-xs text-neutral-500">{b.identifier}</span>}
        </span>
        <span className="w-72 shrink-0">
          <label htmlFor={`unit-${b.key}`} className="sr-only">Assign {b.name ?? b.label} to</label>
          <Select id={`unit-${b.key}`} name={`unit:${b.key}`} compact defaultValue={b.unitId ?? ""} className="w-full">
            <option value="">— skip —</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </Select>
        </span>
        <span className="flex w-56 shrink-0 flex-wrap justify-end gap-1">
          {b.counts.fill > 0 && <Badge tone="green">{b.counts.fill} new</Badge>}
          {b.counts.differs > 0 && <Badge tone="amber">{b.counts.differs} changed</Badge>}
          {b.counts.invalid > 0 && <Badge tone="red">{b.counts.invalid} not importable</Badge>}
          {b.counts.same + b.counts.covered > 0 && <Badge tone="muted">{b.counts.same + b.counts.covered} unchanged</Badge>}
        </span>
      </div>
      {b.matchedBy === "name" && <p className="ml-7 mt-1 text-xs text-amber-700">Matched by name only — please check.</p>}
      <details className="ml-7 mt-1">
        <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-900">Show values</summary>
        <table className="mt-2 w-full text-xs">
          <tbody className="divide-y divide-neutral-100">
            {b.items
              .slice()
              .sort((x, y) => ORDER.indexOf(x.state) - ORDER.indexOf(y.state))
              .map((i, n) => (
                <tr key={`${i.ref}-${n}`} className="align-top">
                  <td className="w-20 py-1 pr-2 font-mono text-neutral-500">{i.ref}</td>
                  <td className="py-1 pr-2 text-neutral-800">{i.question || "—"}</td>
                  <td className="py-1 pr-2 font-medium text-neutral-900">{i.display}</td>
                  <td className="py-1 pr-2 text-neutral-500">{i.old ?? ""}</td>
                  <td className="py-1">
                    <Badge tone={STATES[i.state].tone}>{STATES[i.state].label}</Badge>
                    {i.reason && <span className="ml-2 text-neutral-500">{i.reason}</span>}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
