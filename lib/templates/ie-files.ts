// Files of the Invest Europe framework that are NOT part of the public source code:
// the official 2025 / 2026 workbooks and the machine-readable-format specification.
// They are copyright Invest Europe (see NOTICE) and are read from disk when needed.
// A missing file never breaks the build or the start of the app; only the feature that
// needs it fails, with IeTemplateMissingError and a message that says what to do.
import "server-only";

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** Path of a file below lib/templates, as shown to the user (forward slashes). */
export function ieTemplateRelPath(rel: string): string {
  return `lib/templates/${rel}`;
}

export class IeTemplateMissingError extends Error {
  readonly relPath: string;
  constructor(rel: string) {
    const relPath = ieTemplateRelPath(rel);
    super(`Invest Europe template not installed: download it from Invest Europe and place it at ${relPath} (see docs/SELF-HOSTING.md)`);
    this.name = "IeTemplateMissingError";
    this.relPath = relPath;
  }
}

function absPath(rel: string): string {
  return path.join(process.cwd(), "lib", "templates", ...rel.split("/"));
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/** Reads a file below lib/templates; throws IeTemplateMissingError when it is not there. */
export async function readIeTemplate(rel: string): Promise<Buffer> {
  try {
    return await readFile(absPath(rel));
  } catch (e) {
    if (isMissing(e)) throw new IeTemplateMissingError(rel);
    throw e;
  }
}

export type MrfSpecRow = { ref: string; id: string; name: string; unit: string; value: string; list: string | null; level: string };
export type MrfListItem = { handle: string; label: string };
export type MrfSpec = {
  version: string;
  levels: Record<"pc" | "fund" | "gp", { rows: MrfSpecRow[]; lists: Record<string, MrfListItem[]> }>;
};

export const MRF_SPEC_FILE = "ie-mrf/spec.json";
let cached: MrfSpec | undefined;

/** The machine-readable-format specification (scripts/mrf-spec.mjs). Throws IeTemplateMissingError. */
export function loadMrfSpec(): MrfSpec {
  if (cached) return cached;
  try {
    cached = JSON.parse(readFileSync(absPath(MRF_SPEC_FILE), "utf8")) as MrfSpec;
    return cached;
  } catch (e) {
    if (isMissing(e)) throw new IeTemplateMissingError(MRF_SPEC_FILE);
    throw e;
  }
}
