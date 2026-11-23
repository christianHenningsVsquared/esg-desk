"use client";

import { useActionState } from "react";

import { analyzeImportAction, applyImportAction, type AnalyzeState } from "./actions";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Card, CardBody, CardHeader } from "@components/ui/card";
import { Field, Input, Select } from "@components/ui/field";
import { Notice } from "@components/ui/notice";
import { SubmitButton } from "@components/ui/submit-button";

const STATES: Record<string, { label: string; tone: BadgeTone }> = {
  fill: { label: "New", tone: "green" },
  differs: { label: "Differs", tone: "amber" },
  same: { label: "Same", tone: "muted" },
  invalid: { label: "Not imported", tone: "red" },
  calculated: { label: "Calculated", tone: "muted" },
  master: { label: "Master data", tone: "muted" },
  notAsked: { label: "Not asked", tone: "muted" },
};
const ORDER = ["fill", "differs", "invalid", "same", "master", "calculated", "notAsked"];

/**
 * Import (Firmen-Admins, 2026-10-09): Datei hochladen → Vorschau → ausgewählte
 * Werte als Entwurf übernehmen. Leere Felder sind vorausgewählt, Abweichungen von
 * gespeicherten Antworten nur auf Wunsch.
 */
export function ImportForm({ periods }: { periods: { id: string; label: string }[] }) {
  const [state, analyze] = useActionState<AnalyzeState, FormData>(analyzeImportAction, null);
  const preview = state && !("error" in state) ? state : null;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Upload"
          subtitle="The Invest Europe workbook (.xlsx, filled in with another provider) or the official machine-readable file (MRF 2025/26, .csv). Nothing is saved until you confirm the preview."
        />
        <CardBody>
          <form action={analyze} className="grid gap-4 sm:grid-cols-3 sm:items-end">
            <Field id="file" label="File" required>
              <Input id="file" name="file" type="file" accept=".xlsx,.xlsm,.csv" required />
            </Field>
            <Field id="period_id" label="Survey">
              <Select id="period_id" name="period_id" defaultValue={periods[0]?.id}>
                {periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </Select>
            </Field>
            <div className="flex justify-end">
              <SubmitButton pendingLabel="Reading …">Check file</SubmitButton>
            </div>
          </form>
        </CardBody>
      </Card>

      {state && "error" in state && <Notice tone="error" title="Can't import this file">{state.error}</Notice>}

      {preview && (
        <form action={applyImportAction}>
          <input type="hidden" name="period_id" value={preview.periodId} />
          <input type="hidden" name="file_name" value={preview.fileName} />
          <Card>
            <CardHeader
              title={`Preview — ${preview.fileName}`}
              subtitle={`${preview.source} · survey ${preview.periodLabel} · ${preview.counts.fill} new, ${preview.counts.differs} differ from your saved answers, ${preview.counts.invalid} can't be imported, ${preview.counts.same} unchanged${preview.counts.master ? `, ${preview.counts.master} master data fields kept` : ""}${preview.skipped ? `, ${preview.skipped} marked not available in the file` : ""}${preview.formulas ? `, ${preview.formulas} calculated by formulas in the workbook (not imported)` : ""}. Imported values are saved as drafts — check them in the ESG survey and submit as usual.`}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-left text-[11px] uppercase tracking-wider text-neutral-400">
                    <th className="w-10 px-5 py-2" />
                    <th className="px-3 py-2 font-medium">Code</th>
                    <th className="px-3 py-2 font-medium">Question</th>
                    <th className="px-3 py-2 font-medium">From the file</th>
                    <th className="px-3 py-2 font-medium">Saved now</th>
                    <th className="px-5 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {preview.items
                    .slice()
                    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))
                    .map((i) => {
                      const selectable = i.state === "fill" || i.state === "differs";
                      return (
                        <tr key={i.ref} className={`align-top ${i.state === "differs" ? "bg-amber-50/40" : ""}`}>
                          <td className="px-5 py-2">
                            {selectable && (
                              <>
                                <input type="checkbox" name="take" value={i.ref} defaultChecked={i.state === "fill"} aria-label={`Import ${i.ref}`} className="h-4 w-4 rounded border-neutral-300" />
                                <input type="hidden" name={`raw:${i.ref}`} value={i.raw} />
                              </>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-neutral-500">{i.ref}</td>
                          <td className="px-3 py-2 text-neutral-800">{i.question || <span className="text-neutral-400">—</span>}</td>
                          <td className="px-3 py-2 font-medium text-neutral-900">{i.newDisplay}</td>
                          <td className="px-3 py-2 text-neutral-500">{i.oldDisplay ?? "—"}</td>
                          <td className="px-5 py-2">
                            <Badge tone={STATES[i.state].tone}>{STATES[i.state].label}</Badge>
                            {i.reason && <span className="ml-2 text-xs text-neutral-500">{i.reason}</span>}
                            {i.state === "notAsked" && <span className="ml-2 text-xs text-neutral-500">Not asked by your investors — ignored</span>}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
            <CardBody className="flex items-center justify-end gap-3 border-t border-neutral-100">
              <span className="text-xs text-neutral-500">New answers are preselected; tick “Differs” rows to overwrite your saved answer.</span>
              <SubmitButton pendingLabel="Importing …">Import selected as drafts</SubmitButton>
            </CardBody>
          </Card>
        </form>
      )}
    </div>
  );
}
