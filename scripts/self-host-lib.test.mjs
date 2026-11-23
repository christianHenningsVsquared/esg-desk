// Runs with: npm test  (node --test, no test framework needed)
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  chooseDbMethod, findUserByEmail, formatEnvBlock, generateSecret, isLocalUrl, jwtRole, maskSecret,
  mergeEnv, mergeRedirectList, mergeSchemaList, missingInputs, missingSchemas, ownerGrantSql, parseArgs,
  parseEnv, parseImportOutput, projectRefFromUrl, psqlInvocation, splitCommand, sqlLiteral, summarizeChecks,
  validateInputs, vercelEnv,
} from "./self-host-lib.mjs";

const jwt = (role) =>
  `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.c2ln`;

const good = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("anon"),
  SUPABASE_SERVICE_ROLE_KEY: jwt("service_role"),
  ESG_OWNER_EMAIL: "owner@example.com",
  NEXT_PUBLIC_APP_URL: "https://esg.example.com",
};

describe("parseArgs", () => {
  it("reads flags, switches and the db method", () => {
    const a = parseArgs(["--update", "--owner-email", "a@b.co", "--app-url=https://x.io", "--db-method", "api", "--yes"]);
    assert.equal(a.switches.update, true);
    assert.equal(a.switches.yes, true);
    assert.equal(a.values.ESG_OWNER_EMAIL, "a@b.co");
    assert.equal(a.values.NEXT_PUBLIC_APP_URL, "https://x.io");
    assert.equal(a.db, "api");
    assert.deepEqual(a.unknown, []);
  });
  it("collects unknown flags", () => {
    assert.deepEqual(parseArgs(["--nope", "stray"]).unknown, ["--nope", "stray"]);
  });
});

describe("env files", () => {
  it("parses comments, quotes and export", () => {
    assert.deepEqual(parseEnv('# c\nA=1\nexport B="two words"\n\nC=\'x\'\nbad line\n'), { A: "1", B: "two words", C: "x" });
  });
  it("merges in place, keeps other keys, appends new ones", () => {
    const { text, changed } = mergeEnv("# keep\nA=1\nOTHER=z\nB=old\n", { A: "1", B: "new", C: "3" });
    assert.equal(text, "# keep\nA=1\nOTHER=z\nB=new\nC=3\n");
    assert.deepEqual(changed, ["B", "C"]);
  });
  it("is a no-op when nothing differs", () => {
    const src = "A=1\nB=2\n";
    const { text, changed } = mergeEnv(src, { A: "1", B: "2" });
    assert.equal(text, src);
    assert.deepEqual(changed, []);
  });
  it("starts a new file", () => {
    assert.equal(mergeEnv("", { A: "1" }).text, "A=1\n");
  });
});

describe("urls and refs", () => {
  it("extracts the hosted project ref", () => {
    assert.equal(projectRefFromUrl("https://abcdefghijklmnop.supabase.co/"), "abcdefghijklmnop");
    assert.equal(projectRefFromUrl("http://127.0.0.1:54321"), null);
    assert.equal(projectRefFromUrl("https://example.com"), null);
  });
  it("detects local urls", () => {
    assert.equal(isLocalUrl("http://127.0.0.1:54421"), true);
    assert.equal(isLocalUrl("https://abc.supabase.co"), false);
  });
});

describe("validateInputs", () => {
  it("accepts a good set", () => assert.deepEqual(validateInputs(good), []));
  it("rejects a service-role key used as anon key", () => {
    const p = validateInputs({ ...good, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("service_role") });
    assert.ok(p.some((m) => /service-role key/.test(m)));
  });
  it("rejects a wrong role for the service key", () => {
    assert.ok(validateInputs({ ...good, SUPABASE_SERVICE_ROLE_KEY: jwt("anon") }).some((m) => /expected service_role/.test(m)));
  });
  it("rejects bad email, http app url and cookie domain", () => {
    const p = validateInputs({ ...good, ESG_OWNER_EMAIL: "nope", NEXT_PUBLIC_APP_URL: "http://esg.example.com", NEXT_PUBLIC_VSQ_COOKIE_DOMAIN: ".x.io" });
    assert.equal(p.length, 3);
  });
  it("allows http for localhost", () => {
    assert.deepEqual(validateInputs({ ...good, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }), []);
  });
  it("checks colour, db url and resend pairing", () => {
    const p = validateInputs({ ...good, NEXT_PUBLIC_BRAND_COLOR: "teal", ESG_DB_URL: "mysql://x", RESEND_API_KEY: "re_x" });
    assert.equal(p.length, 3);
  });
  it("accepts the new key format", () => {
    assert.deepEqual(
      validateInputs({ ...good, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_abcdefghij12345", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abcdefghij12345" }),
      [],
    );
  });
});

describe("jwtRole / maskSecret / generateSecret", () => {
  it("reads the role claim", () => {
    assert.equal(jwtRole(jwt("anon")), "anon");
    assert.equal(jwtRole("sb_secret_x"), null);
  });
  it("masks", () => {
    assert.equal(maskSecret("abcdefghijkl"), "********ijkl");
    assert.equal(maskSecret("short"), "********");
    assert.equal(maskSecret(""), "");
  });
  it("generates distinct url-safe secrets", () => {
    const a = generateSecret();
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a, generateSecret());
  });
});

