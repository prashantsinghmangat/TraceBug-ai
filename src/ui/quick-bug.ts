// ── Quick Bug Capture ─────────────────────────────────────────────────────
// Zero-friction bug reporting: 1 keystroke → screenshot → auto-filled modal → 1-click copy.
// Total flow under 5 seconds. Replaces the 6-7 click manual workflow.

import { downloadScreenshot, getScreenshots, removeScreenshot, updateScreenshot, pushScreenshot, isExtensionContext } from "../screenshot";
import { captureRegionScreenshot } from "../region-screenshot";
import { showAnnotationEditor } from "../dashboard";
import { getAllSessions, getCachedSessions, setSessionPriority, setSessionAttachedVideo, markSessionSaved, markSessionInStore, recordStorageStat, addSessionCheck, removeSessionCheck } from "../storage";
import { activateCheckPicker } from "./check-picker";
import { usesTicketStore, saveTicketToStore, saveTicketVideo, LARGE_VIDEO_BYTES } from "../ticket-store-client";
import { maybeShowMilestoneAsk } from "./milestone-ask";
import { signalSuccess } from "../success-signal";
import { recordExport, showReviewAsk } from "./review-ask";
import { issueSignatureEnabled, setIssueSignature } from "../integrations/issue-signature";
import { getLastVideoRecording, downloadVideoRecording, restoreLastRecordingFromOffscreen, replaceLastVideoRecording } from "../video-recorder";
import { mountTrimBar, cutVideo, trimComments, trimBarCss, type TrimBarHandle, type TrimMedia } from "./video-trim";
import { renderMarkdownView, mdViewCss } from "./md-view";
import type { VideoRecording } from "../video-recorder";
/*  */import { buildReport, getSessionVideo, getUnattachedVideo, formatRootCauseLine, severityBadge, priorityLabel } from "../report-builder";
import { generateGitHubIssue, openGitHubIssue } from "../github-issue";
import { generateJiraTicket } from "../jira-issue";
import { generateBugTitle, generateFlowSummary, isPlaceholderTitle } from "../title-generator";
import { summarizeRedactions, formatRedactionSummary } from "../redaction-summary";
import { formatStyleSummary } from "../style-evidence";
import { formatComponentLine } from "../framework-info";
import { captureEnvironment } from "../environment";
import { redactUrl } from "../url-hygiene";
import { ScreenshotData, StoredSession, BugReport, TraceBugEvent } from "../types";
import { showToast, showActionToast } from "./toast";
import { escapeHtml, tbIsolationCss, setInnerHTML, createStyleTag, setInlineStyle } from "./helpers";
import { mountReplayScrubber } from "./replay-scrubber";
import { getBlurEvents } from "./blur-tool";
import { buildReplayBlob, exportSessionAsHtml, triggerDownload } from "../exporters/html-replay";
import type { PageAttachment } from "../ext-rpc";
import { exportSessionAsZip } from "../exporters/zip-export";
import { generatePlaywrightTest, playwrightTestFilename, pickPrimaryFailure } from "../exporters/playwright-test";
import { testFromSession } from "../test-steps";
import { usesTestStore, findTestFromSession } from "../test-store-client";
import { openSaveTestDialog } from "./save-test";
import { suggestChecks } from "../suggest-checks";
import { exportSessionAsHar } from "../exporters/har-export";
import { MCP_SETUP } from "../exporters/agent-setup";
// PHASE2-CLOUD: import { shareSessionAsLink, MAX_SCREENSHOTS_PER_SHARE } from "../exporters/share-link";
// PHASE2-CLOUD: import { resolveCloudEndpoint, DEFAULT_CLOUD_ENDPOINT } from "../cloud-endpoint";
import { generateAIPrompt, generateMcpPrompt, openInClaude, openInChatGPT, openInClaudeCode, openInClaudeApp, CLAUDE_CODE_HINT, exportReportAsMarkdown, exportReportAsAiHtml } from "../exporters/ai-prompt";
import {
  runLLMAnalysis, getAIConfig, setAIConfig, clearAIConfig, writeTicket,
  PROVIDER_LABELS, DEFAULT_MODELS, ANTHROPIC_MODEL_CHOICES,
  type AIProvider, type AIConfig,
} from "../ai/llm-client";
import { writtenDescription } from "../ai/ticket-writer";
// PHASE2-CLOUD: import { getBridge } from "../auth/iframe-bridge";
import { injectTheme, type ThemeMode } from "../theme";
import { getElementAnnotations, getDrawRegions } from "../annotation-store";
import { openLinearIssue } from "../linear-issue";
import { generateSlackPost } from "../slack-export";
import {
  createTrackerIssue, hasIntegration,
  getIntegrationsConfig, setIntegrationsConfig, clearIntegrationsConfig,
} from "../integrations/tracker-client";
import { isExtensionMode, getBoundShortcut, getIntegrationStatus, onIntegrationStatusChange } from "../ext-transport";
import { brandLogo } from "./brand-logos";
import { runExportPlugins } from "../plugin-system";
import { isFailedRequest, requestStatusLabel } from "../request-status";
import {
  TRACKER_LABELS, type TrackerProvider, type IntegrationsConfig,
} from "../integrations/tracker-client";

// Caller can set this from the SDK init so the modal knows which repo to target
let _githubRepo: string | null = null;
export function setGithubRepo(repo: string | null): void { _githubRepo = repo; }

/**
 * Whether the primary GitHub action should present as "configured" (send
 * directly) rather than "unconfigured" (copy markdown). `_githubRepo` is a
 * page/SDK-mode-only prefill field — the extension never sets it, so in
 * extension mode this must ask the real BYO-token integration status
 * instead, or a configured extension user would see "Copy GitHub Issue"
 * forever, regardless of what's actually set up in TraceBug's own settings.
 * Exported for regression testing (tests/github-button-state.test.ts).
 */
export function _githubConfigured(): boolean {
  return isExtensionMode() ? hasIntegration("github") : !!_githubRepo;
}

/**
 * The primary button's visible text. Distinct from `_githubConfigured()`
 * (which only gates whether the real-send code path is wired up) because the
 * two "configured" cases behave differently: extension mode with
 * `hasIntegration("github")` sends via the BYO-token pipeline (no tab ever
 * opens — a confirm-send window does), so it must say "Send to GitHub," never
 * "Open in GitHub." Page/SDK mode's `_githubRepo` path genuinely opens a
 * prefilled github.com tab, so "Open in GitHub" stays correct there.
 */
function _githubButtonLabel(): string {
  if (isExtensionMode()) return hasIntegration("github") ? "Send to GitHub" : "Copy GitHub Issue";
  return _githubRepo ? "Open in GitHub" : "Copy GitHub Issue";
}

/**
 * Same "Send to X" / fallback-describes-what-happens rule as GitHub, for the
 * More ▾ menu's Linear and Slack rows. Linear's unconfigured fallback opens a
 * prefilled linear.app tab (`openLinearIssue`, no token needed); Slack's
 * unconfigured fallback copies a formatted message (no open-URL concept for
 * an incoming webhook). Both match their actual click-handler behavior below.
 */
function _linearButtonLabel(): string {
  return hasIntegration("linear") ? "Send to Linear" : "Open in Linear";
}
/** Only once Jira is connected (extension): "Copy for Jira" stays the way without it. */
function _jiraSendable(): boolean {
  return isExtensionMode() && hasIntegration("jira");
}
function _slackButtonLabel(): string {
  return hasIntegration("slack") ? "Send to Slack" : "Copy Slack Message";
}

type _SendTarget = "github" | "linear" | "slack" | "jira";

/**
 * The tracker the footer's main button targets: the default picked in the
 * Integrations hub (extension mode), while it is still usable. GitHub
 * otherwise, and always in page/SDK mode. The others go under More ▾.
 */
function _primaryTarget(): _SendTarget {
  if (!isExtensionMode()) return "github";
  const d = getIntegrationStatus().defaultTracker;
  return d && hasIntegration(d) ? d : "github";
}

/** One send action, as the main button or as a More ▾ item. Each data-action
 *  appears once in the footer, so the handlers below find it either way. */
function _sendButtonHtml(target: _SendTarget, primary: boolean, extra: { attrs?: string; inner?: string } = {}): string {
  const cls = primary ? `tb-qb-btn tb-qb-btn-primary` : `tb-qb-more-item`;
  const role = primary ? "" : ` role="menuitem"`;
  const attrs = extra.attrs ? " " + extra.attrs : "";
  if (target === "github") {
    const action = _githubConfigured() ? "open-github" : "github";
    const title = _githubRepo ? `Open a prefilled GitHub issue (${escapeHtml(_githubRepo)})` : _githubConfigured() ? "Send a GitHub issue using your configured GitHub integration" : "Copy a ready-to-paste GitHub issue";
    return `<button data-action="${action}" class="${cls}"${role}${attrs} title="${title}">${extra.inner ?? `${brandLogo("github", 14)} ${_githubButtonLabel()}`}</button>`;
  }
  if (target === "linear") return `<button data-action="linear" class="${cls}"${role}${attrs}>${extra.inner ?? `${brandLogo("linear", 14)} ${_linearButtonLabel()}`}</button>`;
  if (target === "jira") return `<button data-action="jira-send" class="${cls}"${role}${attrs} title="File a Jira issue with your connected Jira site">${extra.inner ?? `${brandLogo("jira", 14)} Send to Jira`}</button>`;
  return `<button data-action="slack" class="${cls}"${role}${attrs}>${extra.inner ?? `${brandLogo("slack", 14)} ${_slackButtonLabel()}`}</button>`;
}

/** The tracker whose Create panel the split button's ▾ opens: the default
 *  when it has a panel (GitHub, Linear, Jira), else the first that can send. */
function _panelTarget(primary: _SendTarget): "github" | "linear" | "jira" | null {
  if ((primary === "github" || primary === "linear" || primary === "jira") && hasIntegration(primary)) return primary;
  if (hasIntegration("github")) return "github";
  if (hasIntegration("linear")) return "linear";
  if (hasIntegration("jira")) return "jira";
  return null;
}

/**
 * The footer's main send control. Extension mode with a tracker that has a
 * Create panel: ONE button (U1/U2 — the split's ▾ did the same thing) that
 * sends to the default tracker; the panel opens with Create focused, and its
 * "Create a [GitHub ▾] issue" select is where the tracker is chosen. Alt+Down
 * opens the same panel on that select. Nothing connected yet: "Connect a
 * tracker", which opens the panel to connect. The page learns only ids and
 * booleans: the tooltip names the tracker, never the repository, team or
 * account (those stay in the extension's frame and pages). Elsewhere: the
 * plain main button. The wrapper keeps data-tb-send-split: the panel anchors
 * to it.
 */
function _primarySendHtml(): string {
  const html = _primarySendInner();
  // Marked so _refreshPrimarySend can find and redraw it.
  return html.replace(/^<(\w+) /, `<$1 data-tb-primary-send data-tb-sig="${_sendSig(html)}" `);
}

function _primarySendInner(): string {
  const target = _primaryTarget();
  const panel = isExtensionMode() ? _panelTarget(target) : null;
  if (!panel) return _sendButtonHtml(target, true);
  const s = getIntegrationStatus();
  const tip = !s.trackerConnected
    ? "No tracker connected · connect one"
    : `${TRACKER_LABELS[panel]} · ${s.trackerAttention ? "a connection needs attention" : "connected"}`;
  const dot = s.trackerAttention ? `<span class="tb-qb-status-dot" aria-hidden="true"></span>` : "";
  const attrs = `data-tb-split-main data-target="${panel}" aria-keyshortcuts="Alt+ArrowDown"` +
    (target === "github" || target === "linear" || target === "jira" || !s.trackerConnected ? ` aria-haspopup="dialog" aria-expanded="false"` : "");
  const main = s.trackerConnected
    ? _sendButtonHtml(target, true, { attrs })
    : _sendButtonHtml(panel, true, {
      attrs,
      inner: `${_ic("plug")} Connect a tracker`,
    });
  // The status (tooltip, attention dot) rides on the one button.
  const withTip = main.replace(/ title="[^"]*"/, "").replace(/^<button /, `<button title="${escapeHtml(tip + " (Alt+↓: choose where to send)")}" `)
    .replace(/<\/button>$/, `${dot}</button>`);
  return `<div class="tb-qb-split" data-tb-send-split>${withTip}</div>`;
}

// Cloud endpoint for the Share link flow. Defaults to production; can be
// overridden at init time via TraceBug.init({ cloudEndpoint: ... }).
// PHASE2-CLOUD: the share-link handler that consumed this is disabled for the
// Phase 1 offline release, so the setter is a no-op until the flow returns:
// PHASE2-CLOUD: let _cloudEndpoint: string = DEFAULT_CLOUD_ENDPOINT;
export function setCloudEndpoint(_endpoint: string | null | undefined): void {
  // PHASE2-CLOUD: _cloudEndpoint = resolveCloudEndpoint(_endpoint);
}

const MODAL_ID = "tracebug-quick-bug-modal";

// Micro-feedback links at key product moments. Privacy-safe by construction:
// nothing is sent anywhere — each option is a plain link that opens the
// feedback page prefilled; submitting is the user's explicit action there.
/**
 * "Tip: <key> to quick-capture anytime" — but never with the key written in.
 * In extension mode the shortcut is whatever the browser bound to TraceBug's
 * command, which the user can rebind or clear (Ctrl+Shift+B collides with the
 * bookmarks bar in Chrome and the bookmarks Library in Firefox, so it may
 * never have bound at all). With nothing bound, the tip is dropped rather
 * than advertising a dead key. SDK (npm) mode has no browser command, so the
 * in-page handler really is Ctrl+Shift+B there.
 */
function quickCaptureTipHtml(): string {
  if (isExtensionMode()) {
    const key = getBoundShortcut();
    if (!key) return "";
    return `Tip: <kbd>${escapeHtml(key)}</kbd> to quick-capture anytime`;
  }
  return `Tip: <kbd>Ctrl+Shift+B</kbd> to quick-capture anytime`;
}

function _feedbackUrl(type: "bug" | "idea" | "other", msg: string): string {
  const area = isExtensionContext() ? "extension" : "npm-sdk";
  return `https://tracebug.dev/feedback?type=${type}&area=${area}&msg=${encodeURIComponent(msg)}`;
}
const DRAFT_KEY = "tracebug_last_bug_draft";
// The "Captured with TraceBug" bar in exported .html. On by default; the export
// menu offers a toggle, because an export is often attached to a public issue
// or sent to a client, and a promotional line must not be unremovable there.
const EXPORT_FOOTER_KEY = "tracebug_show_export_footer";
function showExportFooter(): boolean {
  try { return localStorage.getItem(EXPORT_FOOTER_KEY) !== "0"; } catch { return true; }
}
function setShowExportFooter(on: boolean): void {
  try { localStorage.setItem(EXPORT_FOOTER_KEY, on ? "1" : "0"); } catch { /* private mode */ }
}

/**
 * Count the export, and ask for a review if this is the moment.
 *
 * Delayed so the ask never lands on top of the user's own success toast, and
 * never before the export has visibly finished.
 */
function _maybeAskForReview(root: HTMLElement, sessionId: string | null): void {
  try {
    if (!recordExport(sessionId)) return;
  } catch { return; }
  setTimeout(() => { try { showReviewAsk(root); } catch { /* never block an export */ } }, 1800);
}
const THEME_PREF_KEY = "tracebug_theme_pref";

// ── Theme toggle helpers ───────────────────────────────────────────────────
// Cycles light → dark → auto. The choice persists across sessions in
// localStorage so the user doesn't have to re-pick on every page load.

function _loadThemePref(): ThemeMode {
  try {
    const v = localStorage.getItem(THEME_PREF_KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {}
  return "auto";
}

function _saveThemePref(mode: ThemeMode): void {
  try { localStorage.setItem(THEME_PREF_KEY, mode); } catch {}
}

function _themeIcon(): string {
  // Sun = light, moon = dark, monitor = auto (adapts to system).
  const pref = _loadThemePref();
  if (pref === "auto") return _ic("monitor");
  return pref === "dark" ? _ic("moon") : _ic("sun");
}

function _cycleTheme(): ThemeMode {
  const current = _loadThemePref();
  const next: ThemeMode = current === "auto" ? "light" : current === "light" ? "dark" : "auto";
  _saveThemePref(next);
  injectTheme(next);
  return next;
}

interface Draft {
  title: string;
  description: string;
  timestamp: number;
}

let _isOpen = false;
/** Tickets whose "recording isn't attached" note was closed, while this page is open. */
const _dismissedUnattached = new Set<string>();

/** The modal overlay with its document-level keydown handlers stashed on it,
 *  so the refresh path (which never calls close()) can detach them too. */
type ModalOverlayElement = HTMLElement & {
  __tbModalKey?: (e: KeyboardEvent) => void;
  __tbEscKey?: (e: KeyboardEvent) => void;
};

/** Check if quick bug modal is currently open */
export function isQuickBugOpen(): boolean {
  return _isOpen;
}

/** Visible, focusable descendants of a container, in DOM order — the tab ring
 *  for the modal's focus trap. Hidden tab-panels (display:none) are excluded
 *  because their controls have no client rects. Exported for tests. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const sel =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
    'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll<HTMLElement>(sel)).filter(
    (el) => el.getClientRects().length > 0
  );
}

/** Keep Tab / Shift+Tab focus inside the modal (WCAG 2.4.3 / 2.1.2). Returns
 *  true if it handled the event (caller should stop). Exported for tests. */
export function trapModalTab(e: KeyboardEvent, modal: HTMLElement): boolean {
  if (e.key !== "Tab") return false;
  const f = getFocusableElements(modal);
  if (f.length === 0) { e.preventDefault(); return true; }
  const first = f[0];
  const last = f[f.length - 1];
  const active = document.activeElement as HTMLElement | null;
  const inside = active && modal.contains(active);
  if (e.shiftKey) {
    if (!inside || active === first) { e.preventDefault(); last.focus(); return true; }
  } else {
    if (!inside || active === last) { e.preventDefault(); first.focus(); return true; }
  }
  return false;
}

/** Force the modal to re-render with fresh state. Used after a screenshot
 *  is added / deleted / annotated so the user sees the change immediately.
 *  No-op when the modal isn't already open. */
export async function refreshQuickBugCapture(root: HTMLElement): Promise<void> {
  if (!_isOpen) return;
  const existing = document.getElementById(MODAL_ID);
  if (existing) {
    // Detach the document keydown listeners this overlay registered before we
    // drop it — close() isn't called on the refresh path, so they'd leak.
    const k = (existing as ModalOverlayElement).__tbModalKey;
    const esc = (existing as ModalOverlayElement).__tbEscKey;
    if (k) document.removeEventListener("keydown", k);
    if (esc) document.removeEventListener("keydown", esc);
    existing.remove();
  }
  _isOpen = false;
  await showQuickBugCapture(root);
}

/**
 * Main entry: open the ticket-review modal.
 * - If the session already has screenshots (taken via toolbar during recording),
 *   show them all as a gallery — no fresh capture.
 * - Otherwise capture one screenshot fresh (preserves the Ctrl+Shift+B one-shot flow).
 * Downloads happen on export, never on capture.
 *
 * `prefilledTitle` / `prefilledDescription` override the auto-fill. Used by
 * the auto-scanner's "File ticket" action so the modal lands on the issue's
 * details instead of generic session data.
 */
/**
 * Extension mode (ADR 011): save the ticket to the extension's store.
 * - ok only after the worker verified the write;
 * - too large / store full: retry once without screenshots (live tickets only),
 *   committing the drop only if the retry succeeds, as the localStorage path does;
 * - the extension unreachable (reloaded, old worker): fall back to saving on
 *   this site, so Save never silently fails. Those tickets move on migration.
 */
/**
 * A small JPEG of the frame the ticket's player shows, for Home's card. "" when
 * there's no in-page player (strict-CSP sites play it in the extension frame)
 * or the frame isn't decoded yet. Never blocks Save.
 */
function _videoPoster(modal: HTMLElement): string {
  try {
    const v = modal.querySelector<HTMLVideoElement>("#tb-qb-video");
    if (!v || !v.videoWidth || !v.videoHeight || v.readyState < 2) return "";
    const w = Math.min(480, v.videoWidth);
    const h = Math.max(1, Math.round((v.videoHeight / v.videoWidth) * w));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(v, 0, 0, w, h);
    const url = canvas.toDataURL("image/jpeg", 0.7);
    return url.startsWith("data:image/jpeg") && url.length < 350 * 1024 ? url : "";
  } catch { return ""; }
}

/**
 * A recording over LARGE_VIDEO_BYTES: offer to trim before saving. Resolves
 * "trim", "save" (keep the whole video) or "cancel". A dialog inside the
 * ticket, built as nodes (the page's CSP and Trusted Types never see markup).
 */
function _askTrimBeforeSave(modal: HTMLElement, sizeBytes: number): Promise<"trim" | "save" | "cancel"> {
  return new Promise((resolve) => {
    modal.querySelector("[data-tb-big-video]")?.remove();
    const box = document.createElement("div");
    box.setAttribute("data-tb-big-video", "");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-labelledby", "tb-big-video-text");
    setInlineStyle(box, "position:absolute;left:50%;bottom:72px;transform:translateX(-50%);z-index:10;max-width:420px;width:calc(100% - 32px);padding:14px 16px;border-radius:12px;background:var(--tb-bg-modal,#151821);color:var(--tb-text-primary,#eef0f5);border:1px solid var(--tb-border-hover,#3a3a5e);box-shadow:0 12px 32px rgba(0,0,0,.35);font:13px/1.45 system-ui,sans-serif");
    const p = document.createElement("p");
    p.id = "tb-big-video-text";
    setInlineStyle(p, "margin:0 0 10px");
    p.textContent = `This recording is ${_formatBytes(sizeBytes)}. Trim it to the part that shows the bug before saving? You can also keep the whole video.`;
    const row = document.createElement("div");
    setInlineStyle(row, "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap");
    const done = (v: "trim" | "save" | "cancel") => { box.remove(); document.removeEventListener("keydown", onKey, true); resolve(v); };
    const mk = (text: string, act: "trim" | "save" | "cancel", primary: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.setAttribute("data-tb-big-video-act", act);
      b.className = primary ? "tb-qb-btn tb-qb-btn-primary" : "tb-qb-btn";
      b.addEventListener("click", () => done(act));
      return b;
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done("cancel"); } };
    document.addEventListener("keydown", onKey, true);
    const trimBtn = mk("Trim video", "trim", true);
    row.append(mk("Cancel", "cancel", false), mk("Save full video", "save", false), trimBtn);
    box.append(p, row);
    (modal.querySelector(".tb-qb-shell") || modal).appendChild(box);
    trimBtn.focus();
  });
}

/** Ask the extension to open Home (on a saved ticket); true when it did. The
 *  content script answers at once; no answer (npm SDK, old content script) = no. */
function _openHome(hash: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean) => {
      if (done) return;
      done = true;
      window.removeEventListener("tracebug-open-home-result", onResult);
      resolve(v);
    };
    const onResult = (e: Event) => finish(!!((e as CustomEvent).detail && (e as CustomEvent).detail.opened));
    window.addEventListener("tracebug-open-home-result", onResult);
    try {
      // A string, not an object: Firefox content scripts can't read a page
      // object's fields through its Xray wrapper.
      window.dispatchEvent(new CustomEvent("tracebug-open-home", { detail: hash }));
    } catch { finish(false); }
    setTimeout(() => finish(false), 800);
  });
}

async function _saveTicketViaStore(
  session: StoredSession,
  mayDropShots: boolean,
): Promise<{ ok: boolean; withoutShots: boolean; inStore?: boolean; message?: string }> {
  let res = await saveTicketToStore(session);
  if (!res.ok && (res.code === "too_large" || res.code === "storage_full") && mayDropShots && session.screenshots?.length) {
    const originalShots = session.screenshots;
    delete session.screenshots;
    session.screenshotsDropped = true;
    res = await saveTicketToStore(session);
    if (res.ok) {
      recordStorageStat("screenshots_dropped");
      markSessionInStore(session.sessionId);
      return { ok: true, withoutShots: true, inStore: true };
    }
    session.screenshots = originalShots;
    delete session.screenshotsDropped;
  }
  if (res.ok) {
    markSessionInStore(session.sessionId);
    return { ok: true, withoutShots: false, inStore: true };
  }
  if (res.code === "transport" || res.code === "unavailable") {
    if (markSessionSaved(session.sessionId)) return { ok: true, withoutShots: false };
    // Not "storage is full": the store didn't answer (it may still have it) and
    // this page's copy failed too (A-25).
    return { ok: false, withoutShots: false, message: "⚠ Could not save — TraceBug didn't answer. Try again in a moment." };
  }
  return { ok: false, withoutShots: false, message: "\u26a0 Could not save \u2014 " + res.error };
}

export async function showQuickBugCapture(
  root: HTMLElement,
  options?: { prefilledTitle?: string; prefilledDescription?: string; sessionId?: string }
): Promise<void> {
  if (_isOpen) return;

  // Recovery path: if the page-side _lastRecording is null (lost to a page
  // reload between Stop and modal mount), pull the last-finalized recording
  // from the offscreen document. Static import so the bundler always
  // includes the recovery code — earlier dynamic imports sometimes resolved
  // to a separate chunk that wasn't loaded in time.
  // DON'T await the recording-restore RPC before first paint: right after a
  // 1-2 min recording it can take 0.5-2s (multi-MB base64 through storage +
  // IPC + decode), and it used to gate the ENTIRE modal — the product's worst
  // dead-time moment. Mount with what's local now; when the restore lands,
  // flush the typed fields to the draft and refresh so the video swaps in.
  // Historical tickets skip this: the restored recording belongs to the live
  // session and would be suppressed anyway.
  if (!getLastVideoRecording() && !options?.sessionId) {
    void restoreLastRecordingFromOffscreen()
      .then(() => {
        if (!_isOpen || !getLastVideoRecording()) return;
        const titleEl = document.getElementById("tb-qb-title") as HTMLInputElement | null;
        const descEl = document.getElementById("tb-qb-desc") as HTMLTextAreaElement | null;
        if (titleEl || descEl) {
          _saveDraft({ title: titleEl?.value ?? "", description: descEl?.value ?? "", timestamp: Date.now() });
        }
        refreshQuickBugCapture(root).catch(() => {});
      })
      .catch(() => {});
  }

  // Grab session for auto-fill. If a specific sessionId is requested (e.g. user
  // clicked "View ticket" on an older session), pick that one; otherwise fall
  // back to the most recently updated session.
  const sessions = getCachedSessions().slice().sort((a, b) => b.updatedAt - a.updatedAt);
  const currentSession = options?.sessionId
    ? (sessions.find(s => s.sessionId === options.sessionId) || sessions[0] || null)
    : (sessions[0] || null);
  // _rawVideo is always the LAST recording. If we're opening an older session,
  // suppress video so a newer session's recording doesn't bleed in.
  const isHistoricalSession = !!(
    options?.sessionId && sessions.length > 1 && sessions[0].sessionId !== currentSession?.sessionId
  );
  // For old sessions opened via "View tickets", use their stored screenshots;
  // for the live session, use the current in-memory ones.
  const screenshots: ScreenshotData[] = options?.sessionId && currentSession?.screenshots?.length
    ? [...currentSession.screenshots].reverse()
    : getScreenshots().slice().reverse();

  // Build the full report ONCE — every tab reads from it, and it feeds the
  // description builder below (which used to run its own duplicate build,
  // doubling the modal's pre-paint cost on event-heavy sessions).
  let report: import("../types").BugReport | null = null;
  if (currentSession) {
    try { report = buildReport(currentSession); } catch {}
  }

  // Auto-fill title + description from session context
  const draft = _loadDraft();
  const autoTitle = currentSession ? generateBugTitle(currentSession) : `Bug on ${window.location.pathname}`;
  const autoDesc = _buildDescription(currentSession, report);

  // Source order: caller prefill (scanner) > the reopened saved ticket's own
  // persisted title/description > recovered draft > auto-generated. A restored
  // draft is FLAGGED so the modal can show a "Restored draft · Discard" pill —
  // silent substitution produced wrong tickets (bug B under bug A's title).
  const sessionTitle = options?.sessionId ? currentSession?.title : undefined;
  const sessionDesc = options?.sessionId ? currentSession?.description : undefined;
  // U6: a draft that only holds the old "No User Interactions" title doesn't
  // win over a fresh title for a session that now has actions.
  const draftTitle = draft?.title && !(isPlaceholderTitle(draft.title) && !isPlaceholderTitle(autoTitle)) ? draft.title : "";
  const title = options?.prefilledTitle ?? sessionTitle ?? (draftTitle || autoTitle);
  const description = options?.prefilledDescription ?? sessionDesc ?? (draft?.description || autoDesc);
  const draftRestored = !options?.prefilledTitle && !sessionTitle && !!draft && !!(draft.title || draft.description);

  // Historical session: the global last-recording is a NEWER session's video.
  // buildReport's time gate can't catch that direction (newer video passes the
  // "started after session created" check), so strip it here — this report
  // feeds the tabs, AI prompt, and exports for this ticket.
  if (report && isHistoricalSession) report.video = undefined;
  const severity: import("../types").BugSeverity = report?.severity ?? "low";
  const timeline: import("../types").TimelineEntry[] = report?.timeline ?? [];

  _openModal(root, { title, description, screenshots, severity, timeline, currentSession, report, suppressVideo: isHistoricalSession, draftRestored, autoTitle, autoDesc });
}

/** Download every screenshot in the ticket, one PNG per file. */
function _downloadAllScreenshots(screenshots: ScreenshotData[]): void {
  // Stagger slightly so the browser doesn't drop concurrent downloads.
  screenshots.forEach((ss, i) => {
    setTimeout(() => downloadScreenshot(ss.dataUrl, ss.filename), i * 120);
  });
}

/**
 * Estimate the size of the self-contained `.html` export before it's built,
 * so the Export button can warn about a big file up front. This MUST mirror
 * the branch logic in html-replay.ts `buildReplayPayload`, or the label lies:
 *
 *  • DOM replay present  → video is dropped; we embed the rrweb event stream
 *    (JSON) plus the inlined ~260 KB Replayer runtime. This is the small path.
 *  • No DOM replay       → the WebM video is base64-embedded (≈4/3 of the raw
 *    blob), which dominates.
 *
 * Screenshots (already base64 dataUrls ≈ bytes) are embedded either way. Plus a
 * fixed ~120 KB for the HTML/CSS/JS scaffold and structured data. Video is
 * restored before the modal renders, so `report.video.sizeBytes`/`rrwebEvents`
 * are reliably present here when a recording exists.
 */
// GitHub rejects attachments over 25 MB. Warn at 20 so there is room for the
// estimate to be wrong in the unhelpful direction — it is an estimate, and a
// file that turns out to be 26 MB after the user has waited for it is the
// failure this exists to prevent.
const EXPORT_WARN_BYTES = 20 * 1024 * 1024;
const GITHUB_ATTACHMENT_CAP = "25 MB";

/**
 * The oversize-export notice, or "" when the estimate is comfortable.
 *
 * What it offers depends on what is actually possible, which is NOT what
 * PLAN.md assumed. The plan offers "DOM replay only (no video)" — but when a
 * DOM replay exists the exporter already drops the video, so that export is
 * the small one and this notice never fires. The big file is the OTHER branch:
 * no DOM replay, so the WebM is base64-embedded and dominates. There is no DOM
 * replay to fall back to there; what helps is dropping the video (keeping
 * report, console, network and screenshots) or taking the `.webm` separately.
 */
function _oversizeExportNotice(report: import("../types").BugReport | null): string {
  const bytes = _estimateHtmlExportBytes(report);
  if (bytes < EXPORT_WARN_BYTES) return "";
  const v = report?.video;
  const hasRrweb = Array.isArray(v?.rrwebEvents) && v.rrwebEvents.length > 0;
  const size = _formatBytes(bytes);
  // With a DOM replay the video is already out, so the bulk is the event stream
  // and screenshots; there is nothing to drop without losing the replay itself.
  const offer = hasRrweb
    ? `<button data-action="export-zip" class="tb-qb-size-act">Download .zip instead</button>`
    : `<button data-action="export-no-video" class="tb-qb-size-act">Export without video</button>`
      + `<button data-action="download-video" class="tb-qb-size-act">Download .webm separately</button>`;
  return `
    <div class="tb-qb-size-warn" role="status">
      <strong>This export is about ${size}.</strong> GitHub rejects attachments over ${GITHUB_ATTACHMENT_CAP},
      and most trackers are slower above that${hasRrweb ? "" : " — the screen recording is what makes it big"}.
      <div class="tb-qb-size-acts">${offer}</div>
    </div>`;
}

function _estimateHtmlExportBytes(report: import("../types").BugReport | null): number {
  let bytes = 120 * 1024;
  const v = report?.video;
  const rrwebEvents = v?.rrwebEvents;
  const hasRrweb = Array.isArray(rrwebEvents) && rrwebEvents.length > 0;
  if (hasRrweb) {
    // rrweb path: video OFF, inline the Replayer runtime (~260 KB JS + ~2 KB
    // CSS) and the DOM-event stream. The stream is gzip+base64'd in the export
    // (CompressionStream); measured net ratio (after base64's +33%) is ~5.7× on
    // real captures, so ÷6 keeps the label within ~10% of the real file.
    bytes += 262 * 1024;
    try { bytes += Math.round(JSON.stringify(rrwebEvents).length / 6); } catch {}
  } else if (v?.sizeBytes) {
    bytes += Math.round((v.sizeBytes * 4) / 3);
  }
  for (const s of report?.screenshots ?? []) {
    bytes += (s.originalDataUrl || s.dataUrl || "").length;
  }
  return bytes;
}

/** Download the active screen recording (if any) so the dev can attach it. */
function _downloadVideoIfPresent(): void {
  const v = getLastVideoRecording();
  if (!v) return;
  downloadVideoRecording(v, _videoFilename(v));
}

function _buildDescription(session: StoredSession | null, prebuilt?: import("../types").BugReport | null): string {
  const env = session?.environment || captureEnvironment();
  const flow = session ? generateFlowSummary(session.events) : "";
  const errorMsg = session?.errorMessage || "";

  // Smart summary — pulled from a full BugReport so all signals (network,
  // click, error, page) are considered. The caller passes its already-built
  // report; building here is the fallback for other call sites.
  let summary = "";
  let rootCauseLine = "";
  let networkLines: string[] = [];
  let recentSteps: string[] = [];
  try {
    if (session) {
      const report = prebuilt ?? buildReport(session);
      summary = report.summary;
      rootCauseLine = formatRootCauseLine(report.rootCause);
      recentSteps = report.sessionSteps || [];
      networkLines = (report.networkErrors || [])
        .slice(0, 3)
        .map((n) => {
          const status = n.status === 0 ? "Network Error" : String(n.status);
          const snippet = n.response ? ` — ${n.response.replace(/\s+/g, " ").slice(0, 80)}` : "";
          return `- ${n.method ? n.method + " " : ""}${n.url.slice(0, 60)} → ${status}${n.method ? "" : " (method unknown)"}${snippet}`;
        });
    }
  } catch {}

  const lines: string[] = [];
  if (rootCauseLine) { lines.push(`> ${rootCauseLine}`, ""); }
  if (summary) { lines.push(`**Summary:** ${summary}`, ""); }
  lines.push(errorMsg ? `**Error:** ${errorMsg}` : `**Bug on:** ${window.location.pathname}`, "");

  if (recentSteps.length > 0) {
    lines.push("**Recent actions:**");
    recentSteps.forEach((s) => lines.push(`- ${s}`));
    lines.push("");
  }

  lines.push(
    "**Steps to reproduce:**",
    session?.reproSteps || flow || "_(describe what you were doing)_",
    "",
  );

  if (networkLines.length > 0) {
    lines.push("**Failed requests:**", ...networkLines, "");
  }

  lines.push(
    "**Expected:** _(what should happen)_",
    "",
    "**Actual:** _(what actually happened)_",
    "",
    `**Environment:** ${env.browser} ${env.browserVersion} on ${env.os} · ${env.viewport}`,
  );

  return lines.join("\n");
}

