// Home (ADR 011, Phase 4): one capture's Console, Network, Actions and Agent
// tabs, the tab routes, and the GitHub hand-off helpers.
import { describe, it, expect } from "vitest";
import {
  consoleRows, filterConsole, networkRows, filterNetwork, actionRows, elementPreview, offset,
  agentPrompt, firstShotAttachment, issueLink, isDetailTab, DETAIL_TABS,
} from "../src/home/detail";
import { parseRoute, captureHash } from "../src/home/model";
import { MCP_SETUP } from "../src/exporters/agent-setup";
import type { BugReport } from "../src/types";

const T0 = 1_700_000_000_000;

describe("console rows", () => {
  it("lists every level oldest first", () => {
    const rows = consoleRows({
      consoleErrors: [],
      consoleLogs: [
        { level: "warn", message: "slow", timestamp: T0 + 2000 },
        { level: "error", message: "boom", stack: "at x", timestamp: T0 + 1000 },
        { level: "log", message: "hi", timestamp: T0 + 3000 },
      ],
    });
    expect(rows.map((r) => r.level)).toEqual(["error", "warn", "log"]);
    expect(rows[0].stack).toBe("at x");
    expect(filterConsole(rows, "error").map((r) => r.message)).toEqual(["boom"]);
    expect(filterConsole(rows, "warn").map((r) => r.message)).toEqual(["slow"]);
    expect(filterConsole(rows, "all")).toHaveLength(3);
  });

  it("falls back to errors only when the full console wasn't captured", () => {
    const rows = consoleRows({ consoleErrors: [{ message: "only error", timestamp: T0 }] });
    expect(rows).toEqual([{ level: "error", message: "only error", stack: "", timestamp: T0 }]);
  });
});

describe("network rows", () => {
  const report = {
    networkErrors: [],
    networkRequests: [
      { method: "post", url: "https://a.test/api/pay", status: 500, duration: 120.4, timestamp: T0 + 500, response: "oops" },
      { method: "GET", url: "https://a.test/app.js", status: 0, duration: 3, timestamp: T0 - 100, statusUnknown: true, phase: "page-load" as const },
      { method: "GET", url: "https://a.test/api/me", status: 200, duration: 40, timestamp: T0 + 100 },
      { method: "GET", url: "https://a.test/api/x", status: 0, duration: 9, timestamp: T0 + 900 },
    ],
  };

  it("labels status honestly and marks only real failures", () => {
    const rows = networkRows(report);
    expect(rows.map((r) => r.url.split("/").pop())).toEqual(["app.js", "me", "pay", "x"]);
    expect(rows[0]).toMatchObject({ status: "status unknown", failed: false, beforeCapture: true });
    expect(rows[2]).toMatchObject({ method: "POST", status: "500", failed: true, duration: "120 ms", response: "oops" });
    expect(rows[3]).toMatchObject({ status: "Network Error", failed: true });
    expect(filterNetwork(rows, "failed").map((r) => r.status)).toEqual(["500", "Network Error"]);
  });

  it("falls back to failures-only reports", () => {
    const rows = networkRows({ networkErrors: [{ method: "GET", url: "/x", status: 404, duration: 1, timestamp: T0 }] } as Pick<BugReport, "networkRequests" | "networkErrors">);
    expect(rows).toHaveLength(1);
    expect(rows[0].failed).toBe(true);
  });
});

describe("action rows", () => {
  it("builds readable rows with the element as text", () => {
    const rows = actionRows({
      actionChips: [
        { verb: "Typed", kind: "input", target: "Email", nounLabel: "field", detail: "a@b.c", timestamp: T0 + 2000 },
        {
          verb: "Clicked", kind: "click", target: "Pay", nounLabel: "button", frustration: "rage", timestamp: T0 + 1000,
          element: { tag: "button", attrs: [{ name: "id", value: "pay" }, { name: "class", value: "btn" }], moreCount: 2 },
        },
      ],
    });
    expect(rows[0]).toMatchObject({ verb: "Clicked", text: '"Pay" button', element: '<button id="pay" class="btn"> +2 more', frustration: "Rage click" });
    expect(rows[1]).toMatchObject({ verb: "Typed", text: '"Email" field', detail: "a@b.c", element: "" });
  });

  it("elementPreview copes with nothing", () => {
    expect(elementPreview(undefined)).toBe("");
  });
});

