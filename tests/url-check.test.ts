// Suggested checks Phase 1b (PLAN-suggested-checks.md, S1): a check that the flow
// ends on a page ("Ends on /done"), with no element. Stored, replayed, exported,
// added by hand in Home and suggested from the live page.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { runTest, type Cdp } from "../src/replay/engine";
import { playwrightFromTest } from "../src/exporters/playwright-test";
import { manualStep, stepLabel, type SavedTest, type TestStep } from "../src/test-steps";
import { suggestChecks } from "../src/suggest-checks";
import { buildCheckEvent } from "../src/checks";
import { countSpecChecks } from "../cli/mcp-server";

const ORIGIN = "https://shop.example";
const ends = (path: string): TestStep => ({ kind: "assert", label: stepLabel({ kind: "assert", assert: { kind: "url", expected: path } }), assert: { kind: "url", expected: path } });
const click: TestStep = { kind: "click", label: "c", target: { tag: "button", id: "go", text: "Go" } };
const test = (steps: TestStep[]): SavedTest => ({ id: "tst_1", name: "t", origin: ORIGIN, startUrl: ORIGIN + "/cart", steps });

describe("the url check", () => {
  it("reads as Check the page is /path", () => {
    expect(ends("/done").label).toBe("Check the page is /done");
  });

  it("is never an element's check event", () => {
    const el = { tag: "div", text: "x", label: "x" } as any;
    expect(buildCheckEvent(el, "url", "/done")).toBeNull();
  });
});

describe("store", () => {
  const sandbox: Record<string, unknown> = { URL, JSON, Map, Array, Object, Promise, Date, Number, String, Math };
  sandbox.self = sandbox;
  runInContext(readFileSync(join(__dirname, "..", "tracebug-extension", "test-store.js"), "utf8"), createContext(sandbox));
  const mod = sandbox.TBTestStore as any;
  let t = 1000;
  const store = () => mod.createTestStore(mod.memoryBackend(), () => ++t);
  const withCheck = (assert: unknown) => ({ id: "a", name: "n", startUrl: ORIGIN + "/cart", steps: [click, { kind: "assert", label: "u", assert }] });

  it("keeps a url check without an element, path only", async () => {
    const r = await store().saveTest(ORIGIN, withCheck({ kind: "url", expected: "/done" }));
    expect(r.ok).toBe(true);
    expect(r.test.steps[1]).toEqual({ kind: "assert", label: "u", assert: { kind: "url", expected: "/done" } });
  });

  it("refuses a url check that isn't a path", async () => {
    expect((await store().saveTest(ORIGIN, withCheck({ kind: "url", expected: "https://evil.example/x" }))).code).toBe("bad_step");
    expect((await store().saveTest(ORIGIN, withCheck({ kind: "url", expected: "" }))).code).toBe("bad_step");
  });
});

describe("replay", () => {
  function cdp(start: string, after: string): Cdp {
    let path = start;
    return {
      onEvent: () => () => {},
      async send(method: string, params: any = {}) {
        if (method === "Runtime.evaluate") {
          if (params.expression === "location.origin") return { result: { value: ORIGIN } };
          if (params.expression === "location.pathname") return { result: { value: path } };
          try {
            // eslint-disable-next-line no-eval
            const v = (0, eval)(params.expression);
            return { result: { value: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) } };
          } catch (e) { return { exceptionDetails: { text: String(e) } }; }
        }
        if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") path = after;
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
        return {};
      },
    };
  }
  beforeEach(() => {
    document.body.innerHTML = '<button id="go">Go</button>';
    (Element.prototype as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10, x: 0, y: 0 });
    (document as any).elementFromPoint = () => document.getElementById("go");
    (Element.prototype as any).scrollIntoView = () => {};
  });
  const run = (steps: TestStep[], c: Cdp) => {
    let now = 1_000_000;
    return runTest(test(steps), c, { values: {}, shouldStop: () => false, stepTimeoutMs: 1000, checkTimeoutMs: 600, now: () => now, sleep: async (ms: number) => { now += ms; } });
  };

  it("passes when the flow ends on the page", async () => {
    expect((await run([click, ends("/done")], cdp("/cart", "/done"))).result).toBe("passed");
  });

  it("fails with the page it ended on", async () => {
    const r = await run([click, ends("/done")], cdp("/cart", "/error"));
    expect(r).toMatchObject({ result: "failed", failedStep: 1, expected: "page is /done", actual: "/error" });
  });
});

describe("Playwright export", () => {
  it("checks the path the page ends on, as one counted check", () => {
    const spec = playwrightFromTest(test([click, ends("/done")]))!;
    expect(spec).toContain(`await expect.poll(() => new URL(page.url()).pathname, 'Check: the page should be /done').toBe('/done');`);
    expect(countSpecChecks(spec)).toBe(1);
  });

  it("keeps a token in the path out of the spec", () => {
    const spec = playwrightFromTest(test([click, ends("/reset/eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123456789")]))!;
    expect(spec).not.toContain("eyJhbGci");
    expect(spec).toContain(".startsWith('/reset/')");
  });
});