function _openModal(
  root: HTMLElement,
  data: {
    title: string;
    description: string;
    screenshots: ScreenshotData[];
    severity: import("../types").BugSeverity;
    timeline: import("../types").TimelineEntry[];
    currentSession: StoredSession | null;
    report: import("../types").BugReport | null;
    suppressVideo?: boolean;
    /** True when the title/description came from a recovered localStorage
     *  draft — shows the "Restored draft · Discard" pill. */
    draftRestored?: boolean;
    autoTitle?: string;
    autoDesc?: string;
  }
): void {
  _isOpen = true;
  // Primary screenshot used for inline preview / fallback markdown reference.
  const primary: ScreenshotData | null = data.screenshots[0] || null;
  const screenshots = data.screenshots;

  // Remove any existing modal
  const existing = document.getElementById(MODAL_ID);
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = MODAL_ID;
  overlay.className = "tb-qb-overlay";
  overlay.dataset.tracebug = "quick-bug-modal";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Quick bug capture");

  const modal = document.createElement("div");
  modal.className = "tb-qb-shell";
  modal.dataset.tracebug = "quick-bug-inner";

  const ssCount = screenshots.length;
  const ssCountLabel = ssCount === 0 ? "No screenshots" : `${ssCount} screenshot${ssCount === 1 ? "" : "s"} attached`;

  // Optional screen recording — only show if it belongs to this session
  // (getSessionVideo gates by startedAt vs session.createdAt, same rule the
  // exporters use via buildReport). Also suppressed for historical sessions
  // (data.suppressVideo) since the last recording is global and would bleed
  // into older tickets.
  const video = !data.suppressVideo ? getSessionVideo(data.currentSession) : null;
  // A recording that isn't this capture's (it started before it: the page
  // changed, or a new capture began, mid-recording). Say so, never hide it.
  const unattached = !data.suppressVideo && !video && !_dismissedUnattached.has(data.currentSession?.sessionId || "")
    ? getUnattachedVideo(data.currentSession, getCachedSessions()) : null;

  // Severity badge \u2014 colors match SEVERITY_COLORS in issues-panel.
  // Priority is the tester's call \u2014 the dropdown starts as an unset
  // placeholder and only shows a value the user explicitly picked (persisted
  // on the session). The auto severity badge was removed from the header: it
  // sat next to the dropdown showing a system-guessed "MEDIUM" and read as a
  // duplicate/pre-made triage. Auto severity still lives in the Info tab.
  const userPriority = data.currentSession?.priority ?? null;

  // Tab badge counts
  const consoleCount = data.report?.consoleErrors?.length ?? 0;
  const networkCount = (data.report?.networkRequests?.length ?? data.report?.networkErrors?.length) ?? 0;
  const actionsCount = data.report?.sessionSteps?.length ?? 0;
  const annotationsCount =
    (data.currentSession?.annotations?.length ?? 0) +
    _getElementAnnotationCount();
  // Surface what the sanitizers masked — the redaction pipeline is invisible
  // otherwise, and "is this file safe to share?" is the #1 question at export.
  const redactionLine = data.report ? formatRedactionSummary(summarizeRedactions(data.report)) : null;

  setInnerHTML(modal, `
    <!-- Header -->
    <div class="tb-qb-header">
      <span class="tb-qb-logo">\u26A1</span>
      <div class="tb-qb-titleblock">
        <div class="tb-qb-titletext">Bug Ticket \u2014 Review &amp; Export</div>
        <div class="tb-qb-sub">${ssCountLabel} \u00B7 ${data.timeline.length} event${data.timeline.length === 1 ? "" : "s"}</div>
      </div>
      <select data-action="set-priority" class="tb-qb-priority" aria-label="Priority" title="Priority — your triage call. The auto value is derived from severity and is only a suggestion; it is not exported unless you pick one.">
        <option value="" disabled hidden${userPriority ? "" : " selected"}>${data.report?.priority ? `Priority (auto: ${priorityLabel(data.report.priority)})` : "Priority"}</option>
        ${(["high", "medium", "low"] as const).map((p) => `<option value="${p}"${userPriority === p ? " selected" : ""}>${priorityLabel(p)}</option>`).join("")}
      </select>
      ${usesTicketStore() ? `<button data-action="open-home" class="tb-qb-theme-toggle" aria-label="Open Home" title="Home: every ticket you saved"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg></button>` : ""}
      <button data-action="theme-toggle" class="tb-qb-theme-toggle" aria-label="Toggle theme" title="Toggle theme (light / dark / auto)">${_themeIcon()}</button>
      <button data-action="help-toggle" class="tb-qb-theme-toggle" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">?</button>
      <button data-action="close" class="tb-qb-close" aria-label="Close">\u2715</button>
    </div>

    <!-- Two-pane body -->
    <div class="tb-qb-body">

      <!-- LEFT: title + replay preview + scrubber + thumbs + description -->
      <div class="tb-qb-left">

        <div class="tb-qb-lbl-row" style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
          <label class="tb-qb-lbl" for="tb-qb-title" style="margin:0">Title</label>${data.draftRestored ? `
          <!-- Sibling of the label, NOT inside it: a button nested in a label
               becomes its implicit control, so clicking the word "Title"
               would fire Discard. -->
          <button data-action="discard-draft" title="This title and description were restored from your last unsaved ticket. Discard to start fresh from this capture." style="font:600 10px system-ui,sans-serif;color:var(--tb-accent,#FF5C6C);background:rgba(255,92,108,0.12);border:1px solid rgba(255,92,108,0.3);border-radius:999px;padding:2px 8px;cursor:pointer;text-transform:none;letter-spacing:0">Restored draft · Discard</button>` : ""}
          <!-- "Write it for me": Chrome's on-device AI first (nothing leaves the
               computer), else the user's own AI key. Fills the title and the
               description (steps, expected, actual); Undo puts them back. -->
          <button type="button" data-action="ai-write" title="Writes the title, steps, expected and actual result from what was captured: Chrome's on-device AI where it's available (nothing leaves your computer), else your own AI key." style="margin-left:auto;display:inline-flex;align-items:center;gap:5px;font:600 11px system-ui,sans-serif;color:var(--tb-text,#E6E6E6);background:transparent;border:1px solid var(--tb-border,rgba(255,255,255,0.14));border-radius:999px;padding:3px 10px;cursor:pointer">${_ic("sparkles")} <span>Write it for me</span></button>
          <button type="button" data-action="ai-write-undo" hidden style="font:600 11px system-ui,sans-serif;color:var(--tb-muted,#A1A1AA);background:transparent;border:0;padding:3px 4px;cursor:pointer;text-decoration:underline">Undo</button>
        </div>
        <input id="tb-qb-title" type="text" value="${escapeHtml(data.title)}" class="tb-qb-input" />

        ${unattached ? `
          <div class="tb-qb-unattached" data-tb-unattached role="note">
            <button type="button" class="tb-qb-unattached-x" data-action="dismiss-unattached" title="Hide this note (the recording stays kept aside)" aria-label="Hide this note"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
            <div><strong>A recording isn't attached to this ticket.</strong> It started at ${escapeHtml(new Date(unattached.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}, before this capture (${_formatVideoTime(unattached.durationMs)} · ${_formatBytes(unattached.sizeBytes)}), so it was kept aside, not lost.</div>
            <div class="tb-qb-unattached-row"><button type="button" class="tb-qb-btn tb-qb-btn-primary" data-action="attach-recording">Attach to this ticket</button><button type="button" class="tb-qb-btn" data-action="download-unattached">Download it</button></div>
          </div>` : ""}
        ${video ? `
          <div class="tb-qb-preview">
            <video id="tb-qb-video" controls preload="auto" playsinline src="${video.url || video.dataUrl}" class="tb-qb-video"></video>
            <button data-action="grab-frame" class="tb-qb-grab-frame" title="Pause the video on the moment you want, then click to save that exact frame as a screenshot you can annotate &amp; attach">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Grab frame
            </button>
          </div>
          <div class="tb-qb-vidmeta">
            <span>${_formatVideoTime(video.durationMs)} · ${_formatBytes(video.sizeBytes)} · ${video.comments.length} timestamped comment${video.comments.length === 1 ? "" : "s"}</span>
            <button data-action="download-video" class="tb-qb-btn-dl" title="Download recording — drag into Jira / GitHub / Slack to attach">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M5 13l7 7 7-7M4 21h16"/></svg>
              Download .${video.mimeType.includes("mp4") ? "mp4" : "webm"}
            </button>
          </div>
          ${video.durationMs >= 1500 ? `<div id="tb-qb-trim"></div>` : ""}
        ` : ""}

        ${!video && primary ? `
          <div class="tb-qb-preview">
            <img id="tb-qb-primary-img" src="${primary.dataUrl}" alt="Bug screenshot" class="tb-qb-img" />
            <button data-action="annotate-primary" data-ss-id="${escapeHtml(primary.id)}" class="tb-qb-primary-edit" title="Annotate this screenshot" aria-label="Annotate screenshot">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
              <span>Annotate</span>
            </button>
          </div>
          <div id="tb-qb-primary-meta" class="tb-qb-imgmeta">${escapeHtml(primary.filename)} \u00B7 ${primary.width}x${primary.height}</div>
        ` : !video && !primary ? `
          <div class="tb-qb-preview tb-qb-preview-empty">
            <span>No screenshots \u2014 add one only if you want to</span>
            <button data-action="add-screenshot" class="tb-qb-empty-shot" title="Capture a screenshot of the current page">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Take screenshot
            </button>
          </div>
        ` : ""}

        ${video && data.timeline.length > 0 ? `
          <div id="tb-qb-scrubber" class="tb-qb-scrubber-wrap"></div>
        ` : ""}

        ${ssCount === 0 && video ? `
          <!-- Video present but no screenshots: without this row there is NO
               screenshot affordance at all (the empty-state "Take screenshot"
               block only renders when there's no video, and "Grab frame" needs
               a playable preview — CSP-blocked pages have neither). -->
          <div class="tb-qb-ss-header">
            <span class="tb-qb-ss-count">No screenshots</span>
            <button data-action="add-screenshot" class="tb-qb-ss-add" title="Capture a fresh screenshot of the current page">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Add page shot
            </button>
          </div>
        ` : ""}

        ${ssCount > 0 ? `
          <div class="tb-qb-ss-header">
            <span class="tb-qb-ss-count">${ssCount} screenshot${ssCount === 1 ? "" : "s"}</span>
            <span class="tb-qb-ss-hint">Click any to annotate</span>
            <button data-action="add-screenshot" class="tb-qb-ss-add" title="${video ? "Capture a fresh screenshot of the current page (use “Grab frame” on the video for a video frame)" : "Capture a fresh screenshot of the current page"}">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Add page shot
            </button>
            <button data-action="download-screenshots" class="tb-qb-ss-add" title="Download all ${ssCount} screenshot${ssCount === 1 ? "" : "s"} as PNG file${ssCount === 1 ? "" : "s"} — attach next to the report or drop into a chat">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
              Download
            </button>
          </div>
          <div class="tb-qb-thumbs">
            ${screenshots.map((ss, i) => `
              <div class="tb-qb-thumb-wrap">
                <button data-thumb-index="${i}" title="${escapeHtml(ss.filename)} — click to annotate" class="tb-qb-thumb">
                  <img src="${ss.dataUrl}" alt="Step ${i + 1}" />
                  <span class="tb-qb-thumb-num">${i + 1}</span>
                  <span class="tb-qb-thumb-edit">✎</span>
                </button>
                <button data-delete-screenshot="${escapeHtml(ss.id)}" class="tb-qb-thumb-del" title="Delete screenshot ${i + 1}" aria-label="Delete screenshot ${i + 1}">✕</button>
              </div>
            `).join("")}
          </div>
        ` : ""}

        ${video && video.comments.length > 0 ? `
          <div class="tb-qb-comments">
            ${video.comments.map((c) => {
              const seconds = Math.floor(c.offsetMs / 1000);
              return `<button data-video-seek="${seconds}" class="tb-qb-comment">
                <span class="tb-qb-comment-ts">${_formatVideoTime(c.offsetMs)}</span>
                <span class="tb-qb-comment-tx">${escapeHtml(c.text)}</span>
              </button>`;
            }).join("")}
          </div>
        ` : ""}

        <details class="tb-qb-desc-wrap" open>
          <summary class="tb-qb-desc-summary">Description — included in exports</summary>
          <!-- Read-only formatted text. The raw Markdown (what GitHub / Jira /
               exports receive) opens only with the Edit Markdown button. -->
          <div class="tb-qb-desc-bar">
            <button type="button" class="tb-qb-desc-mode" data-action="desc-mode" aria-pressed="false" title="Edit the description as Markdown — the format GitHub, Jira and the exports receive">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/></svg>
              <span>Edit Markdown</span>
            </button>
          </div>
          <div id="tb-qb-desc-view" class="tb-qb-desc-view" role="region" aria-label="Description">${_descViewHtml(data.description)}</div>
          <textarea id="tb-qb-desc" class="tb-qb-textarea" hidden aria-label="Description (Markdown)">${escapeHtml(data.description)}</textarea>
        </details>
      </div>

      <!-- RIGHT: tab strip + tab panels -->
      <div class="tb-qb-right">
        <div class="tb-qb-tabstrip" role="tablist">
          <button data-tab="info" class="tb-qb-tab tb-qb-tab-active" role="tab">Info</button>
          <button data-tab="actions" class="tb-qb-tab" role="tab">Actions${actionsCount ? `<span class="tb-qb-tab-badge">${actionsCount}</span>` : ""}</button>
          <button data-tab="console" class="tb-qb-tab" role="tab">Console${consoleCount ? `<span class="tb-qb-tab-badge">${consoleCount}</span><span class="tb-qb-tab-dot"></span>` : ""}</button>
          <button data-tab="network" class="tb-qb-tab" role="tab">Network${networkCount ? `<span class="tb-qb-tab-badge">${networkCount}</span><span class="tb-qb-tab-dot"></span>` : ""}</button>
          <button data-tab="ai" class="tb-qb-tab" role="tab">AI</button>
          ${/* NOTES-TAB: hidden for now — the annotations flow isn't wired into
               this modal yet, so the tab was always empty. Restore the button
               below (and its panel) when notes become actionable here. */ ""}
          ${annotationsCount ? `<button data-tab="annotations" class="tb-qb-tab" role="tab">Notes<span class="tb-qb-tab-badge">${annotationsCount}</span></button>` : ""}
        </div>
        <div class="tb-qb-tabpanels">
          <div data-panel="info" class="tb-qb-panel tb-qb-panel-active">${_buildInfoTab(data.report, data.currentSession)}</div>
          <div data-panel="console" class="tb-qb-panel" hidden>${_buildConsoleTab(data.report)}</div>
          <div data-panel="network" class="tb-qb-panel" hidden>${_buildNetworkTab(data.report)}</div>
          <div data-panel="actions" class="tb-qb-panel" hidden>${_buildChecksBar(data.currentSession)}${_buildActionsTab(data.report)}</div>
          <div data-panel="ai" class="tb-qb-panel" hidden>${_buildAITab(data.report)}</div>
          ${annotationsCount ? `<div data-panel="annotations" class="tb-qb-panel" hidden>${_buildAnnotationsTab(data.currentSession)}</div>` : ""}
        </div>
      </div>
    </div>

    <!-- Footer: export actions -->
    <div class="tb-qb-footer">
      <div class="tb-qb-actions">
        <button data-action="save-ticket" class="tb-qb-btn tb-qb-btn-save${data.currentSession?.saved || data.currentSession?.inStore ? " tb-qb-btn-saved" : ""}" title="Save this ticket to your Saved Tickets list">
          ${data.currentSession?.saved || data.currentSession?.inStore
            ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Saved`
            : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg> Save Ticket`}
        </button>
        ${_primarySendHtml()}
        ${usesTestStore() ? `<button data-action="save-test" data-tb-test-footer class="tb-qb-btn" title="Keep these steps and checks as a test you can Replay after every fix (Home → Tests)">${_ic("replay")} Save as test</button>` : ""}
        <button data-action="ai-prompt" class="tb-qb-btn tb-qb-btn-ai" title="Turn this bug into a structured AI prompt and open it in Claude / ChatGPT to get a fix">${_ic("sparkles")} Fix with AI</button>
        <button data-action="export-replay" class="tb-qb-btn" title="Bundle the whole session into one offline .html you can share (full interactive replay — best for handing to a developer or an MCP-connected coding agent, not for pasting into a chat)">${_ic("fileCode")} Export replay (.html)<span style="opacity:.55;font-weight:400;margin-left:5px">· ${_formatBytes(_estimateHtmlExportBytes(data.report))}</span></button>
        <button data-action="export-har" class="tb-qb-btn" title="Export captured network activity as a standard .har file (opens in DevTools, Charles, Postman)">${_ic("network")} Export HAR</button>
        ${_oversizeExportNotice(data.report)}
        <!-- PHASE2-CLOUD: share link button disabled for Phase 1 offline release
        <button data-action="share-link" class="tb-qb-btn" title="Upload and copy a shareable link (sign-in required)">↗ Share link</button>
        PHASE2-CLOUD -->
        <div class="tb-qb-more">
          <button data-action="more-toggle" class="tb-qb-btn tb-qb-more-btn" aria-haspopup="true" aria-expanded="false" title="More export options">More ▾</button>
          <div class="tb-qb-more-menu" data-open="false" role="menu">
            ${usesTestStore() ? `<button data-action="save-test" data-tb-test-more class="tb-qb-more-item" role="menuitem" title="Keep these steps and checks as a test you can Replay after every fix (Home → Tests)">${_ic("replay")} Save as test</button>` : ""}
            <button data-action="export-zip" class="tb-qb-more-item" role="menuitem" title="Same offline replay, wrapped in a .zip — GitHub issues accept .zip attachments by drag-and-drop but reject .html">${_ic("fileCode")} Download .zip (attach to GitHub)</button>
            <button data-action="export-spec" class="tb-qb-more-item" role="menuitem" title="A runnable Playwright test that replays this session, checks what you said each element should show (Check), and asserts the captured failure is gone — fails until the bug is fixed, passes after">${_ic("fileCode")} Download failing test (.spec.ts)</button>
            <button data-action="download-md" class="tb-qb-more-item" role="menuitem" title="Save a compact .md bug report — upload it to any AI agent or chat (no MCP needed)">${_ic("fileText")} Download report (.md)</button>
            <button data-action="export-ai-html" class="tb-qb-more-item" role="menuitem" title="Save a tiny text-only .html bug report — small enough to upload straight into a chat (Claude / ChatGPT), no MCP needed">${_ic("sparkles")} AI report (.html) — for chat</button>
            ${screenshots.length ? `<button data-action="download-screenshots" class="tb-qb-more-item" role="menuitem" title="Download the screenshot${screenshots.length === 1 ? "" : "s"} as image file${screenshots.length === 1 ? "" : "s"} to attach next to the report">${_ic("image")} Download screenshot${screenshots.length === 1 ? "" : "s"}</button>` : ""}
            ${_githubRepo ? `<button data-action="github" class="tb-qb-more-item" role="menuitem">${_ic("copy")} Copy GitHub markdown</button>` : ""}
            ${(_jiraSendable() ? ["github", "linear", "slack", "jira"] as const : ["github", "linear", "slack"] as const).filter((t) => t !== _primaryTarget()).map((t) => _sendButtonHtml(t, false)).join("")}
            <button data-action="jira" class="tb-qb-more-item" role="menuitem" title="Copies the report as Jira markup for you to paste. To file it in Jira directly, connect Jira in TraceBug settings.">${_ic("ticket")} Copy for Jira</button>
            <button data-action="integrations-configure" class="tb-qb-more-item" role="menuitem">${_ic("settings")} Configure integrations…</button>
            <!-- The one promotional thing in an export, and therefore the one
                 thing that has to be removable before the file is sent on. -->
            <button data-action="toggle-export-footer" class="tb-qb-more-item" role="menuitemcheckbox" aria-checked="${showExportFooter() ? "true" : "false"}" title="The one-line “Captured with TraceBug” bar at the foot of an exported .html. Turn it off for exports you attach to a public issue or send to a client.">${_ic("fileCode")} <span data-el="footer-label">${showExportFooter() ? "Export footer: on" : "Export footer: off"}</span></button>
            <!-- Written into someone else's tracker, and it stays there. One
                 toggle, remembered, default on. -->
            <button data-action="toggle-issue-signature" class="tb-qb-more-item" role="menuitemcheckbox" aria-checked="${issueSignatureEnabled() ? "true" : "false"}" title="A one-line “Reported with TraceBug” credit at the foot of GitHub, Linear and Slack bodies. Turn it off for trackers that shouldn’t carry it.">${_ic("copy")} <span data-el="signature-label">${issueSignatureEnabled() ? "Issue credit: on" : "Issue credit: off"}</span></button>
          </div>
        </div>
      </div>
      <div class="tb-qb-tip">
        <span>${redactionLine
          ? `<span class="tb-qb-privacy" title="Tokens, passwords, and secret-looking values are masked automatically at capture — they never enter the report. See docs → Privacy for the full pattern list.">🛡 ${escapeHtml(redactionLine)}</span>`
          : quickCaptureTipHtml()}</span>
        <span class="tb-qb-tip-right">
          <span class="tb-qb-fb">Enough info to reproduce?
            <a href="${_feedbackUrl("other", "Capture quality 👍 — the ticket had enough to reproduce the bug.")}" target="_blank" rel="noopener" title="Yes — send a quick thumbs up">👍</a>
            <a href="${_feedbackUrl("bug", "Capture quality 👎 — the ticket was missing: ")}" target="_blank" rel="noopener" title="No — tell us what was missing">👎</a>
          </span>
          <span>Draft auto-saved</span>
        </span>
      </div>
    </div>

    <!-- Help overlay (keyboard cheat sheet) -->
    <div class="tb-qb-help" id="tb-qb-help" style="display:none">
      <div class="tb-qb-help-card">
        <div class="tb-qb-help-title">Keyboard shortcuts</div>
        <div class="tb-qb-help-row"><kbd>Space</kbd><span>Play / pause replay</span></div>
        <div class="tb-qb-help-row"><kbd>←</kbd> <kbd>→</kbd><span>Step previous / next event</span></div>
        <div class="tb-qb-help-row"><kbd>↑</kbd> <kbd>↓</kbd><span>Jump previous / next error</span></div>
        <div class="tb-qb-help-row"><kbd>1</kbd>–<kbd>6</kbd><span>Switch tabs</span></div>
        <div class="tb-qb-help-row"><kbd>T</kbd><span>Cycle theme</span></div>
        <div class="tb-qb-help-row"><kbd>?</kbd> <kbd>Esc</kbd><span>Toggle / close help</span></div>
        <button class="tb-qb-help-close" data-action="help-close">Close</button>
      </div>
    </div>
  `);

  overlay.appendChild(modal);
  root.appendChild(overlay);

  _injectStyles();

  // Every scrollable region in the ticket, driven by our own wheel handler.
  // A canvas app (Figma, Miro, maps) preventDefaults wheel from a
  // capture-phase window listener, which beats anything we can register - the
  // scrollbars work, the wheel does not. Confirmed on figma.com. See
  // _ownWheelScroll. Innermost first, so a code block consumes the wheel
  // before the panel behind it does.
  for (const sel of [
    ".tb-qb-log-stack", ".tb-qb-feed-stack", ".tb-qb-net-snippet",
    ".tb-qb-comments", ".tb-qb-ai-code",
    ".tb-qb-tabpanels", ".tb-qb-left",
  ]) {
    modal.querySelectorAll<HTMLElement>(sel).forEach(_ownWheelScroll);
  }

  // Remember what had focus so we can restore it when the modal closes
  // (WCAG 2.4.3 focus order). Guard against our own root element.
  const _prevFocus = document.activeElement as HTMLElement | null;

  // Focus the title input for immediate editing
  setTimeout(() => {
    const titleInput = modal.querySelector("#tb-qb-title") as HTMLInputElement;
    if (titleInput) titleInput.focus();
  }, 50);

  // ── Mount replay scrubber ──────────────────────────────────────────
  // Drives the screenshot preview swap and (if present) the video seek.
  // The Console feed also subscribes to onSeek for live highlight + scroll,
  // and emits seek calls back when the user clicks a Console row.
  const scrubberHost = modal.querySelector<HTMLElement>("#tb-qb-scrubber");
  let _scrubberCtl: { seek: (ts: number) => void; destroy: () => void } | null = null;
  if (scrubberHost && data.timeline.length > 0) {
    const ssForScrub = data.screenshots.map(s => ({ timestamp: s.timestamp, dataUrl: s.dataUrl }));
    const videoEl = modal.querySelector<HTMLVideoElement>("video");
    if (videoEl && video) {
      videoEl.dataset.tbStartTs = String(video.startedAt);
    }
    // Chip markers above the track: annotations/markings + blurs. Screenshots
    // are added automatically by the scrubber from `screenshots`.
    const extraMarkers: { timestamp: number; kind: "screenshot" | "note" | "annotation" | "blur"; label: string }[] = [];
    try {
      for (const a of getElementAnnotations()) extraMarkers.push({ timestamp: a.timestamp, kind: "annotation", label: a.comment ? `Note: ${a.comment.slice(0, 40)}` : "Annotation added" });
      for (const d of getDrawRegions()) extraMarkers.push({ timestamp: d.timestamp, kind: d.shape === "redact" ? "blur" : "annotation", label: d.shape === "redact" ? "Redaction added" : "Marking added" });
      for (const b of getBlurEvents()) extraMarkers.push({ timestamp: b.timestamp, kind: "blur", label: "Blur added" });
    } catch {}
    _scrubberCtl = mountReplayScrubber(scrubberHost, {
      timeline: data.timeline,
      screenshots: ssForScrub,
      videoEl,
      extraMarkers,
      onSeek: (ts) => {
        // Swap primary screenshot to whichever is closest to the scrubber.
        const img = modal.querySelector<HTMLImageElement>("#tb-qb-primary-img");
        const meta = modal.querySelector<HTMLDivElement>("#tb-qb-primary-meta");
        if (img && data.screenshots.length > 0) {
          let best = data.screenshots[0];
          let bestDelta = Math.abs(best.timestamp - ts);
          for (const s of data.screenshots) {
            const d = Math.abs(s.timestamp - ts);
            if (d < bestDelta) { best = s; bestDelta = d; }
          }
          img.src = best.dataUrl;
          if (meta) meta.textContent = `${best.filename} · ${best.width}x${best.height}`;
        }
        // Highlight + scroll the matching Console feed row.
        _syncConsoleFeedToTimestamp(modal, ts);
      },
    });
  }

  // Console feed click → scrubber.seek (lets devs jump straight from a
  // suspicious log line to that moment in the video).
  const conPanelForClicks = modal.querySelector<HTMLElement>('[data-panel="console"]');
  conPanelForClicks?.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".tb-qb-feed-row");
    if (!row || !_scrubberCtl) return;
    const ts = Number(row.dataset.ts);
    if (!Number.isFinite(ts)) return;
    _scrubberCtl.seek(ts);
  });

  // ── Wire up actions ────────────────────────────────────────────────
  const getDraft = (): { title: string; description: string } => {
    const titleEl = modal.querySelector("#tb-qb-title") as HTMLInputElement;
    const descEl = modal.querySelector("#tb-qb-desc") as HTMLTextAreaElement;
    return { title: titleEl?.value || "", description: descEl?.value || "" };
  };
  // For issue/ticket exports: the description only when the user wrote or
  // edited it. The untouched prefill is a summary of the same report the
  // exporter appends below it, so including it printed everything twice.
  const getFilingDraft = (): { title: string; description: string } => {
    const d = getDraft();
    return { title: d.title, description: filingDescription(d.description, data.autoDesc) };
  };

  const saveDraft = () => {
    const { title, description } = getDraft();
    // Only a real edit is a draft. Saving the untouched auto-fill made the
    // NEXT capture (within the hour) open with this bug's title under a
    // "Restored draft" pill.
    if (title === (data.autoTitle ?? "") && description === (data.autoDesc ?? "")) {
      _clearDraft();
      return;
    }
    _saveDraft({ title, description, timestamp: Date.now() });
  };

  // Auto-save draft on input (debounced)
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  modal.querySelector("#tb-qb-title")!.addEventListener("input", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 500);
  });
  modal.querySelector("#tb-qb-desc")!.addEventListener("input", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 500);
  });

  // Description: formatted read view by default, raw Markdown on demand.
  const descTa = modal.querySelector<HTMLTextAreaElement>("#tb-qb-desc");
  const descView = modal.querySelector<HTMLElement>("#tb-qb-desc-view");
  const descModeBtn = modal.querySelector<HTMLButtonElement>('[data-action="desc-mode"]');
  const showDescView = () => {
    if (!descTa || !descView) return;
    setInnerHTML(descView, _descViewHtml(descTa.value));
    descView.hidden = false;
    descTa.hidden = true;
    descModeBtn?.setAttribute("aria-pressed", "false");
    const lbl = descModeBtn?.querySelector("span");
    if (lbl) lbl.textContent = "Edit Markdown";
  };
  const showDescEdit = () => {
    if (!descTa || !descView) return;
    descView.hidden = true;
    descTa.hidden = false;
    descModeBtn?.setAttribute("aria-pressed", "true");
    const lbl = descModeBtn?.querySelector("span");
    if (lbl) lbl.textContent = "Done";
    try { descTa.focus({ preventScroll: true }); } catch { descTa.focus(); }
  };
  descModeBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    if (descTa?.hidden) showDescEdit(); else showDescView();
  });
  // Editing starts and ends only with the button: clicking the text (to read,
  // select or copy it) never switches modes, and leaving the editor to click
  // elsewhere keeps it open until Done.

  // Discard a restored draft: reset both fields to this capture's auto values.
  modal.querySelector('[data-action="discard-draft"]')?.addEventListener("click", (e) => {
    const titleEl = modal.querySelector<HTMLInputElement>("#tb-qb-title");
    const descEl = modal.querySelector<HTMLTextAreaElement>("#tb-qb-desc");
    if (titleEl) titleEl.value = data.autoTitle ?? "";
    if (descEl) descEl.value = data.autoDesc ?? "";
    showDescView();
    _clearDraft();
    (e.currentTarget as HTMLElement).remove();
    showToast("Draft discarded — using this capture's auto-fill", root);
  });

  const close = () => {
    _isOpen = false;
    // Tear down the scrubber first — it owns a setTimeout playback chain that
    // would otherwise keep firing against the detached modal DOM.
    try { _scrubberCtl?.destroy(); } catch {}
    _scrubberCtl = null;
    // FLUSH (don't discard) any pending draft keystrokes — losing the last
    // 500ms of typing on Esc broke the "Draft auto-saved" promise. Skipped
    // when the draft was just intentionally cleared by an export/save, so
    // the flush can't resurrect it.
    clearTimeout(saveTimer);
    if (!_draftCleared) { try { saveDraft(); } catch {} }
    overlay.remove();
    document.removeEventListener("keydown", escHandler);
    const k = (overlay as ModalOverlayElement).__tbModalKey;
    if (k) document.removeEventListener("keydown", k);
    // Restore focus to the element that opened the modal (WCAG 2.4.3).
    try { if (_prevFocus && _prevFocus.isConnected) _prevFocus.focus(); } catch {}
  };

  // ── Closing never loses work by accident ──────────────────────────────
  // A click on the dimmed background used to close the ticket, and a stray
  // click there threw away a review in progress. Now only ✕ / Esc close it,
  // and an unsaved ticket asks first. Closing without saving still keeps it:
  // the latest capture reopens from the toolbar's Tickets list until the next
  // capture replaces it. Programmatic clicks on ✕ (isTrusted false: a new
  // session starting, opening a saved ticket) close at once.
  const isKept = (): boolean =>
    !!modal.querySelector('[data-action="save-ticket"].tb-qb-btn-saved') || _draftCleared;
  const closeConfirmEl = (): HTMLElement | null => modal.querySelector<HTMLElement>("#tb-qb-close-confirm");
  const hideCloseConfirm = () => {
    closeConfirmEl()?.remove();
    try { modal.querySelector<HTMLElement>('[data-action="close"]')?.focus(); } catch {}
  };
  const showCloseConfirm = () => {
    if (closeConfirmEl()) return;
    const box = document.createElement("div");
    box.id = "tb-qb-close-confirm";
    box.className = "tb-qb-confirm";
    setInnerHTML(box, `
      <div class="tb-qb-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="tb-qb-cc-title" aria-describedby="tb-qb-cc-body">
        <h3 id="tb-qb-cc-title">Close this ticket?</h3>
        <p id="tb-qb-cc-body">It isn't saved yet. Until your next capture you can reopen it from <b>Saved tickets</b> on the TraceBug toolbar.</p>
        <div class="tb-qb-confirm-actions">
          <button type="button" class="tb-qb-btn" data-cc="keep">Keep editing</button>
          <button type="button" class="tb-qb-btn" data-cc="close">Close</button>
          <button type="button" class="tb-qb-btn tb-qb-btn-primary" data-cc="save">Save and close</button>
        </div>
      </div>`);
    modal.appendChild(box);
    box.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-cc]")?.dataset.cc;
      if (e.target === box || act === "keep") { hideCloseConfirm(); return; }
      if (act === "close") { close(); return; }
      if (act === "save") {
        const btn = modal.querySelector<HTMLButtonElement>('[data-action="save-ticket"]');
        btn?.click();
        // Close only when the save really landed (storage full keeps it open).
        if (isKept()) close(); else hideCloseConfirm();
      }
    });
    try { box.querySelector<HTMLButtonElement>('[data-cc="keep"]')?.focus(); } catch {}
  };
  const requestClose = (trusted = true) => {
    // B4: the Create panel closes first — never left over the "Close this
    // ticket?" question. Removing its slot is enough: the extension's content
    // script sees its frame go and cancels the request (a Create already in
    // flight still finishes in the extension).
    document.querySelectorAll("[data-tb-create-panel]").forEach((el) => el.remove());
    if (!trusted || isKept()) { close(); return; }
    showCloseConfirm();
  };

  modal.querySelector('[data-action="close"]')!.addEventListener("click", (e) => requestClose(e.isTrusted));
  let _bgHintAt = 0;
  overlay.addEventListener("click", (e) => {
    if (e.target !== overlay) return;
    const now = Date.now();
    if (now - _bgHintAt < 4000) return;
    _bgHintAt = now;
    showToast("Your ticket stays open. Use ✕ (or Esc) to close it.", root);
  });

  // Theme toggle: cycle light → dark → auto and refresh the icon.
  // Home (extension): every saved ticket, in a new tab. Saved or not, this
  // ticket stays open here.
  modal.querySelector('[data-action="open-home"]')?.addEventListener("click", () => {
    try { window.dispatchEvent(new CustomEvent("tracebug-open-home")); } catch { /* no bridge */ }
  });
  modal.querySelector('[data-action="theme-toggle"]')?.addEventListener("click", () => {
    _cycleTheme();
    const btn = modal.querySelector<HTMLButtonElement>('[data-action="theme-toggle"]');
    if (btn) setInnerHTML(btn, _themeIcon());
  });

  // ── Priority selector — persist the tester's triage call + refresh Info ──
  modal.querySelector('[data-action="set-priority"]')?.addEventListener("change", (e) => {
    const val = (e.target as HTMLSelectElement).value as import("../types").BugPriority;
    const sid = data.currentSession?.sessionId;
    if (sid) setSessionPriority(sid, val);
    if (data.report) data.report.priority = val;
    const infoPanel = modal.querySelector('[data-panel="info"]');
    if (infoPanel) setInnerHTML(infoPanel, _buildInfoTab(data.report, data.currentSession ?? null));
  });

  // ── Help overlay + global keyboard shortcuts ─────────────────────────
  const helpEl = modal.querySelector<HTMLElement>("#tb-qb-help");
  const toggleHelp = (force?: boolean) => {
    if (!helpEl) return;
    const open = force !== undefined ? force : helpEl.style.display === "none";
    helpEl.style.display = open ? "flex" : "none";
  };
  modal.querySelector('[data-action="help-toggle"]')?.addEventListener("click", () => toggleHelp());
  modal.querySelector('[data-action="help-close"]')?.addEventListener("click", () => toggleHelp(false));
  helpEl?.addEventListener("click", (e) => {
    if (e.target === helpEl) toggleHelp(false);
  });

  const isTypingTarget = (t: EventTarget | null): boolean => {
    if (!t || !(t as HTMLElement).tagName) return false;
    const tag = (t as HTMLElement).tagName.toLowerCase();
    return tag === "input" || tag === "textarea" || (t as HTMLElement).isContentEditable;
  };
  const switchTab = (which: string) => {
    const btn = modal.querySelector<HTMLButtonElement>(`[data-tab="${which}"]`);
    if (btn) btn.click();
  };
  const TAB_ORDER = ["info", "actions", "console", "network", "ai", "annotations"];
  const modalKeyHandler = (e: KeyboardEvent) => {
    // Help open: only Esc / ? close it.
    if (helpEl && helpEl.style.display !== "none") {
      if (e.key === "Escape" || e.key === "?") { e.preventDefault(); toggleHelp(false); }
      return;
    }
    // Focus trap runs BEFORE the typing-target guard — Tab must be caught even
    // when focus is in a field (that's exactly the escape case to prevent).
    if (trapModalTab(e, modal)) return;
    if (isTypingTarget(e.target)) return;
    if (e.key === "?" || (e.shiftKey && e.key === "/")) { e.preventDefault(); toggleHelp(true); return; }
    if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      _cycleTheme();
      const btn = modal.querySelector<HTMLButtonElement>('[data-action="theme-toggle"]');
      if (btn) setInnerHTML(btn, _themeIcon());
      return;
    }
    const n = parseInt(e.key, 10);
    if (!isNaN(n) && n >= 1 && n <= TAB_ORDER.length) {
      e.preventDefault();
      switchTab(TAB_ORDER[n - 1]);
      return;
    }
    // Space / ←→ / ↑↓ are claimed by the scrubber when it has focus.
    // If the scrubber doesn't have focus we forward by simulating a focus.
    if (e.key === " " || e.code === "Space" || e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      const scrubberRoot = modal.querySelector<HTMLElement>(".tb-rs-root");
      if (scrubberRoot && document.activeElement !== scrubberRoot) {
        scrubberRoot.focus();
        // Re-dispatch the same key to the scrubber.
        const cloned = new KeyboardEvent("keydown", { key: e.key, code: e.code, bubbles: true });
        scrubberRoot.dispatchEvent(cloned);
        e.preventDefault();
      }
    }
  };
  document.addEventListener("keydown", modalKeyHandler);
  // Detach when modal closes — added to the existing close path below.
  (overlay as ModalOverlayElement).__tbModalKey = modalKeyHandler;

  const escHandler = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    // Esc peels ONE layer, not the whole stack. Child overlays mount inside
    // this modal's stacking context; without these guards, Esc on (say) the
    // post-export handoff card also destroyed the ticket modal beneath it.
    // modalKeyHandler runs FIRST on the same keydown and preventDefault()s
    // when it consumed the key (e.g. closing the help overlay) — without this
    // guard we'd re-read the already-closed overlay's state and peel a second
    // layer.
    if (e.defaultPrevented) return;
    if (helpEl && helpEl.style.display !== "none") return; // modalKeyHandler closes it
    // Esc on the "Close this ticket?" question means "keep editing".
    if (closeConfirmEl()) { hideCloseConfirm(); return; }
    const child = document.getElementById("tb-ai-popover")
      || document.getElementById("tb-mcp-handoff")
      || document.getElementById("tb-ai-config")
      || document.getElementById("tb-int-config")
      || document.getElementById("tb-share-consent")
      || document.getElementById("tb-qb-save-test");
    if (child) { child.remove(); return; }
    // The extension's Create panel is a layer too (Esc inside it is its own).
    const createPanel = document.querySelector("[data-tb-create-panel]");
    if (createPanel) { createPanel.remove(); return; }
    const moreMenu = modal.querySelector<HTMLElement>(".tb-qb-more-menu");
    if (moreMenu?.dataset.open === "true") {
      moreMenu.dataset.open = "false";
      modal.querySelector('[data-action="more-toggle"]')?.setAttribute("aria-expanded", "false");
      return;
    }
    requestClose(e.isTrusted);
  };
  document.addEventListener("keydown", escHandler);
  // Stash so a refresh (which removes the DOM without calling close()) can also
  // detach it — otherwise every screenshot refresh leaked two document keydown
  // listeners pointing at the discarded overlay.
  (overlay as ModalOverlayElement).__tbEscKey = escHandler;

  _wireSendSplit(modal);

  // Open in GitHub — real send when configured (BYO-token, page/SDK
  // localStorage or the extension's own settings), else the page/SDK-mode
  // prefilled-URL flow (no token needed, requires `_githubRepo` from config).
  const openGhHandler = async () => {
      const { title, description } = getFilingDraft();
      const report = _reportFromDraft(title, description);
      if (!report) { showToast("Nothing captured yet — take a screenshot or record first", root); return; }
      // Real API (BYO-token) when configured; otherwise the prefilled-URL flow.
      if (hasIntegration("github") && await _fileViaTracker("github", report, root, screenshots, close)) return;
      if (!_githubRepo) {
        // Extension mode: no prefilled-URL repo to fall back to, and the real
        // send above either isn't configured or didn't complete.
        showToast("Failed to send to GitHub — use Copy instead", root);
        return;
      }
      const repo = _githubRepo;
      const ok = openGitHubIssue(repo, report);
      if (ok) {
        const tail = screenshots.length ? ` \u00b7 ${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"} downloading` : "";
        showToast(`\u2713 GitHub issue page opened${tail}`, root);
        if (screenshots.length) _downloadAllScreenshots(screenshots);
        _downloadVideoIfPresent();
        _clearDraft();
        setTimeout(close, 300);
      } else {
        showToast("Failed to open GitHub \u2014 use Copy instead", root);
      }
  };

  // Copy actions. Only present when the primary button isn't already bound to
  // this data-action (unconfigured state), or via the more-menu's own
  // `_githubRepo`-gated "Copy GitHub markdown" item (page/SDK mode only).
  const copyGhBtnHandler = async () => {
    const { title, description } = getFilingDraft();
    if (hasIntegration("github")) {
      const report = _reportFromDraft(title, description);
      if (report && await _fileViaTracker("github", report, root, screenshots, close)) return;
    }
    const markdown = _buildGitHubMarkdown(title, description, primary);
    const ok = await _copyToClipboard(markdown);
    const tail = ok && screenshots.length ? ` \u00b7 downloading ${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}` : "";
    showToast(ok ? `\u2713 Copied as GitHub Issue${tail}` : "Copy failed", root);
    if (ok && screenshots.length) _downloadAllScreenshots(screenshots);
    if (ok) _downloadVideoIfPresent();
    // Deliberately NOT closing, and NOT clearing the draft. Copying is not
    // filing: the user may paste it, decide it needs an edit, and copy again -
    // or copy AND export. Closing here destroyed an unsaved ticket.
  };
  const copyGhBtn = modal.querySelector('[data-action="github"]');
  if (copyGhBtn) copyGhBtn.addEventListener("click", copyGhBtnHandler);

  // Jira formatting is local export output — never plan-gated (pricing
  // boundary: local free forever, cloud collaboration paid).
  modal.querySelector('[data-action="jira"]')!.addEventListener("click", async () => {
    const { title, description } = getFilingDraft();
    const sessions = getAllSessions().sort((a, b) => b.updatedAt - a.updatedAt);
    const session = sessions[0];
    let text = `Summary: ${title}\n\nDescription:\n${description}`;
    if (session) {
      const report = buildReport(session);
      report.title = title;
      const ticket = generateJiraTicket(report);
      text = `Summary: ${ticket.summary}\nPriority: ${ticket.priority}\nLabels: ${ticket.labels.join(", ")}\n\n${ticket.description}${description.trim() ? `\n\n---\n${description}` : ""}`;
    }
    const ok = await _copyToClipboard(text);
    const jiraTail = ok && screenshots.length ? ` \u00b7 downloading ${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}` : "";
    showToast(ok ? `\u2713 Copied as Jira Ticket${jiraTail}` : "Copy failed", root);
    if (ok && screenshots.length) _downloadAllScreenshots(screenshots);
    if (ok) _downloadVideoIfPresent();
    // Deliberately NOT closing, and NOT clearing the draft. Copying is not
    // filing: the user may paste it, decide it needs an edit, and copy again -
    // or copy AND export. Closing here destroyed an unsaved ticket.
  });

  // Save Ticket \u2014 marks this session as explicitly saved so it appears in the
  // Saved Tickets list. Without saving, the list stays empty.
  const saveTicketBtn = modal.querySelector<HTMLButtonElement>('[data-action="save-ticket"]');
  if (saveTicketBtn) {
    saveTicketBtn.addEventListener("click", async () => {
      const sid = data.currentSession?.sessionId;
      if (!sid) return;
      // Extension (owner, 2026-12-01): the recording is saved with the ticket.
      // A big one gets an offer to trim first; never a limit.
      const saveVideo = !data.suppressVideo && usesTicketStore() ? getSessionVideo(data.currentSession) : null;
      if (saveVideo && saveVideo.sizeBytes > LARGE_VIDEO_BYTES && saveTicketBtn.dataset.tbBigOk !== String(saveVideo.sizeBytes)) {
        const choice = await _askTrimBeforeSave(modal, saveVideo.sizeBytes);
        if (choice === "trim") {
          const trim = modal.querySelector<HTMLElement>("#tb-qb-trim");
          trim?.scrollIntoView({ block: "center" });
          trim?.querySelector<HTMLElement>("button, [tabindex='0'], input")?.focus();
          return;
        }
        if (choice !== "save") return;
        saveTicketBtn.dataset.tbBigOk = String(saveVideo.sizeBytes);
      }
      // A frame of the video for Home's card (the first screenshot wins there).
      if (data.currentSession) {
        const poster = saveVideo ? _videoPoster(modal) : "";
        if (poster) data.currentSession.videoPoster = poster;
        else delete data.currentSession.videoPoster;
      }
      // Persist this ticket's screenshots onto the session record NOW.
      // Without this they were only stashed when the NEXT session started,
      // so a saved ticket lost its thumbnails if the SDK was torn down first
      // (extension ✕ → destroy). Live sessions only — a historical ticket
      // opened from the saved list must not inherit the current global shots.
      if (!data.suppressVideo && data.currentSession) {
        const liveShots = getScreenshots();
        if (liveShots.length > 0) {
          data.currentSession.screenshots = liveShots.slice(0, 5);
          // A fresh save that includes screenshots supersedes any earlier
          // degraded (screenshot-less) save of this session.
          delete data.currentSession.screenshotsDropped;
        }
      }
      // Persist the typed title/description ON the session: the saved ticket
      // keeps them across reopens (drafts expire in 1h), the Saved Tickets
      // card can show a real title, and the draft can then be safely cleared
      // so it never bleeds into the NEXT bug's modal.
      if (data.currentSession) {
        const typed = getDraft();
        if (typed.title.trim()) data.currentSession.title = typed.title.trim();
        if (typed.description.trim()) data.currentSession.description = typed.description.trim();
      }
      let savedOk = false;
      let withoutShots = false;
      let savedInStore = false;
      let failMessage = "\u26a0 Could not save \u2014 browser storage is full. Delete old saved tickets and try again.";
      if (usesTicketStore() && data.currentSession) {
        // ADR 011: the saved copy goes to the extension's store. "Saved" is
        // shown only after the worker has read it back.
        saveTicketBtn.disabled = true;
        const out = await _saveTicketViaStore(data.currentSession, !data.suppressVideo);
        saveTicketBtn.disabled = false;
        savedOk = out.ok;
        savedInStore = !!out.inStore;
        withoutShots = out.withoutShots;
        if (out.message) failMessage = out.message;
      } else {
        savedOk = markSessionSaved(sid);
        // Storage full \u2014 retry without screenshots (by far the heaviest part of
        // a ticket). LIVE sessions only: a historical ticket's screenshots are
        // already safely persisted and must never be sacrificed to force a
        // re-save through. The drop is committed only if the retry actually
        // succeeds; on a double failure the screenshots are restored so a later
        // successful flush can't persist the loss.
        if (!savedOk && !data.suppressVideo && data.currentSession?.screenshots?.length) {
          const originalShots = data.currentSession.screenshots;
          delete data.currentSession.screenshots;
          data.currentSession.screenshotsDropped = true;
          savedOk = markSessionSaved(sid);
          if (savedOk) {
            recordStorageStat("screenshots_dropped");
            withoutShots = true;
          } else {
            data.currentSession.screenshots = originalShots;
            delete data.currentSession.screenshotsDropped;
          }
        }
      }
      if (!savedOk) {
        showToast(failMessage, root);
        return;
      }
      // The ticket is persisted \u2014 the draft's job is done. Clearing it here is
      // what stops a saved bug's text from silently pre-filling the next one.
      _clearDraft();
      signalSuccess("ticket");
      setInnerHTML(saveTicketBtn, `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Saved`);
      saveTicketBtn.classList.add("tb-qb-btn-saved");
      saveTicketBtn.disabled = true;
      // The recording goes in after the ticket (which is already saved), piece
      // by piece; a failure leaves the ticket saved without it, and says so.
      let videoNote = "";
      if (savedInStore && saveVideo && data.currentSession) {
        const label = saveTicketBtn.innerHTML;
        saveTicketBtn.textContent = "Saving video…";
        const vres = await saveTicketVideo(data.currentSession.sessionId, saveVideo, (f) => {
          saveTicketBtn.textContent = `Saving video ${Math.round(f * 100)}%`;
        });
        setInnerHTML(saveTicketBtn, label);
        videoNote = vres.ok ? " with its video" : " (its video couldn't be saved: " + (vres.error || "unknown error") + ")";
      }
      // Extension (owner, 2026-12-01): a ticket that reached TraceBug's store
      // opens in Home, in a new tab, so the user sees where it lives. A
      // fallback save on this page stays here (Home can't list it yet).
      // Home opens only right after a real click (EXT-7): a long video upload
      // can outlast that, so the toast says what happened and offers the
      // button instead of claiming Home opened (A-17).
      const homeHash = data.currentSession ? "#capture/" + encodeURIComponent(data.currentSession.sessionId) : "";
      const homeOpened = savedInStore && data.currentSession ? await _openHome(homeHash) : false;
      const savedText = withoutShots ? "\u2713 Ticket saved without screenshots (storage full)" : "\u2713 Ticket saved" + videoNote;
      if (savedInStore && !homeOpened) {
        showActionToast(savedText, "Open in Home", () => { void _openHome(homeHash); }, root, { autoDismissMs: 10000 });
      } else {
        showToast(savedText + (savedInStore
          ? " \u2014 opened in Home"
          : " \u2014 find it under Saved tickets on the toolbar"), root);
      }
      // One-time OPTIONAL email ask at the 5th saved ticket \u2014 an ask, never a
      // wall (see milestone-ask.ts guardrails). Delayed so the toast lands
      // first; the card sits bottom-right, away from the toast. Both the card
      // and this modal use the max z-index (see milestone-ask.ts), so showing
      // it while the modal is still open visually overlaps the modal's
      // bottom-right corner (T-10) \u2014 wait for the modal to close first,
      // capped so the ask still fires if the user leaves the modal open.
      let milestoneTries = 0;
      const tryMilestoneAsk = () => {
        if (_isOpen && milestoneTries++ < 8) { setTimeout(tryMilestoneAsk, 1600); return; }
        try { maybeShowMilestoneAsk(root); } catch {}
      };
      setTimeout(tryMilestoneAsk, 1600);
    });
  }

  // Plain Text + Download Screenshots buttons were cut from v1 \u2014 devs paste
  // GitHub markdown anywhere; explicit screenshot downloads happen as part
  // of the GitHub/Jira export flow.

  // "More \u25be" export menu \u2014 toggle open/closed; close on outside click or after
  // an option is picked (each option keeps its own data-action handler).
  const moreBtn = modal.querySelector<HTMLButtonElement>('[data-action="more-toggle"]');
  const moreMenu = modal.querySelector<HTMLElement>(".tb-qb-more-menu");
  if (moreBtn && moreMenu) {
    const setMoreOpen = (open: boolean) => {
      moreMenu.dataset.open = open ? "true" : "false";
      moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
    };
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setMoreOpen(moreMenu.dataset.open !== "true");
    });
    moreMenu.addEventListener("click", () => setMoreOpen(false));
    modal.addEventListener("click", (e) => {
      if (moreMenu.dataset.open === "true" && !moreMenu.contains(e.target as Node) && e.target !== moreBtn) setMoreOpen(false);
    });
  }

  // "Export without video", from the oversize notice. Same export path with
  // includeVideo forced off: the report, console, network, actions and
  // screenshots all survive — only the embedded recording goes.
  modal.querySelector('[data-action="export-no-video"]')?.addEventListener("click", async () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    showToast("Bundling without the recording…", root);
    try {
      const report = buildReport(data.currentSession);
      if (data.suppressVideo) report.video = undefined;
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const userDesc = draft.description.trim();
      const result = await exportSessionAsHtml(data.currentSession, report, {
        descriptionOverride: userDesc
          ? (report.steps ? `${userDesc}

${report.steps}` : userDesc)
          : undefined,
        githubRepo: _githubRepo || undefined,
        showFooter: showExportFooter(),
        includeVideo: false,
      });
      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      showToast(`✓ Exported without video · ${sizeMb} MB`, root);
      _maybeAskForReview(root, data.currentSession?.sessionId ?? null);
    } catch (err) {
      console.warn("[TraceBug] Video-free export failed:", err);
      showToast("Couldn't build the export — try again", root);
    }
  });

  // The issue-signature toggle. Same place and shape as the footer toggle, so
  // both "what leaves TraceBug carries a credit" settings sit together.
  modal.querySelector('[data-action="toggle-issue-signature"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !issueSignatureEnabled();
    setIssueSignature(next);
    const btn = e.currentTarget as HTMLElement;
    btn.setAttribute("aria-checked", next ? "true" : "false");
    const label = btn.querySelector('[data-el="signature-label"]');
    if (label) label.textContent = next ? "Issue credit: on" : "Issue credit: off";
    showToast(next ? "Issue credit on" : "Issue credit off - issues carry no TraceBug line", root);
  });

  // Export Replay (.html) \u2014 bundles the entire session into a single
  // self-contained HTML file. Recipient opens offline \u2192 full interactive replay.
  // The export-footer toggle. Persisted immediately and reflected in place, so
  // the state is visible before the next export rather than discovered in it.
  modal.querySelector('[data-action="toggle-export-footer"]')?.addEventListener("click", (e) => {
    e.stopPropagation(); // a setting, not an export - keep the More menu open
    const next = !showExportFooter();
    setShowExportFooter(next);
    const btn = e.currentTarget as HTMLElement;
    btn.setAttribute("aria-checked", next ? "true" : "false");
    const label = btn.querySelector('[data-el="footer-label"]');
    if (label) label.textContent = next ? "Export footer: on" : "Export footer: off";
    showToast(next ? "Export footer on" : "Export footer off - exports carry no TraceBug line", root);
  });

  modal.querySelector('[data-action="export-replay"]')?.addEventListener("click", async () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    // Busy state + double-click guard: bundling is main-thread heavy and a
    // second click used to produce a second download.
    const exportBtn = modal.querySelector<HTMLButtonElement>('[data-action="export-replay"]');
    if (exportBtn?.disabled) return;
    const prevLabel = exportBtn?.innerHTML ?? "";
    if (exportBtn) { exportBtn.disabled = true; setInnerHTML(exportBtn, `${_ic("fileCode")} Bundling\u2026`); }
    showToast("Bundling replay\u2026", root);
    try {
      // Pull the latest recording from the offscreen one more time right
      // before export. _lastRecording may have been null when the modal
      // first opened (recovery raced the modal mount). Without this, the
      // export silently drops the video.
      try { await restoreLastRecordingFromOffscreen(); } catch {}
      const report = buildReport(data.currentSession);
      // Historical ticket: the restored recording belongs to a newer session.
      if (data.suppressVideo) report.video = undefined;
      // Carry what the user actually typed into the export — buildReport only
      // knows the auto-generated title/steps, not the edited ticket fields.
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const userDesc = draft.description.trim();
      const result = await exportSessionAsHtml(data.currentSession, report, {
        descriptionOverride: userDesc
          ? (report.steps ? `${userDesc}\n\n${report.steps}` : userDesc)
          : undefined,
        githubRepo: _githubRepo || undefined,
        showFooter: showExportFooter(),
      });
      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      // Offer the agent hand-off as a one-line link under the export
      // confirmation (T-05, docs/audit/product-review.md) \u2014 not the full card
      // unasked. The card is exactly what showMcpHandoffCard always rendered;
      // it only opens now if the user clicks through, instead of the export
      // forcing a dismissal every time.
      // The edits are in the exported file now; a draft would only resurface
      // them on the next, unrelated capture.
      _clearDraft();
      showActionToast(
        `\u2713 Replay exported \u00b7 ${sizeMb} MB`,
        "Open in your AI agent \u2192",
        () => showMcpHandoffCard(result.filename, result.sizeBytes),
        root,
        // Stays until dismissed: an 8 s toast was the only way to the setup
        // and prompt card, and missing it left no path back.
        { autoDismissMs: null },
      );
      // Counted only here, after a file actually exists. A review prompt
      // "earned" by a failed export is worse than no prompt.
      _maybeAskForReview(root, data.currentSession?.sessionId ?? null);
    } catch (err) {
      console.warn("[TraceBug] HTML replay export failed:", err);
      showToast("Couldn't export the replay — try again", root);
    } finally {
      if (exportBtn && exportBtn.isConnected) { exportBtn.disabled = false; setInnerHTML(exportBtn, prevLabel); }
    }
  });

  // Save as test (ADR 013): the capture's actions and checks, reviewed first.
  const openSaveTest = () => {
    if (!data.currentSession) {
      showToast("Nothing to save yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      const failure = pickPrimaryFailure(report);
      const test = testFromSession(data.currentSession, Date.now(), failure);
      if (!test) {
        showToast("No clicks or typing in this capture to replay", root);
        return;
      }
      const title = getDraft().title.trim();
      if (title) test.name = title.slice(0, 120);
      const sessionId = data.currentSession.sessionId;
      const lastPage = [...data.currentSession.events].reverse().find((e) => e.page)?.page || "";
      const onCapturedPage = !lastPage || lastPage === window.location.pathname;
      openSaveTestDialog(modal, root, test, {
        canAddCheck: onCapturedPage,
        // Proposed checks read the live page, so only on the page captured (PLAN-suggested-checks.md).
        suggest: onCapturedPage ? () => suggestChecks(document, test.steps, { startUrl: test.startUrl }) : undefined,
        // Same picker as the Actions tab's + Add a check: the ticket hides
        // while the tester picks; the check is kept on the capture too.
        onSaved: showOpenTest,
        addCheck: (done) => {
          const prevModal = modal.style.display;
          const prevOverlay = overlay.style.display;
          modal.style.display = "none";
          overlay.style.display = "none";
          let ev: TraceBugEvent | null = null;
          const started = activateCheckPicker({
            sink: (check) => { ev = addSessionCheck(sessionId, check); return !!ev; },
            onDone: () => {
              modal.style.display = prevModal;
              overlay.style.display = prevOverlay;
              redrawActions();
              done(ev);
            },
          });
          if (!started) { modal.style.display = prevModal; overlay.style.display = prevOverlay; }
          return started;
        },
      });
    } catch (err) {
      console.warn("[TraceBug] Save as test failed:", err);
      showToast("Couldn't build a test from this capture", root);
    }
  };
  // Once this capture is saved as a test, the footer button opens it in Home
  // instead of saving it again; More keeps "Save as a new test".
  const showOpenTest = (id: string) => {
    const foot = modal.querySelector<HTMLButtonElement>("[data-tb-test-footer]");
    if (foot) {
      foot.dataset.testId = id;
      foot.title = "Open the test saved from this capture in TraceBug Home";
      setInnerHTML(foot, `${_ic("replay")} Open test in Home`);
    }
    const more = modal.querySelector<HTMLButtonElement>("[data-tb-test-more]");
    if (more) setInnerHTML(more, `${_ic("replay")} Save as a new test`);
  };
  modal.querySelectorAll<HTMLButtonElement>('[data-action="save-test"]').forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.testId;
    if (!id) { openSaveTest(); return; }
    try { window.dispatchEvent(new CustomEvent("tracebug-open-home", { detail: "#test/" + encodeURIComponent(id) })); } catch { /* no bridge */ }
  }));
  const savedFrom = data.currentSession?.sessionId;
  if (savedFrom && usesTestStore()) {
    void findTestFromSession(savedFrom).then((id) => { if (id && modal.isConnected) showOpenTest(id); });
  }

  // Download failing test — a Playwright spec that replays the session and
  // asserts the tester's checks and that the captured failure is gone. Red
  // until fixed, green after.
  modal.querySelector('[data-action="export-spec"]')?.addEventListener("click", () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const spec = generatePlaywrightTest(report);
      if (!spec) {
        showToast("No replayable user actions in this session", root);
        return;
      }
      const blob = new Blob([runExportPlugins("playwright", spec)], { type: "text/plain;charset=utf-8" });
      const filename = playwrightTestFilename(report);
      triggerDownload(URL.createObjectURL(blob), filename);
      showToast(`✓ ${filename} — run with: npx playwright test ${filename}`, root);
    } catch (err) {
      console.warn("[TraceBug] Failing-test export failed:", err);
      showToast("Test export failed", root);
    }
  });

  // Expected-result checks in the Actions tab (Record & Replay): add one after
  // the capture stopped (the modal steps aside while the tester picks), or take
  // one out. Both rewrite the stored session, then redraw the tab.
  const actionsPanel = modal.querySelector<HTMLElement>('[data-panel="actions"]');
  const redrawActions = () => {
    if (!actionsPanel || !data.currentSession) return;
    const fresh = getCachedSessions().find((s) => s.sessionId === data.currentSession!.sessionId);
    if (fresh) data.currentSession = fresh;
    try { data.report = buildReport(data.currentSession); } catch {}
    setInnerHTML(actionsPanel, _buildChecksBar(data.currentSession) + _buildActionsTab(data.report));
  };
  actionsPanel?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-action]");
    if (!btn || !data.currentSession) return;
    if (btn.dataset.action === "remove-check" && btn.dataset.eventId) {
      if (removeSessionCheck(data.currentSession.sessionId, btn.dataset.eventId)) {
        redrawActions();
        showToast("Check removed", root);
      }
    } else if (btn.dataset.action === "add-check" && !btn.disabled) {
      const sessionId = data.currentSession.sessionId;
      const prevModal = modal.style.display;
      const prevOverlay = overlay.style.display;
      modal.style.display = "none";
      overlay.style.display = "none";
      const started = activateCheckPicker({
        sink: (check) => !!addSessionCheck(sessionId, check),
        onDone: (added) => {
          modal.style.display = prevModal;
          overlay.style.display = prevOverlay;
          if (added) { redrawActions(); showToast("✓ Check added — the Playwright test now asserts it", root); }
        },
      });
      if (!started) { modal.style.display = prevModal; overlay.style.display = prevOverlay; }
    }
  });

  // Download .zip — same replay bundle, wrapped so GitHub issues accept it
  // as a drag-and-drop attachment (GitHub rejects bare .html files).
  modal.querySelector('[data-action="export-zip"]')?.addEventListener("click", async () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    const zipBtn = modal.querySelector<HTMLButtonElement>('[data-action="export-zip"]');
    if (zipBtn?.disabled) return;
    const zipPrevLabel = zipBtn?.innerHTML ?? "";
    if (zipBtn) { zipBtn.disabled = true; zipBtn.textContent = "Bundling…"; }
    showToast("Bundling .zip…", root);
    try {
      try { await restoreLastRecordingFromOffscreen(); } catch {}
      const report = buildReport(data.currentSession);
      if (data.suppressVideo) report.video = undefined;
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const userDesc = draft.description.trim();
      const result = await exportSessionAsZip(data.currentSession, report, {
        descriptionOverride: userDesc
          ? (report.steps ? `${userDesc}\n\n${report.steps}` : userDesc)
          : undefined,
        githubRepo: _githubRepo || undefined,
        showFooter: showExportFooter(),
      });
      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      _clearDraft(); // the edits are in the file; see Export replay
      showToast(`✓ .zip exported · ${sizeMb} MB — drag it onto a GitHub issue to attach`, root);
      _maybeAskForReview(root, data.currentSession?.sessionId ?? null);
    } catch (err) {
      console.warn("[TraceBug] ZIP export failed:", err);
      showToast("Couldn't build the .zip — try again", root);
    } finally {
      if (zipBtn && zipBtn.isConnected) { zipBtn.disabled = false; setInnerHTML(zipBtn, zipPrevLabel); }
    }
  });

  // Export HAR — standard HTTP Archive of the captured network activity.
  modal.querySelector('[data-action="export-har"]')?.addEventListener("click", () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      const requests = report.networkRequests?.length || report.networkErrors?.length || 0;
      if (requests === 0) {
        showToast("No network activity captured to export", root);
        return;
      }
      const result = exportSessionAsHar(report);
      showToast(`✓ HAR exported · ${result.entryCount} request${result.entryCount === 1 ? "" : "s"}`, root);
    } catch (err) {
      console.warn("[TraceBug] HAR export failed:", err);
      showToast("HAR export failed", root);
    }
  });

  // Download report (.md) — the compact, upload-friendly artifact for non-MCP
  // users. A few KB of text (no base64) any agent or chat reads directly;
  // screenshots go as separate image files (see download-screenshots).
  modal.querySelector('[data-action="download-md"]')?.addEventListener("click", () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      // Carry the edited ticket fields into the report, same as the .html path.
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const result = exportReportAsMarkdown(report);
      const n = report.screenshots?.length ?? 0;
      const sizeKb = (result.sizeBytes / 1024).toFixed(1);
      const tail = n ? ` · grab the screenshot${n === 1 ? "" : "s"} too ↓` : "";
      showToast(`✓ Report saved · ${sizeKb} KB${tail}`, root);
    } catch (err) {
      console.warn("[TraceBug] Markdown report export failed:", err);
      showToast("Report export failed", root);
    }
  });

  // Export for AI (.html) — a tiny, text-only .html (no rrweb runtime, no DOM
  // blob, no base64 media) so it uploads into a chat without "Prompt is too
  // long". Same capped/deduped content as the .md, just rendered as HTML.
  modal.querySelector('[data-action="export-ai-html"]')?.addEventListener("click", () => {
    if (!data.currentSession) {
      showToast("Nothing to export yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const result = exportReportAsAiHtml(report);
      const sizeKb = (result.sizeBytes / 1024).toFixed(1);
      showToast(`✓ AI report saved · ${sizeKb} KB · safe to paste into a chat`, root);
    } catch (err) {
      console.warn("[TraceBug] AI HTML export failed:", err);
      showToast("AI report export failed", root);
    }
  });

  // Download screenshots — raw PNG(s) the user attaches next to the .md report
  // so the agent gets real visuals through the cheap vision path (not base64).
  // Two triggers: the More-menu item and the button in the screenshot strip
  // (next to "Add page shot") — wire both.
  modal.querySelectorAll('[data-action="download-screenshots"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!screenshots.length) {
        showToast("No screenshots captured", root);
        return;
      }
      _downloadAllScreenshots(screenshots);
      showToast(`✓ Downloading ${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}`, root);
    });
  });

  /* PHASE2-CLOUD: share link handler disabled for Phase 1 offline release
  const shareBtn = modal.querySelector<HTMLButtonElement>('[data-action="share-link"]');
  shareBtn?.addEventListener("click", async () => {
    if (!data.currentSession) {
      showToast("Nothing to share yet — capture something first", root);
      return;
    }
    if (shareBtn?.dataset.busy === "1") return;
    const consentOk = await _confirmShareConsent(root);
    if (!consentOk) return;
    const originalHtml = shareBtn ? shareBtn.innerHTML : "";
    const setBtnState = (label: string) => {
      if (!shareBtn) return;
      shareBtn.dataset.busy = "1";
      shareBtn.disabled = true;
      shareBtn.style.opacity = "0.85";
      setInnerHTML(shareBtn, '<span class="tb-qb-spin" style="display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:tb-qb-spin 0.7s linear infinite;margin-right:6px;vertical-align:-2px"></span>' +
        label);
    };
    const resetBtn = () => {
      if (!shareBtn) return;
      shareBtn.dataset.busy = "";
      shareBtn.disabled = false;
      shareBtn.style.opacity = "";
      setInnerHTML(shareBtn, originalHtml);
    };
    if (!document.getElementById("tb-qb-spin-style")) {
      const s = createStyleTag("tb-qb-spin-style");
      s.textContent = "@keyframes tb-qb-spin{to{transform:rotate(360deg)}}";
      document.head.appendChild(s);
    }
    try {
      try { await restoreLastRecordingFromOffscreen(); } catch {}
      const bridge = getBridge(_cloudEndpoint);
      const auth = await bridge.checkAuth();
      if (!auth.authed) {
        setBtnState("Signing in\u2026");
        showToast("Opening sign-in window\u2026", root);
        await bridge.signIn();
      }
      setBtnState("Bundling\u2026");
      showToast("Bundling report\u2026", root);
      const report = buildReport(data.currentSession);
      if (report.screenshots && report.screenshots.length > MAX_SCREENSHOTS_PER_SHARE) {
        resetBtn();
        const chosenIds = await showScreenshotTrimModal(report.screenshots, MAX_SCREENSHOTS_PER_SHARE, root);
        if (!chosenIds) {
          showToast("Share cancelled", root);
          return;
        }
        const chosenSet = new Set(chosenIds);
        report.screenshots = report.screenshots.filter((s) => chosenSet.has(s.id));
        setBtnState("Uploading\u2026");
      }
      setBtnState("Uploading\u2026");
      showToast("Uploading to cloud\u2026", root);
      const result = await shareSessionAsLink(data.currentSession, report, { cloudEndpoint: _cloudEndpoint });
      let copied = false;
      try { await navigator.clipboard.writeText(result.shareUrl); copied = true; } catch {}
      const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(1);
      showToast(`\u2713 ${copied ? "Link copied" : "Link ready"} \u00b7 ${sizeMb} MB \u00b7 Opening\u2026`, root);
      resetBtn();
      try { window.open(result.shareUrl, "_blank", "noopener,noreferrer"); } catch {}
      return;
    } catch (err: any) {
      resetBtn();
      const code = err?.code || err?.message || "share_failed";
      console.warn("[TraceBug] Share failed:", err);
      if (code === "too_many_screenshots") {
        showToast(`Too many screenshots (max ${err.limit}). Remove some and try again.`, root);
      } else if (code === "video_too_long") {
        showToast(`Video too long (max ${err.limitS}s). Re-record shorter.`, root);
      } else if (code === "size_too_large") {
        showToast(`Report too large (${(err.sizeBytes / 1024 / 1024).toFixed(1)} MB). Limit is 50 MB.`, root);
      } else if (String(err?.body?.error || "").includes("quota_reached")) {
        showToast("Quota reached. Delete an old share in your dashboard.", root);
      } else {
        showToast(`Share failed: ${err?.message || code}`, root);
      }
    }
  });
  PHASE2-CLOUD */

  // Fix with AI — generate a structured debug prompt, copy to clipboard,
  // and show a tiny popover with "Open in Claude / ChatGPT". No backend,
  // no API key — purely client-side prompt generation.
  modal.querySelector('[data-action="ai-prompt"]')?.addEventListener("click", async (e) => {
    if (!data.currentSession) {
      showToast("Nothing to share yet — capture something first", root);
      return;
    }
    try {
      const report = buildReport(data.currentSession);
      // The ticket the user is looking at, not the auto-fill underneath it —
      // Export applies these edits the same way.
      const draft = getDraft();
      if (draft.title.trim()) report.title = draft.title.trim();
      const userDesc = draft.description.trim();
      const prompt = generateAIPrompt(report, {
        reporterNotes: userDesc && userDesc !== (data.autoDesc ?? "").trim() ? userDesc : undefined,
      });
      // Awaited helper — a bare writeText's rejection escapes try/catch and
      // becomes an unhandled error TraceBug's own collectors then report.
      const copied = await _copyToClipboard(prompt);
      // Fire a toast immediately so the user has loud, unmissable feedback
      // even if they don't notice the popover.
      const sizeKb = (prompt.length / 1024).toFixed(1);
      showToast(
        copied
          ? `✓ AI prompt copied · ${sizeKb} KB · pick an AI ↓`
          : `AI prompt ready · pick an AI ↓`,
        root,
      );
      showAIPromptPopover(e.currentTarget as HTMLElement, prompt, root);
    } catch (err) {
      console.warn("[TraceBug] AI prompt generation failed:", err);
      showToast("Couldn't build the AI prompt — try again", root);
    }
  });

  // Tab switching — show one panel at a time. role=tabpanel via [hidden].
  // Delegated, with the tabs looked up on each click: the extension adds a tab
  // of its own (the docked Create panel), which has no panel here — while it
  // is active every panel is hidden and its frame covers the area.
  modal.querySelector(".tb-qb-tabstrip")?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest?.<HTMLButtonElement>("[data-tab]");
    if (!btn) return;
    const which = btn.dataset.tab!;
    modal.querySelectorAll<HTMLButtonElement>(".tb-qb-tabstrip [data-tab]").forEach((b) => b.classList.toggle("tb-qb-tab-active", b === btn));
    modal.querySelectorAll<HTMLElement>("[data-panel]").forEach((p) => {
      const active = p.dataset.panel === which;
      p.classList.toggle("tb-qb-panel-active", active);
      if (active) p.removeAttribute("hidden"); else p.setAttribute("hidden", "");
    });
    // Clear the new-content dot once a tab is opened.
    btn.querySelector(".tb-qb-tab-dot")?.remove();
  });

  // ── Network tab filters ───────────────────────────────────────────────
  const netPanel = modal.querySelector<HTMLElement>('[data-panel="network"]');
  if (netPanel) {
    const searchEl = netPanel.querySelector<HTMLInputElement>("#tb-qb-net-search");
    const errorsOnlyEl = netPanel.querySelector<HTMLInputElement>("#tb-qb-net-errors-only");
    const pills = netPanel.querySelectorAll<HTMLButtonElement>(".tb-qb-net-pill");
    let activeType = "all";
    const applyNetFilter = () => {
      const q = (searchEl?.value || "").trim().toLowerCase();
      const errOnly = !!errorsOnlyEl?.checked;
      netPanel.querySelectorAll<HTMLElement>(".tb-qb-net-row").forEach((row) => {
        if (row.classList.contains("tb-qb-net-head")) return; // header always visible
        const t = row.dataset.type || "";
        const isErr = row.dataset.err === "1";
        const hay = row.dataset.search || "";
        const typeMatch = activeType === "all" || t === activeType;
        const errMatch = !errOnly || isErr;
        const searchMatch = q.length === 0 || hay.indexOf(q) !== -1;
        const show = typeMatch && errMatch && searchMatch;
        (row as HTMLElement).style.display = show ? "" : "none";
      });
    };
    searchEl?.addEventListener("input", applyNetFilter);
    errorsOnlyEl?.addEventListener("change", applyNetFilter);
    pills.forEach((p) => {
      p.addEventListener("click", () => {
        activeType = p.dataset.type || "all";
        pills.forEach((q) => q.classList.toggle("tb-qb-net-pill-active", q === p));
        applyNetFilter();
      });
    });
  }

  // ── Console tab filters ──────────────────────────────────────────────
  const conPanel = modal.querySelector<HTMLElement>('[data-panel="console"]');
  if (conPanel) {
    const conSearch = conPanel.querySelector<HTMLInputElement>("#tb-qb-con-search");
    const conErrOnly = conPanel.querySelector<HTMLInputElement>("#tb-qb-con-errors-only");
    const applyFeedFilter = () => {
      const q = (conSearch?.value || "").trim().toLowerCase();
      const errOnly = !!conErrOnly?.checked;
      conPanel.querySelectorAll<HTMLElement>(".tb-qb-feed-row").forEach((row) => {
        const hay = row.dataset.search || "";
        const isErr = row.dataset.err === "1";
        const searchMatch = q.length === 0 || hay.indexOf(q) !== -1;
        const errMatch = !errOnly || isErr;
        row.style.display = (searchMatch && errMatch) ? "" : "none";
      });
    };
    conSearch?.addEventListener("input", applyFeedFilter);
    conErrOnly?.addEventListener("change", applyFeedFilter);
  }

  // Linear — open prefilled new-issue URL in a new tab (no API key needed).
  const linearHandler = async () => {
    const { title, description } = getFilingDraft();
    const r = _reportFromDraft(title, description);
    if (!r) { showToast("Nothing captured yet — take a screenshot or record first", root); return; }
    if (hasIntegration("linear") && await _fileViaTracker("linear", r, root, screenshots, close)) return;
    const ok = openLinearIssue(r);
    if (ok) {
      const tail = screenshots.length ? ` \u00b7 ${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"} downloading` : "";
      showToast(`\u2713 Linear new-issue page opened${tail}`, root);
      if (screenshots.length) _downloadAllScreenshots(screenshots);
      _downloadVideoIfPresent();
      _clearDraft();
      setTimeout(close, 300);
    } else {
      showToast("Failed to open Linear", root);
    }
  };

  // "Write it for me" (src/ai/ticket-writer.ts, writeTicket in llm-client).
  const aiBtn = modal.querySelector<HTMLButtonElement>('[data-action="ai-write"]');
  const aiUndo = modal.querySelector<HTMLButtonElement>('[data-action="ai-write-undo"]');
  let aiBefore: { title: string; description: string } | null = null;
  const fillDraft = (title: string, description: string) => {
    const t = modal.querySelector<HTMLInputElement>("#tb-qb-title");
    const d = modal.querySelector<HTMLTextAreaElement>("#tb-qb-desc");
    const v = modal.querySelector<HTMLElement>("#tb-qb-desc-view");
    if (t) { t.value = title; t.dispatchEvent(new Event("input", { bubbles: true })); }
    if (d) { d.value = description; d.dispatchEvent(new Event("input", { bubbles: true })); }
    if (v && d) setInnerHTML(v, _descViewHtml(d.value));
  };
  aiBtn?.addEventListener("click", async () => {
    const { title, description } = getFilingDraft();
    const r = _reportFromDraft(title, description);
    if (!r) { showToast("Nothing captured yet — take a screenshot or record first", root); return; }
    const label = aiBtn.querySelector("span");
    aiBtn.disabled = true;
    if (label) label.textContent = "Writing…";
    try {
      const out = await writeTicket(r);
      if (!out.ok) { showToast(out.message, root); return; }
      aiBefore = { title, description };
      // A description the user wrote stays, under the written one.
      const keep = description;
      fillDraft(out.written.title, writtenDescription(out.written) + (keep.trim() ? `\n\n---\n\n${keep}` : ""));
      if (aiUndo) aiUndo.hidden = false;
      showToast(out.via === "on-device" ? "✓ Written on this computer — check it before you send" : "✓ Written with your AI key — check it before you send", root);
    } catch (err) {
      if ((err as Error)?.name !== "TraceBugCancelled") showToast(`Couldn't write it: ${(err as Error)?.message || "error"}`, root);
    } finally {
      aiBtn.disabled = false;
      if (label) label.textContent = "Write it for me";
    }
  });
  aiUndo?.addEventListener("click", () => {
    if (aiBefore) fillDraft(aiBefore.title, aiBefore.description);
    aiBefore = null;
    aiUndo.hidden = true;
  });

  // Jira — only offered once connected: the worker files it on the user's site.
  const jiraHandler = async () => {
    const { title, description } = getFilingDraft();
    const r = _reportFromDraft(title, description);
    if (!r) { showToast("Nothing captured yet — take a screenshot or record first", root); return; }
    await _fileViaTracker("jira", r, root, screenshots, close);
  };

  // Slack — copy Slack-formatted bug summary to clipboard.
  const slackHandler = async () => {
    const { title, description } = getFilingDraft();
    const r = _reportFromDraft(title, description);
    if (!r) { showToast("Nothing captured yet — take a screenshot or record first", root); return; }
    if (hasIntegration("slack") && await _fileViaTracker("slack", r, root, screenshots, close)) return;
    const text = generateSlackPost(r, description);
    const ok = await _copyToClipboard(text);
    showToast(ok ? "\u2713 Slack-formatted summary copied" : "Copy failed", root);
    if (ok && screenshots.length) _downloadAllScreenshots(screenshots);
    // Deliberately NOT closing, and NOT clearing the draft. Copying is not
    // filing: the user may paste it, decide it needs an edit, and copy again -
    // or copy AND export. Closing here destroyed an unsaved ticket.
  };

  // The send buttons, delegated: the footer's main one is redrawn when a
  // tracker connects (_refreshPrimarySend). Each action is in the footer once.
  modal.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest?.('[data-action="open-github"], [data-action="linear"], [data-action="jira-send"], [data-action="slack"]');
    if (!btn || !modal.contains(btn)) return;
    const action = btn.getAttribute("data-action");
    // The docked Create panel is already open (maybe behind another tab):
    // bring its tab forward, with what was picked, rather than start over.
    if (action !== "slack" && _showDockedPanel()) return;
    if (action === "open-github") { if (_githubConfigured()) void openGhHandler(); }
    else if (action === "linear") void linearHandler();
    else if (action === "jira-send") void jiraHandler();
    else void slackHandler();
  });

  // Connected from the panel, Settings or another tab: the ticket's main
  // button follows without reopening (the status arrives via data-tb-caps).
  const offStatus = onIntegrationStatusChange(() => {
    if (!modal.isConnected) { offStatus(); return; }
    const fresh = _refreshPrimarySend(modal);
    if (fresh?.getAttribute("data-action") === "github") fresh.addEventListener("click", copyGhBtnHandler);
  });

  // AI tab — Configure (BYO-key modal) + Generate (run analysis). Delegated so
  // the handlers survive the AI panel re-rendering after a config save.
  modal.addEventListener("click", (e) => {
    const action = (e.target as HTMLElement).closest?.("[data-action]")?.getAttribute("data-action");
    if (action === "ai-configure") {
      showAIConfigModal(root, () => _rerenderAITab(modal, data));
    } else if (action === "ai-generate") {
      void _runAIAnalysis(root, modal, data);
    } else if (action === "integrations-configure") {
      showIntegrationsConfigModal(root, () => {});
    }
  });

  // Thumbnail strip: click \u2192 open the annotation editor on that screenshot.
  // Saved edits are merged back via updateScreenshot() and the modal
  // re-renders so the new annotated version replaces the thumb in place.
  modal.querySelectorAll<HTMLButtonElement>("[data-thumb-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.thumbIndex);
      const target = screenshots[idx];
      if (!target) return;
      try {
        showAnnotationEditor(target, root, (patch) => {
          updateScreenshot(target.id, patch);
          // Re-render the modal so the new dataUrl flows through.
          refreshQuickBugCapture(root).catch(() => {});
        });
      } catch (err) {
        console.warn("[TraceBug] Annotation editor failed:", err);
        showToast("Couldn't open annotation editor", root);
      }
    });
  });

  // Annotate button overlaid on the primary screenshot preview.
  modal.querySelector('[data-action="annotate-primary"]')?.addEventListener("click", () => {
    const ssId = (modal.querySelector('[data-action="annotate-primary"]') as HTMLElement)?.dataset?.ssId;
    const target = screenshots.find((s) => s.id === ssId) || screenshots[0];
    if (!target) return;
    try {
      showAnnotationEditor(target, root, (patch) => {
        updateScreenshot(target.id, patch);
        refreshQuickBugCapture(root).catch(() => {});
      });
    } catch (err) {
      console.warn("[TraceBug] Annotation editor failed:", err);
      showToast("Couldn't open annotation editor", root);
    }
  });

  // Delete-screenshot buttons on each thumb.
  modal.querySelectorAll<HTMLButtonElement>("[data-delete-screenshot]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.deleteScreenshot;
      if (!id) return;
      removeScreenshot(id);
      const remaining = getScreenshots().length;
      showToast(
        remaining === 0
          ? "Last screenshot removed"
          : `Screenshot removed \u00b7 ${remaining} left`,
        root,
      );
      refreshQuickBugCapture(root).catch(() => {});
    });
  });

  // "+ Add" button in the screenshots header \u2014 captures another shot and
  // refreshes the modal in place. Saves the close-reopen dance.
  modal.querySelector('[data-action="add-screenshot"]')?.addEventListener("click", async () => {
    // Region drag-select. Hide the modal first so the user can see and select
    // the page underneath, capture the chosen area, then restore + refresh.
    const prevModal = modal.style.display;
    const prevOverlay = overlay.style.display;
    modal.style.display = "none";
    overlay.style.display = "none";
    showToast("Drag to select a region \u2014 Esc to cancel", root);
    let captured: ScreenshotData | null = null;
    try {
      captured = await captureRegionScreenshot();
    } catch {
      // treated as cancel below
    } finally {
      modal.style.display = prevModal;
      overlay.style.display = prevOverlay;
    }
    if (captured) {
      showToast(`\u2713 Screenshot ${getScreenshots().length} added`, root);
      refreshQuickBugCapture(root).catch(() => {});
    } else {
      showToast("Screenshot cancelled", root);
    }
  });

  // ── Extension-iframe player state ───────────────────────────────────────
  // When the host page's CSP blocks the inline blob video, we swap in an
  // iframe pointing at the extension's player.html (extension origin →
  // extension CSP → plays everywhere). Seek and grab-frame then travel over
  // postMessage instead of touching a <video> element directly.
  const _ifr: { win: Window | null; origin: string } = { win: null, origin: "" };
  let _ifrFramePending:
    | ((d: { dataUrl?: string; width?: number; height?: number; currentTime?: number } | null) => void)
    | null = null;

  // "Grab frame" — captures the CURRENT video frame (pausing first so the saved
  // image matches exactly what the reviewer sees) and adds it as a screenshot.
  // This is the useful capture while reviewing a recording; the page-shot button
  // above just snaps the live page.
  modal.querySelector('[data-action="grab-frame"]')?.addEventListener("click", async () => {
    // Iframe-player path: ask the extension page for the frame.
    if (_ifr.win) {
      const data = await new Promise<{ dataUrl?: string; width?: number; height?: number; currentTime?: number } | null>((resolve) => {
        _ifrFramePending = resolve;
        _ifr.win!.postMessage({ type: "tb:player:grab-frame" }, _ifr.origin);
        setTimeout(() => { if (_ifrFramePending) { _ifrFramePending = null; resolve(null); } }, 3000);
      });
      if (data?.dataUrl) {
        const t = Math.floor(data.currentTime || 0);
        const mm = String(Math.floor(t / 60)).padStart(2, "0");
        const ss2 = String(t % 60).padStart(2, "0");
        const n = getScreenshots().length + 1;
        pushScreenshot({
          id: `ss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
          dataUrl: data.dataUrl,
          filename: `${String(n).padStart(2, "0")}_frame_${mm}-${ss2}.png`,
          eventContext: `Video frame at ${mm}:${ss2}`,
          page: window.location.pathname,
          width: data.width || 0,
          height: data.height || 0,
        });
        showToast(`✓ Frame at ${mm}:${ss2} added`, root);
        refreshQuickBugCapture(root).catch(() => {});
      } else {
        showToast("Couldn't grab that frame", root);
      }
      return;
    }
    const v = modal.querySelector<HTMLVideoElement>("#tb-qb-video");
    if (!v) return;
    if (!v.paused) { try { v.pause(); } catch {} }
    if (!v.videoWidth || !v.videoHeight) {
      showToast("Video still loading — try again in a moment", root);
      return;
    }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/png");
      const t = Math.floor(v.currentTime || 0);
      const mm = String(Math.floor(t / 60)).padStart(2, "0");
      const ss2 = String(t % 60).padStart(2, "0");
      const n = getScreenshots().length + 1;
      pushScreenshot({
        id: `ss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        dataUrl,
        filename: `${String(n).padStart(2, "0")}_frame_${mm}-${ss2}.png`,
        eventContext: `Video frame at ${mm}:${ss2}`,
        page: window.location.pathname,
        width: canvas.width,
        height: canvas.height,
      });
      showToast(`✓ Frame at ${mm}:${ss2} added`, root);
      refreshQuickBugCapture(root).catch(() => {});
    } catch {
      showToast("Couldn't grab that frame", root);
    }
  });

  // Video controls: download button + jump-to-comment chips.
  const videoEl = modal.querySelector<HTMLVideoElement>("#tb-qb-video");
  // Chrome MediaRecorder quirk: a streamed WebM has no duration header, so the
  // <video> element reports Infinity (or just the first cluster's length) and
  // the native controls cap playback/seeking there — a 1-min recording "ends"
  // after a few seconds. Seeking far past the end forces Chrome to scan the
  // whole file and emit the real duration, then we snap back to 0. The .webm
  // download and the .html export are unaffected (players parse the full
  // stream / the export scrubber uses the recorded durationMs).
  if (videoEl && video) {
    const expectedS = (video.durationMs || 0) / 1000;
    // Paint the first frame so the preview isn't a black rectangle at rest.
    // A raw MediaRecorder WebM shows nothing until it's decoded to a specific
    // position — and seeking to EXACTLY 0 often doesn't trigger a repaint, so
    // we nudge to a tiny non-zero time. `_painted` guards against re-nudging
    // once the user starts scrubbing/playing.
    let _painted = false;
    const paintFirstFrame = () => {
      if (_painted) return;
      _painted = true;
      try { videoEl.currentTime = 0.05; } catch {}
    };
    const handleMeta = () => {
      const d = videoEl.duration;
      const broken = d === Infinity || Number.isNaN(d) || (expectedS > 1 && d < expectedS - 1.5);
      if (!broken) { paintFirstFrame(); return; }
      const snapBack = () => {
        videoEl.removeEventListener("seeked", snapBack);
        _painted = true;
        try { videoEl.currentTime = 0.05; } catch {}
      };
      videoEl.addEventListener("seeked", snapBack);
      try { videoEl.currentTime = 1e7; } catch { videoEl.removeEventListener("seeked", snapBack); paintFirstFrame(); }
    };
    // The <video> src is set in the initial HTML, so a blob URL can reach
    // HAVE_METADATA / HAVE_CURRENT_DATA BEFORE these listeners attach. Act on
    // the current readyState immediately, subscribe for what's pending.
    if (videoEl.readyState >= 1) handleMeta();
    else videoEl.addEventListener("loadedmetadata", handleMeta, { once: true });
    if (videoEl.readyState >= 2) paintFirstFrame();
    else videoEl.addEventListener("loadeddata", paintFirstFrame, { once: true });

    // ── Trim ────────────────────────────────────────────────────────────
    // Cut the recording down to the part that shows the bug. The cut copy
    // replaces the in-memory recording, then the modal re-renders with it.
    let trimHost = modal.querySelector<HTMLElement>("#tb-qb-trim");
    let trimBar: TrimBarHandle | null = null;
    let trimAbort: AbortController | null = null;
    // Where the trim bar sits, so the CSP fallback can put it back under the
    // extension's player frame (see mountIframePlayer).
    const trimSlot = trimHost ? { parent: trimHost.parentElement, next: trimHost.nextSibling } : null;
    type Cutter = (startS: number, endS: number, signal: AbortSignal, onProgress: (f: number) => void) => Promise<Blob>;
    const mountTrim = (player: HTMLVideoElement | TrimMedia, cutter: Cutter) => {
      if (!trimHost) return;
      const host = trimHost;
      trimBar = mountTrimBar(host, player, expectedS, {
        onCancel: () => trimAbort?.abort(),
        onCut: async (startS, endS) => {
          if (trimAbort || !trimBar) return;
          trimAbort = new AbortController();
          trimBar.setError(null);
          trimBar.setBusy(0);
          try {
            const blob = await cutter(startS, endS, trimAbort.signal, (f) => trimBar?.setBusy(f));
            const trimHost = host;
            // Modal closed mid-cut: leave the recording as it was.
            if (!trimHost.isConnected) return;
            await replaceLastVideoRecording({
              blob,
              mimeType: blob.type || video.mimeType,
              durationMs: Math.round((endS - startS) * 1000),
              comments: trimComments(video.comments, startS, endS),
              // Keeps the console/network timeline lined up with the new start.
              startedAt: video.startedAt + Math.round(startS * 1000),
              rrwebEvents: video.rrwebEvents,
            });
            const titleEl = document.getElementById("tb-qb-title") as HTMLInputElement | null;
            const descEl = document.getElementById("tb-qb-desc") as HTMLTextAreaElement | null;
            if (titleEl || descEl) {
              _saveDraft({ title: titleEl?.value ?? "", description: descEl?.value ?? "", timestamp: Date.now() });
            }
            showToast(`✓ Trimmed to ${_formatVideoTime(Math.round((endS - startS) * 1000))}`, root);
            await refreshQuickBugCapture(root);
          } catch (err) {
            const cancelled = (err as Error)?.name === "AbortError";
            trimBar?.setBusy(null);
            trimBar?.setError(cancelled ? null : `Couldn't cut the video: ${(err as Error)?.message || "unknown error"}. The full recording is unchanged.`);
          } finally {
            trimAbort = null;
          }
        },
      });
    };
    const canTrim = !!(trimHost && video.blob && video.blob.size > 0);
    if (canTrim) {
      mountTrim(videoEl, (s, e, signal, onProgress) => cutVideo(video.blob, video.mimeType, s, e, { signal, onProgress }));
    } else {
      trimHost?.remove();
      trimHost = null;
    }

    // ── CSP fallback ────────────────────────────────────────────────────
    // On strict host pages (corporate sites, etc.) the page's CSP media-src
    // blocks blob:/data: video, so an INJECTED <video> renders controls but
    // no picture. The blob itself is fine — Download .webm and Export .html
    // (a standalone file with no CSP) both play it. Detect the block and
    // replace the black box with a clear explanation instead of a mystery.
    const preview = videoEl.closest(".tb-qb-preview") as HTMLElement | null;
    let _blockedShown = false;

    // Extension path: replace the blocked <video> with an iframe onto the
    // extension's player.html. The iframe document runs under the EXTENSION's
    // CSP, so the blob plays no matter how strict the host page is. The
    // content script publishes the URL on <html data-tb-player-url>; npm-SDK
    // pages don't have it and keep the explanatory fallback card.
    const mountIframePlayer = (host: HTMLElement): boolean => {
      const playerUrl = document.documentElement.getAttribute("data-tb-player-url");
      if (!playerUrl || !video || (!video.dataUrl && !video.blob)) {
        console.info("[TraceBug] CSP block: extension player unavailable (url:", !!playerUrl, "dataUrl:", !!video?.dataUrl, "blob:", !!video?.blob, ") — showing fallback card");
        return false;
      }
      let playerOrigin: string;
      try { playerOrigin = new URL(playerUrl).origin; } catch { return false; }
      console.info("[TraceBug] CSP block detected — mounting extension iframe player");
      // The recording travels as RAW BYTES (ArrayBuffer, transferable), never
      // as a data: URL string — Chromium caps every URL at 2MB, so any
      // recording over ~1.5MB makes fetch(dataUrl) AND <video src=data:...>
      // fail with an invalid URL. Structured clone has no such cap.
      const bytesPromise: Promise<ArrayBuffer | null> = video.blob
        ? video.blob.arrayBuffer().catch(() => null)
        : video.dataUrl
          ? Promise.resolve().then(() => {
              const b64 = video.dataUrl!.slice(video.dataUrl!.indexOf(",") + 1);
              const bin = atob(b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              return bytes.buffer as ArrayBuffer;
            }).catch(() => null)
          : Promise.resolve(null);
      host.classList.add("tb-qb-player-host");
      setInnerHTML(host, "");
      const iframe = document.createElement("iframe");
      iframe.src = playerUrl;
      iframe.title = "TraceBug recording";
      iframe.className = "tb-qb-player-iframe";
      host.appendChild(iframe);

      // Trim on this site: the frame reports its playback (tb:player:time)
      // and does the cut itself (tb:player:cut → cut-progress / cut-done /
      // cut-error), because the page's CSP blocks the in-page <video> the
      // ordinary cut plays through.
      const post = (msg: Record<string, unknown>) => { try { iframe.contentWindow?.postMessage(msg, playerOrigin); } catch {} };
      const frameEvents = new EventTarget();
      const frameState = { currentTime: 0, duration: NaN, paused: true };
      const frameMedia: TrimMedia = {
        get currentTime() { return frameState.currentTime; },
        get duration() { return frameState.duration; },
        get paused() { return frameState.paused; },
        pause: () => { frameState.paused = true; post({ type: "tb:player:pause" }); },
        seek: (t) => { frameState.currentTime = t; post({ type: "tb:player:seek-to", seconds: t }); },
        addEventListener: (t, f) => frameEvents.addEventListener(t, f),
        removeEventListener: (t, f) => frameEvents.removeEventListener(t, f),
      };
      const cuts = new Map<string, { resolve: (b: Blob) => void; reject: (e: Error) => void; onProgress: (f: number) => void }>();
      const frameCutter: Cutter = (startS, endS, signal, onProgress) => new Promise<Blob>((resolve, reject) => {
        const id = Math.random().toString(36).slice(2);
        const abort = () => { post({ type: "tb:player:cut-cancel", id }); };
        signal.addEventListener("abort", abort, { once: true });
        cuts.set(id, {
          resolve: (b) => { signal.removeEventListener("abort", abort); resolve(b); },
          reject: (e) => { signal.removeEventListener("abort", abort); reject(e); },
          onProgress,
        });
        post({ type: "tb:player:cut", id, start: startS, end: endS, mimeType: video.mimeType || "video/webm" });
      });
      if (canTrim && trimSlot?.parent && video.blob) {
        const h = document.createElement("div");
        h.id = "tb-qb-trim";
        trimSlot.parent.insertBefore(h, trimSlot.next && trimSlot.next.parentNode === trimSlot.parent ? trimSlot.next : null);
        trimHost = h;
        mountTrim(frameMedia, frameCutter);
      }

      const onMsg = (e: MessageEvent) => {
        if (!iframe.isConnected) { window.removeEventListener("message", onMsg); return; }
        if (e.origin !== playerOrigin || e.source !== iframe.contentWindow) return;
        const t = (e.data && e.data.type) || "";
        if (t === "tb:player:ready") {
          bytesPromise.then((buf) => {
            if (!buf) { console.warn("[TraceBug] could not get recording bytes for player"); return; }
            console.info("[TraceBug] sending", Math.round(buf.byteLength / 1024), "KB to player");
            iframe.contentWindow?.postMessage(
              { type: "tb:player:load", buffer: buf, mimeType: video.mimeType || "video/webm", durationMs: video.durationMs },
              playerOrigin,
              [buf]
            );
          });
          _ifr.win = iframe.contentWindow;
          _ifr.origin = playerOrigin;
        } else if (t === "tb:player:time") {
          const d = e.data as { currentTime?: number; duration?: number; paused?: boolean };
          const prevDur = frameState.duration;
          const wasPaused = frameState.paused;
          frameState.currentTime = Number(d.currentTime) || 0;
          frameState.duration = Number(d.duration);
          frameState.paused = !!d.paused;
          if (frameState.duration !== prevDur) frameEvents.dispatchEvent(new Event("durationchange"));
          frameEvents.dispatchEvent(new Event("timeupdate"));
          if (wasPaused && !frameState.paused) frameEvents.dispatchEvent(new Event("play"));
        } else if (t === "tb:player:cut-progress") {
          cuts.get(String(e.data.id))?.onProgress(Number(e.data.fraction) || 0);
        } else if (t === "tb:player:cut-done") {
          const job = cuts.get(String(e.data.id));
          cuts.delete(String(e.data.id));
          if (job && e.data.buffer instanceof ArrayBuffer) job.resolve(new Blob([e.data.buffer], { type: String(e.data.mimeType || video.mimeType || "video/webm") }));
          else job?.reject(new Error("the cut returned no video"));
        } else if (t === "tb:player:cut-error") {
          const job = cuts.get(String(e.data.id));
          cuts.delete(String(e.data.id));
          if (job) {
            const err = new Error(String(e.data.message || "cut failed"));
            if (e.data.aborted) err.name = "AbortError";
            job.reject(err);
          }
        } else if (t === "tb:player:frame" && _ifrFramePending) {
          _ifrFramePending(e.data);
          _ifrFramePending = null;
        } else if (t === "tb:player:error" && _ifrFramePending) {
          _ifrFramePending(null);
          _ifrFramePending = null;
        }
      };
      window.addEventListener("message", onMsg);
      return true;
    };

    const showBlockedNotice = () => {
      if (_blockedShown || !preview) return;
      // The trim bar drives the in-page <video>, which this site's CSP blocks.
      // mountIframePlayer puts it back, driving the extension's player frame.
      trimBar?.destroy();
      trimBar = null;
      // networkState 3 = NETWORK_NO_SOURCE; a valid-but-slow local blob reaches
      // readyState>=1 well within the timeout, so this only trips on a real block.
      _blockedShown = true;
      if (mountIframePlayer(preview)) return;
      preview.style.background = "var(--tb-bg-secondary)";
      setInnerHTML(preview, `
        <div style="padding:26px 18px;text-align:center;color:var(--tb-text-secondary,#9aa0aa);font-size:12px;line-height:1.65">
          <div style="font-size:24px;margin-bottom:8px">🎬</div>
          <div style="color:var(--tb-text-primary,#e0e0e0);font-weight:600;margin-bottom:6px">Inline preview blocked by this page</div>
          This site's security policy (CSP) blocks embedded video. Your ${_formatVideoTime(video.durationMs)} recording is fine —
          use <strong>Download .webm</strong> below or <strong>Export replay (.html)</strong> to watch it.
        </div>`);
    };
    videoEl.addEventListener("error", showBlockedNotice);
    setTimeout(() => {
      if (!_blockedShown && videoEl.readyState === 0) showBlockedNotice();
    }, 2500);
  }
  // A recording from before this capture: attach it, or download it.
  modal.querySelector('[data-action="attach-recording"]')?.addEventListener("click", () => {
    const v = getLastVideoRecording();
    const sid = data.currentSession?.sessionId;
    if (!v || !sid || !data.currentSession) return;
    data.currentSession.attachedVideoAt = v.startedAt;
    setSessionAttachedVideo(sid, v.startedAt);
    refreshQuickBugCapture(root).catch(() => {});
  });
  modal.querySelector('[data-action="dismiss-unattached"]')?.addEventListener("click", () => {
    // Hidden for this ticket while the page is open; the recording itself stays kept aside.
    _dismissedUnattached.add(data.currentSession?.sessionId || "");
    modal.querySelector("[data-tb-unattached]")?.remove();
  });
  modal.querySelector('[data-action="download-unattached"]')?.addEventListener("click", () => {
    const v = getLastVideoRecording();
    if (v) downloadVideoRecording(v, _videoFilename(v));
  });
  const videoDownloadBtn = modal.querySelector<HTMLButtonElement>('[data-action="download-video"]');
  if (videoDownloadBtn && video) {
    videoDownloadBtn.addEventListener("click", () => {
      downloadVideoRecording(video, _videoFilename(video));
      showToast("\u2713 Downloading recording", root);
    });
  }
  if (videoEl) {
    modal.querySelectorAll<HTMLButtonElement>("[data-video-seek]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const seconds = Number(btn.dataset.videoSeek);
        if (!Number.isFinite(seconds)) return;
        // Iframe-player path (CSP-blocked host): seek over postMessage.
        if (_ifr.win) {
          _ifr.win.postMessage({ type: "tb:player:seek", seconds }, _ifr.origin);
          return;
        }
        videoEl.currentTime = seconds;
        videoEl.play().catch(() => {});
      });
    });
  }
}

