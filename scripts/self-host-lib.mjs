// Pure helpers for scripts/self-host-setup.mjs. No I/O, no network, no dependencies,
// so they can be tested with `node --test` (scripts/self-host-lib.test.mjs).
import { randomBytes } from "node:crypto";

/** Names of the inputs the setup understands, with the CLI flag that sets each one. */
export const INPUTS = [
  { env: "NEXT_PUBLIC_SUPABASE_URL", flag: "supabase-url", label: "Supabase project URL", secret: false, required: true },
  { env: "NEXT_PUBLIC_SUPABASE_ANON_KEY", flag: "anon-key", label: "Supabase anon (public) key", secret: false, required: true },
  { env: "SUPABASE_SERVICE_ROLE_KEY", flag: "service-role-key", label: "Supabase service-role key", secret: true, required: true },
  { env: "ESG_DB_URL", flag: "db-url", label: "Database connection string (session pooler)", secret: true, required: false },
  { env: "SUPABASE_ACCESS_TOKEN", flag: "access-token", label: "Supabase personal access token (optional)", secret: true, required: false },
  { env: "ESG_OWNER_EMAIL", flag: "owner-email", label: "Email of the first owner", secret: false, required: true },
  { env: "NEXT_PUBLIC_APP_URL", flag: "app-url", label: "Public URL of the app", secret: false, required: true },
  { env: "NEXT_PUBLIC_BRAND_NAME", flag: "brand-name", label: "Brand name (optional)", secret: false, required: false },
  { env: "NEXT_PUBLIC_BRAND_COLOR", flag: "brand-color", label: "Brand colour as #rrggbb (optional)", secret: false, required: false },
  { env: "RESEND_API_KEY", flag: "resend-key", label: "Resend API key (optional)", secret: true, required: false },
  { env: "RESEND_FROM_EMAIL", flag: "resend-from", label: "Resend from address (optional)", secret: false, required: false },
  { env: "ESG_PSQL", flag: "psql-cmd", label: "Custom psql command (advanced)", secret: false, required: false },
];

export const TEMPLATE_IDS = ["invest_europe_2025", "invest_europe_2026", "sfdr_pai_additional_2022"];
export const EXPOSED_SCHEMAS = ["int_esg", "iam"];

/** Parse `--flag value`, `--flag=value` and boolean switches. Unknown flags are collected. */
export function parseArgs(argv) {
  const known = new Map(INPUTS.map((i) => [i.flag, i.env]));
  const switches = new Set([
    "update", "yes", "non-interactive", "send-invite", "skip-templates", "skip-user", "show-secrets", "help", "check-only",
  ]);
  const out = { values: {}, switches: {}, db: "auto", envFile: ".env.setup", unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out.unknown.push(a); continue; }
    const eq = a.indexOf("=");
    const name = a.slice(2, eq === -1 ? undefined : eq);
    const inline = eq === -1 ? undefined : a.slice(eq + 1);
    const take = () => (inline !== undefined ? inline : argv[++i]);
    if (switches.has(name)) out.switches[name] = true;
    else if (name === "db-method") out.db = take();
    else if (name === "env-file") out.envFile = take();
    else if (known.has(name)) out.values[known.get(name)] = take();
    else out.unknown.push(a);
  }
  return out;
}

/** Parse KEY=VALUE lines (comments and blanks ignored, optional quotes stripped). */
export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/**
 * Merge `updates` into an existing env file, keeping comments, order and keys we do not
 * manage. Existing keys are updated in place, new keys are appended. Values equal to the
 * current one are left alone. Returns the new text and the names of keys that changed.
 */
export function mergeEnv(existingText, updates) {
  const lines = existingText === "" ? [] : String(existingText).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const seen = new Set();
  const changed = [];
  const next = lines.map((line) => {
    const m = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m || !(m[2] in updates) || seen.has(m[2])) return line;
    seen.add(m[2]);
    const cur = parseEnv(line)[m[2]];
    if (cur === updates[m[2]]) return line;
    changed.push(m[2]);
    return `${m[1]}${m[2]}=${updates[m[2]]}`;
  });
  for (const [k, v] of Object.entries(updates)) {
    if (seen.has(k) || v === undefined || v === null) continue;
    next.push(`${k}=${v}`);
    changed.push(k);
  }
  return { text: next.join("\n") + "\n", changed };
}

export function normalizeUrl(u) {
  return String(u ?? "").trim().replace(/\/+$/, "");
}

/** "https://abcd.supabase.co" -> "abcd"; anything else (local, custom domain) -> null. */
export function projectRefFromUrl(url) {
  const m = /^https:\/\/([a-z0-9]{10,30})\.supabase\.(?:co|in)$/i.exec(normalizeUrl(url));
  return m ? m[1].toLowerCase() : null;
}

export function isLocalUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)(:\d+)?$/i.test(normalizeUrl(url));
}

export function isValidEmail(e) {
  return /^[^\s@'"\\;]+@[^\s@'"\\;]+\.[^\s@'"\\;]{2,}$/.test(String(e ?? "").trim());
}