describe("Home's Add a step", () => {
  it("adds Check: page ends on, as a path on the site", () => {
    expect(manualStep("url", "", "/done?x=1", ORIGIN)).toMatchObject({ kind: "assert", assert: { kind: "url", expected: "/done" }, label: "Check the page is /done" });
    expect(manualStep("url", "", "https://other.example/x", ORIGIN)).toEqual({ error: `The page must be on ${ORIGIN}.` });
  });
});

describe("suggested", () => {
  const visible = () => true;
  const at = (path: string) => window.history.replaceState(null, "", path);
  beforeEach(() => { document.body.innerHTML = "<h1>Order placed</h1>"; });

  it("suggests the page the flow ended on, before the heading", () => {
    at("/done");
    const got = suggestChecks(document, [click], { isVisible: visible, startUrl: window.location.origin + "/cart" });
    expect(got.map((s) => [s.kind, s.expected, s.label])).toEqual([["url", "/done", "Ends on /done"], ["contains", "Order placed", 'Heading shows "Order placed"']]);
    expect(got[0].element).toBeUndefined();
  });

  it("not when the flow stayed on its start page, or already checks the page", () => {
    at("/cart");
    expect(suggestChecks(document, [click], { isVisible: visible, startUrl: window.location.origin + "/cart" }).some((s) => s.kind === "url")).toBe(false);
    at("/done");
    expect(suggestChecks(document, [click, ends("/done")], { isVisible: visible, startUrl: window.location.origin + "/cart" }).some((s) => s.kind === "url")).toBe(false);
  });

  it("not a path that holds a token", () => {
    at("/reset/eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123456789");
    expect(suggestChecks(document, [click], { isVisible: visible, startUrl: window.location.origin + "/cart" }).some((s) => s.kind === "url")).toBe(false);
  });
});

// Testbed D9 (2026-12-20): the record a flow creates has a new id each run, so
// waits and "Ends on" checks use the route (/orders/*), not the row.
describe("record ids in the path (D9)", () => {
  const visible = () => true;
  const at = (path: string) => window.history.replaceState(null, "", path);
  const wait = (url: string): TestStep => ({ kind: "wait_url", label: `Wait for ${url}`, url });
  function cdp(start: string, after: string): Cdp {
    let path = start;
    return {
      onEvent: () => () => {},
      async send(method: string, params: any = {}) {
        if (method === "Runtime.evaluate") {
          if (params.expression === "location.origin") return { result: { value: ORIGIN } };
          if (params.expression === "location.pathname") return { result: { value: path } };
          try {
            // eslint-disable-next-line no-eval
            const v = (0, eval)(params.expression);
            return { result: { value: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) } };
          } catch (e) { return { exceptionDetails: { text: String(e) } }; }
        }
        if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") path = after;
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } };
        return {};
      },
    };
  }
  const run = (steps: TestStep[], c: Cdp) => {
    let now = 1_000_000;
    return runTest(test(steps), c, { values: {}, shouldStop: () => false, stepTimeoutMs: 1000, checkTimeoutMs: 600, now: () => now, sleep: async (ms: number) => { now += ms; } });
  };
  beforeEach(() => {
    document.body.innerHTML = '<button id="go">Go</button><h1>Order placed</h1>';
    (Element.prototype as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10, x: 0, y: 0 });
    (document as any).elementFromPoint = () => document.getElementById("go");
    (Element.prototype as any).scrollIntoView = () => {};
  });

  it("suggests Ends on the route, not the record", () => {
    at("/orders/LS-24556");
    const got = suggestChecks(document, [click], { isVisible: visible, startUrl: window.location.origin + "/cart" });
    expect(got[0]).toMatchObject({ kind: "url", expected: "/orders/*", label: "Ends on /orders/*" });
  });

  it("a test saved with the old exact id still reaches the new record's page", async () => {
    expect((await run([click, wait("/orders/LS-24556"), ends("/orders/*")], cdp("/cart", "/orders/LS-99001"))).result).toBe("passed");
  });

  it("a confirmed exact path is still exact", async () => {
    const r = await run([click, ends("/orders/LS-24556")], cdp("/cart", "/orders/LS-99001"));
    expect(r).toMatchObject({ result: "failed", failedStep: 1, actual: "/orders/LS-99001" });
  });

  it("the route never matches another page", async () => {
    const r = await run([click, wait("/orders/*")], cdp("/cart", "/cart"));
    expect(r).toMatchObject({ result: "failed", failedStep: 1 });
  });

  it("exports the route as a one-segment pattern", () => {
    const spec = playwrightFromTest(test([click, wait("/orders/*"), ends("/orders/*")]))!;
    expect(spec).toContain(`await page.waitForURL((u) => new RegExp('^/orders/[^/]+$').test(u.pathname));`);
    expect(spec).toContain(`.toMatch(new RegExp('^/orders/[^/]+$'));`);
    expect(countSpecChecks(spec)).toBe(1);
  });
});
