// Läuft mit: npm test  (node --experimental-strip-types --test, kein Testframework nötig)
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  IE_ROW, cellName, decodeExtras, encodeExtras, exclusionsFor, frameworkEligibleForFund, fundsOutsideManagers, invalidManagers, parseIdList, unionLists,
  parseCellName, parseMatrixNames, resolveScope, validateMatrix, type MatrixContext,
} from "./framework-matrix.ts";

const ctx: MatrixContext = {
  funds: [
    { id: "f1", managerId: "gp1" },
    { id: "f2", managerId: "gp2" },
  ],
  holdings: { f1: ["c1", "c2"], f2: ["c2", "c3"] },
  frameworks: {
    own1: { ownerId: "f1", isTemplate: false },
    mgr2: { ownerId: "gp2", isTemplate: false },
    shared: { ownerId: null, isTemplate: false },
    tpl: { ownerId: null, isTemplate: true },
  },
};

describe("cell names", () => {
  it("round-trips", () => {
    const c = { fw: "ie", fund: "f1", company: "c1" };
    assert.deepEqual(parseCellName(cellName(c)), c);
  });
  it("rejects foreign or malformed names", () => {
    for (const n of ["pc", "m_a_b", "m_a_b_c_d", "m__b_c", "x_a_b_c"]) assert.equal(parseCellName(n), null);
  });
  it("parseMatrixNames ignores other fields and duplicates", () => {
    const r = parseMatrixNames(["m_ie_f1_c1", "m_ie_f1_c1", "title", "m_x_f1_c2"]);
    assert.equal(r.length, 2);
  });
});

describe("url state", () => {
  it("exclusions are the IE pairs that were not ticked", () => {
    const ticked = [{ fw: IE_ROW, fund: "f1", company: "c1" }];
    assert.deepEqual(exclusionsFor(["f1_c1", "f1_c2", "f1_c2"], ticked), ["f1_c2"]);
  });
  it("extras round-trip and skip the IE row", () => {
    const cells = [
      { fw: "own1", fund: "f1", company: "c1" },
      { fw: "own1", fund: "f1", company: "c2" },
      { fw: "shared", fund: "f2", company: "c3" },
      { fw: IE_ROW, fund: "f1", company: "c1" },
    ];
    const back = decodeExtras(encodeExtras(cells));
    assert.equal(back.length, 3);
    assert.ok(back.some((c) => c.fw === "own1" && c.company === "c2"));
    assert.ok(!back.some((c) => c.fw === IE_ROW));
  });
  it("decodeExtras tolerates empty and broken input", () => {
    assert.deepEqual(decodeExtras(undefined), []);
    assert.deepEqual(decodeExtras("a~b"), []);
  });
});

describe("eligibility", () => {
  const f1 = { id: "f1", managerId: "gp1" };
  const f2 = { id: "f2", managerId: "gp2" };
  it("fund-owned only for that fund", () => {
    assert.equal(frameworkEligibleForFund(ctx.frameworks.own1, f1), true);
    assert.equal(frameworkEligibleForFund(ctx.frameworks.own1, f2), false);
  });
  it("manager-owned for the managers funds", () => {
    assert.equal(frameworkEligibleForFund(ctx.frameworks.mgr2, f2), true);
    assert.equal(frameworkEligibleForFund(ctx.frameworks.mgr2, f1), false);
  });
  it("shared for all, templates never", () => {
    assert.equal(frameworkEligibleForFund(ctx.frameworks.shared, f1), true);
    assert.equal(frameworkEligibleForFund(ctx.frameworks.tpl, f1), false);
  });
});

describe("validateMatrix", () => {
  it("accepts valid cells", () => {
    const r = validateMatrix(
      [{ fw: "own1", fund: "f1", company: "c1" }, { fw: IE_ROW, fund: "f2", company: "c3" }],
      ctx,
    );
    assert.equal(r.valid.length, 2);
    assert.equal(r.rejected.length, 0);
  });
  it("rejects unselected fund, foreign company, ineligible or unknown framework", () => {
    const r = validateMatrix(
      [
        { fw: IE_ROW, fund: "f9", company: "c1" },
        { fw: IE_ROW, fund: "f1", company: "c3" },
        { fw: "own1", fund: "f2", company: "c2" },
        { fw: "nope", fund: "f1", company: "c1" },
      ],
      ctx,
    );
    assert.deepEqual(r.rejected.map((x) => x.reason), [
      "fund_not_selected", "company_not_held", "framework_not_eligible", "framework_not_eligible",
    ]);
    assert.equal(r.valid.length, 0);
  });
});

describe("resolveScope", () => {
  it("IE defaults to all holdings minus exclusions; extras only where ticked", () => {
    const s = resolveScope({
      ctx,
      excluded: new Set(["f1_c2"]),
      extras: [{ fw: "own1", fund: "f1", company: "c1" }],
    });
    assert.deepEqual(s.ieByFund.get("f1"), ["c1"]);
    assert.deepEqual(s.ieByFund.get("f2"), ["c2", "c3"]);
    assert.deepEqual(s.extraByFw.get("own1")?.get("f1"), ["c1"]);
    assert.equal(s.extraByFw.get("own1")?.has("f2"), false);
    assert.equal(s.rejected.length, 0);
  });
  it("a company only in an extra row is still asked; one in no row is not", () => {
    const s = resolveScope({
      ctx,
      excluded: new Set(["f1_c1", "f1_c2"]),
      extras: [{ fw: "shared", fund: "f1", company: "c1" }],
    });
    assert.deepEqual([...(s.askedByFund.get("f1") ?? [])], ["c1"]);
    assert.equal(s.ieByFund.has("f1"), false);
  });
  it("reports tampered extras", () => {
    const s = resolveScope({ ctx, excluded: new Set(), extras: [{ fw: "own1", fund: "f2", company: "c2" }] });
    assert.equal(s.rejected.length, 1);
    assert.equal(s.extraByFw.size, 0);
  });
});

describe("managers", () => {
  it("parseIdList trims, drops empties and duplicates", () => {
    assert.deepEqual(parseIdList(" a, b,,a ,"), ["a", "b"]);
    assert.deepEqual(parseIdList(undefined), []);
  });
  it("fundsOutsideManagers: no manager selected allows every fund", () => {
    assert.deepEqual(fundsOutsideManagers(ctx.funds, []), []);
  });
  it("fundsOutsideManagers flags funds of unselected or missing managers", () => {
    assert.deepEqual(fundsOutsideManagers(ctx.funds, ["gp1"]), ["f2"]);
    assert.deepEqual(fundsOutsideManagers(ctx.funds, ["gp1", "gp2"]), []);
    assert.deepEqual(fundsOutsideManagers([{ id: "f3", managerId: null }], ["gp1"]), ["f3"]);
  });
  it("invalidManagers rejects funds, inactive and unknown ids", () => {
    const units = [
      { id: "gp1", kind: "manager", is_active: true },
      { id: "gp2", kind: "manager", is_active: false },
      { id: "f1", kind: "fund", is_active: true },
    ];
    assert.deepEqual(invalidManagers(["gp1", "gp2", "f1", "zz"], units), ["gp2", "f1", "zz"]);
  });
  it("unionLists merges and dedupes", () => {
    assert.deepEqual(unionLists([["T2.4", "T3.9"], ["T3.9"], []]), ["T2.4", "T3.9"]);
  });
});
