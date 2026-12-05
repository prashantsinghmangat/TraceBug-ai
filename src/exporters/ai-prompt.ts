// ── AI debugging prompt exporter ──────────────────────────────────────────
// Turns a BugReport into a markdown prompt designed for pasting into Claude /
// ChatGPT / Cursor / etc.
//
// Token economy matters — we don't want a 100K-char prompt that hits context
// limits or distracts the model with noise. Heuristics:
//   - Console errors: dedupe by message prefix, top 5
//   - Network: failures only (status >= 400 or 0); plus the 3 most-recent
//     successful calls for narrative context
//   - User actions: last 10, chronological
//   - Screenshots: noted as count, not embedded (data URLs blow context)
//   - Steps + env: included verbatim, they're already short
//
// Target output: 2-5K characters. Worst case ~8K (lots of unique errors).

import { BugReport } from "../types";
import { isNoiseRequest, isStaticResource } from "../url-hygiene";
import { agentWorkflowSteps, CHAT_WORKFLOW_STEPS, CLAUDE_MCP_ADD, numberedSteps } from "./agent-workflow";
import { formatEvidenceMarkdown } from "../evidence-summary";
import { runExportPlugins } from "../plugin-system";

const MAX_CONSOLE_ERRORS = 5;
const MAX_NETWORK_FAILURES = 5;
const MAX_NETWORK_CONTEXT = 3;
const MAX_USER_ACTIONS = 10;
const MAX_LINE = 240;          // truncate long single lines (stack traces, URLs)
// A row seen only in the browser's resource timing has no method: the browser
// doesn't expose it, and guessing GET once showed a POST twice (report-builder).
// A bare "—" read like a typo, so the prompt says it.
const METHOD_UNKNOWN = " (method unknown)";

/** Origin + path, without the query: the same endpoint retried. */
function endpointKey(url: string): string {
  try { const u = new URL(url, "http://relative.local"); return u.origin + u.pathname; } catch { return url; }
}

export interface AIPromptOptions {
  /** If true, includes a "What to do" call-to-action block at the end. Default: true. */
  includeTask?: boolean;
  /** Optional project name shown in the header. */
  projectName?: string;
  /**
   * True when the screenshots are being handed off as separate image files
   * (the `.md` download path). The prompt then names them and tells the model
   * to look at the attached images, instead of the "not embedded" note used by
   * the copy-to-chat flow. Default: false.
   */
  screenshotsAttached?: boolean;
  /** What the reporter wrote in the ticket's description, when they edited
   *  it — often the one fact the capture can't know ("expected 20% off"). */
  reporterNotes?: string;
}

const MAX_REPORTER_NOTES = 1500;