// \u2500\u2500 Video block \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500

function _descViewHtml(md: string): string {
  const html = renderMarkdownView(md);
  return html || `<span class="md-empty">No description yet — use Edit Markdown to write one.</span>`;
}

function _formatVideoTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60).toString().padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function _formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function _videoFilename(video: VideoRecording): string {
  const ext = video.mimeType.includes("mp4") ? "mp4" : "webm";
  const stamp = new Date(video.startedAt).toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `tracebug-recording-${stamp}.${ext}`;
}

// Build a report from the latest session for an export action: newest session,
// user's title, and their description prepended to the auto-generated steps.
function _reportFromDraft(title: string, description: string): BugReport | null {
  const sessions = getAllSessions().sort((a, b) => b.updatedAt - a.updatedAt);
  const session = sessions[0];
  if (!session) return null;
  const report = buildReport(session);
  report.title = title;
  if (description.trim()) report.steps = `${description}\n\n---\n\n${report.steps}`;
  return report;
}

// Linear (Phase 13 step 4): the screenshots and the replay .html go with the
// report, for the extension to upload and link in the issue. Kept inside the
// worker's caps (provider-bridge.js validateAttachments) so a big report
// drops a file rather than failing the send; the panel says what wasn't sent.
const ATTACH_FILE_CAP = 20 * 1024 * 1024;
const ATTACH_TOTAL_CAP = 28 * 1024 * 1024;

