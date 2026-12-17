// Verify fixes (PLAN-verify-fixes.md, Phase 0): which tests a set of fixed
// tickets has, what one run proves, and each ticket's verdict. The rule under
// test: only a pass with checks AND a recorded error that stayed away is "Verified".
import { describe, it, expect } from "vitest";
import {
  testsForTickets, testOutcome, ticketOutcome, isLinkedTo, hasChecks,
  OUTCOME_ORDER, OUTCOME_TEXT, type VerifyOutcome,
} from "../src/home/verify";
import type { SavedTest, TestStep } from "../src/test-steps";

const click: TestStep = { kind: "click", label: 'Click "Pay"' };
const check: TestStep = { kind: "assert", label: 'Check "Paid" is visible', assert: { kind: "visible" } as TestStep["assert"] };
const failure: SavedTest["failure"] = { kind: "console", needle: "TypeError: x", display: "TypeError: x" };

function test(id: string, extra: Partial<SavedTest> = {}): SavedTest {
  return { id, name: id, origin: "https://app.test", startUrl: "https://app.test/", steps: [click], ...extra };
}

describe("isLinkedTo / hasChecks", () => {
  it("links by the capture it was saved from or by a Home link", () => {
    expect(isLinkedTo(test("a", { fromSessionId: "t1" }), "t1")).toBe(true);
    expect(isLinkedTo(test("a", { ticketIds: ["t2"] }), "t2")).toBe(true);
    expect(isLinkedTo(test("a", { fromSessionId: "t1", ticketIds: ["t2"] }), "t3")).toBe(false);
    expect(isLinkedTo(test("a"), "t1")).toBe(false);
  });
  it("a check is an assert step", () => {
    expect(hasChecks(test("a"))).toBe(false);
    expect(hasChecks(test("a", { steps: [click, check] }))).toBe(true);
  });
});

describe("testsForTickets", () => {
  const tests = [
    test("from-t1", { fromSessionId: "t1" }),
    test("both", { ticketIds: ["t1", "t2"] }),
    test("other", { fromSessionId: "t9" }),
    test("t2-and-own", { fromSessionId: "t2", ticketIds: ["t2"] }),
  ];

  it("returns each linked test once, with every fixed ticket it covers", () => {
    const got = testsForTickets(tests, ["t1", "t2"]);
    expect(got.map((x) => x.test.id)).toEqual(["from-t1", "both", "t2-and-own"]);
    expect(got.find((x) => x.test.id === "both")!.ticketIds).toEqual(["t1", "t2"]);
    expect(got.find((x) => x.test.id === "t2-and-own")!.ticketIds).toEqual(["t2"]);
  });

  it("a test listed twice runs once; repeated ticket ids count once", () => {
    const got = testsForTickets([tests[1], tests[1]], ["t1", "t1", "t2"]);
    expect(got).toHaveLength(1);
    expect(got[0].ticketIds).toEqual(["t1", "t2"]);
  });

  it("no tickets or no links → nothing", () => {
    expect(testsForTickets(tests, [])).toEqual([]);
    expect(testsForTickets(tests, ["nope"])).toEqual([]);
    expect(testsForTickets([], ["t1"])).toEqual([]);
  });
});

describe("testOutcome", () => {
  const passed = { result: "passed" as const };

  it("Verified only with checks AND a recorded error that stayed away", () => {
    expect(testOutcome(test("a", { steps: [click, check], failure }), passed)).toBe("verified");
  });
  it("checks but no recorded error → Checks passed, never Verified (D2a)", () => {
    expect(testOutcome(test("a", { steps: [click, check] }), passed)).toBe("checks_passed");
  });
  it("no checks but the recorded error is gone → error_gone, never Verified", () => {
    expect(testOutcome(test("a", { failure }), passed)).toBe("error_gone");
  });
  it("no checks, nothing recorded → Steps ran, never Verified", () => {
    expect(testOutcome(test("a"), passed)).toBe("steps_ran");
  });
  it("failed → Still failing, whatever the test checks", () => {
    expect(testOutcome(test("a", { steps: [click, check], failure }), { result: "failed" })).toBe("still_failing");
    expect(testOutcome(test("a"), { result: "failed" })).toBe("still_failing");
  });
  it("stopped, error or no run → Couldn't run", () => {
    const t = test("a", { steps: [click, check], failure });
    expect(testOutcome(t, { result: "stopped" })).toBe("couldnt_run");
    expect(testOutcome(t, { result: "error" })).toBe("couldnt_run");
    expect(testOutcome(t, null)).toBe("couldnt_run");
    expect(testOutcome(t, undefined)).toBe("couldnt_run");
  });
});

describe("ticketOutcome", () => {
  it("no tests → null (the UI says No test yet)", () => {
    expect(ticketOutcome([])).toBeNull();
  });
  it("worst outcome wins", () => {
    expect(ticketOutcome(["verified", "still_failing", "steps_ran"])).toBe("still_failing");
    expect(ticketOutcome(["verified", "couldnt_run"])).toBe("couldnt_run");
    expect(ticketOutcome(["verified", "checks_passed"])).toBe("checks_passed");
    expect(ticketOutcome(["verified", "steps_ran", "error_gone"])).toBe("steps_ran");
  });
  it("Verified only when every test is Verified", () => {
    expect(ticketOutcome(["verified", "verified"])).toBe("verified");
    for (const o of OUTCOME_ORDER.filter((x) => x !== "verified")) {
      expect(ticketOutcome(["verified", o])).not.toBe("verified");
    }
  });
  it("order is worst first and complete", () => {
    expect(OUTCOME_ORDER[0]).toBe("still_failing");
    expect(OUTCOME_ORDER[OUTCOME_ORDER.length - 1]).toBe("verified");
    expect(new Set(OUTCOME_ORDER).size).toBe(Object.keys(OUTCOME_TEXT).length);
  });
});

describe("wording", () => {
  it("only the verified outcome says Verified", () => {
    for (const [o, text] of Object.entries(OUTCOME_TEXT) as [VerifyOutcome, string][]) {
      expect(/\bverified\b/i.test(text) && !/isn't verified/i.test(text)).toBe(o === "verified");
    }
  });
});
