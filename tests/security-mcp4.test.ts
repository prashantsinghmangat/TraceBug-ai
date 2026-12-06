// MCP-4 (2026-12 security audit, docs-internal/security-audit/MCP-4.md): an
// export is a file someone else hands the developer, so everything in it is
// untrusted. The MCP bug tools label page-derived fields in `untrustedFields`;
// each tool keeps that list by hand, and `get_fix_context` had drifted: the
// stack frames it returns (`error.topFrames[].fn` / `.bundled`, page-chosen
// text) were not labelled. Instead of pinning one field, the sweep below plants
// a marker in EVERY string of a hostile export, calls every bug tool, and
// fails on any marked string returned at a path the result does not label.
//
// The second half pins the file boundary the same tools share (MCP-1, MCP-5):
// traversal, outside paths, links and junctions, Windows path forms, files
// that change between the check and the read, and the one write (mark_fixed).
// All data is synthetic.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildReplayHtml, type BundlePayload } from "../src/exporters/html-template";
import {
  toolListBugReports, toolGetBugReport, toolGetConsoleErrors, toolGetNetworkActivity, toolGetReproSteps,
  toolGetScreenshot, toolGetPlaywrightTest, toolResolveStack, toolGetFixContext, toolMarkFixed,
  parseReportFile, readFileStable,
} from "../cli/mcp-server";
import { toolGetFinding, toolCompareAudits } from "../cli/audit-tools";

const MARK = "ZQXINJECT"; // letters only: survives every shape filter, so a filter is never the "fix"
const m = (s = "") => `${s}${MARK}${s ? "" : ""}`;

/** A 1x1 PNG, so get_screenshot has a real image to return. */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function hostilePayload(): BundlePayload {
  const stack = `TypeError: ${m("boom ")}\n    at ${MARK}Handler (https://shop.test/assets/${MARK}.js:1:120)\n    at ${MARK}Other (https://shop.test/assets/app.js:2:30)`;
  return {
    meta: {
      title: m("Checkout fails "), severity: m(), priority: m(), summary: m("s "), rootCause: m("rc "),
      page: `https://shop.test/${MARK}`, generatedAt: 1765000000000, sessionId: `sess_${MARK}`,
      environment: m("Chrome "), durationMs: 1000,
    },
    description: m("Steps: "),
    events: [{ timestamp: 1765000000100, type: "click", description: m("Click "), elapsed: "0:01", isError: false }],
    screenshots: [{ timestamp: 1765000000200, dataUrl: PNG, filename: `${MARK}.png` }],
    video: { dataUrl: "", mimeType: "video/webm", durationMs: 1000, sizeBytes: 1, startedAt: 1, comments: [{ offsetMs: 1, text: m() }] },
    playwrightTest: `test("${MARK}", async () => {});`,
    playwrightTestFilename: `${MARK}.spec.ts`,
    info: [{ k: m("k "), v: m("v ") }],
    consoleErrors: [{ message: m("err "), stack, timestamp: 1765000000300 }],
    consoleLogs: [{ level: "error", message: m("log "), stack, timestamp: 1765000000300 }],
    networkErrors: [{ method: m(), url: `https://api.test/${MARK}`, status: 500, duration: 5, timestamp: 1765000000400, response: m("body ") }],
    networkRequests: [{ method: m(), url: `https://api.test/${MARK}`, status: 500, duration: 5, timestamp: 1765000000400, response: m("body ") }],
    actions: [{ action: m("Click "), detail: m("d "), timestamp: 1765000000100 }],
    actionChips: [{ kind: "click", verb: m("Click "), nounLabel: m("Pay "), target: m("t "), detail: m("d "), timestamp: 1765000000100, isError: false }],
    annotations: [{ text: m("a ") }],
    elementAnnotations: [{ selector: m("#"), innerText: m(), comment: m(), component: { name: m(), source: { file: `src/${MARK}.tsx`, line: 3 } } }],
    voiceTranscripts: [{ text: m("said "), timestamp: 1765000000500, durationMs: 10 }],
    evidence: { dropped: m("dropped ") },
    rootCauseHint: m("hint "),
  } as unknown as BundlePayload;
}