function _attachName(base: string, ext: string): string {
  const stem = base.replace(/\.[a-z0-9]+$/i, "").replace(/[^A-Za-z0-9 _.()-]+/g, "-").slice(0, 80) || "file";
  return `${stem}.${ext}`;
}

function _blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** The ticket's first screenshot as an attachment, or nothing. */
function _firstScreenshot(screenshots: ScreenshotData[]): PageAttachment[] | undefined {
  for (const s of screenshots) {
    const m = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(s.dataUrl || "");
    if (!m || Math.floor(m[3].length * 3 / 4) > ATTACH_FILE_CAP) continue;
    return [{ name: _attachName(s.filename || "screenshot", m[2] === "jpeg" ? "jpg" : m[2]), type: m[1], data: m[3] }];
  }
  return undefined;
}

/** GitHub: the first screenshot and the recording, for the panel's Copy /
 *  Download buttons after Create (GitHub's API never receives them). */
async function _githubPanelFiles(screenshots: ScreenshotData[]): Promise<PageAttachment[] | undefined> {
  const out = _firstScreenshot(screenshots) || [];
  const v = getLastVideoRecording();
  const m = v && /^video\/(webm|mp4)/.exec(v.mimeType || "");
  if (v && m && v.blob && v.blob.size <= ATTACH_FILE_CAP) {
    const shot = out[0] ? Math.floor(out[0].data.length * 3 / 4) : 0;
    if (shot + v.blob.size <= ATTACH_TOTAL_CAP) {
      try {
        out.push({ name: _attachName(_videoFilename(v), m[1]), type: `video/${m[1]}`, data: await _blobToBase64(v.blob) });
      } catch { /* the screenshot still goes */ }
    }
  }
  return out.length ? out : undefined;
}

async function _trackerAttachments(report: BugReport, screenshots: ScreenshotData[]): Promise<PageAttachment[]> {
  const out: PageAttachment[] = [];
  let total = 0;
  for (const s of screenshots.slice(0, 5)) {
    const m = /^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(s.dataUrl || "");
    if (!m) continue;
    const bytes = Math.floor(m[3].length * 3 / 4);
    if (bytes > ATTACH_FILE_CAP || total + bytes > ATTACH_TOTAL_CAP) continue;
    total += bytes;
    out.push({ name: _attachName(s.filename || "screenshot", m[2] === "jpeg" ? "jpg" : m[2]), type: m[1], data: m[3] });
  }
  try {
    const session = getAllSessions().sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (session) {
      const blob = await buildReplayBlob(session, report, { showFooter: showExportFooter() });
      if (blob.size <= ATTACH_FILE_CAP && total + blob.size <= ATTACH_TOTAL_CAP) {
        out.push({ name: _attachName(`tracebug-report-${session.sessionId.slice(0, 8)}`, "html"), type: "text/html", data: await _blobToBase64(blob) });
      }
    }
  } catch { /* the issue is still filed without the report */ }
  return out;
}

// File the report via a configured real integration (GitHub/Linear/Slack API).
// Returns true if it ran the full success flow; false on error so the caller
// can fall back to the URL-prefill / copy path.
/**
 * Split button wiring. The extension's content script reads
 * `data-tb-panel-focus` when it mounts the Create panel: "create" (a real click
 * on a send button: Create gets focus) or "picker" (▾ / Alt+Down: the tracker
 * picker gets focus). A hint only — the page can't create anything with it.
 */
function _panelHintHost(modal: HTMLElement): HTMLElement {
  return modal.closest<HTMLElement>(`#${MODAL_ID}`) || document.getElementById(MODAL_ID) || modal;
}

function _wireSendSplit(modal: HTMLElement): void {
  modal.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest?.('[data-action="open-github"], [data-action="linear"], [data-action="jira-send"], [data-action="slack"]');
    if (btn && e.isTrusted) _panelHintHost(modal).dataset.tbPanelFocus = "create";
  }, true);
  modal.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && e.altKey && (e.target as HTMLElement).closest?.("[data-tb-split-main]")) {
      e.preventDefault();
      _openSendPanel(modal, "picker");
    }
  });
}

/** The extension's Create panel is open: show its tab, focus it → true. */
function _showDockedPanel(): boolean {
  const frame = document.querySelector<HTMLIFrameElement>("[data-tb-create-panel] iframe");
  if (!frame) return false;
  document.querySelector<HTMLElement>("[data-tb-tracker-tab] [data-tab]")?.click();
  try { frame.focus(); } catch { /* ignore */ }
  return true;
}

/**
 * Redraw the footer's main send button from the current integration status
 * (nothing connected → "Connect a tracker"; connected → "Send to GitHub").
 * Unchanged markup is left alone. Focus and the open panel's aria-expanded
 * carry over. Returns the new main button, or null when nothing changed.
 */
