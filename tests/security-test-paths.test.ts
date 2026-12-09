// Audit 2026-12-09 A-27: a saved test keeps the raw path (Replay needs it),
// but its exports never carry a token in a path (/reset/<token>).
import { describe, it, expect } from "vitest";
import { playwrightFromTest } from "../src/exporters/playwright-test";
import { testRunBlock } from "../src/exporters/test-run-export";
import { safeTestRun } from "../cli/mcp-server";
import type { SavedTest } from "../src/test-steps";

const TOKEN = "Q2hhbmdlTWUxMjM0NTY3ODkwSYNTHETIC";
const test: SavedTest = {
  id: "tst_1",
  name: `Click "Save" on /reset/${TOKEN}`,
  origin: "https://shop.example",
  startUrl: `https://shop.example/reset/${TOKEN}`,
  steps: [
    { kind: "click", label: 'Click "Save"', target: { tag: "button", text: "Save" } },
    { kind: "wait_url", label: `Wait for /reset/${TOKEN}/done`, url: `/reset/${TOKEN}/done` },
  ],
} as SavedTest;

describe("path tokens stay out of saved-test exports (A-27)", () => {
  it("the Playwright spec", () => {
    const spec = playwrightFromTest(test)!;
    expect(spec).not.toContain(TOKEN);
    expect(spec).toContain("u.pathname.startsWith('/reset/')");
  });

  it("the run export block and MCP's view of an older export", () => {
    const run = { id: "r1", testId: "tst_1", result: "failed", startedAt: 1, durationMs: 1, failedStep: 1, consoleErrors: [], failedRequests: [] };
    const b = testRunBlock(test, run as never);
    expect(JSON.stringify(b)).not.toContain(TOKEN);
    const old = { ...b, name: test.name, startUrl: test.startUrl, failedStepLabel: test.steps[1].label, steps: [{ n: 1, label: test.steps[1].label, kind: "wait_url", status: "failed" }] };
    expect(JSON.stringify(safeTestRun(old as never))).not.toContain(TOKEN);
  });
});