/** Every string in `value` that holds the marker, with its path in untrustedFields form (`a.b[].c`). */
function markedPaths(value: unknown, at = "", out: string[] = []): string[] {
  if (typeof value === "string") { if (value.includes(MARK)) out.push(at); return out; }
  if (Array.isArray(value)) { for (const v of value) markedPaths(v, `${at}[]`, out); return out; }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "untrustedFields" || k === "untrustedNote") continue;
      markedPaths(v, at ? `${at}.${k}` : k, out);
    }
  }
  return out;
}

/** A marked path is fine when it is a labelled field or inside one. */
function unlabelled(result: { untrustedFields?: string[] } & Record<string, unknown>): string[] {
  const labels = result.untrustedFields ?? [];
  return markedPaths(result).filter((p) => !labels.some((u) => p === u || p.startsWith(`${u}.`) || p.startsWith(`${u}[]`)));
}

/** A saved test's Replay run with the marker in every field, including the
 *  ones TraceBug writes as fixed values (result, kinds, statuses, numbers). */
function hostileTestRunPayload(): BundlePayload {
  const p = hostilePayload() as unknown as Record<string, unknown>;
  p.testRun = {
    testId: MARK, name: m("Checkout test "), site: `https://${MARK}.test`, startUrl: `https://shop.test/${MARK}`,
    result: MARK, ranAt: MARK, durationMs: MARK, failedStepNumber: MARK, failedStepLabel: m("Pay "),
    message: m("msg "), expected: m("exp "), actual: m("act "), recordedBug: m("bug "),
    steps: [{ n: MARK, label: m("Click "), kind: MARK, status: MARK }],
    consoleErrors: [m("ce ")], failedRequests: [m("fr ")], checks: MARK,
  };
  return p as unknown as BundlePayload;
}

/** A source map whose sources, names and file name carry the marker: the
 *  searched folder can be someone else's repo or download. */
function writeHostileMap(folder: string) {
  fs.writeFileSync(path.join(folder, `${MARK}.js.map`), JSON.stringify({
    version: 3, file: `${MARK}.js`, sources: [`src/${MARK}.ts`], names: [MARK], mappings: "AAAAA",
  }));
}