function _refreshPrimarySend(modal: HTMLElement): HTMLElement | null {
  const old = modal.querySelector<HTMLElement>("[data-tb-primary-send]");
  if (!old) return null;
  if (old.dataset.tbSig === _sendSig(_primarySendInner())) return null;
  const html = _primarySendHtml();
  const hadFocus = old.contains(document.activeElement);
  const tmp = document.createElement("div");
  setInnerHTML(tmp, html);
  const fresh = tmp.firstElementChild as HTMLElement | null;
  if (!fresh) return null;
  old.replaceWith(fresh);
  if (document.querySelector("[data-tb-create-panel]")) {
    fresh.querySelectorAll("[aria-haspopup]").forEach((b) => b.setAttribute("aria-expanded", "true"));
  }
  const main = (fresh.matches("button") ? fresh : fresh.querySelector("button")) as HTMLElement | null;
  if (hadFocus && main) { try { main.focus(); } catch { /* ignore */ } }
  return main;
}

/** A short signature of the main button's markup, to skip no-op redraws. */
function _sendSig(html: string): string {
  let h = 0;
  for (let i = 0; i < html.length; i++) h = (h * 31 + html.charCodeAt(i)) | 0;
  return String(h);
}

/** Alt+Down: open the panel tracker's Create panel on the picker (or focus it if open). */
function _openSendPanel(modal: HTMLElement, focus: "create" | "picker"): void {
  if (_showDockedPanel()) return;
  const target = modal.querySelector<HTMLElement>("[data-tb-split-main]")?.dataset.target;
  const btn = target === "github" ? modal.querySelector<HTMLButtonElement>('[data-action="open-github"]')
    : target === "linear" ? modal.querySelector<HTMLButtonElement>('[data-action="linear"]')
    : target === "jira" ? modal.querySelector<HTMLButtonElement>('[data-action="jira-send"]') : null;
  if (!btn) return;
  _panelHintHost(modal).dataset.tbPanelFocus = focus;
  btn.click();
}

async function _fileViaTracker(
  provider: TrackerProvider,
  report: BugReport,
  root: HTMLElement,
  screenshots: ScreenshotData[],
  close: () => void,
): Promise<boolean> {
  // The extension shows its own progress (the Create panel or window); a toast
  // here would sit over the panel's Create row on a short window.
  if (!isExtensionMode()) showToast(`Creating ${TRACKER_LABELS[provider]}…`, root);
  try {
    // Linear and Jira upload their files; GitHub can't take files through its
    // API, so it gets the first screenshot and the recording — for the panel's
    // Copy / Download buttons after Create.
    const attachments = !isExtensionMode() ? undefined
      : provider === "linear" || provider === "jira" ? await _trackerAttachments(report, screenshots)
      : provider === "github" ? await _githubPanelFiles(screenshots) : undefined;
    const result = await createTrackerIssue(provider, report, undefined, attachments);
    const ref = result.ref ? ` ${result.ref}` : "";
    // The Create panel can file somewhere other than the button's tracker.
    const where = result.label || TRACKER_LABELS[provider];
    if (result.url) {
      // In the extension the Create panel already showed the link, or the
      // worker opened it (ADR 010); opening it here too would be an unasked-for
      // tab, a duplicate, or a blocked popup.
      if (!result.opened && !result.shown) window.open(result.url, "_blank", "noopener,noreferrer");
      // U11: the in-page panel already says "Created #N" with the link — a
      // toast over the button bar would only repeat it. Elsewhere the number
      // is a real link to the issue (new tab, no opener).
      if (result.panel) { /* the panel's "Created #N" */ }
      else if (ref) showToast(`✓ ${where} issue created`, root, { text: ref.trim(), href: result.url });
      else showToast(`✓ ${where} issue created`, root, { text: "Open", href: result.url });
    } else {
      showToast(`✓ Sent to ${where}`, root);
    }
    // The in-page panel offers Copy / Download screenshot and Download
    // recording itself; elsewhere the files download here.
    if (!result.panel) {
      if (screenshots.length) _downloadAllScreenshots(screenshots);
      _downloadVideoIfPresent();
    }
    _clearDraft();
    // The in-page Create panel shows "Created #N" with its link inside this
    // ticket — keep the ticket open so it stays readable; the user closes it.
    if (!result.panel) setTimeout(close, 300);
    return true;
  } catch (err) {
    // Cancelling the extension's confirmation window is a deliberate stop, not
    // a failure: return true so the caller does NOT fall through to the
    // URL-prefill / copy-markup path. Silently switching filing method after
    // the user said no would be surprising (Phase 2b).
    if ((err as Error)?.name === "TraceBugCancelled") {
      showToast((err as Error).message || "Send cancelled.", root);
      return true;
    }
    showToast(`${TRACKER_LABELS[provider]} failed: ${(err as Error)?.message || "error"}`, root);
    return false;
  }
}

/** The description to file with an issue: what the user wrote, or "" when the
 *  box still holds the untouched auto-generated prefill (a summary of the very
 *  report the exporter appends, so including it repeats everything). */
export function filingDescription(description: string, autoDesc: string | undefined): string {
  return description.trim() === (autoDesc ?? "").trim() ? "" : description;
}

/** "# title", the user's description (if any) and a rule, then the generated
 *  issue body without its own heading. */
export function composeGitHubIssueMarkdown(title: string, description: string, issueMd: string): string {
  const body = issueMd.replace(/^#[^\n]*\n/, "");
  return description.trim() ? `# ${title}\n\n${description}\n\n---\n\n${body}` : `# ${title}\n${body}`;
}

function _buildGitHubMarkdown(title: string, description: string, screenshot: ScreenshotData | null): string {
  const sessions = getAllSessions().sort((a, b) => b.updatedAt - a.updatedAt);
  const session = sessions[0];
  if (session) {
    const report = buildReport(session);
    report.title = title;
    // Inject custom description into the report
    const md = generateGitHubIssue(report);
    return composeGitHubIssueMarkdown(title, description, md);
  }
  return `# ${title}\n\n${description}${screenshot ? `\n\n_Screenshot attached: ${screenshot.filename}_` : ""}`;
}

async function _copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  // Fallback: textarea + execCommand
  try {
    _injectStyles();
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.className = "tb-qb-offscreen-ta";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

function _loadDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw) as Draft;
    // Discard drafts older than 1 hour
    if (Date.now() - draft.timestamp > 3600000) return null;
    return draft;
  } catch { return null; }
}

// Set when the draft was intentionally cleared (export/save completed) so
// close()'s flush can't resurrect it; any new save re-arms the flush.
let _draftCleared = false;

function _saveDraft(draft: Draft): void {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch {}
  _draftCleared = false;
}

function _clearDraft(): void {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
  _draftCleared = true;
}

// \u2500\u2500 Tab content builders \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
// One function per tab. Each receives whatever subset of report/session it
// needs and returns HTML for the right-pane panel.

function _getElementAnnotationCount(): number {
  try { return getElementAnnotations().length + getDrawRegions().length; } catch { return 0; }
}

function _kvRow(label: string, value: string, icon?: string): string {
  // No value → no row. Unknown env fields (connection, device…) previously
  // rendered as empty label-only rows.
  if (!value || !value.trim()) return "";
  const iconHtml = icon ? `<span class="tb-qb-kv-icon">${icon}</span>` : "";
  return `<div class="tb-qb-kv"><span class="tb-qb-kv-k">${escapeHtml(label)}</span><span class="tb-qb-kv-v">${iconHtml}${escapeHtml(value)}</span></div>`;
}

// Lucide icons (inline SVG, currentColor) — keeps the widget/export
// self-contained (no external assets) with a clean, consistent icon set.
const _LU: Record<string, string> = {
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  smartphone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  chrome: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><line x1="21.17" x2="12" y1="8" y2="8"/><line x1="3.95" x2="8.54" y1="6.06" y2="14"/><line x1="10.88" x2="15.46" y1="21.94" y2="14"/>',
  ruler: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/>',
  languages: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  signal: '<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  // Save as test: a play-in-circle (Replay).
  replay: '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  fileCode: '<path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/>',
  network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  triangle: '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
  fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
};
function _ic(name: keyof typeof _LU | string): string {
  const paths = _LU[name] || _LU.globe;
  return `<svg class="tb-lu" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

// Map browser/OS/device/connection to a clean Lucide glyph. Lucide dropped
// brand icons, so browsers/OSes use neutral shapes — the name is shown as
// text beside the icon anyway.
function _browserIcon(name: string): string {
  const n = (name || "").toLowerCase();
  if (n.includes("chrome") || n.includes("edge") || n.includes("brave")) return _ic("chrome");
  return _ic("globe");
}
function _osIcon(name: string): string {
  const n = (name || "").toLowerCase();
  if (n.includes("ios") || n.includes("iphone") || n.includes("ipad") || n.includes("android")) return _ic("smartphone");
  return _ic("monitor");
}
function _deviceIcon(name: string): string {
  const n = (name || "").toLowerCase();
  if (n === "tablet" || n === "mobile") return _ic("smartphone");
  return _ic("monitor");
}
function _connectionIcon(name: string): string {
  const n = (name || "").toLowerCase();
  if (n.includes("wifi")) return _ic("wifi");
  if (n.includes("ethernet")) return _ic("plug");
  if (n.includes("5g") || n.includes("4g") || n.includes("3g") || n.includes("cellular")) return _ic("signal");
  return _ic("globe");
}

function _buildInfoTab(report: import("../types").BugReport | null, session: StoredSession | null): string {
  // Essentials first; everything else folds into sections that say what is
  // inside, so the tab reads at a glance instead of as a 60-row dump.
  const env = report?.environment || session?.environment || captureEnvironment();
  const ctx = report?.context || {};
  const out: string[] = [];

  const top: string[] = [];
  top.push(_kvRow("URL", env.url || redactUrl(window.location.href), _ic("link")));
  top.push(_kvRow("Timestamp", new Date(env.timestamp || Date.now()).toLocaleString(), _ic("clock")));
  top.push(_kvRow("Browser", `${env.browser || ""} ${env.browserVersion || ""}`.trim(), _browserIcon(env.browser)));
  top.push(_kvRow("OS", env.os || "", _osIcon(env.os)));
  top.push(_kvRow("Viewport", env.viewport || "", _ic("ruler")));
  top.push(_kvRow("Severity (auto)", severityBadge(report?.severity || "low")));
  // Priority appears only when the tester explicitly picked one — the
  // report-level fallback (derived from severity) is not their triage call.
  if (session?.priority) top.push(_kvRow("Priority", priorityLabel(session.priority), _ic("flag")));
  const evidence = report?.evidence;
  if (evidence) top.push(_kvRow(evidence.complete ? "Captured" : "Captured (partial)", evidence.captured.join(" · ")));
  out.push(top.join(""));

  // Custom context is what the app's developers chose to attach — keep it open.
  const ctxKeys = Object.keys(ctx);
  if (ctxKeys.length > 0) {
    out.push(_infoSection(`Custom context`, String(ctxKeys.length), ctxKeys.map((k) => _kvRow(k, String(ctx[k]))).join(""), true));
  }

  const more = [
    env.startUrl ? _kvRow("Started on", env.startUrl, _ic("link")) : "",
    _kvRow("Screen", env.screenResolution || "", _ic("monitor")),
    _kvRow("Device", env.deviceType || "", _deviceIcon(env.deviceType)),
    _kvRow("Language", env.language || "", _ic("languages")),
    _kvRow("Timezone", env.timezone || "", _ic("globe")),
    _kvRow("Connection", env.connectionType || "", _connectionIcon(env.connectionType)),
    _kvRow("Session", (session?.sessionId || "").slice(0, 12), _ic("hash")),
  ].join("");
  if (more) out.push(_infoSection("More environment", "", more, false));

  // Evidence integrity (evidence-summary.ts): what this ticket can't show.
  if (evidence) {
    const gaps = [
      evidence.redacted ? _kvRow("Masked", evidence.redacted) : "",
      evidence.dropped.length ? _kvRow("Dropped", `⚠ ${evidence.dropped.join(" · ")}`) : "",
      _kvRow("Not captured", evidence.notCaptured.join(" · ")),
    ].join("");
    const hint = [
      evidence.redacted ? "masked values" : "",
      evidence.dropped.length ? `${evidence.dropped.length} dropped` : "",
    ].filter(Boolean).join(" · ");
    if (gaps) out.push(_infoSection("What's masked or missing", hint, gaps, false));
  }

  // Web Storage snapshot (sensitive values already redacted at capture).
  const storage = report?.storage;
  if (storage) {
    const area = (label: string, entries: import("../types").StorageEntry[] | undefined, dropped?: number) => {
      if (!entries || entries.length === 0) return "";
      const shown = entries.slice(0, 20);
      const rows = shown.map((e) => _kvRow(e.key, e.valueOmitted ? "(value not captured)" : e.redacted ? `🔒 ${e.value}` : e.value)).join("")
        + (entries.length > shown.length ? _kvRow("…", `+${entries.length - shown.length} more`) : "");
      return `<div class="tb-qb-sec-head">${label} (${entries.length}${dropped ? `, +${dropped} not captured` : ""})</div>${rows}`;
    };
    const counts = [
      storage.local?.length ? `${storage.local.length} local` : "",
      storage.session?.length ? `${storage.session.length} session` : "",
      storage.cookies?.length ? `${storage.cookies.length} cookie${storage.cookies.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" · ");
    // Say so explicitly when the page had nothing — an absent section reads
    // as "capture broken", not "storage empty".
    const body = counts
      ? area("localStorage", storage.local, storage.localTruncated)
        + area("sessionStorage", storage.session, storage.sessionTruncated)
        + area("Cookies", storage.cookies, storage.cookiesTruncated)
      : `<div class="tb-qb-info-empty">This page had no web storage.</div>`;
    out.push(_infoSection("Page storage & cookies", counts || "empty", body, false));
  }
  return `<div class="tb-qb-info">${out.join("")}</div>`;
}

/** A collapsible Info-tab section. `hint` (escaped) sits next to the title. */
function _infoSection(title: string, hint: string, body: string, open: boolean): string {
  return `<details class="tb-qb-acc"${open ? " open" : ""}>
    <summary class="tb-qb-acc-sum"><span class="tb-qb-acc-title">${escapeHtml(title)}</span>${hint ? `<span class="tb-qb-acc-hint">${escapeHtml(hint)}</span>` : ""}</summary>
    <div class="tb-qb-acc-body">${body}</div>
  </details>`;
}

// ── Unified Console feed (Jam-style) ────────────────────────────────────
// Merges timeline events + console logs + video markers into a single
// chronological feed, then lets the user filter by category.

interface ConsoleFeedEntry {
  timestamp: number;
  elapsedMs: number;
  cat: "console" | "navigation" | "network-error" | "user-activity" | "video";
  level: "error" | "warn" | "log" | "info" | ""; // level only for console items
  icon: string;        // svg or unicode glyph
  message: string;
  detail?: string;     // optional secondary text (e.g. URL)
  stack?: string;      // optional stack for console errors
}

const CON_ICONS = {
  videoStart: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`,
  videoStop:  `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>`,
  click:      `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 9l5 12 1.8-5.2L21 14z"/><path d="M7.2 2.2l1 2.4M2.2 7.2l2.4 1M4.6 4.6l1.8 1.8"/></svg>`,
  nav:        `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>`,
  netErr:     `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M4 12l4-4M4 12l4 4"/></svg>`,
  console:    `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`,
};

function _formatFeedElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Highlight + auto-scroll the Console feed row closest to the given
 * timestamp. Throttled internally — DOM writes only happen when the
 * active row actually changes, so the hot timeupdate path stays cheap.
 */
