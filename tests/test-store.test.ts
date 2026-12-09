// ADR 013: saved tests live in the extension's IndexedDB (own DB, beside the
// tickets). Same guarantees as the ticket store: verified writes, a site
// reaches only its own tests, masked values never stored.
import { describe, it, expect, beforeEach } from "vitest";
import { createChromeMock, loadBackground } from "./helpers/chrome-mock";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";

function loadModule(): any {
  const sandbox: Record<string, unknown> = { URL, JSON, Map, Array, Object, Promise, Date, Number, String, Math };
  sandbox.self = sandbox;
  const ctx = createContext(sandbox);
  const file = join(__dirname, "..", "tracebug-extension", "test-store.js");
  runInContext(readFileSync(file, "utf8"), ctx, { filename: "test-store.js" });
  return sandbox.TBTestStore;
}

const A = "https://shop.example";
const B = "https://other.example";
const mod = loadModule();

function test(id = "tst_1", extra: Record<string, unknown> = {}) {
  return {
    id,
    name: "Checkout",
    startUrl: A + "/cart",
    steps: [
      { kind: "type", label: "Type email", target: { name: "email" }, value: "a@b.c" },
      { kind: "type", label: "Type password", target: { name: "pw", type: "password" }, value: "secret", askAtRun: true },
      { kind: "click", label: 'Click "Pay"', target: { tag: "button", text: "Pay" } },
      { kind: "wait_url", label: "Wait for /done", url: "/done" },
      { kind: "assert", label: "Check", target: { id: "msg" }, assert: { kind: "contains", expected: "Thanks" } },
    ],
    ...extra,
  };
}

