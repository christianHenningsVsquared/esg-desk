import * as React from "react";
import { cn } from "./cn";

export interface DataTableColumn<Row> {
  key: string;
  /** Put the unit here, not in every cell: "Scope 1+2 (tCO2e)". */
  label: string;
  align?: "left" | "right";
  muted?: boolean;
  render?: (row: Row) => React.ReactNode;
}

export interface DataTableProps<Row> {
  columns: DataTableColumn<Row>[];
  rows: Row[];
  /** Screen-reader caption. */
  caption?: string;
  getRowKey?: (row: Row, index: number) => React.Key;
  className?: string;
}

/** Numbers right-aligned in mono with tabular figures. Scrolls horizontally inside its own frame. */
export function DataTable<Row extends Record<string, unknown>>({ columns, rows, caption, getRowKey, className }: DataTableProps<Row>) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border border-line bg-surface-raised", className)}>
      <table className="w-full border-collapse text-body-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn("whitespace-nowrap bg-surface-sunken px-4 py-2 text-label uppercase text-ink-muted", c.align === "right" ? "text-right" : "text-left")}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={getRowKey ? getRowKey(r, i) : i} className="hover:[&>td]:bg-brand-soft">
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cn(
                    "border-t border-line px-4 py-2.5 align-middle",
                    c.align === "right" && "text-right font-mono tabular-nums",
                    c.muted ? "text-ink-muted" : "text-ink",
                  )}
                >
                  {c.render ? c.render(r) : (r[c.key] as React.ReactNode)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
