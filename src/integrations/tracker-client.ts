// ── BYO-token issue-tracker integrations ──────────────────────────────────
// Creates a REAL issue/message in the user's tracker using the USER'S OWN
// token — GitHub (PAT), Linear (API key), or Slack (incoming webhook). The
// call goes directly from the browser to the provider and never touches a
// TraceBug backend. In SDK (npm) mode the token lives in the app page's own
// localStorage; in EXTENSION mode it lives in chrome.storage.local and the
// background service worker makes the call, because the SDK runs in the host
// page's main world where the site under test could read it.
//
// This is the same privacy-preserving pattern as the BYO-key AI Debugger
// (src/ai/llm-client.ts): no OAuth, no client secret, no cloud in the path.
// Real API calls also lift the ~6-8 KB URL-prefill cap the old
// /issues/new?body=… flow hit — the full report body travels in the request.
//
// CORS note: GitHub and Linear serve CORS headers, so browser calls work and
// we can read the created issue URL back. Slack incoming webhooks don't, so
// that POST is fire-and-forget (mode: "no-cors", opaque response). Jira Cloud
// is CORS-blocked for browser XHR, so in SDK (npm) mode it stays copy-markup;
// the extension's worker files it with the user's own token (ADR 010), with
// the wiki markup built here as `wiki` next to the Markdown body.

import type { BugReport } from "../types";
import { generateGitHubIssue } from "../github-issue";
import { generateJiraTicket } from "../jira-issue";
import { generateSlackPost } from "../slack-export";
import { signIssueBody, signSlackPost, issueFooterMarkdown, issueSignatureEnabled } from "./issue-signature";
import { generateBugTitle, isPlaceholderTitle } from "../title-generator";
import { severityTitlePrefix } from "../report-builder";
import { isExtensionMode, getIntegrationStatus } from "../ext-transport";
import { sendTrackerViaBridge } from "../ext-rpc";
import type { PageAttachment } from "../ext-rpc";
import { postGitHubIssue, postLinearIssue, postSlackMessage } from "../providers/api";
import type {
  TrackerProvider, GitHubConfig, LinearConfig, SlackConfig,
  IntegrationsConfig, CreateIssueResult,
} from "../providers/api";

// The wire types and the fetch adapters live in src/providers/api.ts, which is
// also bundled into the extension's service worker (Phase 2b). Re-exported
// here so this module stays the public surface the SDK and src/index.ts use.
export type {
  TrackerProvider, GitHubConfig, LinearConfig, SlackConfig,
  IntegrationsConfig, CreateIssueResult,
};

export const TRACKER_LABELS: Record<TrackerProvider, string> = {
  github: "GitHub",
  linear: "Linear",
  slack: "Slack",
  jira: "Jira",
};

export const STORAGE_KEY = "tracebug_integrations";

// ── Config store ──────────────────────────────────────────────────────────
// SDK (npm) mode: page localStorage, as before — the page is the app's own.
// EXTENSION mode: the SDK runs in the host page's main world, so tokens live in
// chrome.storage.local and are never handed to this module. Every accessor
// below returns empty / refuses, and `hasIntegration` answers from the
// non-secret boolean snapshot the content script pushes in. See
// src/ext-transport.ts and docs/launch/PLAN.md Phase 2.

export function getIntegrationsConfig(): IntegrationsConfig {
  // Never surface a token to page-world code in extension mode. The background
  // service worker reads the real config out of chrome.storage.local itself.
  if (isExtensionMode()) return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as IntegrationsConfig;
  } catch { /* localStorage blocked — treat as unconfigured */ }
  return {};
}

export function setIntegrationsConfig(config: IntegrationsConfig): void {
  // In extension mode tokens are entered in the extension's own options page,
  // which writes chrome.storage.local directly. Writing them here would put the
  // secret back into the host page's storage — the exact leak Phase 2 closes.
  if (isExtensionMode()) {
    console.warn("[TraceBug] Configure integrations in TraceBug settings — tokens are not stored on the page.");
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch { /* ignore quota/permission errors */ }
}

export function clearIntegrationsConfig(): void {
  if (isExtensionMode()) {
    console.warn("[TraceBug] Clear integrations in TraceBug settings.");
    return;
  }
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* ignore */ }
}

/**
 * True when the given provider has enough config to make a real API call.
 * Stays SYNCHRONOUS in both modes — extension mode answers from the pushed
 * boolean snapshot, so render paths never have to await storage.
 */
export function hasIntegration(provider: TrackerProvider): boolean {
  if (isExtensionMode()) {
    const s = getIntegrationStatus();
    switch (provider) {
      case "github": return s.github;
      case "linear": return s.linear;
      case "slack": return s.slack;
      case "jira": return s.jira;
      default: return false;
    }
  }
  const c = getIntegrationsConfig();
  switch (provider) {
    case "github": return !!(c.github?.token && c.github?.repo);
    case "linear": return !!(c.linear?.apiKey && c.linear?.teamId);
    case "slack": return !!c.slack?.webhookUrl;
    default: return false;
  }
}

// ── Shared helpers ────────────────────────────────────────────────────────