// Everything lives in a folder whose NAME carries the marker, under report file
// names that carry it too: whoever hands over a zip or a folder picks both.
let root = "";
let dir = "";
let file = "";
let runFile = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "tb-mcp4-"));
  dir = path.join(root, `reports-${MARK}`);
  fs.mkdirSync(dir);
  file = path.join(dir, `tracebug-${MARK}.html`);
  runFile = path.join(dir, `tracebug-run-${MARK}.html`);
  fs.writeFileSync(file, buildReplayHtml(hostilePayload()), "utf8");
  fs.writeFileSync(runFile, buildReplayHtml(hostileTestRunPayload()), "utf8");
  writeHostileMap(dir);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe("MCP-4: page-derived text is labelled in every bug tool", () => {
  it("get_fix_context labels the stack frames it returns (the original finding)", () => {
    const r = toolGetFixContext(dir, { file, searchDir: dir }) as unknown as { untrustedFields: string[]; error: { topFrames: Array<{ fn: string }> } };
    expect(r.error.topFrames.some((f) => f.fn.includes(MARK))).toBe(true);
    expect(r.untrustedFields).toEqual(expect.arrayContaining(["error.topFrames[].fn", "error.topFrames[].bundled"]));
  });

  // Every bug tool, on a bug report and on a test-run report. The marked
  // strings include TraceBug's own text (investigationGuide, nextStep, note,
  // howToUse…): those are unlabelled, so any marker in them fails here.
  const tools: Array<[string, (f: string) => unknown]> = [
    ["list_bug_reports", () => toolListBugReports(dir, { dir })],
    ["get_bug_report", (f) => toolGetBugReport(dir, { file: f })],
    ["get_console_errors", (f) => toolGetConsoleErrors(dir, { file: f })],
    ["get_network_activity", (f) => toolGetNetworkActivity(dir, { file: f })],
    ["get_repro_steps", (f) => toolGetReproSteps(dir, { file: f })],
    ["get_screenshot", (f) => toolGetScreenshot(dir, { file: f, index: 0 })],
    ["get_playwright_test", (f) => toolGetPlaywrightTest(dir, { file: f })],
    ["resolve_stack", (f) => toolResolveStack(dir, { file: f, searchDir: dir })],
    ["get_fix_context", (f) => toolGetFixContext(dir, { file: f, searchDir: dir })],
    ["mark_fixed", (f) => toolMarkFixed(dir, { file: f, summary: "Fixed the total", files: ["src/cart.ts"] }, () => 1765000001000)],
  ];
  for (const [name, call] of tools) {
    for (const kind of ["bug report", "test run"] as const) {
      it(`${name} (${kind}): no marked string outside untrustedFields`, () => {
        const r = call(kind === "bug report" ? file : runFile) as { untrustedFields?: string[] } & Record<string, unknown>;
        expect(unlabelled(r), `${name} returned report text at unlabelled paths`).toEqual([]);
      });
    }
  }

  it("the map lookup really ran (map text and the map's path reach the result, labelled)", () => {
    const r = toolResolveStack(dir, { file, searchDir: dir }) as unknown as { stacks: Array<{ frames: Array<{ original: string | null; mapFile: string | null }> }> };
    const frame = r.stacks[0].frames[0];
    expect(frame.original).toContain(MARK);
    expect(frame.mapFile).toContain(MARK);
  });

  it("test-run fields TraceBug writes as fixed values are normalised, not passed on", () => {
    const r = toolGetBugReport(dir, { file: runFile }) as unknown as { testRun: Record<string, unknown> & { steps: Array<Record<string, unknown>> } };
    expect(r.testRun.result).toBe("error");
    expect(r.testRun.ranAt).toBe("");
    expect(r.testRun.durationMs).toBe(0);
    expect(r.testRun.failedStepNumber).toBeNull();
    expect(r.testRun.checks).toBeUndefined();
    expect(r.testRun.steps[0]).toMatchObject({ n: 1, kind: "other", status: "not run" });
    const listed = toolListBugReports(dir, { dir }) as unknown as { reports: Array<{ testRun: Record<string, unknown> | null }> };
    const run = listed.reports.find((x) => x.testRun)!.testRun!;
    expect(run.result).toBe("error");
    expect(run.failedStepNumber).toBeNull();
  });

  it("error paths name no report file or folder: a lookup that finds nothing", () => {
    let message = "";
    try { toolGetBugReport(dir, { file: "no-such-report-anywhere" }); } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/Not a TraceBug export/);
    expect(message).toMatch(/list_bug_reports/);
    expect(message).not.toContain(MARK);
  });

  it("error paths name no report-derived id: get_finding with an unknown id", () => {
    const run = { categories: [], findings: [{ id: `${MARK}-1`, fingerprint: MARK }, { id: `${MARK}-2`, fingerprint: MARK }] };
    let message = "";
    try { toolGetFinding(() => ({ payload: { audit: run as never, meta: { title: "a" } }, resolved: file }), { file, findingId: "nope" }); }
    catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/No finding/);
    expect(message).not.toContain(MARK);
  });

  it("compare_audits: report file names only under `untrusted`; a crafted category name never reaches nextStep", () => {
    const audit = (scannedAt: number, cats: Array<{ name: string; ran: boolean }>) =>
      ({ url: "https://shop.test/", scannedAt, truncated: 0, categories: cats, findings: [] });
    const before = audit(1765000000000, [{ name: "seo", ran: true }, { name: MARK, ran: true }]);
    const after = audit(1765000100000, [{ name: "seo", ran: true }]);
    const load = (f: string) => ({ payload: { audit: (f === "a" ? before : after) as never, meta: { title: "t" } }, resolved: path.join(dir, `tracebug-audit-${MARK}-${f}.html`) });
    const r = toolCompareAudits(load, { before: "a", after: "b" }) as unknown as Record<string, unknown> & { untrusted: Record<string, string>; nextStep: string; skippedCategories: string[] };
    const { untrusted: labelled, note: _note, ...rest } = r;
    expect(markedPaths(rest)).toEqual([]);
    expect(labelled.beforeFile).toContain(MARK);
    expect(r.skippedCategories).not.toContain(MARK);
    expect(r.nextStep).not.toContain(MARK);
  });

  it("report text never becomes a path the server touches: only the fixes file appears, inside the folder", () => {
    const before = new Set(fs.readdirSync(dir));
    for (const [, call] of tools) { for (const f of [file, runFile]) { try { call(f); } catch { /* refusals are fine */ } } }
    const added = fs.readdirSync(dir).filter((n) => !before.has(n));
    expect(added).toEqual(["tracebug-fixes.json"]);
    // Nothing next to the folder either (a ../ in report text would land there).
    expect(fs.readdirSync(root)).toEqual([path.basename(dir)]);
  });

  it("stack frame text is clipped, so one frame cannot flood the agent's context", () => {
    const p = hostilePayload() as unknown as { consoleErrors: Array<{ stack: string }>; consoleLogs: Array<{ stack: string }> };
    const long = `Error: x\n    at ${MARK}${"A".repeat(1500)} (https://shop.test/${"b".repeat(1500)}.js:1:1)`;
    p.consoleErrors[0].stack = long;
    p.consoleLogs[0].stack = long;
    fs.writeFileSync(file, buildReplayHtml(p as unknown as BundlePayload), "utf8");
    const r = toolGetFixContext(dir, { file, searchDir: dir }) as unknown as { error: { topFrames: Array<{ fn: string; bundled: string }> } };
    for (const f of r.error.topFrames) {
      expect(f.fn.length).toBeLessThanOrEqual(201);
      expect(f.bundled.length).toBeLessThanOrEqual(321);
    }
  });
});