describe("helpers", () => {
  it("offset", () => {
    expect(offset(T0 + 1234, T0)).toBe("+1.2s");
    expect(offset(T0 + 125_000, T0)).toBe("+2m 5s");
    expect(offset(T0 - 5, T0)).toBe("+0.0s");
    expect(offset(0, T0)).toBe("");
  });

  it("tabs and routes round-trip", () => {
    expect(DETAIL_TABS.map((t) => t.id)).toEqual(["info", "console", "network", "actions", "agent"]);
    expect(isDetailTab("network")).toBe(true);
    expect(isDetailTab("nope")).toBe(false);
    const id = "abc/def?x=1#y";
    expect(parseRoute(captureHash(id, "network"))).toEqual({ view: "capture", id, tab: "network" });
    expect(captureHash(id, "info")).toBe(captureHash(id));
    expect(parseRoute(captureHash(id))).toEqual({ view: "capture", id });
    expect(parseRoute("#capture/a/b/c")).toEqual({ view: "captures" });
  });

  it("agent prompt starts from the newest report, or names the export", () => {
    expect(agentPrompt()).toMatch(/^Debug my newest TraceBug bug report\.\n\n1\. Call list_bug_reports/);
    expect(agentPrompt("tracebug-report-1.html")).toContain('get_bug_report("tracebug-report-1.html")');
  });

  it("every agent has a setup command and a where", () => {
    expect(Object.keys(MCP_SETUP)).toEqual(["claude", "cursor", "vscode", "codex", "windsurf"]);
    for (const s of Object.values(MCP_SETUP)) {
      expect(s.cmd).toMatch(/tracebug/);
      expect(s.where.length).toBeGreaterThan(10);
    }
  });
});

describe("GitHub hand-off", () => {
  it("attaches the first usable screenshot under a safe name", () => {
    expect(firstShotAttachment([
      { dataUrl: "data:image/gif;base64,AAAA", filename: "a.gif" } as never,
      { dataUrl: "data:image/jpeg;base64,QUJD", filename: "Step 1: <click>.jpeg" } as never,
    ])).toEqual([{ name: "Step 1- -click-.jpg", type: "image/jpeg", data: "QUJD" }]);
    expect(firstShotAttachment(undefined)).toEqual([]);
  });

  it("links only real github.com issues", () => {
    expect(issueLink({ url: "https://github.com/o/r/issues/12", ref: "#12" })).toEqual({ url: "https://github.com/o/r/issues/12", ref: "#12", tracker: "github" });
    expect(issueLink({ url: "https://github.com/o/r/issues/7", ref: "" })?.ref).toBe("#7");
    expect(issueLink({ url: "javascript:alert(1)", ref: "#1" })).toBeNull();
    expect(issueLink({ url: "https://evil.test/github.com/issues/1", ref: "#1" })).toBeNull();
    expect(issueLink(undefined)).toBeNull();
    // Jira: the user's own site, only a /browse/KEY-N page, marked as Jira.
    expect(issueLink({ url: "https://acme.atlassian.net/browse/ENG-4", ref: "ENG-4", tracker: "jira" }))
      .toEqual({ url: "https://acme.atlassian.net/browse/ENG-4", ref: "ENG-4", tracker: "jira" });
    expect(issueLink({ url: "https://acme.atlassian.net/browse/ENG-4", tracker: "jira" })?.ref).toBe("ENG-4");
    expect(issueLink({ url: "https://acme.atlassian.net/secure/x", tracker: "jira" })).toBeNull();
    expect(issueLink({ url: "http://acme.atlassian.net/browse/ENG-4", tracker: "jira" })).toBeNull();
    expect(issueLink({ url: "https://acme.atlassian.net/browse/ENG-4" })).toBeNull();
    // Linear (unfrozen in 2.0): linear.app/<team>/issue/KEY-N[/slug] only.
    expect(issueLink({ url: "https://linear.app/acme/issue/ENG-7/checkout-breaks", tracker: "linear" }))
      .toEqual({ url: "https://linear.app/acme/issue/ENG-7/checkout-breaks", ref: "ENG-7", tracker: "linear" });
    expect(issueLink({ url: "https://evil.test/acme/issue/ENG-7", tracker: "linear" })).toBeNull();
  });
});
