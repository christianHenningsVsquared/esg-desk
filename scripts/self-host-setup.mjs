#!/usr/bin/env node
// Guided, re-runnable setup for a self-hosted ESG Desk. Node >= 20, no extra dependencies.
//
//   npm run setup                 first install (asks for what is missing)
//   npm run update                git pull + schema + templates, never touches data
//   node scripts/self-host-setup.mjs --help
//
// What it does (every step is safe to run again):
//   1. checks Node, git and the repo
//   2. collects your Supabase / app / mail values (flags, env, .env.setup, or asks)
//   3. applies db/schema.sql  (psql, or the Supabase Management API, or you paste it)
//   4. exposes the schemas int_esg + iam to the Supabase API and sets the Auth URLs
//      (Management API with an access token, otherwise it tells you the exact clicks)
//   5. creates the owner account (no password: sign-in link by email) and grants it
//   6. imports the Invest Europe 2025/2026 and SFDR PAI templates
//   7. writes .env.local and .env.vercel, prints the Vercel variables
//   8. runs a self-check
//
// Database access: this script does not add a Postgres driver. It uses `psql` if it is
// installed (or a command you give with --psql-cmd), else the Supabase Management API
// (needs a personal access token), else it asks you to paste db/schema.sql into the
// Supabase SQL editor. Everything else goes through Supabase's HTTP APIs.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

import {
  INPUTS, TEMPLATE_IDS, EXPOSED_SCHEMAS, chooseDbMethod, findUserByEmail, formatEnvBlock, generateSecret, isLocalUrl,
  maskSecret, mergeEnv, mergeRedirectList, mergeSchemaList, missingInputs, missingSchemas, normalizeUrl, parseArgs,
  parseEnv, parseImportOutput, projectRefFromUrl, psqlInvocation, summarizeChecks, validateInputs, vercelEnv,
} from "./self-host-lib.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(REPO);
const RAW_ARGV = process.argv.slice(2);
const PULLED = RAW_ARGV.includes("--pulled"); // set when this run was restarted after git pull loaded newer code
const args = parseArgs(RAW_ARGV.filter((a) => a !== "--pulled"));
const UPDATE = Boolean(args.switches.update);
const INTERACTIVE = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !args.switches["non-interactive"];
const IS_WIN = process.platform === "win32";

// ─── output helpers ──────────────────────────────────────────────────────
const say = (s = "") => console.log(s);
const step = (n, title) => say(`\n[${n}] ${title}`);
const ok = (s) => say(`    ok    ${s}`);
const info = (s) => say(`    ..    ${s}`);
const warn = (s) => say(`    WARN  ${s}`);
function die(msg, code = 1) {
  say(`\nSTOP: ${msg}`);
  process.exit(code);
}

if (args.switches.help) {
  say(`ESG Desk self-hosting setup

Usage: node scripts/self-host-setup.mjs [switches] [--flag value ...]

Switches
  --update            git pull, re-apply schema, re-import templates (no data is touched)
  --check-only        only run the checks
  --yes               do not ask for confirmation, continue after manual steps
  --non-interactive   never prompt; fail if a value is missing (for scripts and Claude Code)
  --send-invite       after deploy: ask the app to email the owner a sign-in link
  --skip-templates    skip the template import
  --skip-user         skip creating the owner account
  --show-secrets      print secrets in the Vercel block instead of masking them
  --db-method <m>     auto (default) | psql | api | manual
  --env-file <file>   values file (default .env.setup, ignored by git)

Values (flag, or the variable in the environment / .env.setup / .env.local)
${INPUTS.map((i) => `  --${i.flag.padEnd(18)} ${i.env.padEnd(30)} ${i.label}`).join("\n")}
`);
  process.exit(0);
}
if (args.unknown.length) die(`Unknown argument(s): ${args.unknown.join(" ")}. Try --help.`);