/** Severity-prefixed issue title, matching the copy/URL-prefill flows. */
/**
 * GitHub (U6): the bug, no "Low · " severity prefix (severity is a line in the
 * body); a restored draft's "No User Interactions" title on a session that has
 * actions gives way to a fresh one. Linear keeps the 1.13 title while frozen.
 */
export function issueTitle(report: BugReport, github = false): string {
  let raw = report.title || "Bug report";
  if (!github) return raw.match(/^[🔴🟠🟡🟢]/u) ? raw : `${severityTitlePrefix(report.severity)}${raw}`;
  if (isPlaceholderTitle(raw) && report.sessionSteps && report.sessionSteps.length && report.session) {
    try { raw = generateBugTitle(report.session); } catch { /* keep it */ }
  }
  return raw;
}

/**
 * Report markdown with the leading "## title" line removed (title is separate),
 * plus the issue signature when it is enabled.
 *
 * Signed HERE rather than at each call site: GitHub, Linear, the page-world
 * path and the extension bridge path all funnel through this one function, so
 * one path cannot get out of step with another. GitHub gets ONE footer (U6):
 * the session id with the credit; Linear keeps the 1.13 text while frozen.
 */
export function issueBody(report: BugReport, filedOnGitHub = false): string {
  if (!filedOnGitHub) {
    return signIssueBody(generateGitHubIssue(report, { legacyText: true }).replace(/^##\s+[^\n]+\n+/, ""));
  }
  const md = generateGitHubIssue(report, { filed: true, footer: false }).replace(/^##\s+[^\n]+\n+/, "");
  return `${md.replace(/\s+$/, "")}\n\n---\n\n${issueFooterMarkdown(report.session.sessionId)}`;
}

/** Jira's wiki markup for a filed issue (screenshots attached), credit per the toggle. */
export function jiraIssueWiki(report: BugReport): string {
  return generateJiraTicket(report, { filed: true, footer: issueSignatureEnabled() }).description;
}

/** The Slack text, signed. Slack's link syntax differs — see issue-signature. */
function slackText(report: BugReport): string {
  return signSlackPost(generateSlackPost(report));
}

// ── Provider adapters ──────────────────────────────────────────────────────
// The HTTP calls live in src/providers/api.ts (shared with the service worker).
// What stays here is the page-side rendering: BugReport → title/body/text.

export async function createGitHubIssue(
  report: BugReport,
  config: GitHubConfig,
  signal?: AbortSignal,
): Promise<CreateIssueResult> {
  return postGitHubIssue(config, { title: issueTitle(report, true), body: issueBody(report, true) }, signal);
}

export async function createLinearIssue(
  report: BugReport,
  config: LinearConfig,
  signal?: AbortSignal,
): Promise<CreateIssueResult> {
  return postLinearIssue(config, { title: issueTitle(report), body: issueBody(report) }, signal);
}

export async function sendSlackMessage(
  report: BugReport,
  config: SlackConfig,
  signal?: AbortSignal,
): Promise<CreateIssueResult> {
  // Page-world mode only ever gets an opaque response — see postSlackMessage.
  return postSlackMessage(config, { text: slackText(report) }, signal);
}

// ── Dispatch ───────────────────────────────────────────────────────────────

/**
 * Create an issue / send a message via the given provider using stored config.
 * Throws if the provider isn't configured or the API call fails.
 */
export async function createTrackerIssue(
  provider: TrackerProvider,
  report: BugReport,
  signal?: AbortSignal,
  attachments?: PageAttachment[],
): Promise<CreateIssueResult> {
  // Extension mode: tokens are deliberately unreachable from the page world,
  // so the call is made by the background service worker. We hand it CONTENT
  // only — no repo, no team, no webhook, no token. The worker reads those from
  // chrome.storage.local and shows the user a confirmation window naming the
  // destination before anything leaves the browser (Phase 2b).
  if (isExtensionMode()) {
    if (!hasIntegration(provider)) {
      throw new Error(`${TRACKER_LABELS[provider] || provider} is not configured — open TraceBug settings.`);
    }
    // Every issue send carries Jira's wiki too: the Create panel can switch
    // tracker after the page built the body.
    const content = provider === "slack"
      ? { text: slackText(report) }
      : { title: issueTitle(report, provider !== "linear"), body: issueBody(report, provider !== "linear"), wiki: jiraIssueWiki(report) };
    return sendTrackerViaBridge(provider, content, provider === "slack" ? undefined : attachments);
  }
  const c = getIntegrationsConfig();
  switch (provider) {
    case "github":
      if (!c.github?.token || !c.github?.repo) throw new Error("GitHub is not configured.");
      return createGitHubIssue(report, c.github, signal);
    case "linear":
      if (!c.linear?.apiKey || !c.linear?.teamId) throw new Error("Linear is not configured.");
      return createLinearIssue(report, c.linear, signal);
    case "slack":
      if (!c.slack?.webhookUrl) throw new Error("Slack is not configured.");
      return sendSlackMessage(report, c.slack, signal);
    case "jira":
      // Jira's API refuses a web page's requests (CORS); only the extension files it.
      throw new Error("Send to Jira works in the TraceBug extension. Use Copy for Jira here.");
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}
