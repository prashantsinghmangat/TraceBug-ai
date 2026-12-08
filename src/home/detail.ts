// ── Home: one capture's tabs (ADR 011, Phase 4) ────────────────────────────
// Pure data shaping for the detail view's Console, Network, Actions and Agent
// tabs, so the rules are unit-tested without a DOM. Everything here came from
// a web page: the view sets it with textContent only.

import type { BugReport, ScreenshotData } from "../types";
import { isFailedRequest, requestStatusLabel } from "../request-status";
import { agentWorkflowSteps, numberedSteps } from "../exporters/agent-workflow";

export type DetailTab = "info" | "console" | "network" | "actions" | "agent";

export const DETAIL_TABS: readonly { id: DetailTab; label: string }[] = [
  { id: "info", label: "Info" },
  { id: "console", label: "Console" },
  { id: "network", label: "Network" },
  { id: "actions", label: "Actions" },
  { id: "agent", label: "Agent" },
];

export function isDetailTab(v: string | undefined): v is DetailTab {
  return DETAIL_TABS.some((t) => t.id === v);
}

/** "+1.2s" from the start of the capture; "" when either time is missing. */
export function offset(ts: number | undefined, start: number | undefined): string {
  if (!ts || !start) return "";
  const d = Math.max(0, ts - start) / 1000;
  return d < 60 ? `+${d.toFixed(1)}s` : `+${Math.floor(d / 60)}m ${Math.round(d % 60)}s`;
}

// ── Console ─────────────────────────────────────────────────────────────────
export type ConsoleLevel = "error" | "warn" | "log" | "info";
export interface ConsoleRow { level: ConsoleLevel; message: string; stack: string; timestamp: number }
export type ConsoleFilter = "all" | "error" | "warn";

/** Every console line, oldest first. Falls back to errors only for reports
 *  captured with the console set to errors. */
