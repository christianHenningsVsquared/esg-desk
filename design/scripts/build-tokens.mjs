// Regenerates src/styles/esg-tokens.css from tokens/tokens.json.
// Usage: node esg-design-kit/scripts/build-tokens.mjs [tokens.json] [out.css]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] ?? resolve(here, "../tokens/tokens.json");
const out = process.argv[3] ?? resolve(here, "../src/styles/esg-tokens.css");
const t = JSON.parse(readFileSync(src, "utf8"));

const val = (x, th) => {
  const v = typeof x.value === "string" ? x.value : x.value[th] ?? x.value.light;
  return v.replace(/\{(.+?)\}/g, "var(--$1)");
};
const all = [...t.color.tokens, ...(t.shadow?.tokens ?? [])];
const themed = all.filter((x) => typeof x.value !== "string");
const lines = (list, th, ind) => list.map((x) => `${ind}--${x.name}: ${val(x, th)};`).join("\n");
const plain = (list) => list.map((x) => `  --${x.name}: ${x.value};`).join("\n");

const css = `/* ESG Tool — design tokens. GENERATED from tokens/tokens.json. Do not edit values here; edit tokens.json and regenerate.
   Theme model: light on :root; dark via OS preference unless data-theme="light"; data-theme="dark" forces dark. */

:root {
${lines(all, "light", "  ")}

  /* spacing (4px grid) */
${plain(t.spacing.tokens)}

  /* radius */
${plain(t.radius.tokens)}

  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
${lines(themed, "dark", "    ")}
    color-scheme: dark;
  }
}

:root[data-theme="dark"] {
${lines(themed, "dark", "  ")}
  color-scheme: dark;
}
`;
writeFileSync(out, css);
console.log(`wrote ${out}`);