// ── The file boundary the tools share (MCP-1 / MCP-5) ─────────────────────
const canLink = (kind: "file" | "dir" | "junction"): boolean => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), "tb-mcp4-link-"));
  try {
    const target = path.join(probe, kind === "file" ? "t.txt" : "t");
    if (kind === "file") fs.writeFileSync(target, "x"); else fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(probe, "l"), kind);
    return true;
  } catch { return false; } finally { fs.rmSync(probe, { recursive: true, force: true }); }
};

// CI runs on Linux, where links always work: there the linked-file test must
// run, so an environment that can't link fails it instead of skipping it.
const LINKS_REQUIRED = !!process.env.CI && process.platform !== "win32";

describe("file boundary: what a crafted request can reach", () => {
  let outside = "";
  let outsideReport = "";
  beforeEach(() => {
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "tb-mcp4-outside-"));
    outsideReport = path.join(outside, "tracebug-private.html");
    const p = hostilePayload() as unknown as { meta: { title: string } };
    p.meta.title = "Private report outside the roots";
    fs.writeFileSync(outsideReport, buildReplayHtml(p as unknown as BundlePayload), "utf8");
    fs.writeFileSync(path.join(outside, "secret.json"), JSON.stringify({ meta: { title: "secret", sessionId: "s" } }));
  });
  afterEach(() => { fs.rmSync(outside, { recursive: true, force: true }); });

  // The roots include the cwd, Downloads and Desktop; these tests use a temp
  // dir as --dir and a sibling temp dir as "outside", which is in none of them.
  it("refuses an absolute path and a ../ path outside the roots", () => {
    expect(() => toolGetBugReport(dir, { file: outsideReport })).toThrow(/outside the folders/);
    expect(() => toolGetBugReport(dir, { file: path.relative(dir, outsideReport) })).toThrow(/outside the folders|Not a TraceBug export/);
    expect(() => toolListBugReports(dir, { dir: outside })).toThrow(/outside the folders/);
    expect(() => toolResolveStack(dir, { file, searchDir: outside })).toThrow(/outside the folders/);
  });

  it("refuses UNC, device and NUL paths before touching them", () => {
    for (const bad of ["\\\\attacker.test\\share\\tracebug.html", "//attacker.test/share/tracebug.html",
      "\\\\?\\C:\\tracebug.html", "\\\\.\\C:\\tracebug.html", `${file}\0.html`]) {
      expect(parseReportFile(bad)).toBeNull();
    }
    expect(parseReportFile(path.join(dir, "CON.html"))).toBeNull();
    expect(parseReportFile(path.join(dir, "secret.txt"))).toBeNull();
  });

  it("never returns a file that is not a TraceBug export (same error, no content)", () => {
    const notes = path.join(dir, "notes.html");
    fs.writeFileSync(notes, "<html>API_KEY=synthetic-not-a-report</html>");
    let message = "";
    try { toolGetBugReport(dir, { file: notes }); } catch (e) { message = String((e as Error).message); }
    expect(message).toMatch(/Not a TraceBug export/);
    expect(message).not.toContain("synthetic-not-a-report");
  });

  it.runIf(canLink("junction") || canLink("dir"))("a linked folder inside --dir that leads out is refused by path and not scanned", () => {
    const link = path.join(dir, "linked");
    try { fs.symlinkSync(outside, link, "junction"); } catch { fs.symlinkSync(outside, link, "dir"); }
    expect(() => toolGetBugReport(dir, { file: path.join(link, "tracebug-private.html") })).toThrow(/outside the folders/);
    expect(() => toolListBugReports(dir, { dir: link })).toThrow(/outside the folders/);
    const listed = toolListBugReports(dir, {}) as { reports: Array<{ title: string }> };
    expect(listed.reports.some((r) => r.title.includes("Private report"))).toBe(false);
    expect(() => toolGetBugReport(dir, { file: "Private report outside" })).toThrow(/Not a TraceBug export/);
  });

  it.runIf(canLink("file") || LINKS_REQUIRED)("a linked FILE inside --dir that leads out is not read by a scan or a name lookup", () => {
    fs.symlinkSync(outsideReport, path.join(dir, "tracebug-linked.html"), "file");
    expect(() => toolGetBugReport(dir, { file: path.join(dir, "tracebug-linked.html") })).toThrow(/outside the folders/);
    const listed = toolListBugReports(dir, {}) as { reports: Array<{ title: string }> };
    expect(listed.reports.some((r) => r.title.includes("Private report"))).toBe(false);
    expect(() => toolGetBugReport(dir, { file: "tracebug-linked.html" })).toThrow(/outside the folders|Not a TraceBug export/);
    expect(() => toolGetBugReport(dir, { file: "Private report outside" })).toThrow(/Not a TraceBug export/);
  });

  it("legitimate path forms still work: relative, bare name, title fragment, short (8.3) form of --dir", () => {
    expect((toolGetBugReport(dir, { file: path.basename(file) }) as { title: string }).title).toContain("Checkout");
    expect((toolGetBugReport(dir, { file: "Checkout fails" }) as { title: string }).title).toContain("Checkout");
    const longDir = fs.realpathSync.native(dir);
    expect((toolGetBugReport(dir, { file: path.join(longDir, path.basename(file)) }) as { title: string }).title).toContain("Checkout");
  });

  it("readFileStable refuses a file that changed identity between the check and the read", () => {
    const a = path.join(dir, "a.json");
    const b = path.join(dir, "b.json");
    fs.writeFileSync(a, "{}");
    fs.writeFileSync(b, "{}");
    const statB = fs.statSync(b, { bigint: true });
    expect(readFileStable(a)).toBe("{}");
    expect(readFileStable(a, statB)).toBeNull(); // a different file than the one checked
  });

  it("mark_fixed writes only tracebug-fixes.json next to the report's real path, and deletes nothing else", () => {
    const before = new Set(fs.readdirSync(dir));
    const r = toolMarkFixed(dir, { file, summary: "Fixed", files: ["src/a.ts"] }, () => 1765000001000) as { fixesFile: string };
    expect(path.basename(r.fixesFile)).toBe("tracebug-fixes.json");
    expect(fs.realpathSync.native(path.dirname(r.fixesFile))).toBe(fs.realpathSync.native(dir));
    const after = fs.readdirSync(dir);
    expect(after.filter((n) => !before.has(n))).toEqual(["tracebug-fixes.json"]);
    for (const n of before) expect(after).toContain(n);
  });
});