export function consoleRows(report: Pick<BugReport, "consoleLogs" | "consoleErrors">): ConsoleRow[] {
  const src = report.consoleLogs && report.consoleLogs.length
    ? report.consoleLogs.map((c) => ({ level: c.level, message: c.message, stack: c.stack || "", timestamp: c.timestamp }))
    : (report.consoleErrors || []).map((c) => ({ level: "error" as const, message: c.message, stack: c.stack || "", timestamp: c.timestamp }));
  return src
    .map((r) => ({ ...r, message: String(r.message ?? ""), stack: String(r.stack ?? "") }))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

export function filterConsole(rows: ConsoleRow[], f: ConsoleFilter): ConsoleRow[] {
  return f === "all" ? rows : rows.filter((r) => r.level === f);
}

// ── Network ─────────────────────────────────────────────────────────────────
export interface NetworkRow {
  method: string;
  url: string;
  status: string;
  failed: boolean;
  duration: string;
  timestamp: number;
  response: string;
  beforeCapture: boolean;
}
export type NetworkFilter = "all" | "failed";

/** Every captured request, oldest first; failures-only reports fall back to
 *  networkErrors. */
export function networkRows(report: Pick<BugReport, "networkRequests" | "networkErrors">): NetworkRow[] {
  const src = report.networkRequests && report.networkRequests.length ? report.networkRequests : (report.networkErrors || []);
  return src
    .map((r) => ({
      method: String(r.method || "GET").toUpperCase(),
      url: String(r.url || ""),
      status: requestStatusLabel(r),
      failed: isFailedRequest(r),
      duration: typeof r.duration === "number" && r.duration >= 0 ? `${Math.round(r.duration)} ms` : "",
      timestamp: r.timestamp || 0,
      response: String((r as { response?: string }).response || ""),
      beforeCapture: (r as { phase?: string }).phase === "page-load",
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function filterNetwork(rows: NetworkRow[], f: NetworkFilter): NetworkRow[] {
  return f === "failed" ? rows.filter((r) => r.failed) : rows;
}

// ── Actions ─────────────────────────────────────────────────────────────────
export interface ActionRow {
  verb: string;
  kind: string;
  text: string;
  element: string;
  detail: string;
  isError: boolean;
  frustration: string;
  timestamp: number;
}

const FRUSTRATION: Record<string, string> = { rage: "Rage click", dead: "Dead click", abandon: "Form abandoned" };

/** `<button id="buy" class="primary">` (+N more) — shown as text, never parsed. */
export function elementPreview(el: { tag: string; attrs: { name: string; value: string }[]; moreCount: number } | undefined): string {
  if (!el || !el.tag) return "";
  const attrs = (el.attrs || []).map((a) => ` ${a.name}="${a.value}"`).join("");
  return `<${el.tag}${attrs}>${el.moreCount > 0 ? ` +${el.moreCount} more` : ""}`;
}

export function actionRows(report: Pick<BugReport, "actionChips">): ActionRow[] {
  return (report.actionChips || [])
    .map((c) => ({
      verb: c.verb || "",
      kind: c.kind || "",
      text: c.target ? `"${c.target}"${c.nounLabel ? ` ${c.nounLabel}` : ""}` : "",
      element: elementPreview(c.element),
      detail: c.detail || "",
      isError: !!c.isError,
      frustration: c.frustration ? FRUSTRATION[c.frustration] || "" : "",
      timestamp: c.timestamp || 0,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
}

// ── Agent ───────────────────────────────────────────────────────────────────
/** What the Agent tab copies: works with any export in Downloads or Desktop,
 *  since the MCP server starts from the newest report. */
export function agentPrompt(filename?: string): string {
  return [
    filename ? `This is a TraceBug bug report export: ${filename}` : "Debug my newest TraceBug bug report.",
    "",
    numberedSteps(agentWorkflowSteps(filename)),
  ].join("\n");
}

// ── GitHub ──────────────────────────────────────────────────────────────────
export interface IssueAttachment { name: string; type: string; data: string }

const ATTACH_CAP = 20 * 1024 * 1024;

/** The first screenshot, for the Create window's Copy / Download after
 *  Create (GitHub's API never receives files). Same rule as the ticket. */
export function firstShotAttachment(shots: ScreenshotData[] | undefined): IssueAttachment[] {
  for (const s of shots || []) {
    const m = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(s.dataUrl || "");
    if (!m || Math.floor(m[3].length * 3 / 4) > ATTACH_CAP) continue;
    const stem = (s.filename || "screenshot").replace(/\.[a-z0-9]+$/i, "").replace(/[^A-Za-z0-9 _.()-]+/g, "-").slice(0, 80) || "screenshot";
    return [{ name: `${stem}.${m[2] === "jpeg" ? "jpg" : m[2]}`, type: m[1], data: m[3] }];
  }
  return [];
}

/** A created issue's link, only if it really points at GitHub — or, for a
 *  Jira issue, at an https ".../browse/KEY-12" page (the user's own site). */
export function issueLink(issue: { url?: string; ref?: string; tracker?: string } | undefined): { url: string; ref: string; tracker: "github" | "jira" | "linear" } | null {
  if (!issue || typeof issue.url !== "string") return null;
  try {
    const u = new URL(issue.url);
    if (u.protocol !== "https:") return null;
    if (issue.tracker === "jira") {
      const key = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)$/.exec(u.pathname);
      if (!key || u.search || u.hash) return null;
      return { url: u.href, ref: typeof issue.ref === "string" && issue.ref ? issue.ref.slice(0, 40) : key[1], tracker: "jira" };
    }
    if (issue.tracker === "linear") {
      const key = /^\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(\/[\w-]*)?$/.exec(u.pathname);
      if (u.hostname !== "linear.app" || !key || u.search || u.hash) return null;
      return { url: u.href, ref: typeof issue.ref === "string" && issue.ref ? issue.ref.slice(0, 40) : key[1], tracker: "linear" };
    }
    if (u.hostname !== "github.com") return null;
    const ref = typeof issue.ref === "string" && issue.ref ? issue.ref.slice(0, 40) : (/\/issues\/(\d+)/.exec(u.pathname)?.[1] ? `#${/\/issues\/(\d+)/.exec(u.pathname)![1]}` : "Issue");
    return { url: u.href, ref, tracker: "github" };
  } catch { return null; }
}