// ─── small utilities ─────────────────────────────────────────────────────
const readEnvFile = (f) => (existsSync(f) ? parseEnv(readFileSync(f, "utf8")) : {});
function run(file, argv, opts = {}) {
  const r = spawnSync(file, argv, { encoding: "utf8", shell: IS_WIN && /^(npm|npx)$/.test(file), ...opts });
  return { status: r.status ?? (r.error ? 127 : 1), stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
}
const has = (cmd, flag = "--version") => run(cmd, [flag]).status === 0;

let rl = null;
async function ask(label, { secret = false, def = "" } = {}) {
  if (!INTERACTIVE) return def;
  rl ??= createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (secret) {
    // Hide the typed characters.
    const orig = rl._writeToOutput;
    process.stdout.write(`    ?  ${label}${def ? ` [${secret ? maskSecret(def) : def}]` : ""}: `);
    rl._writeToOutput = () => {};
    const a = await rl.question("");
    rl._writeToOutput = orig;
    process.stdout.write("\n");
    return a.trim() || def;
  }
  const a = await rl.question(`    ?  ${label}${def ? ` [${def}]` : ""}: `);
  return a.trim() || def;
}
async function confirm(label, def = true) {
  if (args.switches.yes || !INTERACTIVE) return def;
  const a = (await ask(`${label} (${def ? "Y/n" : "y/N"})`)).toLowerCase();
  return a === "" ? def : a.startsWith("y");
}
/** A step only a human can do. Waits for Enter when interactive, else stops with exit code 2. */
async function humanStep(lines) {
  say("");
  for (const l of lines) say(`    >>  ${l}`);
  if (args.switches.yes) return;
  if (!INTERACTIVE) {
    say("\nPAUSED: do the step above, then run the same command again.");
    process.exit(2);
  }
  await ask("Press Enter when done");
}

// ─── 1. preflight ────────────────────────────────────────────────────────
step(1, "Checking your computer");
// The official Invest Europe files are not part of the public source code (see NOTICE).
{
  const IE_FILES = ["lib/templates/invest-europe-2025.xlsx", "lib/templates/invest-europe-2026.xlsx", "lib/templates/ie-mrf/spec.json"];
  const missingIe = IE_FILES.filter((f) => !existsSync(resolve(REPO, f)));
  if (missingIe.length) {
    warn("Invest Europe template files not installed: " + missingIe.join(", "));
    info("The app runs without them. Only the official workbook export, the MRF export and the workbook/MRF import need them.");
    info("Download the ESG reporting template(s) from https://www.investeurope.eu and place them at the paths above (see docs/SELF-HOSTING.md).");
  } else ok("Invest Europe template files present");
}
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 20) die(`Node ${process.versions.node} is too old. Install Node 20 or newer from https://nodejs.org (LTS).`);
ok(`Node ${process.versions.node}`);
if (!existsSync("package.json") || JSON.parse(readFileSync("package.json", "utf8")).name !== "esg-desk") die("Run this inside the ESG Desk folder.");
const hasGit = has("git");
hasGit ? ok(`git ${run("git", ["--version"]).stdout.trim().replace("git version ", "")}`) : warn("git not found (only needed for `npm run update`).");
const hasPsql = has("psql");
info(hasPsql ? "psql found" : "psql not found (fine: the setup then uses the Management API or asks you to paste SQL)");

if (UPDATE && !PULLED) {
  step("1b", "Updating the code");
  if (!hasGit || !existsSync(".git")) warn("Not a git checkout: skipping git pull.");
  else if (run("git", ["status", "--porcelain", "--untracked-files=no"]).stdout.trim()) warn("You have local changes: skipping git pull. Commit or stash them, then run again.");
  else {
    const pull = run("git", ["pull", "--ff-only"]);
    pull.status === 0 ? ok(pull.stdout.trim().split("\n").pop()) : die(`git pull failed:\n${pull.stderr || pull.stdout}`);
    if (!/Already up to date/i.test(pull.stdout)) {
      // The pull may have replaced this script. Start again so the new version does the rest.
      info("Code changed: restarting the setup with the new version");
      const again = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...RAW_ARGV, "--pulled"], { stdio: "inherit" });
      process.exit(again.status ?? 1);
    }
    if (run("git", ["diff", "--name-only", "ORIG_HEAD", "HEAD"]).stdout.match(/package(-lock)?\.json/)) {
      info("Dependencies changed: running npm install");
      if (run("npm", ["install", "--no-audit", "--no-fund"], { stdio: "inherit" }).status !== 0) die("npm install failed.");
    }
  }
}
if (!existsSync("node_modules/@supabase/postgrest-js")) {
  info("Installing dependencies (npm install) ...");
  if (run("npm", ["install", "--no-audit", "--no-fund"], { stdio: "inherit" }).status !== 0) die("npm install failed.");
}