export function isValidHexColor(c) {
  return /^#[0-9a-fA-F]{6}$/.test(String(c ?? "").trim());
}

/** Legacy JWT keys (eyJ...) and the newer sb_publishable_ / sb_secret_ keys. */
export function looksLikeSupabaseKey(k) {
  const s = String(k ?? "").trim();
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(s) || /^sb_(publishable|secret)_[A-Za-z0-9_-]{10,}$/.test(s);
}

export function looksLikeDbUrl(u) {
  return /^postgres(ql)?:\/\/[^\s]+@[^\s]+\/[^\s]+$/.test(String(u ?? "").trim());
}

/**
 * Validate the collected inputs. Returns a list of human-readable problems (empty = ok).
 * A key that is a service-role key must not be handed in as anon key (checked for JWTs).
 */
export function validateInputs(v, { update = false } = {}) {
  const p = [];
  const url = normalizeUrl(v.NEXT_PUBLIC_SUPABASE_URL);
  if (!/^https?:\/\//.test(url)) p.push("NEXT_PUBLIC_SUPABASE_URL must start with https:// (http:// only for a local Supabase).");
  else if (url.startsWith("http://") && !isLocalUrl(url)) p.push("NEXT_PUBLIC_SUPABASE_URL must use https:// unless it points to localhost.");
  if (!looksLikeSupabaseKey(v.NEXT_PUBLIC_SUPABASE_ANON_KEY)) p.push("The anon key does not look like a Supabase key.");
  if (!looksLikeSupabaseKey(v.SUPABASE_SERVICE_ROLE_KEY)) p.push("The service-role key does not look like a Supabase key.");
  if (v.NEXT_PUBLIC_SUPABASE_ANON_KEY && v.NEXT_PUBLIC_SUPABASE_ANON_KEY === v.SUPABASE_SERVICE_ROLE_KEY) {
    p.push("Anon key and service-role key are identical. One of them is wrong.");
  }
  if (jwtRole(v.NEXT_PUBLIC_SUPABASE_ANON_KEY) === "service_role") p.push("The value given as anon key is a service-role key. Never expose that one to the browser.");
  const sr = jwtRole(v.SUPABASE_SERVICE_ROLE_KEY);
  if (sr && sr !== "service_role") p.push(`The value given as service-role key has role "${sr}", expected service_role.`);
  if (!(update && !v.ESG_OWNER_EMAIL) && !isValidEmail(v.ESG_OWNER_EMAIL)) p.push("The owner email is not a valid address.");
  const app = normalizeUrl(v.NEXT_PUBLIC_APP_URL);
  if (!/^https?:\/\/[^\s/]+/.test(app)) p.push("NEXT_PUBLIC_APP_URL must be a full URL such as https://esg.example.com.");
  else if (app.startsWith("http://") && !isLocalUrl(app)) p.push("NEXT_PUBLIC_APP_URL must use https:// unless it points to localhost.");
  if (v.NEXT_PUBLIC_BRAND_COLOR && !isValidHexColor(v.NEXT_PUBLIC_BRAND_COLOR)) p.push("The brand colour must look like #0d766e.");
  if (v.ESG_DB_URL && !looksLikeDbUrl(v.ESG_DB_URL)) p.push("The database connection string must look like postgresql://user:password@host:5432/postgres.");
  if (v.RESEND_API_KEY && !isValidEmail(v.RESEND_FROM_EMAIL)) p.push("A Resend key needs a valid from address (RESEND_FROM_EMAIL).");
  if (v.NEXT_PUBLIC_VSQ_COOKIE_DOMAIN) p.push("NEXT_PUBLIC_VSQ_COOKIE_DOMAIN must stay empty on a normal install.");
  return p;
}

/** Role claim of a legacy JWT key, or null if it is not a decodable JWT. */
export function jwtRole(key) {
  const parts = String(key ?? "").trim().split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

/** Hide all but the last 4 characters. Short values are fully hidden. */
export function maskSecret(s) {
  const v = String(s ?? "");
  if (v.length <= 8) return v ? "********" : "";
  return `${"*".repeat(8)}${v.slice(-4)}`;
}

export function generateSecret(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

/** Merge needed schemas into PostgREST's comma-separated db_schema value, keeping order. */
export function mergeSchemaList(current, needed = EXPOSED_SCHEMAS) {
  const list = String(current ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const n of needed) if (!list.includes(n)) list.push(n);
  return list.join(",");
}

export function missingSchemas(current, needed = EXPOSED_SCHEMAS) {
  const list = String(current ?? "").split(",").map((s) => s.trim());
  return needed.filter((n) => !list.includes(n));
}

/** Merge the redirect URLs the app needs into Supabase Auth's comma-separated allow list. */
export function mergeRedirectList(current, appUrl) {
  const base = normalizeUrl(appUrl);
  const wanted = [`${base}/**`, "http://localhost:3000/**"];
  const list = String(current ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const w of wanted) if (!list.includes(w)) list.push(w);
  return list.join(",");
}

/** Escape a value for use inside a single-quoted SQL literal. */
export function sqlLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

/** SQL that grants the owner role to an existing auth user, safe to run twice. */
export function ownerGrantSql(email) {
  if (!isValidEmail(email)) throw new Error("invalid email");
  return (
    "INSERT INTO iam.user_app_access (user_id, app_key, role_key)\n" +
    `SELECT u.id, 'esg', 'owner' FROM auth.users u WHERE lower(u.email) = lower(${sqlLiteral(email.trim())})\n` +
    "ON CONFLICT (user_id, app_key, role_key) DO NOTHING;"
  );
}

/** Find a user by email in a page of GoTrue admin users. */
export function findUserByEmail(users, email) {
  const e = String(email).trim().toLowerCase();
  return (users ?? []).find((u) => String(u.email ?? "").toLowerCase() === e) ?? null;
}

/** Split a command string like `docker exec -i db psql -U postgres` into file and args. */
export function splitCommand(cmd) {
  const parts = [];
  let cur = "";
  let q = null;
  for (const ch of String(cmd).trim()) {
    if (q) { if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (/\s/.test(ch)) { if (cur) { parts.push(cur); cur = ""; } }
    else cur += ch;
  }
  if (cur) parts.push(cur);
  return { file: parts[0], args: parts.slice(1) };
}

/**
 * How to apply the schema. Order: custom psql command, psql + connection string,
 * Management API (needs a token and a hosted project), otherwise manual.
 */
export function chooseDbMethod({ requested = "auto", psqlCmd, dbUrl, hasPsql, accessToken, projectRef }) {
  if (requested === "manual") return "manual";
  if (requested === "psql") return psqlCmd || dbUrl ? "psql" : "manual";
  if (requested === "api") return accessToken && projectRef ? "api" : "manual";
  if (psqlCmd) return "psql";
  if (dbUrl && hasPsql) return "psql";
  if (accessToken && projectRef) return "api";
  return "manual";
}

/** Build the psql invocation. The SQL is always piped through stdin (`-f -`). */
export function psqlInvocation({ psqlCmd, dbUrl }) {
  const base = psqlCmd ? splitCommand(psqlCmd) : { file: "psql", args: dbUrl ? [dbUrl] : [] };
  return { file: base.file, args: [...base.args, "-v", "ON_ERROR_STOP=1", "-q", "-1", "-f", "-"] };
}

/** The env block for Vercel: names and values, in a fixed order. Empty values are left out. */
export function vercelEnv(values, cronSecret) {
  const order = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "VSQ_APP_KEY",
    "NEXT_PUBLIC_APP_URL",
    "CRON_SECRET",
    "RESEND_API_KEY",
    "RESEND_FROM_EMAIL",
    "NEXT_PUBLIC_BRAND_NAME",
    "NEXT_PUBLIC_BRAND_COLOR",
  ];
  const all = {
    ...values,
    SUPABASE_URL: normalizeUrl(values.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_URL: normalizeUrl(values.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_APP_URL: normalizeUrl(values.NEXT_PUBLIC_APP_URL),
    VSQ_APP_KEY: "esg",
    CRON_SECRET: cronSecret,
  };
  return order.filter((k) => all[k]).map((k) => [k, all[k]]);
}

export function formatEnvBlock(pairs, { mask = true, secretNames = new Set(["SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "RESEND_API_KEY"]) } = {}) {
  return pairs.map(([k, v]) => `${k}=${mask && secretNames.has(k) ? maskSecret(v) : v}`).join("\n");
}

/** Pull "<n> Datenpunkte" lines out of scripts/import-template.mjs output. */
export function parseImportOutput(text) {
  const frameworks = [];
  for (const m of String(text).matchAll(/^\s+(\S+)\s+(\d+) Datenpunkte/gm)) frameworks.push({ key: m[1], datapoints: Number(m[2]) });
  const created = /Metriken neu: (\d+), vorhanden: (\d+)/.exec(text);
  const maps = /Zuordnungen\s*: (\d+)/.exec(text);
  return {
    frameworks,
    metricsCreated: created ? Number(created[1]) : null,
    metricsExisting: created ? Number(created[2]) : null,
    mappingsCreated: maps ? Number(maps[1]) : null,
  };
}

/** Worst status wins: FAIL > WARN > OK. Used for the exit code of the self-check. */
export function summarizeChecks(checks) {
  const fail = checks.filter((c) => c.status === "FAIL").length;
  const warn = checks.filter((c) => c.status === "WARN").length;
  return { fail, warn, ok: checks.length - fail - warn, exitCode: fail ? 1 : 0 };
}

/** Required inputs that are still empty. */
export function missingInputs(values, { update = false } = {}) {
  return INPUTS.filter((i) => i.required && !String(values[i.env] ?? "").trim())
    .filter((i) => !(update && i.env === "ESG_OWNER_EMAIL"))
    .map((i) => i.env);
}