describe("schema and redirect lists", () => {
  it("adds int_esg and iam without duplicates", () => {
    assert.equal(mergeSchemaList("public, graphql_public"), "public,graphql_public,int_esg,iam");
    assert.equal(mergeSchemaList("public,iam,int_esg"), "public,iam,int_esg");
    assert.deepEqual(missingSchemas("public,iam"), ["int_esg"]);
    assert.deepEqual(missingSchemas("int_esg, iam"), []);
  });
  it("adds the app redirect urls once", () => {
    const a = mergeRedirectList("https://other.io/**", "https://esg.example.com/");
    assert.equal(a, "https://other.io/**,https://esg.example.com/**,http://localhost:3000/**");
    assert.equal(mergeRedirectList(a, "https://esg.example.com"), a);
  });
});

describe("sql helpers", () => {
  it("escapes literals", () => assert.equal(sqlLiteral("o'brien"), "'o''brien'"));
  it("builds an idempotent owner grant", () => {
    const sql = ownerGrantSql("Owner@Example.com");
    assert.match(sql, /ON CONFLICT \(user_id, app_key, role_key\) DO NOTHING/);
    assert.match(sql, /lower\('Owner@Example.com'\)/);
  });
  it("refuses an email that could break out of the literal", () => {
    assert.throws(() => ownerGrantSql("a'; drop table x;--@b.co"));
  });
});

describe("users", () => {
  it("finds a user case-insensitively", () => {
    assert.equal(findUserByEmail([{ id: "1", email: "A@B.co" }], "a@b.CO").id, "1");
    assert.equal(findUserByEmail([], "a@b.co"), null);
  });
});

describe("psql", () => {
  it("splits quoted commands", () => {
    assert.deepEqual(splitCommand(`docker exec -i "my db" psql -U postgres`), { file: "docker", args: ["exec", "-i", "my db", "psql", "-U", "postgres"] });
  });
  it("builds the invocation with stdin", () => {
    assert.deepEqual(psqlInvocation({ dbUrl: "postgresql://u:p@h:5432/postgres" }), {
      file: "psql", args: ["postgresql://u:p@h:5432/postgres", "-v", "ON_ERROR_STOP=1", "-q", "-1", "-f", "-"],
    });
    assert.equal(psqlInvocation({ psqlCmd: "docker exec -i x psql -U postgres -d postgres" }).file, "docker");
  });
  it("chooses a method", () => {
    const base = { requested: "auto", hasPsql: false };
    assert.equal(chooseDbMethod({ ...base, psqlCmd: "docker exec -i x psql" }), "psql");
    assert.equal(chooseDbMethod({ ...base, dbUrl: "postgresql://x", hasPsql: true }), "psql");
    assert.equal(chooseDbMethod({ ...base, dbUrl: "postgresql://x", accessToken: "t", projectRef: "abc" }), "api");
    assert.equal(chooseDbMethod({ ...base, dbUrl: "postgresql://x" }), "manual");
    assert.equal(chooseDbMethod({ ...base, requested: "manual", accessToken: "t", projectRef: "abc" }), "manual");
    assert.equal(chooseDbMethod({ ...base, requested: "api" }), "manual");
  });
});

describe("vercel block", () => {
  it("lists the needed variables with a cron secret and masks secrets", () => {
    const pairs = vercelEnv({ ...good, RESEND_API_KEY: "re_1234567890" }, "cron-secret-value");
    const names = pairs.map((p) => p[0]);
    assert.deepEqual(names.slice(0, 7), [
      "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
      "VSQ_APP_KEY", "NEXT_PUBLIC_APP_URL", "CRON_SECRET",
    ]);
    assert.ok(names.includes("RESEND_API_KEY"));
    assert.ok(!names.includes("RESEND_FROM_EMAIL"));
    const masked = formatEnvBlock(pairs);
    assert.ok(!masked.includes("cron-secret-value"));
    assert.ok(formatEnvBlock(pairs, { mask: false }).includes("CRON_SECRET=cron-secret-value"));
  });
});

describe("import output and checks", () => {
  it("parses the importer output", () => {
    const out = "Import x in 5 ms\n  invest_europe_pc        120 Datenpunkte\n  invest_europe_gp         60 Datenpunkte\n  Metriken neu: 5, vorhanden: 7\n  Zuordnungen : 9\n";
    assert.deepEqual(parseImportOutput(out), {
      frameworks: [{ key: "invest_europe_pc", datapoints: 120 }, { key: "invest_europe_gp", datapoints: 60 }],
      metricsCreated: 5, metricsExisting: 7, mappingsCreated: 9,
    });
  });
  it("summarizes checks", () => {
    assert.deepEqual(summarizeChecks([{ status: "OK" }, { status: "WARN" }]), { fail: 0, warn: 1, ok: 1, exitCode: 0 });
    assert.equal(summarizeChecks([{ status: "FAIL" }]).exitCode, 1);
  });
  it("lists missing required inputs", () => {
    assert.deepEqual(missingInputs({ NEXT_PUBLIC_SUPABASE_URL: "x" }).includes("SUPABASE_SERVICE_ROLE_KEY"), true);
    assert.equal(missingInputs({}, { update: true }).includes("ESG_OWNER_EMAIL"), false);
  });
});

describe("update mode", () => {
  it("does not need the owner email", () => {
    const { ESG_OWNER_EMAIL, ...rest } = good;
    assert.equal(validateInputs(rest, { update: true }).length, 0);
    assert.equal(validateInputs(rest).length, 1);
  });
});