let _lastActiveFeedTs = -1;
function _syncConsoleFeedToTimestamp(modal: HTMLElement, ts: number): void {
  const panel = modal.querySelector<HTMLElement>('[data-panel="console"]');
  if (!panel) return;
  const rows = panel.querySelectorAll<HTMLElement>(".tb-qb-feed-row");
  if (rows.length === 0) return;
  // Pick the row with the largest timestamp <= ts (i.e., the most recent
  // entry up to "now"). Linear scan is fine — feeds rarely exceed a few
  // hundred rows.
  let activeRow: HTMLElement | null = null;
  let activeTs = -Infinity;
  rows.forEach((row) => {
    const rt = Number(row.dataset.ts);
    if (!Number.isFinite(rt)) return;
    if (rt <= ts && rt > activeTs) { activeTs = rt; activeRow = row; }
  });
  if (!activeRow || activeTs === _lastActiveFeedTs) return;
  _lastActiveFeedTs = activeTs;
  rows.forEach((row) => row.classList.toggle("tb-qb-feed-row-active", row === activeRow));
  // Scroll the active row into view only if it's off-screen — never
  // hijack the user's scroll position while they're reading.
  const row = activeRow as HTMLElement;
  const panelRect = panel.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (rowRect.top < panelRect.top || rowRect.bottom > panelRect.bottom) {
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

// Console tab shows ONLY real console output now — navigation, network
// errors, clicks/inputs and video start/stop used to be mixed in here too
// (a "unified timeline"), which is exactly the "lots of other things, not
// clean" complaint: a user scanning Console for an error had to pick it out
// of everything else that happened in the session. Those moved to the
// Actions tab (navigation, video markers) or already have their own home
// (network errors in the Network tab) — see _buildActionsTab.
function _buildConsoleFeed(report: import("../types").BugReport | null): ConsoleFeedEntry[] {
  if (!report) return [];
  const startTs = report.session?.events?.[0]?.timestamp || report.consoleLogs?.[0]?.timestamp || Date.now();
  const feed: ConsoleFeedEntry[] = [];

  // Console logs → console category (all levels)
  for (const l of report.consoleLogs || []) {
    feed.push({
      timestamp: l.timestamp,
      elapsedMs: l.timestamp - startTs,
      cat: "console",
      level: l.level,
      icon: CON_ICONS.console,
      message: l.message,
      stack: l.stack,
    });
  }
  // Fallback for older reports without consoleLogs but with consoleErrors.
  if (!report.consoleLogs?.length && report.consoleErrors?.length) {
    for (const e of report.consoleErrors) {
      feed.push({
        timestamp: e.timestamp, elapsedMs: e.timestamp - startTs,
        cat: "console", level: "error", icon: CON_ICONS.console,
        message: e.message, stack: e.stack,
      });
    }
  }

  feed.sort((a, b) => a.timestamp - b.timestamp);
  return feed;
}

function _buildConsoleTab(report: import("../types").BugReport | null): string {
  const feed = _buildConsoleFeed(report);
  if (feed.length === 0) {
    return `<div class="tb-qb-empty">No console output recorded this session</div>`;
  }

  // One category now (console only — see _buildConsoleFeed), so the old
  // category pills (navigation/network-error/user-activity/video) are gone.
  // The search box and "Errors only" toggle still work exactly as before —
  // conPanel's filter wiring tolerates there being no pills at all.
  const rows = feed.map((e) => {
    const hay = `${e.message} ${e.detail || ""} ${e.stack || ""}`.toLowerCase();
    const isErr = e.level === "error";
    const stackHtml = e.stack ? `<pre class="tb-qb-feed-stack">${escapeHtml(e.stack.split("\n").slice(0, 5).join("\n"))}</pre>` : "";
    return `<div class="tb-qb-feed-row tb-qb-feed-${e.cat}${isErr ? " tb-qb-feed-err" : ""}${e.level ? " tb-qb-feed-lvl-" + e.level : ""}" data-cat="${e.cat}" data-level="${e.level}" data-err="${isErr ? "1" : "0"}" data-ts="${e.timestamp}" data-search="${escapeHtml(hay)}" tabindex="0" role="button" title="Click to seek video to this moment">
      <span class="tb-qb-feed-time">${_formatFeedElapsed(e.elapsedMs)}</span>
      <span class="tb-qb-feed-icon" aria-hidden="true">${e.icon}</span>
      <span class="tb-qb-feed-body">
        <span class="tb-qb-feed-msg">${escapeHtml(e.message)}</span>
        ${stackHtml}
      </span>
    </div>`;
  }).join("");

  return `
    <div class="tb-qb-feed-toolbar">
      <input id="tb-qb-con-search" type="search" placeholder="Filter" aria-label="Filter console feed" class="tb-qb-net-search" />
      <label class="tb-qb-net-err-toggle"><input id="tb-qb-con-errors-only" type="checkbox" /> Errors only</label>
    </div>
    <div class="tb-qb-feed-list">${rows}</div>
  `;
}

// ── Network classification helpers ──────────────────────────────────────
// These also have inline copies in the HTML export's runtime. Keep them in
// sync — same heuristics give the same Type filters everywhere.

function _classifyRequest(url: string): "fetch" | "ws" | "js" | "css" | "media" | "font" | "doc" | "other" {
  if (!url) return "other";
  if (url.startsWith("ws://") || url.startsWith("wss://")) return "ws";
  let pathname = url;
  try { pathname = new URL(url, "http://_").pathname; } catch {}
  const ext = (pathname.toLowerCase().split(".").pop() || "").split("?")[0];
  if (["js", "mjs", "cjs"].includes(ext)) return "js";
  if (["css", "scss"].includes(ext)) return "css";
  if (["png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "svg", "mp4", "webm", "mp3", "wav", "ogg", "m4a", "mov"].includes(ext)) return "media";
  if (["woff", "woff2", "ttf", "otf", "eot"].includes(ext)) return "font";
  if (["html", "htm"].includes(ext)) return "doc";
  // Anything left is most likely an API call (we only capture via fetch/XHR
  // wrappers, so the bulk of entries land here).
  return "fetch";
}

function _extractDomain(url: string): string {
  try { return new URL(url, "http://_").hostname; } catch {}
  return "";
}

function _shortName(url: string): string {
  try {
    const u = new URL(url, "http://_");
    const parts = u.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || u.hostname;
  } catch {
    return url.split("/").filter(Boolean).pop() || url;
  }
}

function _buildNetworkTab(report: import("../types").BugReport | null): string {
  const reqs = report?.networkRequests || report?.networkErrors || [];
  if (reqs.length === 0) {
    return `<div class="tb-qb-empty">No network requests recorded this session</div>`;
  }

  // Waterfall scale — span across the earliest start to the latest end.
  const minTs = Math.min(...reqs.map(r => r.timestamp));
  const maxEnd = Math.max(...reqs.map(r => r.timestamp + (r.duration || 0)));
  const span = Math.max(1, maxEnd - minTs);

  // Count requests by type so the pill labels can show numbers like
  // DevTools (e.g., "Fetch/XHR · 12").
  const typeCounts: Record<string, number> = { all: reqs.length, fetch: 0, ws: 0, js: 0, css: 0, media: 0, font: 0, doc: 0, other: 0 };
  const classified = reqs.map((n) => {
    const t = _classifyRequest(n.url);
    typeCounts[t] = (typeCounts[t] || 0) + 1;
    return { ...n, _t: t, _dom: _extractDomain(n.url), _name: _shortName(n.url) };
  });

  const pill = (key: string, label: string) => {
    const c = typeCounts[key] || 0;
    if (key !== "all" && c === 0) return ""; // hide pills with no data
    return `<button class="tb-qb-net-pill${key === "all" ? " tb-qb-net-pill-active" : ""}" data-type="${key}">${label}${c > 0 ? `<span class="tb-qb-net-pill-n">${c}</span>` : ""}</button>`;
  };

  const rows = classified.map((n, i) => {
    // Status 0 is a failure only when it isn't unknown, aborted or opaque.
    const row = n as import("../types").NetworkRequestEntry;
    const isErr = isFailedRequest(row);
    const status = n.status !== 0 ? String(n.status)
      : isErr ? "ERR" : row.statusUnknown ? "—" : requestStatusLabel(row);
    const statusClass =
      n.status === 0 ? (isErr ? "tb-qb-net-err" : "") :
      n.status >= 500 ? "tb-qb-net-5xx" :
      n.status >= 400 ? "tb-qb-net-4xx" :
      n.status >= 300 ? "tb-qb-net-3xx" :
      n.status >= 200 ? "tb-qb-net-2xx" : "";
    const leftPct = ((n.timestamp - minTs) / span) * 100;
    const widthPct = Math.max(0.5, ((n.duration || 0) / span) * 100);
    const haystack = `${n.method} ${n.url} ${status} ${n._dom}`.toLowerCase();
    const snippet = n.response ? `<div class="tb-qb-net-snippet"><pre>${escapeHtml(n.response.slice(0, 240))}</pre></div>` : "";
    return `<details class="tb-qb-net-row" data-type="${n._t}" data-err="${isErr ? "1" : "0"}" data-search="${escapeHtml(haystack)}">
      <summary class="tb-qb-net-summary">
        <span class="tb-qb-net-c-n">${i + 1}</span>
        <span class="tb-qb-net-c-name" title="${escapeHtml(n.url)}">${escapeHtml(n._name)}</span>
        <span class="tb-qb-net-c-meth">${escapeHtml(n.method || "—")}</span>
        <span class="tb-qb-net-c-stat ${statusClass}">${status}</span>
        <span class="tb-qb-net-c-dom" title="${escapeHtml(n._dom)}">${escapeHtml(n._dom)}</span>
        <span class="tb-qb-net-c-type">${n._t}</span>
        <span class="tb-qb-net-c-time">${n.duration || 0} ms</span>
        <span class="tb-qb-net-c-wf"><span class="tb-qb-net-wf-bar ${statusClass}" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></span></span>
      </summary>
      <div class="tb-qb-net-detail">
        <div class="tb-qb-net-detail-url">${escapeHtml(n.url)}</div>
        ${snippet}
      </div>
    </details>`;
  }).join("");

  return `
    <div class="tb-qb-net-toolbar">
      <input id="tb-qb-net-search" type="search" placeholder="Filter requests" aria-label="Filter network requests" class="tb-qb-net-search" />
      <label class="tb-qb-net-err-toggle"><input id="tb-qb-net-errors-only" type="checkbox" /> Errors only</label>
    </div>
    <div class="tb-qb-net-pills">
      ${pill("all", "All")}
      ${pill("fetch", "Fetch/XHR")}
      ${pill("ws", "WS")}
      ${pill("js", "JS")}
      ${pill("css", "CSS")}
      ${pill("media", "Media")}
      ${pill("font", "Font")}
      ${pill("doc", "Doc")}
      ${pill("other", "Other")}
    </div>
    <div class="tb-qb-net-table">
      <div class="tb-qb-net-row tb-qb-net-head">
        <span class="tb-qb-net-c-n">#</span>
        <span class="tb-qb-net-c-name">Name</span>
        <span class="tb-qb-net-c-meth">Method</span>
        <span class="tb-qb-net-c-stat">Status</span>
        <span class="tb-qb-net-c-dom">Domain</span>
        <span class="tb-qb-net-c-type">Type</span>
        <span class="tb-qb-net-c-time">Time</span>
        <span class="tb-qb-net-c-wf">Waterfall</span>
      </div>
      ${rows}
    </div>
  `;
}

/** A plain timeline marker \u2014 recording start/stop today. Rendered as a
 *  lightweight row (see .tb-qb-step-row), not a chip: there's no element to
 *  preview and nothing to click into, just "this happened at this time". */
function _renderStepRow(elapsedMs: number, icon: string, message: string): string {
  return `<div class="tb-qb-step-row">
    <span class="tb-qb-step-time">${_formatFeedElapsed(elapsedMs)}</span>
    <span class="tb-qb-step-icon" aria-hidden="true">${icon}</span>
    <span class="tb-qb-step-msg">${escapeHtml(message)}</span>
  </div>`;
}

/** The Actions tab is the user's step-by-step story: clicks, typing,
 *  navigation, and now recording start/stop \u2014 interleaved by time with the
 *  richer click/input/select/submit/navigate cards (buildActionChips).
 *  Console errors and network requests are deliberately NOT here \u2014 they
 *  have their own tabs; mixing them in here was the "lots of other things,
 *  not clean" complaint this split fixes. */
function _buildActionsTab(report: import("../types").BugReport | null): string {
  const chips = report?.actionChips || [];
  const startTs = report?.session?.events?.[0]?.timestamp ?? report?.video?.startedAt ?? 0;

  const markers: { timestamp: number; html: string }[] = [];
  if (report?.video) {
    const vs = report.video.startedAt;
    markers.push({ timestamp: vs, html: _renderStepRow(vs - startTs, CON_ICONS.videoStart, "Recording started") });
    const ve = vs + report.video.durationMs;
    markers.push({ timestamp: ve, html: _renderStepRow(ve - startTs, CON_ICONS.videoStop, "Recording stopped") });
  }

  if (chips.length === 0 && markers.length === 0) {
    // Fall back to plain sessionSteps for older reports built before
    // actionChips existed at all.
    const steps = report?.sessionSteps || [];
    if (steps.length === 0) {
      return `<div class="tb-qb-empty">No actions recorded yet \u2014 click around the app to populate this</div>`;
    }
    return `<ol class="tb-qb-steps">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol>`;
  }

  const items = [
    ...chips.map((c) => ({ timestamp: c.timestamp ?? 0, html: _renderActionChip(c) })),
    ...markers,
  ].sort((a, b) => a.timestamp - b.timestamp);

  return `<div class="tb-qb-chips">${items.map((i) => i.html).join("")}</div>`;
}

/** Top of the Actions tab: how many expected-result checks the ticket has and
 *  a button to add one. Adding needs the page the bug was captured on (the
 *  picker reads the live element), so on another page the button explains. */
function _buildChecksBar(session: StoredSession | null): string {
  if (!session) return "";
  const n = session.events.filter((e) => e.type === "assertion").length;
  const lastPage = [...session.events].reverse().find((e) => e.page)?.page || "";
  const samePage = !lastPage || lastPage === window.location.pathname;
  const text = n
    ? `<span><strong>${n} check${n === 1 ? "" : "s"}</strong> · the Playwright test fails unless ${n === 1 ? "it holds" : "they hold"}</span>`
    : `<span>No checks yet · the Playwright test only proves the error is gone. Add what the page should show.</span>`;
  const btn = samePage
    ? `<button type="button" class="tb-qb-btn tb-qb-btn-ghost" data-action="add-check" title="Pick an element on the page and say what it should show">+ Add a check</button>`
    : `<button type="button" class="tb-qb-btn tb-qb-btn-ghost" data-action="add-check" disabled title="Open ${escapeHtml(lastPage)} (where this bug was captured) to add a check">+ Add a check</button>`;
  return `<div class="tb-qb-checks-bar" data-checks-bar>${text}${btn}</div>`;
}

function _renderActionChip(chip: import("../types").ActionChip): string {
  const elPreview = chip.element ? _renderElementPreview(chip.element) : "";
  const detail = chip.detail
    ? `<span class="tb-qb-chip-detail${chip.isError ? " tb-qb-chip-detail-err" : ""}">${escapeHtml(chip.detail)}</span>`
    : "";
  // Human-readable target: "Checkout" button / "Email" field / etc.
  const target = chip.target
    ? `<span class="tb-qb-chip-target"><span class="tb-qb-chip-target-name">${escapeHtml(`“${chip.target}”`)}</span>${chip.nounLabel ? ` <span class="tb-qb-chip-target-noun">${escapeHtml(chip.nounLabel)}</span>` : ""}</span>`
    : "";
  // Frustration glyph prefix when a heuristic fired on this action.
  const frust = chip.frustration
    ? `<span class="tb-qb-chip-frust tb-qb-chip-frust-${chip.frustration}" title="${chip.frustration === "rage" ? "Rage click — multiple rapid clicks on the same element" : chip.frustration === "dead" ? "Dead click — clicked again a few seconds later, as if nothing happened" : "Form abandoned — filled but never submitted"}">${chip.frustration === "rage" ? "⚡" : chip.frustration === "dead" ? "✕" : "↩"}</span>`
    : "";
  const errClass = chip.isError || chip.frustration ? "tb-qb-chip-err" : chip.kind === "check" ? "tb-qb-chip-check" : "";
  // Checks (unlike recorded steps) are the tester's own claims, so they can be taken out.
  const remove = chip.kind === "check" && chip.eventId
    ? `<button type="button" class="tb-qb-chip-x" data-action="remove-check" data-event-id="${escapeHtml(chip.eventId)}" title="Remove this check" aria-label="Remove check">×</button>`
    : "";
  return `<div class="tb-qb-chip ${errClass}">
    ${frust}
    <span class="tb-qb-chip-verb tb-qb-chip-verb-${chip.kind}">${escapeHtml(chip.verb)}</span>
    <span class="tb-qb-chip-body">${target}${elPreview}${detail}</span>
    ${remove}
  </div>`;
}

function _renderElementPreview(el: { tag: string; attrs: import("../types").ActionChipAttr[]; moreCount: number }): string {
  const attrsHtml = el.attrs.map((a) => {
    if (a.value === "") return `<span class="tb-qb-el-attr-name">${escapeHtml(a.name)}</span>`;
    return `<span class="tb-qb-el-attr-name">${escapeHtml(a.name)}</span>=<span class="tb-qb-el-attr-val">"${escapeHtml(a.value)}"</span>`;
  }).join(" ");
  const more = el.moreCount > 0
    ? ` <span class="tb-qb-el-more">+${el.moreCount} more</span>`
    : "";
  return `<span class="tb-qb-el">&lt;<span class="tb-qb-el-tag">${escapeHtml(el.tag)}</span>${attrsHtml ? " " : ""}${attrsHtml}${more}&gt;</span>`;
}

function _buildAITab(report: import("../types").BugReport | null): string {
  const rootCause = report?.rootCause;
  const aiConfig = getAIConfig();
  const hasKey = !!aiConfig && (aiConfig.provider === "ollama" || !!aiConfig.apiKey);
  const deterministic = rootCause ? `
    <div class="tb-qb-ai-card">
      <div class="tb-qb-ai-card-head">Pattern-based hint <span class="tb-qb-ai-conf tb-qb-ai-conf-${rootCause.confidence}">${rootCause.confidence}</span></div>
      <div class="tb-qb-ai-card-body">${escapeHtml(rootCause.hint)}</div>
    </div>
  ` : "";
  const providerLine = hasKey
    ? `${escapeHtml(PROVIDER_LABELS[aiConfig!.provider])} \u00B7 ${escapeHtml(aiConfig!.model)}`
    : "";
  const llmBlock = hasKey ? `
    <div class="tb-qb-ai-card" data-ai-llm-card>
      <div class="tb-qb-ai-card-head">AI Debugger <span class="tb-qb-ai-provider">${providerLine}</span></div>
      <div class="tb-qb-ai-card-body" data-ai-output><em>Runs on your own key \u2014 the report is scrubbed of secret shapes, then sent directly to ${escapeHtml(PROVIDER_LABELS[aiConfig!.provider])}. TraceBug never sees it.</em></div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="tb-qb-btn tb-qb-btn-accent" data-action="ai-generate">\u2728 Generate AI analysis</button>
        <button class="tb-qb-btn tb-qb-btn-ghost" data-action="ai-configure">Change key</button>
      </div>
    </div>
  ` : `
    <div class="tb-qb-ai-card tb-qb-ai-empty">
      <div class="tb-qb-ai-card-head">AI Debugger \u2014 BYO API key</div>
      <div class="tb-qb-ai-card-body">
        <p>Add an Anthropic, OpenAI, or local Ollama API key to enable AI-powered root cause analysis. Keys are stored on this device and sent only to the provider you pick.</p>
        <button class="tb-qb-btn tb-qb-btn-ghost" data-action="ai-configure">Configure API key</button>
      </div>
    </div>
  `;
  return deterministic + llmBlock;
}

// ── BYO-key LLM analysis wiring ────────────────────────────────────────────

type _AITabData = { report: import("../types").BugReport | null };

function _rerenderAITab(modal: HTMLElement, data: _AITabData): void {
  const panel = modal.querySelector('[data-panel="ai"]');
  if (panel) setInnerHTML(panel, _buildAITab(data.report));
}

async function _runAIAnalysis(root: HTMLElement, modal: HTMLElement, data: _AITabData): Promise<void> {
  const report = data.report;
  if (!report) { showToast("No report to analyze yet", root); return; }
  const card = modal.querySelector('[data-ai-llm-card]');
  const out = card?.querySelector<HTMLElement>('[data-ai-output]');
  const genBtn = card?.querySelector<HTMLButtonElement>('[data-action="ai-generate"]');
  if (!out) return;

  if (genBtn) { genBtn.disabled = true; genBtn.textContent = "Analyzing…"; }
  setInnerHTML(out, `<div class="tb-qb-ai-loading">${_ic("sparkles")} Running analysis on your key… this stays between your browser and the provider.</div>`);

  try {
    const result = await runLLMAnalysis(report);
    const meta = result.usage?.outputTokens
      ? `<div class="tb-qb-ai-meta">${escapeHtml(result.model)} · ${result.usage.inputTokens ?? "?"}→${result.usage.outputTokens} tokens</div>`
      : `<div class="tb-qb-ai-meta">${escapeHtml(result.model)}</div>`;
    setInnerHTML(out, `<div class="tb-qb-ai-md">${_renderMarkdownLite(result.text)}</div>${meta}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Analysis failed.";
    setInnerHTML(out, `<div class="tb-qb-ai-error">${_ic("alert")} ${escapeHtml(msg)}</div>`);
  } finally {
    if (genBtn) { genBtn.disabled = false; setInnerHTML(genBtn, `${_ic("sparkles")} Regenerate`); }
  }
}

// Minimal, safe markdown → HTML: headings, bold, inline code, fenced code,
// and bullet lists. Everything is escaped first, so model output can't inject.
function _renderMarkdownLite(md: string): string {
  const esc = (s: string) => escapeHtml(s);
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let inList = false, inCode = false;
  const codeBuf: string[] = [];
  const closeList = () => { if (inList) { html.push("</ul>"); inList = false; } };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) { html.push(`<pre class="tb-qb-ai-code">${esc(codeBuf.join("\n"))}</pre>`); codeBuf.length = 0; inCode = false; }
      else { closeList(); inCode = true; }
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }

    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      const level = Math.min(6, h[1].length + 2); // ## -> h4-ish sizing
      html.push(`<div class="tb-qb-ai-h tb-qb-ai-h${level}">${_inlineMd(h[2])}</div>`);
      continue;
    }
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) {
      if (!inList) { html.push('<ul class="tb-qb-ai-ul">'); inList = true; }
      html.push(`<li>${_inlineMd(li[1])}</li>`);
      continue;
    }
    if (line.trim() === "") { closeList(); continue; }
    closeList();
    html.push(`<p>${_inlineMd(line)}</p>`);
  }
  if (inCode && codeBuf.length) html.push(`<pre class="tb-qb-ai-code">${esc(codeBuf.join("\n"))}</pre>`);
  closeList();
  return html.join("");
}

function _inlineMd(s: string): string {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

// ── Extension mode: settings pointer instead of an in-page secret form ────
// In extension mode secrets live in chrome.storage.local and are entered in the
// extension's own options page. This modal replaces the in-page forms so no
// token — and no pre-filled input value — ever reaches the host page's DOM.
//
// Content scripts cannot call chrome.runtime.openOptionsPage(), and page-world
// code has no chrome.* at all, so the button dispatches an event the content
// script relays to the background worker, which opens the page.

function showSettingsPointerModal(root: HTMLElement, title: string, body: string): void {
  _injectStyles();
  const overlay = document.createElement("div");
  overlay.id = "tb-ext-settings-pointer";
  overlay.className = "tb-qb-pointer-overlay";

  setInnerHTML(overlay, `
    <div style="width:100%;max-width:420px;background:#11151A;border:1px solid rgba(255,92,108,0.28);border-radius:14px;box-shadow:0 24px 72px rgba(0,0,0,0.6);color:#FAFAFA;overflow:hidden">
      <div style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,0.06)">
        <div style="font-size:14px;font-weight:600;margin-bottom:4px">${_ic("plug")} ${escapeHtml(title)}</div>
        <div style="font-size:12px;color:#A1A1AA;line-height:1.45">${escapeHtml(body)}</div>
      </div>
      <div style="padding:12px 14px;display:flex;gap:8px;align-items:center;border-top:1px solid rgba(255,255,255,0.06)">
        <button data-ext-open-settings style="flex:1;padding:10px 14px;border:0;border-radius:8px;cursor:pointer;background:var(--tb-accent, #FF5C6C);color:var(--tb-on-accent, #0B0D14);font:600 13px system-ui,-apple-system,sans-serif">Open TraceBug settings</button>
        <button data-ext-close aria-label="Close" style="padding:10px 0;width:38px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 14px system-ui,-apple-system,sans-serif">✕</button>
      </div>
    </div>`);

  const host = document.getElementById(MODAL_ID) || document.body;
  host.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.querySelector<HTMLButtonElement>("[data-ext-close]")?.addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector<HTMLButtonElement>("[data-ext-open-settings]")?.addEventListener("click", () => {
    try {
      window.dispatchEvent(new CustomEvent("tracebug-open-settings"));
      showToast("Opening TraceBug settings…", root);
    } catch {
      showToast("Open TraceBug settings from the extension popup", root);
    }
    close();
  });
}

// ── BYO-key config modal ──────────────────────────────────────────────────

function showAIConfigModal(root: HTMLElement, onSaved: () => void): void {
  document.getElementById("tb-ai-config")?.remove();
  // Extension mode: never render a key field (or a pre-filled value) into the
  // host page's DOM — the site under test could read it straight out of the
  // attribute. Point at the extension's own settings page instead.
  if (isExtensionMode()) {
    showSettingsPointerModal(
      root,
      "AI Debugger",
      "Your API key is stored by the TraceBug extension, not by this website. Open TraceBug settings to add or change it.",
    );
    return;
  }
  const existing = getAIConfig();
  const provider: AIProvider = existing?.provider || "anthropic";

  _injectStyles();
  const overlay = document.createElement("div");
  overlay.id = "tb-ai-config";
  overlay.className = "tb-qb-pointer-overlay";

  setInnerHTML(overlay, `
    <div style="width:100%;max-width:460px;background:#11151A;border:1px solid rgba(255,92,108,0.28);border-radius:14px;box-shadow:0 24px 72px rgba(0,0,0,0.6);color:#FAFAFA;overflow:hidden">
      <div style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,0.06)">
        <div style="font-size:14px;font-weight:600;margin-bottom:4px">${_ic("sparkles")} AI Debugger — bring your own key</div>
        <div style="font-size:12px;color:#A1A1AA;line-height:1.45">Your key is stored only in this browser's localStorage. The report is scrubbed of secret shapes, then sent straight from your browser to the provider — TraceBug never sees it.</div>
      </div>
      <div style="padding:16px 18px;display:flex;flex-direction:column;gap:12px">
        <label style="font-size:12px;color:#A1A1AA">Provider
          <select data-ai-provider style="width:100%;margin-top:4px;padding:8px 10px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:#0B0B10;color:#FAFAFA;font:inherit;font-size:13px">
            ${(Object.keys(PROVIDER_LABELS) as AIProvider[]).map((p) => `<option value="${p}" ${p === provider ? "selected" : ""}>${escapeHtml(PROVIDER_LABELS[p])}</option>`).join("")}
          </select>
        </label>
        <label data-ai-key-wrap style="font-size:12px;color:#A1A1AA">API key
          <input data-ai-key type="password" autocomplete="off" spellcheck="false" placeholder="sk-…" value="${escapeHtml(existing?.apiKey || "")}" style="width:100%;margin-top:4px;padding:8px 10px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:#0B0B10;color:#FAFAFA;font:inherit;font-size:13px" />
        </label>
        <label style="font-size:12px;color:#A1A1AA">Model
          <input data-ai-model type="text" spellcheck="false" value="${escapeHtml(existing?.model || DEFAULT_MODELS[provider])}" style="width:100%;margin-top:4px;padding:8px 10px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:#0B0B10;color:#FAFAFA;font:inherit;font-size:13px;font-family:ui-monospace,monospace" />
          <span data-ai-model-hint style="display:block;margin-top:5px;font-size:11px;color:#64748B"></span>
        </label>
      </div>
      <div style="padding:12px 14px;display:flex;gap:8px;align-items:center;background:#11151A;border-top:1px solid rgba(255,255,255,0.06)">
        <button data-ai-save style="flex:1;padding:10px 14px;border:0;border-radius:8px;cursor:pointer;background:var(--tb-accent, #FF5C6C);color:var(--tb-on-accent, #0B0D14);font:600 13px system-ui,-apple-system,sans-serif">Save</button>
        <button data-ai-clear style="padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 13px system-ui,-apple-system,sans-serif">Remove key</button>
        <button data-ai-close aria-label="Close" style="padding:10px 0;width:38px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 14px system-ui,-apple-system,sans-serif">✕</button>
      </div>
    </div>`);

  const host = document.getElementById(MODAL_ID) || document.body;
  host.appendChild(overlay);

  const providerEl = overlay.querySelector<HTMLSelectElement>("[data-ai-provider]")!;
  const keyEl = overlay.querySelector<HTMLInputElement>("[data-ai-key]")!;
  const keyWrap = overlay.querySelector<HTMLElement>("[data-ai-key-wrap]")!;
  const modelEl = overlay.querySelector<HTMLInputElement>("[data-ai-model]")!;
  const hintEl = overlay.querySelector<HTMLElement>("[data-ai-model-hint]")!;

  function syncProviderUI() {
    const p = providerEl.value as AIProvider;
    keyWrap.style.display = p === "ollama" ? "none" : "";
    if (p === "anthropic") {
      hintEl.textContent = "Tiers: " + ANTHROPIC_MODEL_CHOICES.map((c) => c.id).join(" / ");
    } else if (p === "openai") {
      hintEl.textContent = "e.g. gpt-4o, gpt-4o-mini";
    } else {
      hintEl.textContent = "Local model tag, e.g. llama3.1 (Ollama must be running with CORS allowed).";
    }
  }
  providerEl.addEventListener("change", () => {
    modelEl.value = DEFAULT_MODELS[providerEl.value as AIProvider];
    syncProviderUI();
  });
  syncProviderUI();

  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector("[data-ai-close]")?.addEventListener("click", close);
  overlay.querySelector("[data-ai-clear]")?.addEventListener("click", () => {
    clearAIConfig();
    showToast("AI key removed", root);
    close();
    onSaved();
  });
  overlay.querySelector("[data-ai-save]")?.addEventListener("click", () => {
    const p = providerEl.value as AIProvider;
    const cfg: AIConfig = { provider: p, apiKey: keyEl.value.trim(), model: modelEl.value.trim() || DEFAULT_MODELS[p] };
    if (p !== "ollama" && !cfg.apiKey) { showToast("Enter an API key", root); keyEl.focus(); return; }
    setAIConfig(cfg);
    showToast("✓ AI provider saved", root);
    close();
    onSaved();
  });
}

function showIntegrationsConfigModal(root: HTMLElement, onSaved: () => void): void {
  document.getElementById("tb-int-config")?.remove();
  // Extension mode: see showAIConfigModal — no token fields in page DOM.
  // NOTE: this is the ONLY "Configure integrations" entry point guarded below.
  // The similarly-named buttons in src/dashboard.ts's Export tab ("Copy GitHub
  // Issue" / "Copy Jira Ticket") are a separate, older, copy-to-clipboard-only
  // surface with no token fields at all — if a token form is ever seen outside
  // this modal, it is not this code path; look at dashboard.ts instead.
  if (isExtensionMode()) {
    showSettingsPointerModal(
      root,
      "Integrations",
      "Your GitHub, Linear and Slack tokens are stored by the TraceBug extension, not by this website. Open TraceBug settings to add or change them.",
    );
    return;
  }
  const cfg = getIntegrationsConfig();

  _injectStyles();
  const overlay = document.createElement("div");
  overlay.id = "tb-int-config";
  overlay.className = "tb-qb-pointer-overlay";

  const fld = "width:100%;margin-top:4px;padding:8px 10px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:#0B0B10;color:#FAFAFA;font:inherit;font-size:13px";
  const lbl = "font-size:12px;color:#A1A1AA";

  setInnerHTML(overlay, `
    <div style="width:100%;max-width:480px;max-height:88vh;overflow:auto;background:#11151A;border:1px solid rgba(255,92,108,0.28);border-radius:14px;box-shadow:0 24px 72px rgba(0,0,0,0.6);color:#FAFAFA">
      <div style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,0.06)">
        <div style="font-size:14px;font-weight:600;margin-bottom:4px">${_ic("plug")} Integrations — bring your own token</div>
        <div style="font-size:12px;color:#A1A1AA;line-height:1.45">Tokens are stored only in this browser's localStorage. Issues are created by calling the provider directly from your browser — TraceBug has no backend in the path. Fill in only the providers you use.</div>
      </div>
      <div style="padding:16px 18px;display:flex;flex-direction:column;gap:16px">
        <div>
          <div style="font-size:12px;font-weight:600;color:#FAFAFA;margin-bottom:6px">GitHub</div>
          <label style="${lbl}">Personal access token (repo scope)
            <input data-int-gh-token type="password" autocomplete="off" spellcheck="false" placeholder="ghp_…" value="${escapeHtml(cfg.github?.token || "")}" style="${fld}" /></label>
          <label style="${lbl};display:block;margin-top:8px">Repository (owner/repo)
            <input data-int-gh-repo type="text" spellcheck="false" placeholder="acme/app" value="${escapeHtml(cfg.github?.repo || "")}" style="${fld}" /></label>
          <label style="${lbl};display:block;margin-top:8px">Labels (comma-separated, optional)
            <input data-int-gh-labels type="text" spellcheck="false" placeholder="bug, tracebug" value="${escapeHtml((cfg.github?.labels || []).join(", "))}" style="${fld}" /></label>
        </div>
        <div>
          <div style="font-size:12px;font-weight:600;color:#FAFAFA;margin-bottom:6px">Linear</div>
          <label style="${lbl}">Personal API key
            <input data-int-ln-key type="password" autocomplete="off" spellcheck="false" placeholder="lin_api_…" value="${escapeHtml(cfg.linear?.apiKey || "")}" style="${fld}" /></label>
          <label style="${lbl};display:block;margin-top:8px">Team ID
            <input data-int-ln-team type="text" spellcheck="false" placeholder="team UUID" value="${escapeHtml(cfg.linear?.teamId || "")}" style="${fld}" /></label>
        </div>
        <div>
          <div style="font-size:12px;font-weight:600;color:#FAFAFA;margin-bottom:6px">Slack</div>
          <label style="${lbl}">Incoming webhook URL
            <input data-int-sl-hook type="password" autocomplete="off" spellcheck="false" placeholder="https://hooks.slack.com/services/…" value="${escapeHtml(cfg.slack?.webhookUrl || "")}" style="${fld}" /></label>
        </div>
      </div>
      <div style="padding:12px 14px;display:flex;gap:8px;align-items:center;background:#11151A;border-top:1px solid rgba(255,255,255,0.06)">
        <button data-int-save style="flex:1;padding:10px 14px;border:0;border-radius:8px;cursor:pointer;background:var(--tb-accent, #FF5C6C);color:var(--tb-on-accent, #0B0D14);font:600 13px system-ui,-apple-system,sans-serif">Save</button>
        <button data-int-clear style="padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 13px system-ui,-apple-system,sans-serif">Remove all</button>
        <button data-int-close aria-label="Close" style="padding:10px 0;width:38px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 14px system-ui,-apple-system,sans-serif">✕</button>
      </div>
    </div>`);

  const host = document.getElementById(MODAL_ID) || document.body;
  host.appendChild(overlay);

  const val = (sel: string) => overlay.querySelector<HTMLInputElement>(sel)?.value.trim() || "";
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector("[data-int-close]")?.addEventListener("click", close);
  overlay.querySelector("[data-int-clear]")?.addEventListener("click", () => {
    clearIntegrationsConfig();
    showToast("Integrations removed", root);
    close();
    onSaved();
  });
  overlay.querySelector("[data-int-save]")?.addEventListener("click", () => {
    const next: IntegrationsConfig = {};
    const ghToken = val("[data-int-gh-token]"), ghRepo = val("[data-int-gh-repo]");
    if (ghToken && ghRepo) {
      const labels = val("[data-int-gh-labels]").split(",").map((s) => s.trim()).filter(Boolean);
      next.github = { token: ghToken, repo: ghRepo, labels: labels.length ? labels : undefined };
    }
    const lnKey = val("[data-int-ln-key]"), lnTeam = val("[data-int-ln-team]");
    if (lnKey && lnTeam) next.linear = { apiKey: lnKey, teamId: lnTeam };
    const slHook = val("[data-int-sl-hook]");
    if (slHook) next.slack = { webhookUrl: slHook };
    setIntegrationsConfig(next);
    showToast("✓ Integrations saved", root);
    close();
    onSaved();
  });
}

function _styleSummaryLine(s: import("../style-evidence").StyleEvidence): string {
  try { return "Styles: " + formatStyleSummary(s); } catch { return "Styles captured"; }
}

function _styleDetails(s: import("../style-evidence").StyleEvidence): string {
  const rows: string[] = [];
  const add = (group: string, obj: Record<string, string>) => {
    for (const [k, v] of Object.entries(obj)) rows.push(`${group}.${k}: ${v}`);
  };
  try {
    add("font", s.typography as unknown as Record<string, string>);
    add("color", s.colors as unknown as Record<string, string>);
    add("box", s.box as unknown as Record<string, string>);
    add("layout", s.layout as unknown as Record<string, string>);
    if (s.contrast) {
      rows.push(`contrast: ${s.contrast.ratio}:1 (${s.contrast.aa ? "passes" : "FAILS"} WCAG AA) — ${s.contrast.foreground} on ${s.contrast.background}`);
    }
    for (const h of s.spacing ?? []) rows.push(`layout hint: ${h}`);
  } catch {}
  return rows.join("\n");
}

function _buildAnnotationsTab(session: StoredSession | null): string {
  const sessAnn = session?.annotations || [];
  let els: import("../types").ElementAnnotation[] = [];
  let regions: import("../types").DrawRegion[] = [];
  try { els = getElementAnnotations(); } catch {}
  try { regions = getDrawRegions(); } catch {}
  if (sessAnn.length === 0 && els.length === 0 && regions.length === 0) {
    return `<div class="tb-qb-empty">No notes yet \u2014 annotate a screenshot to add notes here</div>`;
  }
  const sessHtml = sessAnn.length > 0 ? `
    <div class="tb-qb-sec-head">Comments (${sessAnn.length})</div>
    ${sessAnn.map((a) => `
      <div class="tb-qb-note tb-qb-note-${a.severity}">
        <div class="tb-qb-note-sev">${escapeHtml(a.severity)}</div>
        <div class="tb-qb-note-text">${escapeHtml(a.text || "")}</div>
        ${a.expected ? `<div class="tb-qb-note-line"><strong>Expected:</strong> ${escapeHtml(a.expected)}</div>` : ""}
        ${a.actual ? `<div class="tb-qb-note-line"><strong>Actual:</strong> ${escapeHtml(a.actual)}</div>` : ""}
      </div>
    `).join("")}
  ` : "";
  const elHtml = els.length > 0 ? `
    <div class="tb-qb-sec-head">Element markup (${els.length})</div>
    ${els.map((e) => `
      <div class="tb-qb-note tb-qb-note-${e.severity}">
        <div class="tb-qb-note-sev">${escapeHtml(e.intent)} \u00b7 ${escapeHtml(e.severity)}</div>
        <div class="tb-qb-note-text">${escapeHtml(e.comment || "")}</div>
        <div class="tb-qb-note-line"><code>${escapeHtml(e.selector)}</code> \u2014 ${escapeHtml((e.innerText || "").slice(0, 60))}</div>
        ${e.component && formatComponentLine(e.component) ? `<div class="tb-qb-note-line"><code>${escapeHtml(formatComponentLine(e.component))}</code></div>` : ""}
        ${e.styles ? `
        <details class="tb-qb-note-styles">
          <summary>${escapeHtml(_styleSummaryLine(e.styles))}</summary>
          <pre class="tb-qb-note-styles-pre">${escapeHtml(_styleDetails(e.styles))}</pre>
        </details>` : ""}
      </div>
    `).join("")}
  ` : "";
  const regionHtml = regions.length > 0 ? `
    <div class="tb-qb-sec-head">Draw regions (${regions.length})</div>
    ${regions.map((r) => `
      <div class="tb-qb-note">
        <div class="tb-qb-note-sev">${escapeHtml(r.shape)}</div>
        <div class="tb-qb-note-text">${escapeHtml(r.comment || "")}</div>
      </div>
    `).join("")}
  ` : "";
  return sessHtml + elHtml + regionHtml;
}

function _injectStyles(): void {
  if (document.getElementById("tracebug-qb-styles")) return;
  const style = createStyleTag("tracebug-qb-styles");
  style.textContent = `
    ${tbIsolationCss(`#${MODAL_ID}`)}
    @keyframes tracebug-qb-fade-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes tracebug-qb-slide-up { from { opacity: 0; transform: translateY(12px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    /* Honor reduced-motion: disable the entrance + spinner animations (WCAG 2.3.3). */
    @media (prefers-reduced-motion: reduce) {
      #${MODAL_ID}, #${MODAL_ID} * { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
    }

    /* Shared by the settings-pointer / AI-config / integrations pop-ins
       below — same CSP reasoning as .tb-qb-overlay above. Not scoped under
       #${MODAL_ID}: these can attach directly to document.body too. */
    .tb-qb-offscreen-ta { position: fixed; left: -9999px; top: 0; }

    .tb-qb-pointer-overlay {
      position: fixed; inset: 0; z-index: 2147483647;
      background: rgba(5,7,12,0.65); backdrop-filter: blur(4px);
      display: flex; align-items: center; justify-content: center;
      padding: 20px; font-family: system-ui, -apple-system, sans-serif;
    }

    /* ── Modal shell ─────────────────────────────────── */
    /* Was two setInlineStyle() calls — moved here because a page's CSP can
       enforce a nonce-only style-src (no 'unsafe-inline'), which blocks an
       inline style attribute outright and has no nonce/hash escape for it
       (that's spec'd, not a bug to work around): confirmed on a real page,
       the overlay silently got appended with no positioning at all, so the
       ticket modal never visibly appeared — "click Stop, nothing happens". */
    #${MODAL_ID}.tb-qb-overlay {
      position: fixed; inset: 0; z-index: 2147483647;
      display: flex; align-items: center; justify-content: center;
      padding: 20px; pointer-events: auto;
      animation: tracebug-qb-fade-in 0.15s ease;
    }
    /* The dim + blur sit on a layer BEHIND the dialog, not on the overlay
       itself: a filter on an ancestor makes IntersectionObserver v2 report the
       in-page Create panel (an extension frame in the ticket) as "not
       visible", and its Create button only arms when visible. Same look. */
    #${MODAL_ID}.tb-qb-overlay::before {
      content: ""; position: absolute; inset: 0; z-index: 0;
      background: rgba(0,0,0,0.75); backdrop-filter: blur(6px);
    }
    #${MODAL_ID}.tb-qb-overlay > * { position: relative; z-index: 1; }
    #${MODAL_ID} .tb-qb-shell {
      background: var(--tb-bg-secondary, #11151A);
      border: 1px solid var(--tb-border, #1F2630);
      border-radius: var(--tb-radius-lg, 16px);
      width: 100%; max-width: 1180px; max-height: 92vh;
      display: flex; flex-direction: column;
      font-family: var(--tb-font-family, system-ui, -apple-system, sans-serif);
      color: var(--tb-text-primary, #FAFAFA);
      box-shadow: var(--tb-shadow-lg, 0 20px 60px rgba(0,0,0,0.5));
      animation: tracebug-qb-slide-up 0.2s ease;
      overflow: hidden;
    }
    #${MODAL_ID} { font-family: var(--tb-font-family); -webkit-font-smoothing: antialiased; }
    #${MODAL_ID} * { box-sizing: border-box; }
    #${MODAL_ID} .tb-qb-player-host { background: #0B0B10; }
    #${MODAL_ID} .tb-qb-player-iframe { display: block; width: 100%; aspect-ratio: 16/9; border: 0; background: #0B0B10; }

    /* ── Focus ring (shadcn new-york: ring-2 ring-primary/60 ring-offset-2) ──
       One consistent keyboard-focus treatment for every interactive element:
       a 2px bg-colored offset, then the primary ring. Mouse clicks don't get
       it (:focus-visible), matching shadcn. */
    #${MODAL_ID} button:focus-visible,
    #${MODAL_ID} a:focus-visible,
    #${MODAL_ID} input:focus-visible,
    #${MODAL_ID} select:focus-visible,
    #${MODAL_ID} textarea:focus-visible,
    #${MODAL_ID} [tabindex]:focus-visible {
      outline: none;
      box-shadow: 0 0 0 2px var(--tb-bg-primary), 0 0 0 4px var(--tb-ring);
      border-radius: var(--tb-radius-sm);
    }

    /* ── Header ─────────────────────────────────────── */
    #${MODAL_ID} .tb-qb-header { display:flex; align-items:center; gap:12px; padding:16px 22px; border-bottom:1px solid var(--tb-border); flex-shrink:0; background:var(--tb-bg-primary); }
    #${MODAL_ID} .tb-qb-logo { font-size:20px; line-height:1; }
    #${MODAL_ID} .tb-qb-titleblock { flex:1 1 auto; min-width:120px; }
    #${MODAL_ID} .tb-qb-titletext { font-size:15px; font-weight:600; color:var(--tb-text-primary); letter-spacing:-0.01em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    #${MODAL_ID} .tb-qb-sub { font-size:11px; color:var(--tb-text-muted); margin-top:3px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    #${MODAL_ID} .tb-qb-sev { font-size:10px; font-weight:700; letter-spacing:.5px; text-transform:uppercase; padding:5px 10px; border-radius:999px; white-space:nowrap; }
    /* Sized here, not left to the page: a host rule like select{width:100%} (app.netlify.com)
       stretched it across the header and squeezed the title to one word per line. */
    #${MODAL_ID} .tb-qb-priority { flex:0 0 auto; width:auto; min-width:0; max-width:220px; height:auto; margin:0; font-size:11px; font-weight:600; padding:5px 8px; border-radius:8px; background:var(--tb-btn-hover); color:var(--tb-text-primary); border:1px solid var(--tb-border); cursor:pointer; }
    #${MODAL_ID} .tb-qb-header > button { flex:0 0 auto; }
    #${MODAL_ID} .tb-qb-close { background:transparent; border:none; color:var(--tb-text-muted); cursor:pointer; font-size:16px; width:30px; height:30px; border-radius:8px; display:inline-flex; align-items:center; justify-content:center; transition:background 0.15s, color 0.15s; }
    #${MODAL_ID} .tb-qb-close:hover { background:var(--tb-btn-hover); color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-theme-toggle { background:transparent; border:1px solid var(--tb-border); color:var(--tb-text-muted); cursor:pointer; font-size:13px; width:30px; height:30px; border-radius:8px; display:inline-flex; align-items:center; justify-content:center; transition:all 0.15s; }
    #${MODAL_ID} .tb-qb-theme-toggle:hover { background:var(--tb-btn-hover); color:var(--tb-text-primary); border-color:var(--tb-border-hover); }

    /* ── Two-pane body ────────────────────────────── */
    #${MODAL_ID} .tb-qb-body { flex:1; display:grid; grid-template-columns:minmax(0, 1.55fr) minmax(340px, 1fr); gap:0; overflow:hidden; min-height:0; background:var(--tb-bg-primary); }
    @media (max-width: 920px) { #${MODAL_ID} .tb-qb-body { grid-template-columns:1fr; } }
    #${MODAL_ID} .tb-qb-left { padding:20px 22px; overflow-y:auto; min-width:0; border-right:1px solid var(--tb-border); }
    #${MODAL_ID} .tb-qb-right { display:flex; flex-direction:column; min-width:0; overflow:hidden; background:var(--tb-bg-secondary); }

    /* ── Left pane ──────────────────────────────────── */
    #${MODAL_ID} .tb-qb-lbl-row { display:flex; align-items:center; gap:8px; margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-lbl { font-size:12px; color:var(--tb-text-secondary); display:block; margin-bottom:10px; text-transform:uppercase; letter-spacing:0.5px; font-weight:700; }
    #${MODAL_ID} .tb-qb-input { width:100%; background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); color:var(--tb-text-primary); padding:10px 14px; font-size:14px; font-weight:500; font-family:inherit; margin-bottom:14px; outline:none; transition:border-color 0.15s, box-shadow 0.15s; }
    #${MODAL_ID} .tb-qb-input:hover { border-color:var(--tb-border-hover); }
    #${MODAL_ID} .tb-qb-preview { position:relative; border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); overflow:hidden; margin-bottom:8px; background:#000; display:flex; align-items:center; justify-content:center; }
    #${MODAL_ID} .tb-qb-primary-edit { position:absolute; top:10px; right:10px; display:inline-flex; align-items:center; gap:6px; background:rgba(255,92,108,0.85); color:#fff; border:1px solid rgba(255,255,255,0.18); border-radius:var(--tb-radius-sm); padding:6px 11px; font-size:12px; font-weight:600; cursor:pointer; font-family:inherit; backdrop-filter:blur(6px); transition:filter 0.15s, transform 0.1s; box-shadow:0 4px 14px rgba(0,0,0,0.35); }
    #${MODAL_ID} .tb-qb-primary-edit:hover { filter:brightness(1.1); transform:translateY(-1px); }
    #${MODAL_ID} .tb-qb-primary-edit svg { flex-shrink:0; }
    #${MODAL_ID} .tb-qb-preview-empty { flex-direction:column; gap:12px; padding:30px 16px; font-size:12px; color:var(--tb-text-muted); background:var(--tb-bg-secondary); border-style:dashed; }
    #${MODAL_ID} .tb-qb-empty-shot { display:inline-flex; align-items:center; gap:7px; background:var(--tb-accent); color:var(--tb-on-accent); border:none; border-radius:var(--tb-radius-sm); padding:7px 14px; font-size:12.5px; font-weight:600; cursor:pointer; font-family:inherit; transition:filter 0.15s; }
    #${MODAL_ID} .tb-qb-empty-shot:hover { filter:brightness(1.1); }
    #${MODAL_ID} .tb-qb-empty-shot svg { flex-shrink:0; }
    #${MODAL_ID} .tb-qb-grab-frame { position:absolute; top:10px; right:10px; z-index:2; display:inline-flex; align-items:center; gap:6px; background:rgba(11,11,15,0.74); color:#fff; border:1px solid rgba(255,255,255,0.2); border-radius:var(--tb-radius-sm); padding:6px 11px; font-size:12px; font-weight:600; cursor:pointer; font-family:inherit; backdrop-filter:blur(6px); transition:filter 0.15s, transform 0.1s; box-shadow:0 4px 14px rgba(0,0,0,0.4); }
    #${MODAL_ID} .tb-qb-grab-frame:hover { filter:brightness(1.25); transform:translateY(-1px); }
    #${MODAL_ID} .tb-qb-grab-frame svg { flex-shrink:0; }
    #${MODAL_ID} .tb-qb-video { display:block; width:100%; max-height:380px; background:#000; }
    #${MODAL_ID} .tb-qb-unattached-x { float:right; margin:-4px -6px 0 8px; display:inline-flex; padding:4px; border:0; border-radius:6px; background:transparent; color:var(--tb-text-secondary,#9aa0aa); cursor:pointer; }
    #${MODAL_ID} .tb-qb-unattached-x:hover { background:var(--tb-border,rgba(255,255,255,0.08)); color:var(--tb-text-primary,#e0e0e0); }
    #${MODAL_ID} .tb-qb-unattached { margin:10px 0; padding:10px 12px; border-radius:10px; border:1px solid var(--tb-border-hover,#3a3a5e); background:var(--tb-bg-secondary,rgba(255,255,255,0.04)); font-size:12.5px; line-height:1.5; }
    #${MODAL_ID} .tb-qb-unattached-row { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
    #${MODAL_ID} .tb-qb-img { display:block; max-width:100%; max-height:380px; width:auto; margin:0 auto; }
    ${trimBarCss(`#${MODAL_ID}`)}
    #${MODAL_ID} .tb-qb-vidmeta { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:11px; color:var(--tb-text-muted); margin-bottom:12px; }
    #${MODAL_ID} .tb-qb-imgmeta { font-size:11px; color:var(--tb-text-muted); margin-bottom:12px; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-btn-sm { background:transparent; color:var(--tb-text-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:5px 10px; cursor:pointer; font-size:11px; font-weight:500; font-family:inherit; transition:all 0.15s; }
    #${MODAL_ID} .tb-qb-btn-sm:hover { background:var(--tb-btn-hover); color:var(--tb-text-primary); border-color:var(--tb-border-hover); }
    /* Oversize-export notice (Phase 6). Amber, not red: the export still
       works, it is just awkward to attach anywhere. */
    #${MODAL_ID} .tb-qb-size-warn { margin:8px 0 0; padding:9px 11px; background:rgba(180,83,9,0.12); border:1px solid rgba(180,83,9,0.28); border-radius:var(--tb-radius-sm); font-size:11.5px; line-height:1.5; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-size-warn strong { color:var(--tb-text-primary); font-weight:650; }
    #${MODAL_ID} .tb-qb-size-acts { display:flex; flex-wrap:wrap; gap:6px; margin-top:7px; }
    #${MODAL_ID} .tb-qb-size-act { background:var(--tb-bg-primary); color:var(--tb-text-primary); border:1px solid var(--tb-border); border-radius:6px; padding:4px 9px; font-size:11px; font-weight:600; font-family:inherit; cursor:pointer; }
    #${MODAL_ID} .tb-qb-size-act:hover { border-color:var(--tb-accent); color:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-btn-dl { background:var(--tb-accent); color:var(--tb-on-accent); border:1px solid var(--tb-accent); border-radius:var(--tb-radius-sm); padding:5px 10px; cursor:pointer; font-size:11px; font-weight:600; font-family:inherit; transition:filter 0.15s; display:inline-flex; align-items:center; gap:5px; }
    #${MODAL_ID} .tb-qb-btn-dl:hover { filter:brightness(1.1); }
    #${MODAL_ID} .tb-qb-scrubber-wrap { margin-bottom:14px; }
    /* Screenshot strip — count header + thumbs with delete + annotate */
    #${MODAL_ID} .tb-qb-ss-header { display:flex; align-items:center; gap:10px; margin-bottom:8px; font-size:11px; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-ss-count { font-weight:600; color:var(--tb-text-primary); letter-spacing:-0.01em; }
    #${MODAL_ID} .tb-qb-ss-hint { color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-ss-add { margin-left:auto; display:inline-flex; align-items:center; gap:5px; background:var(--tb-accent-soft, rgba(255,92,108,0.15)); color:var(--tb-accent); border:1px solid var(--tb-accent); border-radius:var(--tb-radius-sm); padding:4px 10px; font-size:11px; font-weight:600; cursor:pointer; font-family:inherit; transition:filter 0.15s; }
    /* Only the FIRST trailing button absorbs the free space. Without this the
       second one ("Download") takes a margin-left:auto of its own and the two
       split the gap between them — "Add page shot" ends up stranded mid-row
       instead of sitting next to Download at the right edge. */
    #${MODAL_ID} .tb-qb-ss-add + .tb-qb-ss-add { margin-left:0; }
    #${MODAL_ID} .tb-qb-ss-add svg { flex-shrink:0; }
    #${MODAL_ID} .tb-qb-ss-add:hover { filter:brightness(1.15); }
    #${MODAL_ID} .tb-qb-thumbs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
    #${MODAL_ID} .tb-qb-thumb-wrap { position:relative; }
    #${MODAL_ID} .tb-qb-thumb-wrap:hover .tb-qb-thumb-del { opacity:1; transform:scale(1); }
    #${MODAL_ID} .tb-qb-thumb-wrap:hover .tb-qb-thumb-edit { opacity:1; }
    #${MODAL_ID} .tb-qb-thumb { position:relative; padding:0; border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); overflow:hidden; cursor:pointer; background:var(--tb-bg-secondary); width:84px; height:60px; transition:border-color 0.15s, transform 0.1s; display:block; }
    #${MODAL_ID} .tb-qb-thumb:hover { border-color:var(--tb-accent); transform:translateY(-1px); }
    #${MODAL_ID} .tb-qb-thumb img { width:100%; height:100%; object-fit:cover; display:block; }
    #${MODAL_ID} .tb-qb-thumb-num { position:absolute; top:3px; left:3px; font-size:9px; font-weight:700; color:#fff; text-shadow:0 1px 2px rgba(0,0,0,0.7); background:rgba(0,0,0,0.6); border-radius:3px; padding:1px 5px; }
    #${MODAL_ID} .tb-qb-thumb-edit { position:absolute; bottom:3px; right:4px; font-size:11px; color:#fff; background:rgba(0,0,0,0.6); border-radius:3px; padding:0 4px; opacity:0; transition:opacity 0.15s; line-height:1.4; }
    #${MODAL_ID} .tb-qb-thumb-del { position:absolute; top:-6px; right:-6px; width:18px; height:18px; border-radius:50%; background:var(--tb-error, #ef4444); color:#fff; border:2px solid var(--tb-bg, #11151A); cursor:pointer; font-size:10px; font-weight:700; line-height:1; padding:0; display:flex; align-items:center; justify-content:center; opacity:0; transform:scale(0.85); transition:opacity 0.15s, transform 0.15s, filter 0.15s; font-family:inherit; }
    #${MODAL_ID} .tb-qb-thumb-del:hover { filter:brightness(1.1); }
    #${MODAL_ID} .tb-qb-thumb-del:focus-visible { opacity:1; transform:scale(1); outline:2px solid var(--tb-accent); outline-offset:2px; }
    #${MODAL_ID} .tb-qb-comments { display:flex; flex-direction:column; gap:4px; margin-bottom:14px; max-height:160px; overflow-y:auto; padding-right:4px; }
    #${MODAL_ID} .tb-qb-comment { display:flex; align-items:flex-start; gap:10px; background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:8px 10px; color:var(--tb-text-primary); font-family:inherit; font-size:12px; text-align:left; cursor:pointer; line-height:1.4; transition:border-color 0.15s, background 0.15s; }
    #${MODAL_ID} .tb-qb-comment:hover { background:var(--tb-bg-elevated); border-color:var(--tb-border-hover); }
    #${MODAL_ID} .tb-qb-comment-ts { font-variant-numeric:tabular-nums; font-weight:600; color:var(--tb-accent); min-width:42px; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-comment-tx { flex:1; }
    ${mdViewCss(`#${MODAL_ID}`)}
    #${MODAL_ID} .tb-qb-desc-wrap { margin-top:8px; border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); background:var(--tb-bg-secondary); }
    #${MODAL_ID} .tb-qb-desc-wrap[open] { background:var(--tb-bg-primary); }
    #${MODAL_ID} .tb-qb-desc-summary { padding:10px 14px; font-size:11px; color:var(--tb-text-muted); cursor:pointer; text-transform:uppercase; letter-spacing:0.6px; font-weight:700; user-select:none; transition:color 0.15s; }
    #${MODAL_ID} .tb-qb-desc-summary:hover { color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-textarea { width:100%; min-height:160px; background:var(--tb-bg-primary); border:none; border-top:1px solid var(--tb-border); border-radius:0 0 var(--tb-radius-md) var(--tb-radius-md); color:var(--tb-text-primary); padding:12px 14px; font-size:13px; font-family:var(--tb-font-mono); resize:vertical; outline:none; line-height:1.6; }

    /* ── Right pane: tabs ────────────────────────────── */
    #${MODAL_ID} .tb-qb-tabstrip { display:flex; flex-direction:row; gap:0; padding:0 12px; background:var(--tb-bg-secondary); border-bottom:1px solid var(--tb-border); overflow-x:auto; flex-shrink:0; }
    #${MODAL_ID} .tb-qb-tab { display:inline-flex; align-items:center; gap:7px; padding:14px 14px 12px; border:none; background:transparent; color:var(--tb-text-muted); cursor:pointer; font-size:13px; font-weight:600; font-family:inherit; border-bottom:2px solid transparent; white-space:nowrap; transition:color 0.15s, border-color 0.15s; letter-spacing:-0.01em; margin-bottom:-1px; }
    #${MODAL_ID} .tb-qb-tab:hover { color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-tab-active { color:var(--tb-text-primary); border-bottom-color:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-tab-badge { font-size:10px; font-weight:700; padding:1px 7px; border-radius:999px; background:var(--tb-accent-subtle); color:var(--tb-accent); line-height:1.4; min-width:18px; text-align:center; }
    #${MODAL_ID} .tb-qb-tab-active .tb-qb-tab-badge { background:var(--tb-accent); color:var(--tb-on-accent); }
    #${MODAL_ID} .tb-qb-tabpanels { flex:1; overflow-y:auto; padding:18px 20px; min-height:0; }
    #${MODAL_ID} .tb-qb-panel { display:none; animation:tracebug-qb-fade-in 0.18s ease; }
    #${MODAL_ID} .tb-qb-panel-active { display:block; }

    /* ── Tab content ─────────────────────────────────── */
    #${MODAL_ID} .tb-qb-empty { font-size:13px; color:var(--tb-text-muted); padding:32px 16px; text-align:center; border:1px dashed var(--tb-border); border-radius:var(--tb-radius-md); }
    #${MODAL_ID} .tb-qb-acc { margin-top:10px; border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); background:var(--tb-bg-primary); }
    #${MODAL_ID} .tb-qb-acc:first-of-type { margin-top:14px; }
    #${MODAL_ID} .tb-qb-acc-sum { display:flex; align-items:center; gap:8px; padding:9px 12px; cursor:pointer; list-style:none; font-size:12px; font-weight:600; color:var(--tb-text-primary); user-select:none; }
    #${MODAL_ID} .tb-qb-acc-sum::-webkit-details-marker { display:none; }
    #${MODAL_ID} .tb-qb-acc-sum::before { content:""; width:6px; height:6px; border-right:1.5px solid var(--tb-text-muted); border-bottom:1.5px solid var(--tb-text-muted); transform:rotate(-45deg); transition:transform 0.15s; flex-shrink:0; margin-right:2px; }
    #${MODAL_ID} .tb-qb-acc[open] > .tb-qb-acc-sum::before { transform:rotate(45deg); }
    #${MODAL_ID} .tb-qb-acc-sum:hover { background:var(--tb-bg-secondary); border-radius:var(--tb-radius-md); }
    #${MODAL_ID} .tb-qb-acc-hint { margin-left:auto; font-size:11px; font-weight:500; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-acc-body { padding:2px 12px 12px; border-top:1px solid var(--tb-border); }
    #${MODAL_ID} .tb-qb-acc-body > .tb-qb-sec-head:first-child { margin-top:10px; }
    #${MODAL_ID} .tb-qb-info-empty { padding:10px 0 0; font-size:12px; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-sec-head { font-size:10px; color:var(--tb-text-muted); text-transform:uppercase; letter-spacing:0.6px; font-weight:700; margin:18px 0 8px; }
    #${MODAL_ID} .tb-qb-sec-head:first-child { margin-top:0; }
    #${MODAL_ID} .tb-qb-info { display:flex; flex-direction:column; gap:5px; }
    #${MODAL_ID} .tb-qb-kv { display:flex; gap:12px; padding:8px 12px; background:var(--tb-bg-primary); border:1px solid var(--tb-border-subtle); border-radius:var(--tb-radius-sm); transition:border-color 0.15s; overflow-x:auto; }
    #${MODAL_ID} .tb-qb-kv:hover { border-color:var(--tb-border); }
    #${MODAL_ID} .tb-qb-kv-k { font-size:11px; color:var(--tb-text-muted); min-width:98px; text-transform:uppercase; letter-spacing:0.5px; font-weight:700; flex-shrink:0; }
    /* min-width:0 on a flex child lets it wrap at all, but in a narrow panel
       (narrower than label + a usable value column) that meant the value had
       essentially no width to wrap INTO, so word-break:break-word degraded to
       one character per line — confirmed, not a guess: reproduced in an
       undocked/narrow window. A 110px floor means a cramped row now overflows
       horizontally (.tb-qb-kv above scrolls) instead of going vertical. */
    #${MODAL_ID} .tb-qb-kv-v { font-size:12px; color:var(--tb-text-primary); word-break:break-word; min-width:110px; flex:1; font-family:var(--tb-font-mono); display:flex; align-items:center; gap:6px; }
    #${MODAL_ID} .tb-qb-kv-icon { display:inline-flex; align-items:center; flex-shrink:0; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-lu { width:14px; height:14px; display:inline-block; vertical-align:middle; flex-shrink:0; }
    #${MODAL_ID} .tb-qb-log { padding:10px 12px; margin-bottom:8px; background:var(--tb-bg-primary); border:1px solid var(--tb-border); border-left:3px solid var(--tb-border-hover); border-radius:var(--tb-radius-sm); }
    #${MODAL_ID} .tb-qb-log-error { border-left-color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-log-warn { border-left-color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-log-log { border-left-color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-log-info { border-left-color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-log-head { display:flex; align-items:flex-start; gap:8px; }
    #${MODAL_ID} .tb-qb-log-lvl { font-size:9px; font-weight:700; padding:2px 7px; border-radius:var(--tb-radius-sm); text-transform:uppercase; letter-spacing:0.4px; flex-shrink:0; line-height:1.35; }
    #${MODAL_ID} .tb-qb-log-lvl-error { background:var(--tb-error-bg); color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-log-lvl-warn { background:var(--tb-warning-bg); color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-log-lvl-log,
    #${MODAL_ID} .tb-qb-log-lvl-info { background:var(--tb-info-bg); color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-log-msg { font-size:12px; color:var(--tb-text-primary); font-family:var(--tb-font-mono); word-break:break-word; line-height:1.5; flex:1; min-width:0; }
    #${MODAL_ID} .tb-qb-log-error .tb-qb-log-msg { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-log-stack { font-size:10px; color:var(--tb-text-muted); font-family:var(--tb-font-mono); margin:8px 0 0; padding:8px 10px; background:var(--tb-code-bg); border-radius:var(--tb-radius-sm); max-height:140px; overflow:auto; white-space:pre-wrap; }
    #${MODAL_ID} .tb-qb-log-ts { font-size:10px; color:var(--tb-text-muted); margin-top:6px; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-net { padding:10px 12px; margin-bottom:6px; background:var(--tb-bg-primary); border-radius:var(--tb-radius-sm); border:1px solid var(--tb-border); transition:border-color 0.15s; }
    #${MODAL_ID} .tb-qb-net:hover { border-color:var(--tb-border-hover); }
    #${MODAL_ID} .tb-qb-net-row { display:flex; align-items:center; gap:8px; margin-bottom:6px; }
    #${MODAL_ID} .tb-qb-net-method { font-size:10px; font-weight:700; padding:3px 7px; border-radius:var(--tb-radius-sm); background:var(--tb-bg-elevated); color:var(--tb-text-primary); font-family:var(--tb-font-mono); letter-spacing:0.5px; }
    #${MODAL_ID} .tb-qb-net-status { font-size:10px; font-weight:700; padding:3px 7px; border-radius:var(--tb-radius-sm); color:#fff; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-net-status.tb-qb-net-2xx { background:#16a34a; }
    #${MODAL_ID} .tb-qb-net-status.tb-qb-net-3xx { background:#0891b2; }
    #${MODAL_ID} .tb-qb-net-status.tb-qb-net-4xx { background:#d97706; }
    #${MODAL_ID} .tb-qb-net-status.tb-qb-net-5xx { background:#dc2626; }
    #${MODAL_ID} .tb-qb-net-status.tb-qb-net-err { background:#7f1d1d; }
    /* ── Network DevTools-style refactor ───────────────────────── */
    #${MODAL_ID} .tb-qb-net-toolbar { display:flex; align-items:center; gap:10px; margin-bottom:8px; }
    #${MODAL_ID} .tb-qb-net-search { flex:1; min-width:0; background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); color:var(--tb-text-primary); padding:6px 10px; font-size:12px; font-family:inherit; outline:none; transition:border-color .15s; }
    #${MODAL_ID} .tb-qb-net-search:focus { border-color:var(--tb-accent); box-shadow:0 0 0 3px var(--tb-accent-subtle); }
    #${MODAL_ID} .tb-qb-net-err-toggle { display:inline-flex; align-items:center; gap:6px; font-size:11px; color:var(--tb-text-secondary); cursor:pointer; white-space:nowrap; }
    #${MODAL_ID} .tb-qb-net-err-toggle input { accent-color:var(--tb-accent); cursor:pointer; }
    #${MODAL_ID} .tb-qb-con-toolbar { display:flex; align-items:center; gap:10px; margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-con-count { font-size:10px; color:var(--tb-text-muted); white-space:nowrap; text-transform:uppercase; letter-spacing:0.4px; font-weight:600; }

    /* Unified Console feed — Jam-style timeline of events */
    #${MODAL_ID} .tb-qb-feed-toolbar { display:flex; align-items:center; gap:10px; margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-feed-pills { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px; }
    #${MODAL_ID} .tb-qb-feed-pill { background:var(--tb-bg-secondary); border:1px solid var(--tb-border); color:var(--tb-text-secondary); padding:5px 12px; font-size:11px; font-weight:600; border-radius:999px; cursor:pointer; font-family:inherit; display:inline-flex; align-items:center; gap:6px; transition:all .15s; }
    #${MODAL_ID} .tb-qb-feed-pill:hover { border-color:var(--tb-border-hover); color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-feed-pill-active { background:var(--tb-text-primary); color:var(--tb-bg-primary); border-color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-feed-pill-n { background:rgba(0,0,0,0.15); padding:1px 6px; border-radius:999px; font-size:9px; font-weight:700; min-width:14px; text-align:center; }
    #${MODAL_ID} .tb-qb-feed-pill-active .tb-qb-feed-pill-n { background:rgba(255,255,255,0.22); }
    #${MODAL_ID} .tb-qb-feed-list { display:flex; flex-direction:column; }
    #${MODAL_ID} .tb-qb-feed-row { display:grid; grid-template-columns:48px 24px 1fr; align-items:flex-start; gap:10px; padding:8px 10px; border-bottom:1px solid var(--tb-border-subtle); transition:background .12s; cursor:pointer; }
    #${MODAL_ID} .tb-qb-feed-row:hover { background:var(--tb-bg-secondary); }
    #${MODAL_ID} .tb-qb-feed-row-active { background:var(--tb-accent-subtle) !important; box-shadow:inset 3px 0 0 var(--tb-accent); }
    #${MODAL_ID} .tb-qb-feed-row:focus { outline:2px solid var(--tb-accent); outline-offset:-2px; }
    #${MODAL_ID} .tb-qb-feed-time { font-family:var(--tb-font-mono); font-size:11px; font-variant-numeric:tabular-nums; color:var(--tb-text-muted); padding-top:3px; }
    #${MODAL_ID} .tb-qb-feed-icon { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; color:var(--tb-text-secondary); border-radius:var(--tb-radius-sm); flex-shrink:0; }
    #${MODAL_ID} .tb-qb-feed-body { min-width:0; }
    #${MODAL_ID} .tb-qb-feed-msg { font-family:var(--tb-font-mono); font-size:12px; color:var(--tb-text-primary); word-break:break-word; line-height:1.5; }
    #${MODAL_ID} .tb-qb-feed-stack { font-family:var(--tb-font-mono); font-size:10px; color:var(--tb-text-muted); margin:6px 0 0; padding:6px 8px; background:var(--tb-code-bg); border-radius:var(--tb-radius-sm); max-height:120px; overflow:auto; white-space:pre-wrap; }
    /* Category accents */
    #${MODAL_ID} .tb-qb-feed-navigation { background:var(--tb-info-bg); }
    #${MODAL_ID} .tb-qb-feed-navigation:hover { background:var(--tb-info-bg); filter:brightness(0.97); }
    #${MODAL_ID} .tb-qb-feed-navigation .tb-qb-feed-icon { color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-feed-network-error { background:var(--tb-error-bg); }
    #${MODAL_ID} .tb-qb-feed-network-error .tb-qb-feed-icon { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-feed-network-error .tb-qb-feed-msg { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-feed-user-activity .tb-qb-feed-icon { color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-feed-video .tb-qb-feed-icon { color:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-feed-lvl-error .tb-qb-feed-icon { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-feed-lvl-error .tb-qb-feed-msg { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-feed-lvl-warn .tb-qb-feed-icon { color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-feed-lvl-warn .tb-qb-feed-msg { color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-net-pills { display:flex; gap:5px; flex-wrap:wrap; margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-net-pill { background:var(--tb-bg-secondary); border:1px solid var(--tb-border); color:var(--tb-text-secondary); padding:4px 11px; font-size:11px; font-weight:600; border-radius:999px; cursor:pointer; font-family:inherit; display:inline-flex; align-items:center; gap:6px; transition:all .15s; }
    #${MODAL_ID} .tb-qb-net-pill:hover { border-color:var(--tb-border-hover); color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-net-pill-active { background:var(--tb-text-primary); color:var(--tb-bg-primary); border-color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-net-pill-n { background:rgba(0,0,0,0.15); padding:1px 6px; border-radius:999px; font-size:9px; font-weight:700; }
    #${MODAL_ID} .tb-qb-net-pill-active .tb-qb-net-pill-n { background:rgba(255,255,255,0.2); }
    #${MODAL_ID} .tb-qb-net-table { font-family:var(--tb-font-mono); font-size:11px; }
    #${MODAL_ID} .tb-qb-net-row { display:grid; grid-template-columns:28px 1.4fr 56px 50px 1.1fr 60px 56px 2fr; align-items:center; gap:8px; padding:0; background:transparent; border:none; }
    #${MODAL_ID} .tb-qb-net-row.tb-qb-net-head { padding:6px 8px 8px; font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:var(--tb-text-muted); border-bottom:1px solid var(--tb-border); }
    #${MODAL_ID} details.tb-qb-net-row { display:block; border-bottom:1px solid var(--tb-border-subtle); }
    #${MODAL_ID} details.tb-qb-net-row:hover { background:var(--tb-bg-secondary); }
    #${MODAL_ID} .tb-qb-net-summary { display:grid; grid-template-columns:28px 1.4fr 56px 50px 1.1fr 60px 56px 2fr; align-items:center; gap:8px; padding:6px 8px; cursor:pointer; list-style:none; min-height:24px; }
    #${MODAL_ID} .tb-qb-net-summary::-webkit-details-marker { display:none; }
    #${MODAL_ID} .tb-qb-net-c-n { color:var(--tb-text-muted); text-align:right; }
    #${MODAL_ID} .tb-qb-net-c-name { color:var(--tb-text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    #${MODAL_ID} .tb-qb-net-c-meth { color:var(--tb-text-secondary); font-weight:600; font-size:10px; letter-spacing:0.4px; }
    /* White only on a coloured badge: the header cell and badge-less statuses
       ("—", "aborted", …) use theme text, or they vanish in light mode. */
    #${MODAL_ID} .tb-qb-net-c-stat { font-size:10px; font-weight:700; padding:1px 6px; border-radius:var(--tb-radius-sm); color:var(--tb-text-secondary); text-align:center; }
    #${MODAL_ID} .tb-qb-net-c-stat:is(.tb-qb-net-2xx, .tb-qb-net-3xx, .tb-qb-net-4xx, .tb-qb-net-5xx, .tb-qb-net-err) { color:#fff; }
    #${MODAL_ID} .tb-qb-net-head .tb-qb-net-c-stat { color:inherit; }
    #${MODAL_ID} .tb-qb-net-c-stat.tb-qb-net-2xx { background:#16a34a; }
    #${MODAL_ID} .tb-qb-net-c-stat.tb-qb-net-3xx { background:#0891b2; }
    #${MODAL_ID} .tb-qb-net-c-stat.tb-qb-net-4xx { background:#d97706; }
    #${MODAL_ID} .tb-qb-net-c-stat.tb-qb-net-5xx { background:#dc2626; }
    #${MODAL_ID} .tb-qb-net-c-stat.tb-qb-net-err { background:#7f1d1d; }
    #${MODAL_ID} .tb-qb-net-c-dom { color:var(--tb-text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    #${MODAL_ID} .tb-qb-net-c-type { color:var(--tb-text-muted); font-size:10px; }
    #${MODAL_ID} .tb-qb-net-c-time { color:var(--tb-text-secondary); text-align:right; font-size:10px; }
    #${MODAL_ID} .tb-qb-net-c-wf { position:relative; height:14px; background:var(--tb-bg-secondary); border-radius:3px; overflow:hidden; }
    #${MODAL_ID} .tb-qb-net-wf-bar { position:absolute; top:3px; height:8px; border-radius:2px; background:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-net-wf-bar.tb-qb-net-4xx { background:#d97706; }
    #${MODAL_ID} .tb-qb-net-wf-bar.tb-qb-net-5xx { background:#dc2626; }
    #${MODAL_ID} .tb-qb-net-wf-bar.tb-qb-net-err { background:#7f1d1d; }
    #${MODAL_ID} .tb-qb-net-detail { padding:0 8px 10px 36px; }
    #${MODAL_ID} .tb-qb-net-detail-url { font-size:11px; color:var(--tb-text-secondary); word-break:break-all; padding-bottom:6px; }
    #${MODAL_ID} .tb-qb-net-snippet pre { margin:0; padding:8px; background:var(--tb-code-bg); border-radius:var(--tb-radius-sm); font-size:10px; color:var(--tb-code-text); max-height:120px; overflow:auto; white-space:pre-wrap; }
    /* Tab notification dots */
    /* The extension's Create panel, docked as a tab of the right column. */
    #${MODAL_ID} .tb-qb-tab-tracker { display:inline-flex; align-items:center; flex:none; }
    #${MODAL_ID} .tb-qb-tab-tracker .tb-qb-tab { padding-right:6px; }
    #${MODAL_ID} .tb-qb-tab-x { display:inline-grid; place-items:center; width:22px; height:22px; margin:0 6px 0 0; padding:0; border:0; border-radius:6px; background:transparent; color:var(--tb-text-muted); cursor:pointer; }
    #${MODAL_ID} .tb-qb-tab-x:hover { background:var(--tb-bg-primary); color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-tab-x:focus-visible { outline:2px solid #2563EB; outline-offset:1px; }
    #${MODAL_ID} .tb-qb-tab-x[hidden] { display:none; }
    /* Idle (no panel yet, no ✕): an ordinary tab's padding. */
    #${MODAL_ID} .tb-qb-tab-tracker:has(.tb-qb-tab-x[hidden]) .tb-qb-tab { padding-right:9px; }
    /* One more tab (the extension's, always there in Chrome): tighter tabs,
       and the strip scrolls without a scrollbar. */
    #${MODAL_ID} .tb-qb-tabstrip:has(.tb-qb-tab-tracker) { padding:0 6px; scrollbar-width:none; }
    #${MODAL_ID} .tb-qb-tabstrip:has(.tb-qb-tab-tracker)::-webkit-scrollbar { display:none; }
    #${MODAL_ID} .tb-qb-tabstrip:has(.tb-qb-tab-tracker) .tb-qb-tab { padding:14px 9px 12px; gap:5px; }
    #${MODAL_ID} .tb-qb-tab-tracker:not(:has(.tb-qb-tab-x[hidden])) .tb-qb-tab { padding-right:4px; }
    /* Narrow: the columns stack, so the right one takes the body while the
       panel is open, at nearly the window's height; the ticket scrolls, and
       its footer stays below the panel (never under it). */
    @media (max-width: 920px) {
      #${MODAL_ID}[data-tb-docked] .tb-qb-shell { overflow-y:auto; overscroll-behavior:contain; }
      #${MODAL_ID}[data-tb-docked] .tb-qb-left { display:none; }
      #${MODAL_ID}[data-tb-docked] .tb-qb-body { flex:0 0 auto; height:calc(92vh - 40px); min-height:360px; grid-template-rows:minmax(0, 1fr); }
    }
    #${MODAL_ID} .tb-qb-tab-dot { display:inline-block; width:6px; height:6px; border-radius:50%; background:var(--tb-accent); margin-left:4px; vertical-align:middle; }
    #${MODAL_ID} .tb-qb-net-time { font-size:11px; color:var(--tb-text-muted); margin-left:auto; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-net-url { font-size:12px; color:var(--tb-text-secondary); font-family:var(--tb-font-mono); word-break:break-all; line-height:1.5; }
    #${MODAL_ID} .tb-qb-net-snippet { font-size:10px; color:var(--tb-text-muted); font-family:var(--tb-font-mono); margin:8px 0 0; padding:8px 10px; background:var(--tb-code-bg); border-radius:var(--tb-radius-sm); max-height:96px; overflow:auto; white-space:pre-wrap; }
    #${MODAL_ID} .tb-qb-steps { margin:0; padding-left:26px; font-size:13px; color:var(--tb-text-primary); line-height:1.7; }
    #${MODAL_ID} .tb-qb-steps li { margin-bottom:5px; }
    #${MODAL_ID} .tb-qb-ai-card { padding:14px; background:var(--tb-bg-primary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-ai-card-head { font-size:11px; color:var(--tb-text-muted); text-transform:uppercase; letter-spacing:0.6px; font-weight:700; margin-bottom:10px; display:flex; align-items:center; gap:8px; }
    #${MODAL_ID} .tb-qb-ai-conf { font-size:9px; padding:2px 8px; border-radius:999px; font-weight:700; letter-spacing:0.4px; text-transform:uppercase; }
    #${MODAL_ID} .tb-qb-ai-conf-high { background:var(--tb-success-bg); color:var(--tb-success); }
    #${MODAL_ID} .tb-qb-ai-conf-medium { background:var(--tb-warning-bg); color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-ai-conf-low { background:var(--tb-info-bg); color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-ai-card-body { font-size:13px; color:var(--tb-text-primary); line-height:1.6; }
    #${MODAL_ID} .tb-qb-ai-provider { font-size:10px; padding:2px 8px; border-radius:999px; font-weight:700; letter-spacing:0.3px; text-transform:none; background:var(--tb-accent-soft); color:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-ai-loading { font-size:12px; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-ai-error { font-size:12.5px; color:var(--tb-error); background:var(--tb-error-bg); border:1px solid var(--tb-error); border-radius:var(--tb-radius-sm); padding:10px 12px; line-height:1.5; }
    #${MODAL_ID} .tb-qb-ai-meta { font-size:10.5px; color:var(--tb-text-muted); margin-top:8px; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-ai-md { font-size:13px; line-height:1.6; color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-ai-md p { margin:0 0 8px; }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-h { font-weight:700; margin:12px 0 5px; color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-h4 { font-size:13px; }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-h5, #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-h6 { font-size:12px; }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-ul { margin:0 0 8px; padding-left:20px; }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-ul li { margin-bottom:3px; }
    #${MODAL_ID} .tb-qb-ai-md code { font-family:var(--tb-font-mono); font-size:11.5px; background:var(--tb-bg-secondary); padding:1px 5px; border-radius:4px; }
    #${MODAL_ID} .tb-qb-ai-md .tb-qb-ai-code { font-family:var(--tb-font-mono); font-size:11.5px; background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:10px 12px; overflow:auto; white-space:pre-wrap; word-break:break-word; margin:0 0 8px; }
    #${MODAL_ID} .tb-qb-ai-card-body p { margin:0 0 10px; }
    #${MODAL_ID} .tb-qb-ai-empty .tb-qb-ai-card-body { color:var(--tb-text-secondary); }

    /* Actions tab — chips with HTML-element preview */
    #${MODAL_ID} .tb-qb-chips { display:flex; flex-direction:column; gap:5px; }
    #${MODAL_ID} .tb-qb-chip { display:flex; align-items:flex-start; gap:12px; padding:9px 12px; background:var(--tb-bg-primary); border:1px solid var(--tb-border-subtle); border-radius:var(--tb-radius-sm); border-left:3px solid transparent; font-size:12px; line-height:1.5; transition:border-color 0.15s; }
    #${MODAL_ID} .tb-qb-chip:hover { border-color:var(--tb-border); }
    #${MODAL_ID} .tb-qb-chip-err { border-left-color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-chip-verb { font-size:10px; font-weight:700; color:var(--tb-text-muted); text-transform:uppercase; letter-spacing:0.5px; min-width:66px; flex-shrink:0; padding-top:2px; }
    #${MODAL_ID} .tb-qb-chip-verb-click { color:var(--tb-accent); }
    #${MODAL_ID} .tb-qb-chip-verb-input { color:var(--tb-success); }
    #${MODAL_ID} .tb-qb-chip-verb-select { color:#0891b2; }
    #${MODAL_ID} .tb-qb-chip-verb-submit { color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-chip-verb-navigate { color:#a855f7; }
    #${MODAL_ID} .tb-qb-chip-verb-api { color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-chip-verb-error { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-chip-verb-mark { color:#ea580c; }
    #${MODAL_ID} .tb-qb-chip-verb-check { color:var(--tb-success); }
    #${MODAL_ID} .tb-qb-chip-check { border-left-color:var(--tb-success); }
    #${MODAL_ID} .tb-qb-chip-x { flex:none; margin:0; padding:0 6px; background:none; border:0; border-radius:var(--tb-radius-sm); color:var(--tb-text-muted); font-size:16px; line-height:20px; cursor:pointer; }
    #${MODAL_ID} .tb-qb-chip-x:hover, #${MODAL_ID} .tb-qb-chip-x:focus-visible { color:var(--tb-error); background:var(--tb-bg-secondary); }
    #${MODAL_ID} .tb-qb-checks-bar { display:flex; align-items:center; gap:10px; justify-content:space-between; margin:0 0 10px; padding:9px 12px; border:1px dashed var(--tb-border); border-radius:var(--tb-radius-sm); font-size:12px; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-checks-bar strong { color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-chip-body { flex:1; min-width:0; word-break:break-word; }
    #${MODAL_ID} .tb-qb-chip-detail { display:inline-block; margin-left:6px; color:var(--tb-text-primary); font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-chip-detail-err { color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-el { font-family:var(--tb-font-mono); font-size:12px; color:var(--tb-code-text); }
    #${MODAL_ID} .tb-qb-el-tag { color:var(--tb-code-tag); }
    #${MODAL_ID} .tb-qb-el-attr-name { color:var(--tb-code-attr-name); }
    #${MODAL_ID} .tb-qb-el-attr-val { color:var(--tb-code-attr-val); }
    #${MODAL_ID} .tb-qb-el-more { color:var(--tb-text-muted); font-style:italic; font-size:10px; }
    /* Human-readable target + frustration glyph */
    #${MODAL_ID} .tb-qb-chip-target { display:inline-block; margin-right:8px; font-size:12px; color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-chip-target-name { font-weight:600; }
    #${MODAL_ID} .tb-qb-chip-target-noun { color:var(--tb-text-secondary); font-weight:500; }
    #${MODAL_ID} .tb-qb-chip-frust { display:inline-flex; align-items:center; justify-content:center; width:18px; height:18px; border-radius:50%; font-size:10px; font-weight:700; flex-shrink:0; margin-top:1px; }
    #${MODAL_ID} .tb-qb-chip-frust-rage { background:rgba(239,68,68,0.18); color:#ef4444; }
    #${MODAL_ID} .tb-qb-chip-frust-dead { background:rgba(245,158,11,0.18); color:#f59e0b; }
    #${MODAL_ID} .tb-qb-chip-frust-abandon { background:rgba(59,130,246,0.18); color:#3b82f6; }
    /* Simple timeline rows interleaved with chips — recording start/stop today.
       Deliberately plainer than a chip: nothing to click into, just a marker. */
    #${MODAL_ID} .tb-qb-step-row { display:flex; align-items:center; gap:10px; padding:6px 12px; color:var(--tb-text-muted); font-size:11px; }
    #${MODAL_ID} .tb-qb-step-time { font-variant-numeric:tabular-nums; min-width:32px; }
    #${MODAL_ID} .tb-qb-step-icon { display:inline-flex; opacity:0.7; }
    #${MODAL_ID} .tb-qb-step-msg { font-weight:600; letter-spacing:0.2px; }

    /* Notes tab */
    #${MODAL_ID} .tb-qb-note { padding:10px 12px; margin-bottom:8px; background:var(--tb-bg-primary); border-radius:var(--tb-radius-sm); border:1px solid var(--tb-border-subtle); border-left:3px solid var(--tb-border); }
    #${MODAL_ID} .tb-qb-note-critical { border-left-color:var(--tb-error); }
    #${MODAL_ID} .tb-qb-note-major { border-left-color:var(--tb-warning); }
    #${MODAL_ID} .tb-qb-note-minor { border-left-color:#ca8a04; }
    #${MODAL_ID} .tb-qb-note-info { border-left-color:var(--tb-info); }
    #${MODAL_ID} .tb-qb-note-sev { font-size:10px; text-transform:uppercase; letter-spacing:0.5px; font-weight:700; color:var(--tb-text-muted); margin-bottom:5px; }
    #${MODAL_ID} .tb-qb-note-text { font-size:13px; color:var(--tb-text-primary); line-height:1.5; }
    #${MODAL_ID} .tb-qb-note-line { font-size:11px; color:var(--tb-text-secondary); margin-top:5px; line-height:1.4; }
    #${MODAL_ID} .tb-qb-note-line code { background:var(--tb-code-bg); padding:2px 6px; border-radius:var(--tb-radius-sm); font-family:var(--tb-font-mono); color:var(--tb-code-text); }

    /* ── Footer ──────────────────────────────────────── */
    #${MODAL_ID} .tb-qb-footer { padding:14px 22px; border-top:1px solid var(--tb-border); background:var(--tb-bg-primary); flex-shrink:0; }
    #${MODAL_ID} .tb-qb-actions { display:flex; gap:7px; flex-wrap:wrap; margin-bottom:12px; }
    /* Secondary variant (shadcn new-york): surface fill, hairline border that
       strengthens on hover, subtle shadow, and a 1px press on :active — no
       hover-lift. rounded-lg (radius-sm = 8px). */
    #${MODAL_ID} .tb-qb-btn { background:var(--tb-bg-secondary); color:var(--tb-text-primary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:9px 14px; cursor:pointer; font-size:12px; font-weight:600; font-family:inherit; display:inline-flex; align-items:center; gap:7px; transition:all 0.2s; letter-spacing:-0.01em; box-shadow:var(--tb-shadow-sm); }
    #${MODAL_ID} .tb-qb-btn:hover { background:var(--tb-bg-elevated); border-color:var(--tb-border-hover); }
    #${MODAL_ID} .tb-qb-btn:active { transform:translateY(1px); }
    #${MODAL_ID} .tb-qb-btn:disabled { pointer-events:none; opacity:0.5; }
    /* Primary variant (shadcn new-york): solid accent, white text, primary glow
       that grows on hover + brightness-110. */
    #${MODAL_ID} .tb-qb-btn-accent { background:var(--tb-accent); color:var(--tb-on-accent); border-color:transparent; box-shadow:0 2px 10px rgba(255,92,108,0.28); }
    #${MODAL_ID} .tb-qb-btn-accent:hover { background:var(--tb-accent); filter:brightness(1.1); border-color:transparent; box-shadow:0 4px 18px rgba(255,92,108,0.42); }
    #${MODAL_ID} .tb-qb-btn-linear { background:#5E6AD2; color:#fff; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-linear:hover { background:#4d5ac4; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-slack { background:#4A154B; color:#fff; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-slack:hover { background:#3a0f3b; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-jira { background:#2684FF; color:#fff; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-jira:hover { background:#1d6fdb; border-color:transparent; }
    #${MODAL_ID} .tb-qb-btn-locked { background:var(--tb-bg-secondary); color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-btn-ghost { background:transparent; color:var(--tb-text-secondary); border:1px dashed var(--tb-accent); }
    #${MODAL_ID} .tb-qb-btn-ghost:hover { background:var(--tb-accent-subtle); color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-btn-gh-primary { background:#24292e; color:#fff; border-color:transparent; flex:1 0 100%; justify-content:center; padding:11px; font-size:13px; }
    #${MODAL_ID} .tb-qb-btn-gh-primary:hover { background:#1a1e22; border-color:transparent; }
    /* "Fix with AI" — the highlight action. Gradient accent so it stands out. */
    /* ONE glowing primary per row (the GitHub action). Fix-with-AI keeps its
       gradient identity but no glow; Save Ticket is a tinted outline. Three
       competing glows meant no button read as "the finish line". */
    #${MODAL_ID} .tb-qb-btn-ai { background:var(--tb-accent, #FF5C6C); color:var(--tb-on-accent, #0B0D14); border-color:transparent; font-weight:600; white-space:nowrap; flex-shrink:0; }
    /* Must re-state the gradient: the generic .tb-qb-btn:hover (same id+class+pseudo
       specificity, matches on hover) would otherwise repaint the background with
       --tb-bg-elevated — white-on-white text in the light theme. */
    #${MODAL_ID} .tb-qb-btn-ai:hover { background:var(--tb-accent, #FF5C6C); color:var(--tb-on-accent, #0B0D14); filter:brightness(1.08); border-color:transparent; }
    /* Save Ticket — prominent green CTA */
    #${MODAL_ID} .tb-qb-btn-save { background:rgba(34,197,94,0.12); color:#22c55e; border:1px solid rgba(34,197,94,0.35); padding:10px 16px; font-weight:600; display:inline-flex; align-items:center; gap:6px; flex-shrink:0; }
    #${MODAL_ID} .tb-qb-btn-save:hover { background:rgba(34,197,94,0.2); border-color:rgba(34,197,94,0.55); }
    #${MODAL_ID} .tb-qb-btn-save.tb-qb-btn-saved { background:transparent; color:#22c55e; border:1px solid #22c55e44; box-shadow:none; opacity:0.8; cursor:default; }
    /* Clean footer: one accent primary + a tidy "More" popover for the rest */
    #${MODAL_ID} .tb-qb-btn-primary { background:var(--tb-accent); color:var(--tb-on-accent); border-color:transparent; padding:10px 16px; box-shadow:0 2px 10px rgba(255,92,108,0.28); }
    #${MODAL_ID} .tb-qb-btn-primary:hover { background:var(--tb-accent); filter:brightness(1.1); border-color:transparent; box-shadow:0 4px 18px rgba(255,92,108,0.42); }
    #${MODAL_ID} .tb-qb-more { position:relative; display:inline-flex; }
    #${MODAL_ID} .tb-qb-more-menu { position:absolute; bottom:calc(100% + 6px); right:0; min-width:200px; background:var(--tb-bg-elevated); border:1px solid var(--tb-border-hover); border-radius:var(--tb-radius-md); box-shadow:var(--tb-shadow-lg); padding:6px; display:none; flex-direction:column; gap:2px; z-index:6; }
    #${MODAL_ID} .tb-qb-more-menu[data-open="true"] { display:flex; }
    #${MODAL_ID} .tb-qb-more-item { background:transparent; color:var(--tb-text-primary); border:none; border-radius:var(--tb-radius-sm); padding:9px 12px; cursor:pointer; font-size:12.5px; font-weight:500; font-family:inherit; text-align:left; display:flex; align-items:center; gap:9px; transition:background 0.12s; }
    #${MODAL_ID} .tb-qb-more-item:hover { background:var(--tb-accent-subtle); }
    #${MODAL_ID} .tb-brand { flex:none; vertical-align:-2px; }
    #${MODAL_ID} .tb-qb-footer { position:relative; }
    #${MODAL_ID} .tb-qb-split { display:inline-flex; align-items:stretch; }
    #${MODAL_ID} .tb-qb-split > [data-tb-split-main] { position:relative; }
    #${MODAL_ID} .tb-qb-split > button:focus-visible { outline:2px solid #2563EB; outline-offset:2px; z-index:1; }
    /* Styled like the Create panel's primary (near-black; near-white on dark), the height and radius of its neighbours. */
    #${MODAL_ID} .tb-qb-split > .tb-qb-btn-primary { background:#111827; color:#fff; border-color:#111827; padding:9px 14px; box-shadow:var(--tb-shadow-sm); }
    #${MODAL_ID} .tb-qb-split > .tb-qb-btn-primary:hover { background:#000; border-color:#000; filter:none; box-shadow:var(--tb-shadow-sm); }
    #tracebug-root[data-tb-theme="dark"] #${MODAL_ID} .tb-qb-split > .tb-qb-btn-primary { background:#F3F4F6; color:#111827; border-color:#F3F4F6; }
    #tracebug-root[data-tb-theme="dark"] #${MODAL_ID} .tb-qb-split > .tb-qb-btn-primary:hover { background:#fff; border-color:#fff; }
    #${MODAL_ID} .tb-qb-status-dot { position:absolute; top:4px; right:4px; width:8px; height:8px; border-radius:50%; background:var(--tb-warning, #E0A040); box-shadow:0 0 0 2px var(--tb-bg-secondary, #141823); }
    #${MODAL_ID} .tb-qb-tip { display:flex; align-items:center; justify-content:space-between; font-size:11px; color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-tip-right { display:inline-flex; align-items:center; gap:12px; }
    #${MODAL_ID} .tb-qb-privacy { color:var(--tb-success, #2e9e5b); cursor:help; }
    #${MODAL_ID} .tb-qb-note-styles { margin-top:6px; }
    #${MODAL_ID} .tb-qb-note-styles summary { font-size:11px; color:var(--tb-text-muted); cursor:pointer; font-family:var(--tb-font-mono); }
    #${MODAL_ID} .tb-qb-note-styles summary:hover { color:var(--tb-text-primary); }
    #${MODAL_ID} .tb-qb-note-styles-pre { margin:6px 0 0; padding:8px 10px; background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:8px; font-family:var(--tb-font-mono); font-size:10.5px; line-height:1.6; white-space:pre-wrap; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-fb { color:var(--tb-text-muted); }
    #${MODAL_ID} .tb-qb-fb a { text-decoration:none; margin-left:4px; opacity:0.75; transition:opacity .15s, transform .15s; display:inline-block; }
    #${MODAL_ID} .tb-qb-fb a:hover { opacity:1; transform:scale(1.15); }
    #${MODAL_ID} .tb-qb-tip kbd { background:var(--tb-bg-secondary); padding:2px 7px; border-radius:var(--tb-radius-sm); border:1px solid var(--tb-border); font-family:var(--tb-font-mono); font-size:10px; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-tip-right { display:flex; align-items:center; gap:10px; }
    #${MODAL_ID} .tb-qb-plan-premium { font-size:9px; font-weight:700; padding:2px 8px; border-radius:999px; background:var(--tb-accent); color:var(--tb-on-accent); letter-spacing:0.4px; }
    #${MODAL_ID} .tb-qb-plan-free { font-size:9px; font-weight:700; padding:2px 8px; border-radius:999px; background:var(--tb-bg-secondary); color:var(--tb-text-muted); border:1px solid var(--tb-border); letter-spacing:0.4px; }

    /* ── Focus + disabled states ──────────────────── */
    #${MODAL_ID} button:disabled { opacity: 0.45; cursor: not-allowed; pointer-events: none; }
    #${MODAL_ID} input:focus, #${MODAL_ID} textarea:focus { border-color:var(--tb-accent) !important; box-shadow: 0 0 0 3px var(--tb-accent-subtle); }
    #${MODAL_ID} button:focus-visible { outline: 2px solid var(--tb-accent); outline-offset: 2px; }

    /* ── Help overlay (keyboard cheat sheet) ──────── */
    #${MODAL_ID} .tb-qb-confirm { position:absolute; inset:0; background:rgba(0,0,0,0.55); backdrop-filter:blur(3px); display:flex; align-items:center; justify-content:center; z-index:11; padding:24px; }
    #${MODAL_ID} .tb-qb-confirm-card { background:var(--tb-bg-primary); color:var(--tb-text-primary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); padding:20px 22px; max-width:420px; box-shadow:0 20px 50px rgba(0,0,0,0.4); }
    #${MODAL_ID} .tb-qb-confirm-card h3 { margin:0 0 8px; font-size:16px; font-weight:600; }
    #${MODAL_ID} .tb-qb-confirm-card p { margin:0 0 16px; font-size:13px; line-height:1.5; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-confirm-actions { display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap; }
    #${MODAL_ID} .tb-qb-test-card { max-width:520px; width:100%; max-height:calc(100% - 48px); display:flex; flex-direction:column; }
    #${MODAL_ID} .tb-qb-test-name { display:flex; flex-direction:column; gap:4px; font-size:12px; font-weight:600; color:var(--tb-text-secondary); margin-bottom:10px; }
    #${MODAL_ID} .tb-qb-test-name input { font:inherit; font-weight:400; font-size:13px; color:var(--tb-text-primary); background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:7px 9px; }
    #${MODAL_ID} .tb-qb-test-steps { margin:0 0 8px; padding:0 0 0 24px; overflow:auto; min-height:60px; max-height:320px; font-size:13px; }
    #${MODAL_ID} .tb-qb-test-step { padding:4px 0; border-bottom:1px solid var(--tb-border-subtle); }
    #${MODAL_ID} .tb-qb-test-step > span { display:inline-block; max-width:calc(100% - 32px); overflow-wrap:anywhere; vertical-align:middle; }
    #${MODAL_ID} .tb-qb-test-step.is-check > span { color:var(--tb-accent,#FF5C6C); }
    #${MODAL_ID} .tb-qb-test-rm { float:right; background:none; border:0; color:var(--tb-text-secondary); cursor:pointer; padding:2px 6px; border-radius:4px; }
    #${MODAL_ID} .tb-qb-test-rm:hover, #${MODAL_ID} .tb-qb-test-rm:focus-visible { color:var(--tb-text-primary); background:var(--tb-bg-secondary); }
    #${MODAL_ID} .tb-qb-test-suggest { margin:0 0 8px; padding:8px 10px; border:1px solid var(--tb-border-subtle); border-radius:var(--tb-radius-sm); display:flex; flex-direction:column; gap:6px; font-size:12px; flex-shrink:0; }
    #${MODAL_ID} .tb-qb-test-suggest-head { margin:0; font-size:12px; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-test-suggest-row { display:flex; align-items:center; gap:8px; }
    #${MODAL_ID} .tb-qb-test-suggest-row > span { white-space:nowrap; }
    #${MODAL_ID} .tb-qb-test-suggest-row input[type=text] { flex:1; min-width:0; font:inherit; font-size:12px; color:var(--tb-text-primary); background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:4px 7px; }
    #${MODAL_ID} .tb-qb-test-sum { font-size:12px; color:var(--tb-text-secondary); margin-bottom:8px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    #${MODAL_ID} .tb-qb-test-edit { display:flex; align-items:center; gap:8px; margin-top:4px; font-size:12px; color:var(--tb-text-secondary); }
    #${MODAL_ID} .tb-qb-test-edit input[type="text"] { flex:1; min-width:0; font:inherit; font-size:12px; color:var(--tb-text-primary); background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:4px 7px; }
    #${MODAL_ID} .tb-qb-test-edit input:disabled { opacity:.6; }
    #${MODAL_ID} .tb-qb-test-edit label { display:inline-flex; align-items:center; gap:4px; white-space:nowrap; }
    #${MODAL_ID} .tb-qb-test-name input[aria-invalid="true"] { border-color:var(--tb-accent,#FF5C6C); }
    #${MODAL_ID} .tb-qb-test-note p, #${MODAL_ID} .tb-qb-test-err { font-size:12px; margin:0 0 8px; }
    #${MODAL_ID} .tb-qb-test-err { color:var(--tb-accent,#FF5C6C); }
    #${MODAL_ID} .tb-qb-help { position:absolute; inset:0; background:rgba(0,0,0,0.6); backdrop-filter:blur(4px); display:flex; align-items:center; justify-content:center; z-index:10; padding:24px; }
    #${MODAL_ID} .tb-qb-help-card { background:var(--tb-bg-primary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-md); padding:24px 28px; max-width:420px; width:100%; box-shadow:var(--tb-shadow-md); }
    #${MODAL_ID} .tb-qb-help-title { font-size:14px; font-weight:600; margin-bottom:16px; color:var(--tb-text-primary); letter-spacing:-0.01em; }
    #${MODAL_ID} .tb-qb-help-row { display:flex; align-items:center; gap:12px; padding:7px 0; font-size:13px; color:var(--tb-text-primary); border-bottom:1px solid var(--tb-border-subtle); }
    #${MODAL_ID} .tb-qb-help-row:last-of-type { border-bottom:none; }
    #${MODAL_ID} .tb-qb-help-row span { color:var(--tb-text-secondary); flex:1; }
    #${MODAL_ID} .tb-qb-help-row kbd { background:var(--tb-bg-secondary); border:1px solid var(--tb-border); border-radius:var(--tb-radius-sm); padding:2px 8px; font-family:var(--tb-font-mono); font-size:11px; color:var(--tb-text-primary); margin-right:4px; }
    #${MODAL_ID} .tb-qb-help-close { margin-top:14px; width:100%; padding:9px; background:var(--tb-accent); color:var(--tb-on-accent); border:none; border-radius:var(--tb-radius-sm); cursor:pointer; font-size:12px; font-weight:600; font-family:inherit; transition:background 0.15s; }
    #${MODAL_ID} .tb-qb-help-close:hover { background:var(--tb-accent-hover); }

    /* ── Scrollbar polish ─────────────────────────── */
    #${MODAL_ID} *::-webkit-scrollbar { width: 8px; height: 8px; }
    #${MODAL_ID} *::-webkit-scrollbar-track { background: transparent; }
    #${MODAL_ID} *::-webkit-scrollbar-thumb { background: var(--tb-border); border-radius: 4px; }
    #${MODAL_ID} *::-webkit-scrollbar-thumb:hover { background: var(--tb-border-hover); }
  `;
  document.head.appendChild(style);
}

/**
 * Make an element scroll with the wheel even when the host page fights us.
 *
 * TraceBug's UI is injected into somebody else's page, and canvas apps drive
 * their own zoom/pan from a capture-phase `wheel` listener on window that calls
 * preventDefault - Figma does exactly this. A capture-phase listener registered
 * before ours wins, so stopPropagation cannot save us and the browser's default
 * scroll never happens: the scrollbar is there and draggable, but the wheel is
 * dead. Reported from real testing on figma.com.
 *
 * So do the scroll ourselves. Setting scrollTop directly is immune to anyone
 * else's preventDefault, and we stop propagation so the host does not ALSO pan
 * its canvas under our dialog.
 */
function _ownWheelScroll(el: HTMLElement): void {
  el.addEventListener("wheel", (e: WheelEvent) => {
    const before = el.scrollTop;
    // deltaMode 1 is lines, 2 is pages; normalise to something pixel-ish.
    const step = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
    el.scrollTop = before + e.deltaY * step;
    // Only swallow the event if we actually consumed it. At the top or bottom
    // of our own content, let the page have it back - otherwise we trap the
    // user inside a box they have already read to the end of.
    if (el.scrollTop !== before) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, { passive: false });
}

// ── AI prompt popover ───────────────────────────────────────────────────
// Shown after "Fix with AI" copies the prompt. Centered modal-style sheet so
// it's impossible to miss — earlier version was a tiny popover anchored
// above the button which got lost on busy pages.
function showAIPromptPopover(_anchor: HTMLElement, prompt: string, _root: HTMLElement): void {
  document.getElementById("tb-ai-popover")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "tb-ai-popover";
  overlay.className = "tb-ai-pop-overlay";

  if (!document.getElementById("tb-ai-pop-anim")) {
    const s = createStyleTag("tb-ai-pop-anim");
    // Was two setInlineStyle() calls — see the comment on .tb-qb-overlay
    // above for why: a strict page CSP blocks inline style attributes
    // outright, with no nonce/hash escape for them, so this popover would
    // silently never appear on such a page.
    s.textContent = `
      @keyframes tb-ai-pop-in { from { opacity:0; transform:scale(0.96); } to { opacity:1; transform:scale(1); } }
      .tb-ai-pop-overlay {
        position: fixed; inset: 0; z-index: 2147483647;
        background: rgba(5, 7, 12, 0.65);
        backdrop-filter: blur(4px);
        display: flex; align-items: center; justify-content: center;
        padding: 20px;
        font-family: system-ui, -apple-system, sans-serif;
        animation: tb-ai-pop-in 0.16s ease;
      }
      .tb-ai-pop-card {
        width: 100%; max-width: 560px; max-height: 80vh;
        background: #11151A;
        border: 1px solid rgba(255,92,108,0.28);
        border-radius: 14px;
        box-shadow: 0 24px 72px rgba(0,0,0,0.6);
        display: flex; flex-direction: column;
        color: #FAFAFA;
        overflow: hidden;
      }
    `;
    document.head.appendChild(s);
  }

  const sizeKb = (prompt.length / 1024).toFixed(1);
  const approxTokens = Math.round(prompt.length / 4);

  // Show a real, scrollable preview of the prompt so the user can SEE what
  // got copied. This was the missing affordance — they thought nothing happened.
  const escaped = prompt
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const card = document.createElement("div");
  card.className = "tb-ai-pop-card";
  setInnerHTML(card, `
    <div style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,0.06);">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
        <span style="display:inline-flex;line-height:1">${_ic("sparkles")}</span>
        <div style="font-size:14px;font-weight:600;letter-spacing:-0.01em">AI debugging prompt is ready</div>
      </div>
      <div style="font-size:12px;color:#A1A1AA;line-height:1.45">
        ✓ Copied to clipboard · ${sizeKb} KB · ~${approxTokens} tokens · pick an AI below or paste anywhere.
      </div>
    </div>

    <pre style="
      margin:0;padding:14px 18px;
      flex:1;overflow:auto;
      background:#0B0B10;
      font-family:ui-monospace,'SF Mono','JetBrains Mono',Consolas,monospace;
      font-size:11.5px;line-height:1.55;
      color:#CBD2DA;
      white-space:pre-wrap;word-break:break-word;
      border-bottom:1px solid rgba(255,255,255,0.06);
    ">${escaped}</pre>

    <div style="padding:12px 14px;display:flex;gap:8px;flex-wrap:wrap;background:#11151A">
      <button data-ai-action="claude-code" title="Opens Claude Code in a terminal with the prompt filled in (claude-cli://)" style="
        flex:1 1 150px;display:inline-flex;align-items:center;justify-content:center;gap:8px;
        padding:10px 14px;border:0;border-radius:8px;cursor:pointer;
        background:#CC785C;color:#fff;font:600 13px system-ui,-apple-system,sans-serif;
      ">Claude Code</button>
      <button data-ai-action="copy" style="
        display:inline-flex;align-items:center;justify-content:center;gap:6px;
        padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#FAFAFA;font:600 13px system-ui,-apple-system,sans-serif;
      ">${_ic("copy")} Copy again</button>
      <button data-ai-action="more" aria-expanded="false" aria-controls="tb-ai-more" style="
        display:inline-flex;align-items:center;justify-content:center;gap:6px;
        padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#A1A1AA;font:600 13px system-ui,-apple-system,sans-serif;
      ">More ▾</button>
      <button data-ai-action="close" aria-label="Close" style="
        display:inline-flex;align-items:center;justify-content:center;
        width:38px;padding:10px 0;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#A1A1AA;font:600 14px system-ui,-apple-system,sans-serif;
      ">✕</button>
    </div>
    <!-- One default path (PLAN-qa-workflow P0): Claude Code, or Copy. The
         other apps are one click away, not five equal choices. -->
    <div id="tb-ai-more" hidden style="padding:0 14px 12px;display:flex;gap:8px;flex-wrap:wrap;background:#11151A">
      <button data-ai-action="claude-app" title="Opens the Claude desktop app on a new chat (claude://)" style="
        flex:1 1 110px;display:inline-flex;align-items:center;justify-content:center;gap:8px;
        padding:10px 14px;border:1px solid rgba(204,120,92,0.6);border-radius:8px;cursor:pointer;
        background:transparent;color:#F2B8A3;font:600 13px system-ui,-apple-system,sans-serif;
      ">Claude app</button>
      <button data-ai-action="claude" title="Opens claude.ai in a new tab" style="
        flex:1 1 110px;display:inline-flex;align-items:center;justify-content:center;gap:8px;
        padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#FAFAFA;font:600 13px system-ui,-apple-system,sans-serif;
      ">Claude web</button>
      <button data-ai-action="chatgpt" title="Opens ChatGPT in a new tab" style="
        flex:1 1 110px;display:inline-flex;align-items:center;justify-content:center;gap:8px;
        padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#FAFAFA;font:600 13px system-ui,-apple-system,sans-serif;
      ">ChatGPT</button>
    </div>
    <div style="padding:0 14px 12px;background:#11151A;font-size:11px;color:#8A8F98">${escapeHtml(CLAUDE_CODE_HINT)}</div>
  `);
  overlay.appendChild(card);
  // Append INSIDE the open ticket modal so it shares the same stacking context
  // and paints on top. Appending to document.body left it behind the modal —
  // both used the max z-index, so DOM order decided and the modal won.
  const host = document.getElementById(MODAL_ID) || document.body;
  host.appendChild(overlay);
  // The prompt preview is the thing people actually need to scroll.
  const preview = card.querySelector<HTMLElement>("pre");
  if (preview) _ownWheelScroll(preview);

  card.querySelectorAll<HTMLButtonElement>("button[data-ai-action]").forEach((b) => {
    b.addEventListener("mouseenter", () => { b.style.filter = "brightness(1.1)"; });
    b.addEventListener("mouseleave", () => { b.style.filter = ""; });
  });

  overlay.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const action = target.closest("[data-ai-action]")?.getAttribute("data-ai-action");
    // Desktop apps first (owner, 2026-12-01). The prompt is already on the
    // clipboard, so a long one that doesn't fit the link can be pasted.
    if (action === "more") {
      const more = card.querySelector<HTMLElement>("#tb-ai-more");
      const btn = target.closest<HTMLElement>("[data-ai-action]");
      if (more && btn) { more.hidden = !more.hidden; btn.setAttribute("aria-expanded", String(!more.hidden)); }
      return;
    }
    if (action === "claude-code") { openInClaudeCode(prompt); close(); }
    else if (action === "claude-app") { openInClaudeApp(prompt); close(); }
    else if (action === "claude") { openInClaude(prompt); close(); }
    else if (action === "chatgpt") { openInChatGPT(prompt); close(); }
    else if (action === "copy") {
      void _copyToClipboard(prompt);
      // tiny visual feedback — pulse the button
      const btn = target.closest("button");
      if (btn) {
        btn.textContent = "✓ Copied";
        setTimeout(() => { setInnerHTML(btn, `${_ic("copy")} Copy again`); }, 1100);
      }
    }
    else if (action === "close" || target === overlay) close();
  });

  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  function close() {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  }
  document.addEventListener("keydown", onKey);
}

// ── MCP hand-off card ───────────────────────────────────────────────────
// Shown after a successful .html export. The exported file is exactly what
// the TraceBug MCP server reads, so this closes the loop: copy one prompt,
// paste it into Claude Code / Cursor sitting in the codebase, and the agent
// debugs from the report. Mirrors Jam's "copy AI prompt" hand-off — but the
// data stays on disk instead of a vendor cloud.
function showMcpHandoffCard(filename: string, sizeBytes?: number): void {
  document.getElementById("tb-mcp-handoff")?.remove();
  const prompt = generateMcpPrompt(filename);
  // This runs AFTER the async export finished, i.e. outside the click's
  // user-activation window — Firefox blocks clipboard writes there. The old
  // fire-and-forget writeText surfaced an unhandled rejection that TraceBug's
  // own error toast then reported to the user. Await via the helper (which
  // also has an execCommand fallback) and, if the copy was blocked, rewrite
  // the header so it doesn't lie about the prompt being on the clipboard.
  void _copyToClipboard(prompt).then((ok) => {
    if (ok) return;
    const state = document.querySelector<HTMLElement>("#tb-mcp-handoff [data-copy-state]");
    if (state) {
      setInnerHTML(state, `Your browser blocked the auto-copy — click <strong>Copy prompt again</strong> below, then paste it into <strong>Claude Code</strong> or <strong>Cursor</strong> opened in the codebase that owns the bug.`);
    }
  });

  // This replay .html is built for a human (open in a browser) and for the MCP
  // server (parses the data) — NOT for pasting into a chat. Even compressed it's
  // mostly rrweb runtime + DOM-replay data that a chat model reads as noise and
  // rejects with "Prompt is too long". So always point chat users at the tiny
  // text-only artifacts instead, regardless of file size.
  const sizeNote = sizeBytes ? ` (this one is <strong>${_formatBytes(sizeBytes)}</strong>)` : "";
  const bigFileNote = `<div style="margin-top:10px;padding:9px 11px;border-radius:8px;background:rgba(255,92,108,0.08);border:1px solid rgba(255,92,108,0.18);font-size:11.5px;color:#B7BECB;line-height:1.5">
         Pasting into a <strong>chat</strong> (Claude / ChatGPT) instead? Don't upload this replay file${sizeNote} — use <strong>AI report (.html)</strong> or <strong>Download report (.md)</strong> from the <strong>More&nbsp;▾</strong> menu. Both are a few KB of plain text built for chat.
       </div>`;

  // One-time MCP setup per tool (src/exporters/agent-setup.ts, shared with
  // Home's Agent tab). Default: Claude Code.
  let mcpTool = "claude";

  // Same overlay/card look as showAIPromptPopover — shares its stylesheet
  // (injected here too, in case this popover runs first). The tool-picker
  // buttons used to recompute an inline style string per click
  // (toolBtnCss) — replaced with a .active class toggle, since that inline
  // mutation is blocked the same way under a strict page CSP.
  if (!document.getElementById("tb-ai-pop-anim")) {
    const s = createStyleTag("tb-ai-pop-anim");
    s.textContent = `
      @keyframes tb-ai-pop-in { from { opacity:0; transform:scale(0.96); } to { opacity:1; transform:scale(1); } }
      .tb-ai-pop-overlay {
        position: fixed; inset: 0; z-index: 2147483647;
        background: rgba(5, 7, 12, 0.65);
        backdrop-filter: blur(4px);
        display: flex; align-items: center; justify-content: center;
        padding: 20px;
        font-family: system-ui, -apple-system, sans-serif;
        animation: tb-ai-pop-in 0.16s ease;
      }
      .tb-ai-pop-card {
        width: 100%; max-width: 560px; max-height: 80vh;
        background: #11151A;
        border: 1px solid rgba(255,92,108,0.28);
        border-radius: 14px;
        box-shadow: 0 24px 72px rgba(0,0,0,0.6);
        display: flex; flex-direction: column;
        color: #FAFAFA;
        overflow: hidden;
      }
      .tb-mcp-tool-btn {
        padding: 5px 11px; border-radius: 999px; cursor: pointer;
        font: 600 11px system-ui, -apple-system, sans-serif;
        border: 1px solid rgba(255,255,255,0.14);
        background: transparent; color: #A1A1AA;
      }
      .tb-mcp-tool-btn.active {
        border-color: #FF5C6C; background: rgba(255,92,108,0.18); color: #FF8590;
      }
    `;
    document.head.appendChild(s);
  }

  const escaped = prompt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const overlay = document.createElement("div");
  overlay.id = "tb-mcp-handoff";
  overlay.className = "tb-ai-pop-overlay";
  const card = document.createElement("div");
  card.className = "tb-ai-pop-card";
  setInnerHTML(card, `
    <div style="padding:16px 18px;border-bottom:1px solid rgba(255,255,255,0.06);">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
        <span style="display:inline-flex;line-height:1">${_ic("sparkles")}</span>
        <div style="font-size:14px;font-weight:600;letter-spacing:-0.01em">Debug this export with your coding agent</div>
      </div>
      <div data-copy-state style="font-size:12px;color:#A1A1AA;line-height:1.45">
        ✓ Prompt copied · paste it into <strong>Claude Code</strong> or <strong>Cursor</strong> opened in the codebase that owns the bug.
        The agent reads the .html via TraceBug's local MCP server — nothing is uploaded.
      </div>
      <div style="margin-top:12px">
        <div style="display:flex;gap:6px;margin-bottom:7px;align-items:center">
          <span style="font-size:10.5px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#71717A;margin-right:2px">One-time setup</span>
          ${Object.entries(MCP_SETUP)
            .map(([key, t]) => `<button data-mcp-tool="${key}" class="tb-mcp-tool-btn${key === "claude" ? " active" : ""}">${t.label}</button>`)
            .join("")}
        </div>
        <div style="display:flex;gap:6px;align-items:stretch">
          <code id="tb-mcp-setup-cmd" style="flex:1;overflow-x:auto;white-space:nowrap;padding:8px 10px;border-radius:8px;background:#0B0B10;border:1px solid rgba(255,255,255,0.08);font:11px ui-monospace,'SF Mono',Consolas,monospace;color:#CBD2DA">${MCP_SETUP.claude.cmd}</code>
          <button data-mcp-action="copy-setup" title="Copy setup command" style="display:inline-flex;align-items:center;padding:0 11px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;background:transparent;color:#A1A1AA;font:600 12px system-ui,sans-serif">${_ic("copy")}</button>
        </div>
        <div id="tb-mcp-setup-where" style="margin-top:6px;font-size:11px;color:#71717A;line-height:1.4">${MCP_SETUP.claude.where}</div>
      </div>
      ${bigFileNote}
    </div>
    <pre style="
      margin:0;padding:14px 18px;
      flex:1;overflow:auto;
      background:#0B0B10;
      font-family:ui-monospace,'SF Mono','JetBrains Mono',Consolas,monospace;
      font-size:11.5px;line-height:1.55;
      color:#CBD2DA;
      white-space:pre-wrap;word-break:break-word;
      border-bottom:1px solid rgba(255,255,255,0.06);
    ">${escaped}</pre>
    <div style="padding:10px 18px;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;flex-wrap:wrap;align-items:center;gap:6px;background:#11151A">
      <span style="font-size:11px;font-weight:600;color:#71717A;margin-right:2px">Where's this report headed?</span>
      ${["a developer", "an AI coding agent", "a GitHub issue", "just testing"]
        .map(
          (dest) => `<a href="${_feedbackUrl("other", `After export, this report goes to: ${dest}.`)}" target="_blank" rel="noopener" style="
            padding:4px 10px;border-radius:999px;text-decoration:none;
            font:500 11px system-ui,-apple-system,sans-serif;
            border:1px solid rgba(255,255,255,0.14);color:#A1A1AA;
          ">${dest}</a>`
        )
        .join("")}
    </div>
    <div style="padding:12px 14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:#11151A">
      <button data-mcp-action="copy" style="
        flex:1 1 140px;display:inline-flex;align-items:center;justify-content:center;gap:6px;
        padding:10px 14px;border:0;border-radius:8px;cursor:pointer;
        background:var(--tb-accent, #FF5C6C);color:var(--tb-on-accent, #0B0D14);font:600 13px system-ui,-apple-system,sans-serif;
      ">${_ic("copy")} Copy prompt again</button>
      <a href="https://tracebug.dev/docs/mcp" target="_blank" rel="noopener" style="
        display:inline-flex;align-items:center;justify-content:center;gap:6px;
        padding:10px 14px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;
        color:#FAFAFA;font:600 13px system-ui,-apple-system,sans-serif;text-decoration:none;
      ">MCP setup guide ↗</a>
      <button data-mcp-action="close" aria-label="Close" style="
        display:inline-flex;align-items:center;justify-content:center;
        width:38px;padding:10px 0;border:1px solid rgba(255,255,255,0.12);border-radius:8px;cursor:pointer;
        background:transparent;color:#A1A1AA;font:600 14px system-ui,-apple-system,sans-serif;
      ">✕</button>
    </div>
  `);
  overlay.appendChild(card);
  const host = document.getElementById(MODAL_ID) || document.body;
  host.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const tool = target.closest("[data-mcp-tool]")?.getAttribute("data-mcp-tool");
    if (tool && MCP_SETUP[tool]) {
      mcpTool = tool;
      const cmdEl = card.querySelector("#tb-mcp-setup-cmd");
      if (cmdEl) cmdEl.textContent = MCP_SETUP[tool].cmd;
      const whereEl = card.querySelector("#tb-mcp-setup-where");
      if (whereEl) whereEl.textContent = MCP_SETUP[tool].where;
      card.querySelectorAll("[data-mcp-tool]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-mcp-tool") === tool);
      });
      return;
    }
    const action = target.closest("[data-mcp-action]")?.getAttribute("data-mcp-action");
    if (action === "copy") {
      void _copyToClipboard(prompt);
      const btn = target.closest("button");
      if (btn) {
        btn.textContent = "✓ Copied";
        setTimeout(() => { setInnerHTML(btn, `${_ic("copy")} Copy prompt again`); }, 1100);
      }
    } else if (action === "copy-setup") {
      void _copyToClipboard(MCP_SETUP[mcpTool].cmd);
      const btn = target.closest("button");
      if (btn) {
        btn.textContent = "✓";
        setTimeout(() => { setInnerHTML(btn, _ic("copy")); }, 1100);
      }
    } else if (action === "close" || target === overlay) close();
  });
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
  function close() {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  }
  document.addEventListener("keydown", onKey);
}

// ── Share consent dialog ──────────────────────────────────────────────────
// Shown ONCE before the user's first cloud share. Privacy promise vs reality:
// the sanitizer scrubs code-side content (token shapes in logs, URLs, network
// responses) but cannot scrub pixels inside screenshots or video frames. The
// user has to know that before they upload.
//
// "Don't show again" is honored via localStorage. Resolving false aborts
// the share; true proceeds.
/* PHASE2-CLOUD: share consent dialog disabled for Phase 1 offline release —
   only the (also disabled) share-link handler above uses it.
const CONSENT_KEY = "tracebug_share_consent_v1";

// Mount a popup/dialog ABOVE the open ticket modal. The modal and these popups
// all use the max z-index, so a popup appended to document.body can lose to
// #tracebug-root's stacking context and render BEHIND the ticket. Appending it
// inside the modal overlay (last child, same stacking context) guarantees it
// paints on top. Falls back to body when no ticket is open.
function _mountAboveModal(overlay: HTMLElement): void {
  (document.getElementById(MODAL_ID) || document.body).appendChild(overlay);
}

function _confirmShareConsent(root: HTMLElement): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      if (localStorage.getItem(CONSENT_KEY) === "ack") return resolve(true);
    } catch {}

    document.getElementById("tb-share-consent")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "tb-share-consent";
    overlay.className = "tb-share-consent-overlay";

    if (!document.getElementById("tb-share-consent-anim")) {
      const s = createStyleTag("tb-share-consent-anim");
      // Was setInlineStyle() calls on the overlay/card — see .tb-qb-overlay's
      // comment above for why that silently fails under a strict page CSP.
      s.textContent = `
        @keyframes tb-share-consent-in { from { opacity:0; transform:scale(0.96); } to { opacity:1; transform:scale(1); } }
        .tb-share-consent-overlay {
          position: fixed; inset: 0; z-index: 2147483647;
          background: rgba(5, 7, 12, 0.72);
          backdrop-filter: blur(4px);
          display: flex; align-items: center; justify-content: center;
          padding: 20px;
          font-family: system-ui, -apple-system, sans-serif;
          animation: tb-share-consent-in 0.16s ease;
        }
        .tb-share-consent-card {
          width: 100%; max-width: 460px;
          background: #11151A; color: #FAFAFA;
          border: 1px solid rgba(255,92,108,0.32);
          border-radius: 14px;
          box-shadow: 0 24px 72px rgba(0,0,0,0.6);
          padding: 22px 24px;
        }
      `;
      document.head.appendChild(s);
    }

    const card = document.createElement("div");
    card.className = "tb-share-consent-card";
    setInnerHTML(card, `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <span style="font-size:18px;line-height:1">☁️</span>
        <div style="font-size:15px;font-weight:600;letter-spacing:-0.01em">Before you share</div>
      </div>
      <div style="font-size:13px;color:#B9C2CC;line-height:1.55;margin-bottom:14px">
        TraceBug auto-scrubs token shapes (JWTs, Bearer tokens, API keys, etc.)
        from <strong style="color:#FAFAFA">console logs</strong>, <strong style="color:#FAFAFA">URLs</strong>, and
        <strong style="color:#FAFAFA">network responses</strong> before upload.
      </div>
      <div style="font-size:13px;color:#B9C2CC;line-height:1.55;margin-bottom:18px;padding:10px 12px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);border-radius:8px">
        <strong style="color:#F59E0B">Screenshots and video are uploaded as captured.</strong>
        If any frame shows sensitive UI (passwords, tokens, PII), redact or
        delete it before sharing. Use ✎ Annotate to draw over sensitive areas.
      </div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;font-size:12px;color:#A1A1AA">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
          <input type="checkbox" id="tb-consent-dont-show" style="margin:0;cursor:pointer" />
          Don't show this again
        </label>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button data-act="cancel" style="
          padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.14);
          background:transparent;color:#FAFAFA;font:600 13px system-ui,-apple-system,sans-serif;cursor:pointer;
        ">Cancel</button>
        <button data-act="continue" style="
          padding:8px 18px;border-radius:8px;border:0;
          background:var(--tb-accent, #FF5C6C);color:var(--tb-on-accent, #0B0D14);font:600 13px system-ui,-apple-system,sans-serif;cursor:pointer;
        ">I understand — continue</button>
      </div>
    `);
    overlay.appendChild(card);
    _mountAboveModal(overlay);

    const finish = (ok: boolean) => {
      if (ok) {
        const dontShow = (card.querySelector<HTMLInputElement>("#tb-consent-dont-show"))?.checked;
        if (dontShow) {
          try { localStorage.setItem(CONSENT_KEY, "ack"); } catch {}
        }
      }
      overlay.remove();
      document.removeEventListener("keydown", onKey);
      resolve(ok);
    };

    card.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest("[data-act]")?.getAttribute("data-act");
      if (act === "continue") finish(true);
      else if (act === "cancel") finish(false);
    });
    overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(false); });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") finish(false); };
    document.addEventListener("keydown", onKey);

    // Touch the unused root param so TS doesn't gripe when we plug a more
    // theme-aware mount target in later.
    void root;
  });
}
PHASE2-CLOUD */