// ─── 2. inputs ───────────────────────────────────────────────────────────
step(2, "Collecting your values");
const fileEnv = readEnvFile(args.envFile);
const localEnv = readEnvFile(".env.local");
const V = {};
for (const i of INPUTS) V[i.env] = args.values[i.env] ?? process.env[i.env] ?? fileEnv[i.env] ?? localEnv[i.env] ?? "";
if (existsSync(args.envFile)) info(`read ${args.envFile}`);

const asked = [];
for (const name of missingInputs(V, { update: UPDATE })) {
  const meta = INPUTS.find((i) => i.env === name);
  if (!INTERACTIVE) die(`Missing value: ${name} (${meta.label}). Put it in ${args.envFile}, the environment or pass --${meta.flag}.`);
  V[name] = await ask(meta.label, { secret: meta.secret });
  if (!V[name]) die(`${name} is required.`);
  asked.push(name);
}
if (!UPDATE && INTERACTIVE && !V.ESG_DB_URL && !V.SUPABASE_ACCESS_TOKEN && !V.ESG_PSQL) {
  say("    The setup needs a way to write the database schema. Give ONE of these (Enter skips both and you paste the SQL by hand):");
  V.SUPABASE_ACCESS_TOKEN = await ask("Supabase personal access token (app.supabase.com/account/tokens)", { secret: true });
  if (!V.SUPABASE_ACCESS_TOKEN) V.ESG_DB_URL = await ask("Database connection string, needs psql installed", { secret: true });
  asked.push("SUPABASE_ACCESS_TOKEN", "ESG_DB_URL");
}
if (!UPDATE && INTERACTIVE) {
  for (const name of ["NEXT_PUBLIC_BRAND_NAME", "NEXT_PUBLIC_BRAND_COLOR", "RESEND_API_KEY", "RESEND_FROM_EMAIL"]) {
    if (V[name]) continue;
    if (name === "RESEND_FROM_EMAIL" && !V.RESEND_API_KEY) continue;
    const meta = INPUTS.find((i) => i.env === name);
    V[name] = await ask(meta.label, { secret: meta.secret });
    asked.push(name);
  }
}
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_APP_URL"]) V[k] = normalizeUrl(V[k]);
const problems = validateInputs(V, { update: UPDATE });
if (problems.length) die(`Please fix:\n  - ${problems.join("\n  - ")}`);
ok("values look valid");

const URL_ = V.NEXT_PUBLIC_SUPABASE_URL;
const REF = projectRefFromUrl(URL_);
const LOCAL = isLocalUrl(URL_);
const SRK = V.SUPABASE_SERVICE_ROLE_KEY;
const svcHeaders = (extra = {}) => ({ apikey: SRK, Authorization: `Bearer ${SRK}`, ...extra });

if (INTERACTIVE && asked.length && !args.switches["check-only"]) {
  if (await confirm(`Save these answers to ${args.envFile} (git ignores it) so updates can reuse them?`)) {
    const keep = {};
    for (const i of INPUTS) if (V[i.env]) keep[i.env] = V[i.env];
    const cur = existsSync(args.envFile) ? readFileSync(args.envFile, "utf8") : "# ESG Desk setup values. Secret. Never commit or share this file.\n";
    writeFileSync(args.envFile, mergeEnv(cur, keep).text, { mode: 0o600 });
    try { chmodSync(args.envFile, 0o600); } catch { /* not supported on Windows */ }
    ok(`saved ${args.envFile}`);
  }
}

