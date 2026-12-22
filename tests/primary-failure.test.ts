// Fix-receipt review T1 / testbed D1 (2026-12-20): the failure a saved test looks for decides
// whether Verify may say "Verified". Failed logins before the right password, or a 4xx the app
// handled, must not outrank the crash the ticket is about.
import { describe, it, expect } from "vitest";
import { pickPrimaryFailure } from "../src/exporters/playwright-test";
import { generateRootCauseHint, generateSmartSummary } from "../src/report-builder";
import type { BugReport } from "../src/types";

const ORIGIN = "https://shop.test";
type Req = { method: string; url: string; status: number; timestamp: number };

function report(opts: { failed?: Req[]; ok?: Req[]; errors?: { message: string; timestamp: number }[]; uncaught?: number[] }): BugReport {
  const failed = opts.failed || [];
  const all = [...failed, ...(opts.ok || [])].sort((a, b) => a.timestamp - b.timestamp).map((r) => ({ ...r, duration: 10 }));
  const events = (opts.uncaught || []).map((t) => ({ id: `e${t}`, sessionId: "s", projectId: "p", type: "error", page: "/cart", timestamp: t, data: {} }));
  return {
    networkErrors: failed.map((r) => ({ ...r, duration: 10 })),
    networkRequests: all,
    consoleErrors: opts.errors || [],
    session: { sessionId: "s", events } as any,
  } as unknown as BugReport;
}

const login401 = (t: number): Req => ({ method: "POST", url: `${ORIGIN}/api/auth/login`, status: 401, timestamp: t });
const login200: Req = { method: "POST", url: `${ORIGIN}/api/auth/login`, status: 200, timestamp: 5000 };
const typeError = { message: "TypeError: Cannot read properties of undefined (reading 'percent')", timestamp: 9000 };

describe("pickPrimaryFailure", () => {
  it("skips failed logins that a later login fixed, and names the crash (testbed B1, run 1)", () => {
    const got = pickPrimaryFailure(report({ failed: [login401(1000), login401(2000)], ok: [login200], errors: [typeError], uncaught: [9000] }));
    expect(got).toMatchObject({ kind: "console", needle: typeError.message.slice(0, 60) });
  });

  it("an uncaught error outranks a 4xx the app answered (invalid coupon 404, run 2)", () => {
    const coupon404: Req = { method: "GET", url: `${ORIGIN}/api/coupons/asd`, status: 404, timestamp: 7000 };
    expect(pickPrimaryFailure(report({ failed: [coupon404], errors: [typeError], uncaught: [9000] })).kind).toBe("console");
  });

  it("a server failure comes first", () => {
    const patch500: Req = { method: "PATCH", url: `${ORIGIN}/api/profile`, status: 500, timestamp: 8000 };
    expect(pickPrimaryFailure(report({ failed: [patch500], errors: [typeError], uncaught: [9000] })))
      .toMatchObject({ kind: "network", needle: "/api/profile", display: `PATCH ${ORIGIN}/api/profile → 500` });
    const offline: Req = { method: "GET", url: `${ORIGIN}/api/me`, status: 0, timestamp: 1 };
    expect(pickPrimaryFailure(report({ failed: [offline] })).display).toContain("NETWORK_ERROR");
  });

  it("a 4xx with no crash is the bug (fake 'Address saved' over a 422, B5)", () => {
    const addr422: Req = { method: "POST", url: `${ORIGIN}/api/addresses`, status: 422, timestamp: 3000 };
    expect(pickPrimaryFailure(report({ failed: [addr422] }))).toMatchObject({ kind: "network", needle: "/api/addresses" });
  });

  it("a 4xx outranks an error the app only logged (framework dev warnings are console.error too)", () => {
    const addr422: Req = { method: "POST", url: `${ORIGIN}/api/addresses`, status: 422, timestamp: 3000 };
    const warning = { message: "Warning: Each child in a list should have a unique \"key\" prop.", timestamp: 1000 };
    expect(pickPrimaryFailure(report({ failed: [addr422], errors: [warning] })).kind).toBe("network");
    expect(pickPrimaryFailure(report({ errors: [warning] })).kind).toBe("console");
  });

  it("a 4xx that keeps failing (no later success) still counts, and nothing at all is none", () => {
    const me401 = (t: number): Req => ({ method: "GET", url: `${ORIGIN}/api/me`, status: 401, timestamp: t });
    expect(pickPrimaryFailure(report({ failed: [me401(1), me401(2)] }))).toMatchObject({ kind: "network", needle: "/api/me" });
    expect(pickPrimaryFailure(report({ failed: [login401(1)], ok: [login200] }))).toEqual({ kind: "none", needle: "", display: "" });
  });

  it("a success BEFORE the failure doesn't make it recovered", () => {
    const early: Req = { ...login200, timestamp: 100 };
    expect(pickPrimaryFailure(report({ failed: [login401(1000)], ok: [early] }))).toMatchObject({ kind: "network", needle: "/api/auth/login" });
  });
});


// Testbed D1 (2026-12-20): the report's Summary and root-cause hint use the same pick.

describe("report Summary and root-cause hint (D1)", () => {
  const withClick = (r: BugReport) => ({ ...r, environment: { url: `${ORIGIN}/cart` }, clickedElement: { tag: "button", text: "Apply" } } as unknown as BugReport);

  it("B1 run 1: name the crash, not the failed logins before it", () => {
    const r = withClick(report({ failed: [login401(1000), login401(2000)], ok: [login200], errors: [typeError], uncaught: [9000] }));
    const hint = generateRootCauseHint(r);
    expect(hint.hint).toMatch(/^TypeError/);
    expect(hint.hint).not.toContain("/api/auth/login");
    expect(generateSmartSummary(r)).toMatch(/^TypeError thrown when clicking 'Apply' button on \/cart/);
  });

  it("only requests that later succeeded: low confidence, says they recovered", () => {
    const r = withClick(report({ failed: [login401(1000)], ok: [login200] }));
    const hint = generateRootCauseHint(r);
    expect(hint.confidence).toBe("low");
    expect(hint.hint).toContain("then succeeded on a later try");
    expect(generateSmartSummary(r)).toContain("failed requests later succeeded");
  });

  it("a server failure is still the high-confidence cause", () => {
    const patch500: Req = { method: "PATCH", url: `${ORIGIN}/api/profile`, status: 500, timestamp: 8000 };
    const r = withClick(report({ failed: [patch500], errors: [typeError], uncaught: [9000] }));
    expect(generateRootCauseHint(r)).toMatchObject({ confidence: "high" });
    expect(generateRootCauseHint(r).hint).toContain("/api/profile");
    expect(generateSmartSummary(r)).toMatch(/^API PATCH \/api\/profile failed with 500/);
  });

  it("a 4xx with no crash is still named (B5)", () => {
    const addr422: Req = { method: "POST", url: `${ORIGIN}/api/addresses`, status: 422, timestamp: 3000 };
    expect(generateRootCauseHint(withClick(report({ failed: [addr422] }))).hint).toContain("/api/addresses failed with 422");
  });
});