describe("test store", () => {
  let t = 1000;
  let store: any;
  beforeEach(() => {
    t = 1000;
    store = mod.createTestStore(mod.memoryBackend(), () => ++t);
  });

  it("saves, verifies and lists a test on its own origin", async () => {
    const r = await store.saveTest(A, test());
    expect(r.ok).toBe(true);
    expect(r.test.origin).toBe(A);
    expect(r.test.createdAt).toBe(r.test.updatedAt);
    const l = await store.listTests(A);
    expect(l.tests.map((x: any) => x.id)).toEqual(["tst_1"]);
  });

  it("drops the value of a step asked at run", async () => {
    const r = await store.saveTest(A, test());
    const pw = r.test.steps[1];
    expect(pw.askAtRun).toBe(true);
    expect(pw.value).toBeUndefined();
    expect(JSON.stringify(r.test)).not.toContain("secret");
  });

  it("scopes every read and write to the origin", async () => {
    await store.saveTest(A, test());
    expect((await store.listTests(B)).tests).toEqual([]);
    expect((await store.getTest("tst_1", B)).code).toBe("not_found");
    expect((await store.removeTest("tst_1", B)).code).toBe("not_found");
    expect((await store.saveTest(B, test("tst_1", { startUrl: B + "/" }))).code).toBe("conflict");
    expect((await store.addRun("tst_1", { result: "passed" }, B)).code).toBe("not_found");
    // Extension pages (null scope) see everything.
    expect((await store.listTests(null)).tests).toHaveLength(1);
    expect((await store.listTests("javascript:")).code).toBe("bad_origin");
  });

  it("rejects a start page or navigate step on another site", async () => {
    expect((await store.saveTest(A, test("x", { startUrl: B + "/" }))).code).toBe("bad_test");
    const nav = test("y");
    nav.steps.push({ kind: "navigate", label: "Go", url: B + "/admin" } as any);
    expect((await store.saveTest(A, nav)).code).toBe("bad_step");
    const js = test("z");
    js.steps.push({ kind: "navigate", label: "Go", url: "javascript:alert(1)" } as any);
    expect((await store.saveTest(A, js)).code).toBe("bad_step");
  });

  it("rejects unknown kinds, checks without expected text and empty tests", async () => {
    expect((await store.saveTest(A, test("a", { steps: [{ kind: "eval", label: "x" }] }))).code).toBe("bad_step");
    expect((await store.saveTest(A, test("b", { steps: [{ kind: "assert", label: "x", target: { id: "m" }, assert: { kind: "text" } }] }))).code).toBe("bad_step");
    expect((await store.saveTest(A, test("c", { steps: [] }))).code).toBe("bad_test");
    expect((await store.saveTest(A, test("d", { steps: [{ kind: "wait_url", label: "w", url: "/x" }] }))).code).toBe("bad_test");
    const many = Array.from({ length: mod.MAX_STEPS + 1 }, () => ({ kind: "click", label: "c", target: { id: "b" } }));
    expect((await store.saveTest(A, test("e", { steps: many }))).code).toBe("too_large");
  });

  it("refuses a step aimed at an embedded frame (audit A-13)", async () => {
    for (const tag of ["iframe", "IFRAME", "frame", "object", "embed"]) {
      const r = await store.saveTest(A, test("f_" + tag, { steps: [{ kind: "click", label: "c", target: { tag, name: "victim" } }] }));
      expect(r.code).toBe("bad_step");
    }
  });

  it("keeps createdAt and the last run when a test is edited", async () => {
    const first = (await store.saveTest(A, test())).test;
    await store.addRun("tst_1", { result: "failed", failedStep: 2, startedAt: 5 }, A);
    const again = (await store.saveTest(A, test("tst_1", { name: "Renamed" }))).test;
    expect(again.createdAt).toBe(first.createdAt);
    expect(again.updatedAt).toBeGreaterThan(first.updatedAt);
    expect(again.name).toBe("Renamed");
    expect(again.lastRun).toMatchObject({ result: "failed", failedStep: 2 });
  });

  it("reports a write that did not stick", async () => {
    const backend = mod.memoryBackend();
    const lossy = { ...backend, putTest: async () => {} };
    const s = mod.createTestStore(lossy, () => 1);
    expect((await s.saveTest(A, test())).code).toBe("unverified");
  });

  it("keeps the newest runs only and sets lastRun", async () => {
    await store.saveTest(A, test());
    for (let i = 0; i < mod.MAX_RUNS + 5; i++) {
      await store.addRun("tst_1", { result: i % 2 ? "passed" : "failed", startedAt: i }, A);
    }
    const runs = (await store.listRuns("tst_1", A)).runs;
    expect(runs).toHaveLength(mod.MAX_RUNS);
    expect(runs[0].startedAt).toBe(mod.MAX_RUNS + 4);
    expect((await store.getTest("tst_1", A)).test.lastRun.startedAt).toBe(mod.MAX_RUNS + 4);
  });

  it("keeps only a well-formed image screenshot on a run", async () => {
    await store.saveTest(A, test());
    const ok = await store.addRun("tst_1", { result: "failed", screenshot: "data:image/webp;base64,AAAA" }, A);
    expect(ok.run.screenshot).toBe("data:image/webp;base64,AAAA");
    const bad = await store.addRun("tst_1", { result: "failed", screenshot: "data:text/html;base64,AAAA" }, A);
    expect(bad.run.screenshot).toBeUndefined();
    expect((await store.addRun("tst_1", { result: "maybe" }, A)).code).toBe("bad_run");
  });

  it("removes a test's runs with it", async () => {
    await store.saveTest(A, test());
    await store.addRun("tst_1", { result: "passed" }, A);
    expect((await store.removeTest("tst_1", A)).ok).toBe(true);
    expect((await store.getTest("tst_1", null)).code).toBe("not_found");
    await store.saveTest(A, test());
    expect((await store.listRuns("tst_1", A)).runs).toEqual([]);
  });
  it("keeps a click's point as whole pixels, and drops a bad one", async () => {
    const r = await store.saveTest(A, test("tst_at", { steps: [
      { kind: "click", label: "a", target: { id: "x" }, at: { x: 12.6, y: 3 } },
      { kind: "click", label: "b", target: { id: "y" }, at: { x: -1, y: "2" } },
    ] }));
    expect(r.ok).toBe(true);
    expect(r.test.steps[0].at).toEqual({ x: 13, y: 3 });
    expect(r.test.steps[1].at).toBeUndefined();
  });
});