// ─── HTTP helpers ────────────────────────────────────────────────────────
async function http(url, init = {}) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeout ?? 60000) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, text, json };
  } catch (e) {
    return { status: 0, text: String(e?.cause?.message ?? e?.message ?? e), json: null };
  }
}
const mgmt = (path, init = {}) =>
  http(`https://api.supabase.com/v1/projects/${REF}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${V.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
/** Probe a table through PostgREST in a given schema. */
async function probe(schema, table) {
  const r = await http(`${URL_}/rest/v1/${table}?select=*&limit=1`, { headers: svcHeaders({ "Accept-Profile": schema }), timeout: 20000 });
  const code = r.json?.code;
  return { ...r, state: r.status === 200 ? "ok" : code === "PGRST106" ? "not-exposed" : r.status === 404 || code === "PGRST205" || code === "42P01" ? "no-table" : r.status === 0 ? "unreachable" : "error" };
}

// ─── 3. connectivity ─────────────────────────────────────────────────────
step(3, "Checking the Supabase project");
const health = await http(`${URL_}/auth/v1/health`, { headers: { apikey: V.NEXT_PUBLIC_SUPABASE_ANON_KEY }, timeout: 20000 });
if (health.status === 0) die(`Cannot reach ${URL_} (${health.text}). Check the project URL and your internet connection.`);
if (health.status !== 200) die(`Supabase answered ${health.status} for the anon key. Check the URL and the anon key.`);
ok("project reachable, anon key accepted");
const adminCheck = await http(`${URL_}/auth/v1/admin/users?per_page=1`, { headers: svcHeaders(), timeout: 20000 });
if (adminCheck.status !== 200) die(`The service-role key was rejected (HTTP ${adminCheck.status}). Copy it again from Project Settings -> API.`);
ok("service-role key accepted");

const checks = [];
const check = (name, status, detail = "") => checks.push({ name, status, detail });

// ─── 4. env files ────────────────────────────────────────────────────────
let cronSecret = readEnvFile(".env.local").CRON_SECRET || fileEnv.CRON_SECRET || "";
if (!args.switches["check-only"] && !UPDATE) {
  step(4, "Writing .env.local");
  cronSecret ||= generateSecret();
  const updates = {
    NEXT_PUBLIC_SUPABASE_URL: URL_,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: V.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_URL: URL_,
    SUPABASE_SERVICE_ROLE_KEY: SRK,
    VSQ_APP_KEY: "esg",
    NEXT_PUBLIC_APP_URL: V.NEXT_PUBLIC_APP_URL,
    CRON_SECRET: cronSecret,
    ...(V.NEXT_PUBLIC_BRAND_NAME ? { NEXT_PUBLIC_BRAND_NAME: V.NEXT_PUBLIC_BRAND_NAME } : {}),
    ...(V.NEXT_PUBLIC_BRAND_COLOR ? { NEXT_PUBLIC_BRAND_COLOR: V.NEXT_PUBLIC_BRAND_COLOR } : {}),
    ...(V.RESEND_API_KEY ? { RESEND_API_KEY: V.RESEND_API_KEY, RESEND_FROM_EMAIL: V.RESEND_FROM_EMAIL } : {}),
  };
  const cur = existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "";
  const merged = mergeEnv(cur, updates);
  if (merged.changed.length) {
    writeFileSync(".env.local", merged.text, { mode: 0o600 });
    ok(`.env.local updated (${merged.changed.join(", ")})`);
  } else ok(".env.local already up to date");
}

// ─── 5. schema ───────────────────────────────────────────────────────────
step(5, "Applying the database schema (db/schema.sql)");
const SCHEMA_SQL = readFileSync("db/schema.sql", "utf8");
const method = chooseDbMethod({ requested: args.db, psqlCmd: V.ESG_PSQL, dbUrl: V.ESG_DB_URL, hasPsql, accessToken: V.SUPABASE_ACCESS_TOKEN, projectRef: REF });
if (args.switches["check-only"]) info("check-only: schema not applied");
else if (method === "psql") {
  info(`method: psql${V.ESG_PSQL ? " (custom command)" : ""}`);
  const inv = psqlInvocation({ psqlCmd: V.ESG_PSQL, dbUrl: V.ESG_DB_URL });
  const r = run(inv.file, inv.args, { input: SCHEMA_SQL, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) die(`psql failed:\n${(r.stderr || r.stdout || String(r.error)).trim().split("\n").slice(-12).join("\n")}\nNothing was changed (the schema runs in one transaction).`);
  ok("schema applied (safe to run again)");
} else if (method === "api") {
  info("method: Supabase Management API");
  const r = await mgmt("/database/query", { method: "POST", body: JSON.stringify({ query: SCHEMA_SQL }), timeout: 180000 });
  if (r.status < 200 || r.status >= 300) die(`The Management API refused the schema (HTTP ${r.status}): ${r.text.slice(0, 400)}\nTry --db-method manual, or give a connection string with psql installed.`);
  ok("schema applied (safe to run again)");
} else {
  info("method: manual");
  const t = await probe("int_esg", "org_units");
  if (t.state === "ok") ok("schema already present");
  else
    await humanStep([
      "Apply the schema by hand (one time per update):",
      "  1. Open your Supabase project -> SQL Editor -> New query.",
      `  2. Paste the full content of ${resolve("db/schema.sql")} and click Run.`,
      "  3. It ends with 'Success. No rows returned'. Running it twice does no harm.",
      "Tip: with a personal access token (--access-token) or psql + connection string the setup does this for you.",
    ]);
}

// ─── 6. expose schemas + auth urls ───────────────────────────────────────
step(6, "Exposing the schemas to the API and setting the sign-in URLs");
let exposureManual = false;
if (args.switches["check-only"]) info("check-only: nothing changed");
else if (LOCAL) info("local Supabase: schemas come from supabase/config.toml (api.schemas)");
else if (V.SUPABASE_ACCESS_TOKEN && REF) {
  const cur = await mgmt("/postgrest");
  if (cur.status !== 200) {
    warn(`Could not read the API settings (HTTP ${cur.status}). Is the access token valid for this project?`);
    exposureManual = true;
  } else {
    const missing = missingSchemas(cur.json?.db_schema);
    if (!missing.length) ok(`schemas already exposed (${cur.json.db_schema})`);
    else {
      const up = await mgmt("/postgrest", { method: "PATCH", body: JSON.stringify({ db_schema: mergeSchemaList(cur.json?.db_schema) }) });
      if (up.status >= 200 && up.status < 300) ok(`exposed ${missing.join(" + ")}`);
      else { warn(`Could not change the API settings (HTTP ${up.status}).`); exposureManual = true; }
    }
  }
  const auth = await mgmt("/config/auth");
  if (auth.status === 200) {
    const wantList = mergeRedirectList(auth.json?.uri_allow_list, V.NEXT_PUBLIC_APP_URL);
    const patch = {};
    if (auth.json?.site_url !== V.NEXT_PUBLIC_APP_URL && (!auth.json?.site_url || /^https?:\/\/localhost/.test(auth.json.site_url))) patch.site_url = V.NEXT_PUBLIC_APP_URL;
    if (wantList !== (auth.json?.uri_allow_list ?? "")) patch.uri_allow_list = wantList;
    if (Object.keys(patch).length) {
      const up = await mgmt("/config/auth", { method: "PATCH", body: JSON.stringify(patch) });
      up.status >= 200 && up.status < 300 ? ok(`sign-in URLs set (${Object.keys(patch).join(", ")})`) : warn(`Could not set the sign-in URLs (HTTP ${up.status}). Set them by hand, see below.`);
    } else ok("sign-in URLs already set");
  } else warn("Could not read the Auth settings; set the sign-in URLs by hand (see below).");
} else exposureManual = true;

const needAuthManual = !LOCAL && !V.SUPABASE_ACCESS_TOKEN;
if (!LOCAL && !args.switches["check-only"]) {
  const iamProbe = await probe("iam", "apps");
  const intProbe = await probe("int_esg", "org_units");
  if (iamProbe.state === "not-exposed" || intProbe.state === "not-exposed" || exposureManual) {
    await humanStep([
      "Expose the two schemas to the Supabase API (one time):",
      "  Supabase dashboard -> Project Settings -> Data API (older projects: Settings -> API)",
      "  -> 'Exposed schemas' -> add  int_esg  and  iam  (keep the ones already there) -> Save.",
      ...(needAuthManual
        ? [
            "Then set the sign-in URLs: Authentication -> URL Configuration:",
            `  Site URL: ${V.NEXT_PUBLIC_APP_URL}`,
            `  Redirect URLs: add ${V.NEXT_PUBLIC_APP_URL}/**  (and http://localhost:3000/** for local work).`,
          ]
        : []),
    ]);
  } else if (needAuthManual) {
    say("");
    say("    >>  Still to do by hand (the setup has no access token): Supabase -> Authentication -> URL Configuration:");
    say(`    >>      Site URL: ${V.NEXT_PUBLIC_APP_URL}`);
    say(`    >>      Redirect URLs: add ${V.NEXT_PUBLIC_APP_URL}/**  (and http://localhost:3000/**)`);
  }
}

// Wait until PostgREST sees the new schemas (it reloads after the change).
if (!args.switches["check-only"]) {
  let seen = null;
  for (let i = 0; i < 30; i++) {
    const [a, b] = [await probe("int_esg", "org_units"), await probe("iam", "apps")];
    seen = { a: a.state, b: b.state };
    if (a.state === "ok" && b.state === "ok") break;
    if (i === 0) info("waiting for the API to pick up the schemas ...");
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (seen.a !== "ok" || seen.b !== "ok") {
    if (LOCAL) info("local Supabase: add int_esg and iam to [api] schemas in supabase/config.toml, then run `supabase stop` and `supabase start`.");
    die(`The API still does not see the schemas (int_esg: ${seen.a}, iam: ${seen.b}).\n  not-exposed -> add int_esg and iam under Exposed schemas and save.\n  no-table    -> the schema SQL did not run; apply db/schema.sql.\nThen run the same command again.`, 2);
  }
  ok("API sees int_esg and iam");
}

// ─── 7. owner ────────────────────────────────────────────────────────────
let ownerState = "skipped";
if (!UPDATE && !args.switches["skip-user"] && !args.switches["check-only"]) {
  step(7, `Creating the owner account (${V.ESG_OWNER_EMAIL})`);
  let userId = null;
  const created = await http(`${URL_}/auth/v1/admin/users`, {
    method: "POST",
    headers: svcHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ email: V.ESG_OWNER_EMAIL.trim(), email_confirm: true, user_metadata: { full_name: "" } }),
  });
  if (created.status === 200 || created.status === 201) {
    userId = created.json?.id;
    ownerState = "created";
    ok("account created (no password: the owner signs in with an emailed link)");
  } else if (created.status === 422 || /already|exists|registered/i.test(created.text)) {
    for (let page = 1; page <= 50 && !userId; page++) {
      const list = await http(`${URL_}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: svcHeaders() });
      const users = list.json?.users ?? [];
      userId = findUserByEmail(users, V.ESG_OWNER_EMAIL)?.id ?? null;
      if (users.length < 200) break;
    }
    ownerState = "existing";
    ok("account already exists");
  } else die(`Could not create the account (HTTP ${created.status}): ${created.text.slice(0, 300)}`);
  if (!userId) die("Could not find the owner account id.");
  const grant = await http(`${URL_}/rest/v1/user_app_access?on_conflict=user_id,app_key,role_key`, {
    method: "POST",
    headers: svcHeaders({ "Content-Type": "application/json", "Content-Profile": "iam", Prefer: "resolution=ignore-duplicates,return=representation" }),
    body: JSON.stringify([{ user_id: userId, app_key: "esg", role_key: "owner" }]),
  });
  if (grant.status < 200 || grant.status >= 300) die(`Could not grant the owner role (HTTP ${grant.status}): ${grant.text.slice(0, 300)}`);
  ok(Array.isArray(grant.json) && grant.json.length ? "owner role granted" : "owner role already granted");
} else step(7, "Owner account: skipped");

// ─── 8. templates ────────────────────────────────────────────────────────
const importResults = [];
if (!args.switches["skip-templates"] && !args.switches["check-only"]) {
  step(8, "Importing the reporting templates (existing metrics are never overwritten)");
  for (const id of TEMPLATE_IDS) {
    const r = run("npx", ["-y", "tsx", "scripts/import-template.mjs", id], {
      env: { ...process.env, SUPABASE_URL: URL_, NEXT_PUBLIC_SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SRK },
      maxBuffer: 16 * 1024 * 1024,
    });
    if (r.status !== 0) die(`Template import ${id} failed:\n${(r.stderr || r.stdout).trim().split("\n").slice(-10).join("\n")}`);
    const p = parseImportOutput(r.stdout);
    importResults.push({ id, ...p });
    ok(`${id}: ${p.frameworks.length} frameworks, metrics new ${p.metricsCreated}, existing ${p.metricsExisting}`);
  }
} else step(8, "Templates: skipped");

// ─── 9. vercel block ─────────────────────────────────────────────────────
if (!UPDATE && !args.switches["check-only"]) {
  step(9, "Variables for Vercel");
  const pairs = vercelEnv(V, cronSecret);
  writeFileSync(".env.vercel", pairs.map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
  ok("full block written to .env.vercel (secret, git ignores it). In Vercel: Settings -> Environment Variables -> paste its content into the first field.");
  say("");
  say(formatEnvBlock(pairs, { mask: !args.switches["show-secrets"] }).replace(/^/gm, "      "));
  if (!args.switches["show-secrets"]) info("secrets are masked above; the real values are in .env.vercel (or use --show-secrets)");
  info("NEXT_PUBLIC_* values are baked in at build time: redeploy after changing one.");
}

// ─── 10. self-check ──────────────────────────────────────────────────────
step(10, "Self-check");
const tables = ["org_units", "frameworks", "metrics", "metric_values", "reporting_periods", "audit_log", "email_outbox"];
const missingTables = [];
for (const t of tables) {
  // PostgREST reloads its schema cache right after the schema SQL ran; give it a moment.
  let state = "";
  for (let i = 0; i < 6; i++) {
    state = (await probe("int_esg", t)).state;
    if (state === "ok") break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (state !== "ok") missingTables.push(t);
}
check("database schema", missingTables.length ? "FAIL" : "OK", missingTables.length ? `missing or not exposed: ${missingTables.join(", ")}` : `${tables.length} core tables reachable`);
const fw = await http(`${URL_}/rest/v1/frameworks?select=key,version&owner_org_unit_id=is.null`, { headers: svcHeaders({ "Accept-Profile": "int_esg" }) });
const fwRows = Array.isArray(fw.json) ? fw.json : [];
const expectFw = importResults.reduce((n, r) => n + r.frameworks.length, 0);
check("templates imported", fwRows.length >= Math.max(1, expectFw) ? "OK" : "FAIL", `${fwRows.length} shared frameworks${expectFw ? ` (import reported ${expectFw})` : ""}`);
const mt = await http(`${URL_}/rest/v1/metrics?select=id&limit=1`, { headers: svcHeaders({ "Accept-Profile": "int_esg", Prefer: "count=exact", Range: "0-0" }) });
check("metrics", mt.status < 300 ? "OK" : "FAIL", `HTTP ${mt.status}`);
const own = await http(`${URL_}/rest/v1/user_app_access?select=user_id&app_key=eq.esg&role_key=eq.owner&status=eq.active`, { headers: svcHeaders({ "Accept-Profile": "iam" }) });
check("owner grant", Array.isArray(own.json) && own.json.length ? "OK" : UPDATE || args.switches["skip-user"] ? "WARN" : "FAIL", `${Array.isArray(own.json) ? own.json.length : 0} active owner grant(s)`);
const login = await http(`${V.NEXT_PUBLIC_APP_URL}/auth/login`, { redirect: "manual", timeout: 15000 });
check("login page", login.status === 200 ? "OK" : "WARN", login.status === 0 ? `not reachable yet (${login.text.slice(0, 60)}). Fine before the first deploy.` : `HTTP ${login.status} at ${V.NEXT_PUBLIC_APP_URL}/auth/login${login.status === 200 ? "" : " (not deployed yet?)"}`);
check("sign-in mail (Resend)", V.RESEND_API_KEY ? "OK" : "WARN", V.RESEND_API_KEY ? `from ${V.RESEND_FROM_EMAIL}` : "not configured: sign-in links will not be emailed. Add RESEND_API_KEY + RESEND_FROM_EMAIL.");
for (const c of checks) say(`    ${c.status.padEnd(5)} ${c.name}: ${c.detail}`);
const sum = summarizeChecks(checks);

// ─── 11. invite ──────────────────────────────────────────────────────────
if (args.switches["send-invite"]) {
  step(11, "Sending the owner a sign-in link");
  const r = await http(`${V.NEXT_PUBLIC_APP_URL}/api/auth/password-link`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: V.ESG_OWNER_EMAIL.trim().toLowerCase(), welcome: true }),
  });
  if (r.status === 200) ok(`the app accepted the request. ${V.RESEND_API_KEY ? "Check the inbox of " + V.ESG_OWNER_EMAIL : "No Resend key: the link is in the app's server log, not in a mail"}.`);
  else warn(`The app answered HTTP ${r.status}. Is it deployed with the same Supabase values? ${r.text.slice(0, 120)}`);
}

say("");
if (sum.fail) say(`Result: ${sum.fail} check(s) failed. See above.`);
else {
  say(`Result: ${sum.ok} ok, ${sum.warn} to look at.`);
  if (!UPDATE) {
    say("\nNext:");
    say("  1. Deploy to Vercel with the variables above (docs/SELF-HOSTING.md, Step 2).");
    say(`  2. Open ${V.NEXT_PUBLIC_APP_URL}/auth/forgot?welcome=1 and enter ${V.ESG_OWNER_EMAIL} to get the first sign-in link`);
    say("     (or re-run with --send-invite after the deploy).");
  } else say("Update done. Redeploy the app if the code changed (a push to your Git host does it in Vercel).");
}
rl?.close();
process.exit(sum.exitCode);