export function generateAIPrompt(report: BugReport, options: AIPromptOptions = {}): string {
  const { includeTask = true, projectName, screenshotsAttached = false } = options;
  const env = report.environment;
  const lines: string[] = [];

  // ── Header ─────────────────────────────────────────────────────────────
  lines.push(`# Bug report`);
  if (projectName) lines.push(`\n**Project:** ${projectName}`);
  if (report.title) lines.push(`**Title:** ${truncate(report.title, 200)}`);
  if (report.summary) lines.push(`**Summary:** ${truncate(report.summary, 240)}`);
  if (report.severity) lines.push(`**Severity:** ${report.severity}`);
  if (report.priority) lines.push(`**Priority:** ${report.priority}`);
  const notes = options.reporterNotes?.trim();
  if (notes) {
    lines.push(`\n## Reporter's description`);
    lines.push(notes.length > MAX_REPORTER_NOTES ? notes.slice(0, MAX_REPORTER_NOTES) + "…" : notes);
  }

  // ── Environment ────────────────────────────────────────────────────────
  if (env) {
    lines.push(`\n## Environment`);
    if (env.url) lines.push(`- URL: ${env.url}`);
    if (env.browser) lines.push(`- Browser: ${env.browser} ${env.browserVersion || ""}`.trim());
    if (env.os) lines.push(`- OS: ${env.os}`);
    if (env.viewport) lines.push(`- Viewport: ${env.viewport}`);
    if (env.deviceType) lines.push(`- Device: ${env.deviceType}`);
  }

  // ── Evidence coverage: what this report can and can't show ────────────
  // So the model doesn't read a missing request body or an evicted step as
  // "that didn't happen". Facts only (src/evidence-summary.ts).
  if (report.evidence) {
    lines.push(`\n## Evidence coverage`);
    lines.push(formatEvidenceMarkdown(report.evidence));
  }

  // ── Root-cause hint, or an honest "nothing failed" ────────────────────
  // With no captured error or real failed request there is no cause to hint
  // at; the model is told so instead, so it doesn't build one from the steps.
  const nothingFailed =
    (report.consoleErrors || []).length === 0 &&
    !(report.networkErrors || []).some((f) => !isNoiseRequest(f.url));
  if (nothingFailed) {
    lines.push(`\n## No errors captured`);
    lines.push(
      "No errors or failed requests were captured in this session, so the evidence alone does not show a bug. " +
        (report.evidence && !report.evidence.complete
          ? "The capture is incomplete (see Evidence coverage), so an error may have been missed. "
          : "") +
        "Use the reporter's description for what was expected. If it doesn't say, ask what looked wrong before suggesting a cause.",
    );
  } else if (report.rootCause?.hint) {
    lines.push(`\n## Auto-detected root cause hint (${report.rootCause.confidence || "low"} confidence)`);
    lines.push(report.rootCause.hint);
  }

  // ── Reproduction steps (the SDK already builds plain-English steps) ───
  if (report.steps && report.steps.trim()) {
    lines.push(`\n## Reproduction steps`);
    lines.push(report.steps.trim());
  }

  // ── Console errors (deduped, top N) ────────────────────────────────────
  const dedupedConsole = dedupeByMessage(report.consoleErrors || [], MAX_CONSOLE_ERRORS);
  if (dedupedConsole.length > 0) {
    lines.push(`\n## Console errors (${dedupedConsole.length}${(report.consoleErrors?.length || 0) > dedupedConsole.length ? `, of ${report.consoleErrors!.length} total — dedup'd` : ""})`);
    dedupedConsole.forEach((e, i) => {
      lines.push(`${i + 1}. ${truncate(e.message, MAX_LINE)}`);
      if (e.stack) {
        const stackLines = String(e.stack)
          .split("\n")
          .slice(0, 4)              // first 4 stack frames is usually enough
          .map((l) => `   ${truncate(l.trim(), MAX_LINE)}`)
          .join("\n");
        if (stackLines) lines.push(stackLines);
      }
    });
  }

  // ── Network failures + a few successful ones for narrative ────────────
  // Failed favicons, images, fonts and beacons are left out: the model tends
  // to treat any failure listed here as a lead.
  const allFailures = report.networkErrors || [];
  const realFailures = allFailures.filter((f) => !isNoiseRequest(f.url));
  const noiseOmitted = allFailures.length - realFailures.length;
  // One line per endpoint, with a count: retries of one request differ only
  // in their query (a timestamp), and five copies told the agent nothing new.
  const grouped = new Map<string, { f: (typeof realFailures)[number]; count: number }>();
  for (const f of realFailures) {
    const key = `${f.method || ""} ${endpointKey(f.url)} ${f.status}`;
    const g = grouped.get(key);
    if (g) g.count++; else grouped.set(key, { f, count: 1 });
  }
  const failures = [...grouped.values()].slice(0, MAX_NETWORK_FAILURES);
  const allRequests = report.networkRequests || [];
  // API calls only: a successful script/style/image load is page mechanics
  // and tells the agent nothing about the bug.
  const recentSuccess = allRequests
    .filter((r) => r.status >= 200 && r.status < 400 && !isStaticResource(r.url))
    .slice(-MAX_NETWORK_CONTEXT);

  if (failures.length > 0 || recentSuccess.length > 0) {
    lines.push(`\n## Network`);
    if (failures.length > 0) {
      lines.push(`**Failures:**`);
      failures.forEach(({ f, count }) => {
        const times = count > 1 ? ` (×${count})` : "";
        const responseBit = f.response ? ` — ${truncate(f.response, 120).replace(/\n/g, " ")}` : "";
        lines.push(`- ${f.method ? f.method + " " : ""}${truncate(f.url, 120)} → ${f.status}${f.method ? "" : METHOD_UNKNOWN}${times}${responseBit}`);
      });
    }
    if (noiseOmitted > 0) {
      lines.push(`_(${noiseOmitted} failed page-asset or analytics request${noiseOmitted === 1 ? "" : "s"}, e.g. favicon, images or telemetry, omitted)_`);
    }
    if (recentSuccess.length > 0) {
      lines.push(`**Recent successful calls (for context):**`);
      recentSuccess.forEach((r) => {
        lines.push(`- ${r.method ? r.method + " " : ""}${truncate(r.url, 120)} → ${r.status}${r.method ? "" : METHOD_UNKNOWN}`);
      });
    }
  }

  // ── Recent user actions ────────────────────────────────────────────────
  const actions = (report.sessionSteps || []).slice(-MAX_USER_ACTIONS);
  if (actions.length > 0) {
    lines.push(`\n## Last ${actions.length} user actions`);
    actions.forEach((a, i) => {
      lines.push(`${i + 1}. ${truncate(a, MAX_LINE)}`);
    });
  }

  // ── Attached context ──────────────────────────────────────────────────
  const ctxBits: string[] = [];
  if (report.screenshots && report.screenshots.length > 0) {
    const n = report.screenshots.length;
    if (screenshotsAttached) {
      const names = report.screenshots.map((s) => s.filename).filter(Boolean);
      ctxBits.push(
        `${n} screenshot${n === 1 ? "" : "s"} attached separately as image file${n === 1 ? "" : "s"}${names.length ? ` (${names.join(", ")})` : ""} — look at the attached image${n === 1 ? "" : "s"} for the visual state when the bug was captured.`,
      );
    } else {
      ctxBits.push(`${n} screenshot${n === 1 ? "" : "s"} captured, not included in this prompt — they are in the exported .html report`);
    }
  }
  // `report.video` can be a replay-only object (events-only capture: DOM replay,
  // every video field empty), so key the claim on the data, not the object.
  if (report.video?.dataUrl) ctxBits.push(`video recording available (${Math.round(report.video.durationMs / 1000)}s)`);
  else if (report.video?.rrwebEvents?.length) ctxBits.push(`interactive DOM replay available (${Math.round(report.video.durationMs / 1000)}s)`);
  if (report.annotations && report.annotations.length > 0) ctxBits.push(`${report.annotations.length} tester note${report.annotations.length === 1 ? "" : "s"}`);
  if (ctxBits.length > 0) {
    lines.push(`\n## Attached`);
    ctxBits.forEach((b) => lines.push(`- ${b}`));
  }

  // ── Custom context the dev passed via TraceBug.context() ──────────────
  if (report.context && Object.keys(report.context).length > 0) {
    lines.push(`\n## App context`);
    Object.entries(report.context).forEach(([k, v]) => {
      lines.push(`- ${k}: ${truncate(String(v), MAX_LINE)}`);
    });
  }

  // ── Task (call-to-action for the AI) ───────────────────────────────────
  if (includeTask) {
    lines.push(`\n## Task`);
    lines.push(numberedSteps(CHAT_WORKFLOW_STEPS));
  }

  return lines.join("\n");
}

function dedupeByMessage<T extends { message?: string }>(items: T[], limit: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    const key = String(it.message || "").slice(0, 100);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

function truncate(s: string, max: number): string {
  if (!s) return "";
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}

// ── MCP hand-off prompt ───────────────────────────────────────────────────
// The paste-into-your-agent prompt shown after an .html export. Unlike
// generateAIPrompt (which inlines the bug data for chat UIs), this one points
// a coding agent at the export file via the TraceBug MCP server, so the agent
// pulls exactly the data it needs — including screenshots as real images —
// and can cross-reference the codebase it's already sitting in.

export function generateMcpPrompt(filename: string): string {
  return [
    `This is a TraceBug bug report export: ${filename}`,
    ``,
    numberedSteps(agentWorkflowSteps(filename)),
    ``,
    `If the tracebug MCP server isn't connected yet, register it first — it auto-finds reports in your Downloads/Desktop folders, so no path setup is needed:`,
    CLAUDE_MCP_ADD,
    `(If the report was saved somewhere else, move it into this project; the server also scans the project.)`,
  ].join("\n");
}

// ── Deep-link helpers ─────────────────────────────────────────────────────
// URL-prefilled chat URLs work for short prompts. Above ~6 KB we fall back
// to opening an empty chat + leaving the prompt on the clipboard.

const URL_PREFILL_LIMIT = 6000;

export function openInClaude(prompt: string): void {
  if (typeof window === "undefined") return;
  if (prompt.length <= URL_PREFILL_LIMIT) {
    window.open(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, "_blank", "noopener");
  } else {
    window.open("https://claude.ai/new", "_blank", "noopener");
  }
}

// ── Desktop apps (owner, 2026-12-01: open the app like Jam, not a website) ──
// Documented links; both prefill the prompt for the user to review and send:
//   Claude Code (terminal): claude-cli://open?q=...  max 5,000 characters
//     https://code.claude.com/docs/en/deep-links . Works once the user has sent a
//     message in an interactive `claude` session (that registers the handler).
//   Claude desktop app:      claude://claude.ai/new?q=...  about 14,000 characters
//     https://support.claude.com/en/articles/14729294
// A page can't tell whether an app is installed: the browser asks to open it,
// or nothing happens. So every menu also offers the web and Copy options.
export const CLAUDE_CODE_PROMPT_MAX = 5000;
export const CLAUDE_APP_PROMPT_MAX = 14000;
/** What a too-long prompt becomes; the full text goes to the clipboard. */
export const PASTE_PROMPT = "A TraceBug bug report is on your clipboard. Paste it here, then find the root cause in this codebase and propose a fix.";
/** Shown once next to the Claude Code choice. */
export const CLAUDE_CODE_HINT = "Nothing opens? Run claude once and send any message: that sets up the link.";

function launchApp(url: string): void {
  if (typeof document === "undefined") return;
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  a.style.display = "none";
  (document.body || document.documentElement).appendChild(a);
  a.click();
  a.remove();
}

/** The prompt to send, or PASTE_PROMPT when it is too long for the link. */
export function fitPrompt(prompt: string, max: number): { q: string; fits: boolean } {
  return prompt.length <= max ? { q: prompt, fits: true } : { q: PASTE_PROMPT, fits: false };
}

export function claudeCodeUrl(prompt: string): string {
  return `claude-cli://open?q=${encodeURIComponent(fitPrompt(prompt, CLAUDE_CODE_PROMPT_MAX).q)}`;
}

export function claudeAppUrl(prompt: string): string {
  return `claude://claude.ai/new?q=${encodeURIComponent(fitPrompt(prompt, CLAUDE_APP_PROMPT_MAX).q)}`;
}

/** Open Claude Code in a terminal with the prompt filled in. Returns whether
 *  the whole prompt fit (if not, the caller copies it to the clipboard first). */
export function openInClaudeCode(prompt: string): boolean {
  launchApp(claudeCodeUrl(prompt));
  return prompt.length <= CLAUDE_CODE_PROMPT_MAX;
}

/** Open the Claude desktop app on a new chat with the prompt filled in. */
export function openInClaudeApp(prompt: string): boolean {
  launchApp(claudeAppUrl(prompt));
  return prompt.length <= CLAUDE_APP_PROMPT_MAX;
}

export function openInChatGPT(prompt: string): void {
  if (typeof window === "undefined") return;
  if (prompt.length <= URL_PREFILL_LIMIT) {
    window.open(`https://chat.openai.com/?q=${encodeURIComponent(prompt)}`, "_blank", "noopener");
  } else {
    window.open("https://chat.openai.com/", "_blank", "noopener");
  }
}

// ── Markdown report download ──────────────────────────────────────────────
// The upload-friendly artifact for non-MCP users. Unlike the self-contained
// `.html` (which inlines the video/screenshots as base64 and blows a chat's
// context when uploaded), this is a few KB of plain markdown that any agent
// or chat reads directly. Screenshots are handed off as separate image files
// (see the widget's "Download screenshots" action), so the prompt references
// them by name and the model gets visuals through the cheap vision path.

export interface MarkdownReportResult {
  filename: string;
  blob: Blob;
  url: string;
  sizeBytes: number;
}

export function exportReportAsMarkdown(
  report: BugReport,
  options: AIPromptOptions & { filename?: string } = {},
): MarkdownReportResult {
  const hasShots = (report.screenshots?.length ?? 0) > 0;
  const md = runExportPlugins("markdown", generateAIPrompt(report, { ...options, screenshotsAttached: hasShots }));
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const filename = options.filename || defaultMarkdownFilename(report);
  triggerDownload(url, filename);
  return { filename, blob, url, sizeBytes: blob.size };
}

function defaultMarkdownFilename(report: BugReport): string {
  const sid = report.session?.sessionId?.slice(0, 8) || "session";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `tracebug-report-${sid}-${stamp}.md`;
}

// ── Lean "Export for AI" HTML ─────────────────────────────────────────────
// A tiny, TEXT-ONLY self-contained .html for the "no MCP, paste into a chat"
// user. Unlike the full replay export (rrweb runtime + DOM blob + video =
// hundreds of KB of tokens a chat model can't use), this is the SAME capped/
// deduped markdown that "Fix with AI" produces, rendered as clean HTML with a
// few KB of inline CSS. No base64 images, no scripts — so uploading it to
// Claude/ChatGPT stays well under the context limit. Screenshots are noted,
// not embedded (embedded data URLs are read as literal text and blow context).

/** Build the lean AI-report HTML document (no download side effect). */
export function generateAiHtml(report: BugReport, options: AIPromptOptions = {}): string {
  const md = generateAIPrompt(report, { ...options, screenshotsAttached: false });
  const title = report.title ? `Bug report — ${report.title}` : "Bug report";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escHtml(title)}</title>
<style>${AI_HTML_CSS}</style>
</head>
<body>
<article class="tb-ai">
${renderMarkdownLite(md)}
</article>
<footer class="tb-ai-foot">Captured with <a href="https://tracebug.dev/?ref=ai-report" target="_blank" rel="noopener">TraceBug</a> — free · local-first · text-only AI report, safe to paste into a chat</footer>
</body>
</html>`;
}

/** Build the lean AI HTML and trigger a browser download. */
export function exportReportAsAiHtml(
  report: BugReport,
  options: AIPromptOptions & { filename?: string } = {},
): MarkdownReportResult {
  const html = runExportPlugins("ai-html", generateAiHtml(report, options));
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const sid = report.session?.sessionId?.slice(0, 8) || "session";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const filename = options.filename || `tracebug-ai-${sid}-${stamp}.html`;
  triggerDownload(url, filename);
  return { filename, blob, url, sizeBytes: blob.size };
}

// Palette matches the brand tokens in website/app/globals.css (light default,
// cyber-graphite dark) so the AI report looks like the rest of the product.
const AI_HTML_CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#111113;font:14px/1.6 ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased}
@media(prefers-color-scheme:dark){body{background:#0B0B10;color:#FAFAFA}}
.tb-ai{max-width:760px;margin:0 auto;padding:40px 24px}
.tb-ai h1{font-size:22px;font-weight:650;letter-spacing:-0.02em;margin:0 0 6px}
.tb-ai h2{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:#82828C;margin:26px 0 8px;padding-bottom:6px;border-bottom:1px solid #E4E4E7}
@media(prefers-color-scheme:dark){.tb-ai h2{color:#A1A1AA;border-color:#26262E}}
.tb-ai p{margin:6px 0}
.tb-ai ul,.tb-ai ol{margin:6px 0;padding-left:22px}
.tb-ai li{margin:3px 0}
.tb-ai strong{font-weight:650}
.tb-ai code{font-family:ui-monospace,'SF Mono',Consolas,monospace;font-size:12.5px;background:#F4F4F5;padding:1px 5px;border-radius:5px}
@media(prefers-color-scheme:dark){.tb-ai code{background:#14141F}}
.tb-ai pre{font-family:ui-monospace,'SF Mono',Consolas,monospace;font-size:12px;background:#F4F4F5;color:#2A2A35;padding:10px 12px;border-radius:8px;overflow:auto;margin:6px 0;white-space:pre-wrap;word-break:break-word}
@media(prefers-color-scheme:dark){.tb-ai pre{background:#14141F;color:#d4d4d8}}
.tb-ai-foot{max-width:760px;margin:0 auto;padding:0 24px 40px;font-size:11px;color:#82828C}
`;

// Minimal, safe markdown → HTML for exactly the subset generateAIPrompt emits:
// #/## headings, - bullet lists, "N. " ordered lists, **bold**, `code`, and
// indented lines (stack frames) as <pre> blocks. Everything is HTML-escaped
// first, so no untrusted markup can leak through.
function renderMarkdownLite(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  let pre: string[] | null = null;

  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closePre = () => { if (pre) { out.push(`<pre>${pre.join("\n")}</pre>`); pre = null; } };
  const inline = (s: string) =>
    escHtml(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

  for (const raw of lines) {
    // Indented (>=2 spaces) → part of a <pre> block (stack frames).
    if (/^\s{2,}\S/.test(raw)) {
      closeList();
      (pre ||= []).push(escHtml(raw.replace(/^\s+/, "")));
      continue;
    }
    closePre();
    const line = raw.trim();
    if (!line) { closeList(); continue; }

    const h2 = /^##\s+(.*)$/.exec(line);
    const h1 = /^#\s+(.*)$/.exec(line);
    const ol = /^(\d+)\.\s+(.*)$/.exec(line);
    const ul = /^[-*]\s+(.*)$/.exec(line);

    if (h2) { closeList(); out.push(`<h2>${inline(h2[1])}</h2>`); }
    else if (h1) { closeList(); out.push(`<h1>${inline(h1[1])}</h1>`); }
    else if (ol) {
      if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
      out.push(`<li>${inline(ol[2])}</li>`);
    } else if (ul) {
      if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
      out.push(`<li>${inline(ul[1])}</li>`);
    } else { closeList(); out.push(`<p>${inline(line)}</p>`); }
  }
  closePre();
  closeList();
  return out.join("\n");
}

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function triggerDownload(url: string, filename: string): void {
  if (typeof document === "undefined") return;
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* already revoked */ } }, 30000);
}