describe("worker: who may use the test store", () => {
  let mock: any;
  const send = (message: Record<string, unknown>, sender: Record<string, unknown>): Promise<any> =>
    new Promise((resolve) => mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, resolve));
  const page = (origin: string, extra: Record<string, unknown> = {}) => ({ tab: { id: 3 }, frameId: 0, origin, url: `${origin}/x`, ...extra });
  const extPage = (file: string) => ({ tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}${file}` });

  beforeEach(() => {
    mock = createChromeMock();
    const sb: any = loadBackground(mock);
    sb.TBTestStore.idbBackend = sb.TBTestStore.memoryBackend;
  });

  it("a page saves its own site's test; the origin comes from the sender", async () => {
    expect((await send({ type: "tb:tests:save", data: { test: test("a1") } }, page(A))).ok).toBe(true);
    // Site B claims A's test id: refused, never overwritten.
    expect((await send({ type: "tb:tests:save", data: { test: test("a1", { startUrl: B + "/" }) } }, page(B))).code).toBe("conflict");
    expect((await send({ type: "tb:tests:list", data: { origin: A } }, page(B))).tests).toEqual([]);
    expect((await send({ type: "tb:tests:list" }, page(A))).tests.map((t: any) => t.id)).toEqual(["a1"]);
  });

  it("a page can't read, delete or list runs; Home can", async () => {
    await send({ type: "tb:tests:save", data: { test: test("a1") } }, page(A));
    for (const type of ["tb:tests:get", "tb:tests:delete", "tb:tests:runs"]) {
      expect((await send({ type, data: { id: "a1" } }, page(A))).code).toBe("rejected");
    }
    expect((await send({ type: "tb:tests:get", data: { id: "a1" } }, extPage("home.html"))).test.origin).toBe(A);
    expect((await send({ type: "tb:tests:runs", data: { id: "a1" } }, extPage("home.html"))).runs).toEqual([]);
    expect((await send({ type: "tb:tests:delete", data: { id: "a1" } }, extPage("home.html"))).ok).toBe(true);
  });

  it("Home edits an existing test under its stored site and can't create one", async () => {
    await send({ type: "tb:tests:save", data: { test: test("a1") } }, page(A));
    const r = await send({ type: "tb:tests:save", data: { test: test("a1", { name: "Renamed" }) } }, extPage("home.html"));
    expect(r.ok).toBe(true);
    expect(r.test).toMatchObject({ name: "Renamed", origin: A });
    expect((await send({ type: "tb:tests:save", data: { test: test("new") } }, extPage("home.html"))).code).toBe("not_found");
  });

  it("only Home links a test to tickets; a page's save keeps the links as they are", async () => {
    await send({ type: "tb:tests:save", data: { test: test("l1") } }, page(A));
    const linked = await send({ type: "tb:tests:save", data: { test: test("l1", { ticketIds: ["s_1121", "s_1121", "", 5] }) } }, extPage("home.html"));
    expect(linked.test.ticketIds).toEqual(["s_1121"]);
    // EXT-4: the site can't save over an existing test at all (links, name, steps all stay).
    const again = await send({ type: "tb:tests:save", data: { test: test("l1", { name: "Renamed", ticketIds: ["evil"] }) } }, page(A));
    expect(again.ok).toBe(false);
    expect(again.code).toBe("conflict");
    const kept = await send({ type: "tb:tests:get", data: { id: "l1" } }, extPage("home.html"));
    expect(kept.test.ticketIds).toEqual(["s_1121"]);
    expect(kept.test.name).not.toBe("Renamed");
    // Home unlinks.
    expect((await send({ type: "tb:tests:save", data: { test: test("l1", { ticketIds: [] }) } }, extPage("home.html"))).test.ticketIds).toEqual([]);
  });

  it("Home creates a test from a capture only when asked to, and never over an existing one", async () => {
    const made = await send({ type: "tb:tests:save", data: { create: true, test: test("new", { origin: A }) } }, extPage("home.html"));
    expect(made.ok).toBe(true);
    expect(made.test.origin).toBe(A);
    expect((await send({ type: "tb:tests:save", data: { create: true, test: test("new", { origin: A, name: "Other" }) } }, extPage("home.html"))).code).toBe("conflict");
    expect((await send({ type: "tb:tests:save", data: { create: true, test: test("bad", { origin: "file://" }) } }, extPage("home.html"))).code).toBe("bad_origin");
    // A page can't use create to save under another site.
    expect((await send({ type: "tb:tests:save", data: { create: true, test: test("p1", { startUrl: B + "/" }) } }, page(A))).ok).toBe(false);
  });

  it("rejects iframes, unknown extension pages and other extensions", async () => {
    const save = { type: "tb:tests:save", data: { test: test("x") } };
    expect((await send(save, page(A, { frameId: 2 }))).code).toBe("rejected");
    expect((await send({ type: "tb:tests:list" }, extPage("offscreen.html"))).code).toBe("rejected");
    const other = await new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(
      { type: "tb:tests:list" }, { id: "another-extension", ...page(A) }, resolve));
    expect(other.code).toBe("rejected");
  });

  it("keeps the captured failure only in a known shape", async () => {
    const ok = await send({ type: "tb:tests:save", data: { test: test("f1", { failure: { kind: "network", needle: "/api/pay", display: "POST /api/pay → 500" } }) } }, page(A));
    expect(ok.test.failure).toEqual({ kind: "network", needle: "/api/pay", display: "POST /api/pay → 500" });
    const bad = await send({ type: "tb:tests:save", data: { test: test("f2", { failure: { kind: "eval", needle: "x" } }) } }, page(A));
    expect(bad.test.failure).toBeUndefined();
  });
});
