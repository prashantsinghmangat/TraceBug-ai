// ── Report builder ────────────────────────────────────────────────────────
// Assembles a complete BugReport from session data, screenshots, and env info.
// One-click report generation — collects everything into a structured object.

import {
  BugReport,
  BugSeverity,
  BugPriority,
  StoredSession,
  ScreenshotData,
  TraceBugEvent,
  NetworkErrorEntry,
  ClickedElementSummary,
  RootCauseHint,
  ContextData,
} from "./types";
import { captureEnvironment } from "./environment";
import { captureStorageSnapshot } from "./storage-capture";
import { getScreenshots } from "./screenshot";
import { getVoiceTranscripts } from "./voice-recorder";
import { getLastVideoRecording, type VideoRecording } from "./video-recorder";
import { getCurrentContext } from "./dev-api";
import { matchErrorPattern, formatPatternMatch } from "./patterns";
import { generateBugTitle, firstFailureIndex } from "./title-generator";
import { buildTimeline } from "./timeline-builder";
import { generateReproSteps } from "./repro-generator";
import { dedupeNetworkRows } from "./network-dedupe";
import { isFailedRequest } from "./request-status";
import { summarizeEvidence } from "./evidence-summary";
import { getNetworkFailures, isSensitiveField } from "./collectors";
import { sanitizeLogText } from "./sanitize/cloud-upload";
import { sanitizeTokenShapes } from "./sanitize/log-text";
import { buildActionChips } from "./action-chips";
import { isNoiseRequest, isBrowserFavicon, shortDisplayPath, redactPathTokens, redactUrl } from "./url-hygiene";
import { getElementAnnotations } from "./annotation-store";
import { getStashedDomReplay } from "./rrweb-recorder";
import { runReportPlugins } from "./plugin-system";
import { rankFailure, recoveredFailures } from "./primary-failure";

/** Element annotations from the in-memory store — [] outside the browser. */
function safeElementAnnotations() {
  try {
    const anns = getElementAnnotations();
    return anns.length ? [...anns] : undefined;
  } catch {
    return undefined;
  }
}

// getLastVideoRecording() is a global "most recent recording" — it says
// nothing about WHICH session it was recorded in. A recording belongs to a
// session only if it started after the session was created; otherwise a stale
// video from an earlier recording would be bundled into a later ticket's
// export. Grace window: on the extension transport the offscreen document
// stamps startedAt the moment capture begins, slightly before the page can
// arm the session, so a strict >= would reject the session's own video.
const VIDEO_SESSION_GRACE_MS = 10_000;

export function getSessionVideo(session: StoredSession | null | undefined): VideoRecording | null {
  if (!session) return null;
  const v = getLastVideoRecording();
  if (!v) return null;
  if (session.attachedVideoAt && session.attachedVideoAt === v.startedAt) return v;
  return v.startedAt >= (session.createdAt || 0) - VIDEO_SESSION_GRACE_MS ? v : null;
}

/**
 * The last recording when it is NOT this ticket's (it started before this
 * capture), so the ticket can say so instead of hiding it. null when it is
 * this ticket's, or when the capture it belongs to was already saved as a
 * ticket (it went with that one). `others`: this page's other sessions.
 */
export function getUnattachedVideo(
  session: StoredSession | null | undefined, others: readonly StoredSession[] = [],
): VideoRecording | null {
  const v = getLastVideoRecording();
  if (!v || !v.sizeBytes || !session || getSessionVideo(session)) return null;
  const owner = others
    .filter((s) => s.sessionId !== session.sessionId && v.startedAt >= (s.createdAt || 0) - VIDEO_SESSION_GRACE_MS)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (owner && (owner.saved || owner.inStore || owner.attachedVideoAt === v.startedAt)) return null;
  if (others.some((s) => s.sessionId !== session.sessionId && s.attachedVideoAt === v.startedAt && (s.saved || s.inStore))) return null;
  return v;
}

/**
 * The DOM replay of an events-only capture (no video), shaped as the same
 * `report.video` object the exporters already understand — with every video
 * field empty. Phase 4 made events-only the popup's default capture, so this
 * is the common case now, not an edge one.
 *
 * Why reuse `report.video` rather than add a field: the .html exporter embeds
 * a video only when it has a real `dataUrl`/`url` (`html-replay.ts`,
 * `hasRealVideo`), so a replay-only object flows through the existing branches
 * untouched and no `video` key reaches the payload. Consumers that mean
 * *actual video* check `dataUrl`, not the object's presence.
 *
 * Deliberately NOT stashed into video-recorder's `_lastRecording`: the ticket
 * modal reads `getSessionVideo()` directly and would render a `<video>` with an
 * empty `src`, which trips its "CSP blocks embedded video" notice.
 */
function getSessionDomReplay(session: StoredSession | null | undefined) {
  if (!session) return undefined;
  const stash = getStashedDomReplay();
  if (!stash || !stash.events.length) return undefined;
  // Same ownership rule as getSessionVideo, so a replay from an abandoned
  // capture can't bleed into a later ticket.
  if (stash.startedAt < (session.createdAt || 0) - VIDEO_SESSION_GRACE_MS) return undefined;
  return {
    url: "",
    dataUrl: "",
    durationMs: stash.durationMs,
    mimeType: "",
    sizeBytes: 0,
    comments: [],
    startedAt: stash.startedAt,
    rrwebEvents: stash.events,
  };
}

/**
 * The message to show for a console-feed entry (error/warning/log/info, plus
 * window errors and unhandled rejections).
 *
 * Every collector emits the text NESTED, as `data.error.message` — window
 * errors, unhandled rejections and console.error/warn/info/log alike (see
 * `wrapConsoleLevel` and `collectErrors` in src/collectors.ts). Reading
 * `data.message` directly, or `data.error?.message || ""` with no further
 * fallback, therefore misses real content: a bare `new TypeError()` has an
 * empty message but a useful NAME, and a non-Error `data.error` shape (a
 * plain string, or an object with no `.message`) must never be stringified
 * outright — that's how an error row used to print the literal text
 * "[object Object]" and a `console.warn()` with no arguments vanished from
 * the feed entirely (the old `.filter(e => !!e.message)` dropped it).
 */
export function extractConsoleMessage(data: TraceBugEvent["data"] | undefined, fallback: string): string {
  const d = (data || {}) as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

  const err: unknown = d.error;
  if (err && typeof err === "object" && !Array.isArray(err)) {
    const e = err as { message?: unknown; name?: unknown };
    return str(e.message) || str(e.name) || str(d.message) || fallback;
  }
  return str(err) || str(d.message) || fallback;
}

export function scrubEventUrls(e: TraceBugEvent): TraceBugEvent {
  const page = typeof e.page === "string" ? redactPathTokens(e.page) : e.page;
  const d = e.data as Record<string, any> | undefined;
  let data = e.data;
  if (d && e.type === "route_change") {
    data = { ...d, from: typeof d.from === "string" ? redactUrl(d.from) : d.from, to: typeof d.to === "string" ? redactUrl(d.to) : d.to };
  } else if (d?.request && typeof d.request.url === "string") {
    data = { ...d, request: { ...d.request, url: redactUrl(d.request.url) } };
  } else if (d?.element && typeof d.element === "object") {
    // A clicked/typed element's form action (defaults to the page URL) and link.
    const el = { ...d.element };
    if (typeof el.formAction === "string") el.formAction = redactUrl(el.formAction);
    if (typeof el.href === "string") el.href = redactUrl(el.href);
    // Sessions captured before A-29 kept token shapes in what was clicked.
    for (const k of ["text", "ariaLabel", "label"]) if (typeof el[k] === "string") el[k] = sanitizeTokenShapes(el[k]);
    data = { ...d, element: el };
  }
  return page === e.page && data === e.data ? e : { ...e, page, data };
}

/** TraceBug.context() values can be set by the host page: a value under a
 *  sensitive key is masked, the rest scrubbed like log text, in every exit (A-30). */
function scrubContext(ctx: ContextData): ContextData {
  const out: ContextData = {};
  for (const [k, v] of Object.entries(ctx || {})) {
    out[k] = typeof v !== "string" ? v : isSensitiveField(k) ? "[REDACTED]" : sanitizeLogText(v);
  }
  return out;
}

export function buildReport(
  session: StoredSession,
  extraScreenshots?: ScreenshotData[]
): BugReport {
  let environment = session.environment || captureEnvironment();

  // Anchor the report to the actual capture moment, then drop events from long
  // before it. A session reused after a long idle gap (hours later) would
  // otherwise make the replay timeline span that whole gap — stale events at
  // the start, the fresh screenshot/recording at the end — e.g. showing
  // "194:44" instead of the real ~28s. captureTs = latest of video start +
  // screenshot timestamps; falls back to the newest event when there's no media.
  const _ssForAnchor = [...getScreenshots(), ...(extraScreenshots || [])];
  const _vidForAnchor = getSessionVideo(session);
  const captureTs = Math.max(
    _vidForAnchor?.startedAt ?? 0,
    ..._ssForAnchor.map((s) => s.timestamp),
    0,
  );
  // Paths and URLs the events keep go through the URL rule once more (audit
  // PRIV-5/6): a reset or magic-link token in the path, or a session stored by
  // an older version. Every ticket, export, timeline and generated Playwright
  // test reads these events. Copies only; the stored session is untouched (a
  // saved test still needs the real path to replay).
  const events = trimStaleEvents(session.events, captureTs).map(scrubEventUrls);

  // The page the bug happened on, not the one the capture started on: a bug
  // two navigations in was reported under the landing page's URL. The page of
  // the first failure, else of the last event; the start page is kept.
  const _bugIdx = firstFailureIndex(events);
  const bugPage = (_bugIdx >= 0 ? events[_bugIdx] : events[events.length - 1])?.page;
  if (bugPage && environment.url) {
    try {
      const start = new URL(environment.url);
      if (start.pathname !== bugPage) {
        environment = { ...environment, url: start.origin + bugPage, startUrl: environment.url };
      }
    } catch { /* unparseable start URL — leave it */ }
  }

  // Repro steps from this session's events, every time. The copy stored at
  // the first error was frozen then, and could be built before the newest
  // events were written — missing the click that caused the bug.
  let steps = "";
  if (events.length > 0) {
    const errorMsg = session.errorMessage || "Issue reported by tester";
    // Screenshots go in so each step names the shot taken after it.
    const result = generateReproSteps(events, errorMsg, session.errorStack || undefined, !!session.errorMessage,
      { screenshots: _ssForAnchor });
    steps = result.reproSteps;
  }
  if (!steps) steps = session.reproSteps || "";

  // Collect console errors (deduplicated by message). Errors only — used by
  // GitHub/Jira/markdown exports + the root-cause + severity rules.
  const seenErrors = new Set<string>();
  const consoleErrors = events
    .filter(e => ["error", "unhandled_rejection", "console_error"].includes(e.type))
    // Second pass (audit PRIV-4): capture already scrubs, but a session saved
    // by an older version, or text from a path that missed it, is cleaned
    // here — every ticket, export, issue body and AI prompt reads this report.
    .map(e => ({
      message: sanitizeLogText(extractConsoleMessage(e.data, "Runtime error")),
      stack: e.data.error?.stack ? sanitizeLogText(e.data.error.stack) : e.data.error?.stack,
      timestamp: e.timestamp,
    }))
    .filter(e => {
      if (seenErrors.has(e.message)) return false;
      seenErrors.add(e.message);
      return true;
    });

  // Full console capture across all levels — used by the modal + HTML
  // export Console tab so devs see warnings and logs alongside errors,
  // matching what's in DevTools. This is now the ONLY place these entries
  // render (the Actions tab dropped error/warning chips — see action-chips.ts
  // — so console output isn't duplicated across both tabs).
  const levelMap: Record<string, "error" | "warn" | "log" | "info"> = {
    "error": "error",
    "unhandled_rejection": "error",
    "console_error": "error",
    "console_warn": "warn",
    "console_info": "info",
    "console_log": "log",
  };
  const levelFallback: Record<"error" | "warn" | "log" | "info", string> = {
    error: "Runtime error", warn: "Warning", log: "Log", info: "Info",
  };
  const consoleLogs = events
    .filter(e => e.type in levelMap)
    .map(e => {
      const level = levelMap[e.type];
      return {
        level,
        message: sanitizeLogText(extractConsoleMessage(e.data, levelFallback[level])),
        stack: e.data.error?.stack ? sanitizeLogText(e.data.error.stack) : e.data.error?.stack,
        timestamp: e.timestamp,
      };
    });

  // Collect ALL captured requests (success + failure) for the Network tab.
  // URLs are already sanitized in collectors.ts (sensitive query params replaced).
  // Every fetch/XHR arrives twice — once from the wrapper, once from the
  // Resource Timing backfill, the second one always claiming `GET` because
  // timing has no method. `source`/`initiatorType`/`startedAt` ride along only
  // so dedupeNetworkRows can pair them; they are stripped before the rows
  // reach the report, which keeps NetworkRequestEntry unchanged.
  const networkRows = events
    .filter(e => e.type === "api_request" && e.data.request)
    .map(e => ({
      // No `|| "GET"`: a Resource-Timing-only row for a fetch/XHR has a method
      // the browser never told us, and the report renders that empty value as
      // "—". Defaulting it to GET is how a POST ended up shown twice, once as
      // a request that never happened.
      method: typeof e.data.request?.method === "string" ? e.data.request.method : "GET",
      url: e.data.request?.url || "",
      status: e.data.request?.statusCode || 0,
      duration: e.data.request?.durationMs || 0,
      timestamp: e.timestamp,
      phase: e.data.request?.phase as "page-load" | undefined,
      source: e.data.request?.source as string | undefined,
      initiatorType: e.data.request?.initiatorType as string | undefined,
      startedAt: e.data.request?.startedAt as number | undefined,
      ...(e.data.request?.aborted ? { aborted: true } : {}),
      ...(e.data.request?.opaque ? { opaque: true } : {}),
      // Persisted failure snippet (attachResponseSnippet) — survives reloads.
      ...(typeof e.data.request?.response === "string" && e.data.request.response
        ? { response: e.data.request.response as string } : {}),
    }));
  const pageUrl = session.environment?.url || (typeof location !== "undefined" ? location.href : undefined);
  const networkRequests: import("./types").NetworkRequestEntry[] = dedupeNetworkRows(networkRows, { baseUrl: pageUrl })
    // `source` is dropped here, so a status-0 timing row keeps what it meant:
    // the status is unknown, not that the request failed (request-status.ts).
    .map(({ source, initiatorType: _i, startedAt: _st, ...row }) =>
      source === "resource-timing" && row.status === 0 ? { ...row, statusUnknown: true } : row);

  // Enrich failed requests in `networkRequests` with response snippets from the
  // in-memory failure buffer (last 10 only; snippets not persisted).
  // Match by (method+url+status) and nearest timestamp within 5s.
  // Only consider buffer entries captured during THIS session — otherwise
  // failures from a previously-cleared session would leak in.
  const sessionStart = events[0]?.timestamp ?? (captureTs || session.createdAt || 0);
  const buffer = getNetworkFailures().filter(b => b.timestamp >= sessionStart);
  for (const entry of networkRequests) {
    if (!isFailedRequest(entry)) continue;
    const match = buffer.find(
      b =>
        b.url === entry.url &&
        b.method === entry.method &&
        b.status === entry.status &&
        Math.abs(b.timestamp - entry.timestamp) < 5000
    );
    if (match && match.response && !entry.response) entry.response = match.response;
  }

  // If an in-memory failure wasn't yet persisted to events (race on async body
  // read), still surface it so the report isn't missing the snippet.
  for (const buf of buffer) {
    const already = networkRequests.some(
      n => n.url === buf.url && n.method === buf.method && n.status === buf.status && Math.abs(n.timestamp - buf.timestamp) < 5000
    );
    if (!already) {
      networkRequests.push({
        method: buf.method,
        url: buf.url,
        status: buf.status,
        duration: 0,
        timestamp: buf.timestamp,
        response: buf.response,
      });
    }
  }

  // Response snippets: same second pass as console text.
  for (const r of networkRequests) {
    if (typeof r.response === "string" && r.response) r.response = sanitizeLogText(r.response);
  }

  // Failure-only subset used by GitHub/Jira/markdown exports + root-cause logic.
  // The browser's own /favicon.ico request is not the app's: its 404 stays in
  // the Network tab but is never counted as one of the report's failures.
  const networkErrors: NetworkErrorEntry[] = networkRequests
    .filter(r => isFailedRequest(r) && !isBrowserFavicon(r.url))
    .map(r => ({ ...r }));

  // Screenshots from memory + any extras
  const screenshots = [...getScreenshots(), ...(extraScreenshots || [])];

  // Timeline
  const timeline = buildTimeline(events, { baseUrl: pageUrl });

  // Voice transcripts from memory
  const voiceTranscripts = getVoiceTranscripts();

  // Most recent screen recording — only if it belongs to THIS session. With no
  // video (the events-only capture that Phase 4 made the default), fall back to
  // this session's DOM replay, which carries the same `rrwebEvents` the .html
  // exporter embeds.
  const lastVideo = getSessionVideo(session);
  const video = lastVideo ? {
    url: lastVideo.url,
    dataUrl: lastVideo.dataUrl, // raw base64 — exports use this directly
    durationMs: lastVideo.durationMs,
    mimeType: lastVideo.mimeType,
    sizeBytes: lastVideo.sizeBytes,
    comments: lastVideo.comments.slice(),
    startedAt: lastVideo.startedAt,
    rrwebEvents: lastVideo.rrwebEvents, // DOM replay stream — embedded by the .html exporter
    endReason: lastVideo.endReason,
  } : getSessionDomReplay(session);

  // Auto-generate title
  const title = generateBugTitle(session);

  // Last ~10 readable user actions (FIFO, newest last)
  const sessionSteps = generateSessionSteps(events);
  const actionChips = buildActionChips(events);

  // The element the user clicked just before the bug
  const clickedElement = extractClickedElement(events);

  // Build report first, then generate summary + rootCause + severity from full context
  const report: BugReport = {
    title,
    summary: "",
    steps,
    environment: { ...environment, url: redactUrl(environment.url || ""), ...(environment.startUrl ? { startUrl: redactUrl(environment.startUrl) } : {}) },
    consoleErrors,
    consoleLogs,
    networkErrors,
    networkRequests,
    sessionSteps,
    actionChips,
    clickedElement,
    rootCause: { hint: "", confidence: "low" },
    severity: "low",
    priority: "low",
    // The snapshot from the first error / stop when there is one; a live read
    // otherwise (a report built while still capturing).
    storage: session.storageSnapshot || captureStorageSnapshot(),
    annotations: session.annotations || [],
    // Element-level markup (annotate/inspect) with computed-style evidence.
    elementAnnotations: safeElementAnnotations(),
    screenshots,
    timeline,
    voiceTranscripts,
    video,
    context: scrubContext(getCurrentContext()),
    // Store the trimmed-events session so the HTML export's timeline/duration
    // match the live ticket (both anchored to the capture, no stale span).
    session: { ...session, events },
    generatedAt: Date.now(),
  };

  report.summary = generateSmartSummary(report);
  // Before the hint: "no errors captured" is only a clean bill when the
  // capture was complete (nothing evicted, console capture on).
  report.evidence = summarizeEvidence(report);
  report.rootCause = generateRootCauseHint(report);
  report.severity = determineSeverity(report);
  // Priority is the tester's call; default it from severity when unset.
  report.priority = session.priority ?? derivePriorityFromSeverity(report.severity);
  return runReportPlugins(report);
}

/** Default priority mapping when the tester hasn't set one explicitly. */
export function derivePriorityFromSeverity(severity: BugSeverity): BugPriority {
  if (severity === "critical" || severity === "high") return "high";
  if (severity === "medium") return "medium";
  return "low";
}

/** Title-case label for a priority, e.g. "High". */
export function priorityLabel(priority: BugPriority): string {
  return priority.charAt(0).toUpperCase() + priority.slice(1);
}

/**
 * Drop events from long before the capture so a session reused after a long
 * idle gap doesn't make the replay timeline span hours. `anchorTs` is the
 * capture moment (video start / latest screenshot); when 0 (no media) we anchor
 * to the newest event. Events older than `lookbackMs` before the anchor are
 * dropped. May return an empty array — correct when every event is stale.
 */
export function trimStaleEvents(
  events: TraceBugEvent[],
  anchorTs: number,
  lookbackMs = 30 * 60 * 1000,
): TraceBugEvent[] {
  if (events.length === 0) return events;
  const anchor = anchorTs > 0 ? anchorTs : Math.max(...events.map((e) => e.timestamp));
  const cutoff = anchor - lookbackMs;
  return events.filter((e) => e.timestamp >= cutoff);
}

// ── Smart Summary ─────────────────────────────────────────────────────────
// Single-sentence description at the top of every report.
// Priority: network failure + click > error + click > network > error > click > page.

/**
 * Generate a single-sentence summary that tells a developer what went wrong
 * and where, instantly. Example:
 *   "API POST /orders failed with 500 when clicking 'Place Order' on /checkout"
 */
export function generateSmartSummary(report: BugReport): string {
  const page = report.environment?.url
    ? safePath(report.environment.url)
    : (report.session?.events?.[0]?.page || "/");
  const click = report.clickedElement;
  // Same pick as generateRootCauseHint below and the saved test's recorded error (rankFailure):
  // shown together, they must never disagree about what failed (testbed D1).
  const pick = rankFailure(report);
  const firstNet = pick.kind === "network" ? pick.request : null;
  const firstErr = pick.kind === "console" ? pick.error : null;

  const clickPhrase = click ? describeClickPhrase(click) : "";
  const pagePhrase = ` on ${page}`;

  // 1. Network failure + click → richest summary
  if (firstNet && clickPhrase) {
    return `API ${firstNet.method ? firstNet.method + " " : ""}${shortPath(firstNet.url)} failed with ${formatStatus(firstNet.status)} when ${clickPhrase}${pagePhrase}`;
  }

  // 2. Error + click → runtime failure tied to an action
  if (firstErr && clickPhrase) {
    const errType = classifyErrorType(firstErr.message);
    return `${errType} thrown when ${clickPhrase}${pagePhrase} — ${truncateMsg(firstErr.message, 80)}`;
  }

  // 3. Network failure alone
  if (firstNet) {
    return `API ${firstNet.method ? firstNet.method + " " : ""}${shortPath(firstNet.url)} failed with ${formatStatus(firstNet.status)}${pagePhrase}`;
  }

  // 4. Error alone
  if (firstErr) {
    const errType = classifyErrorType(firstErr.message);
    return `${errType}${pagePhrase}: ${truncateMsg(firstErr.message, 100)}`;
  }

  // 5. Click alone
  if (clickPhrase) {
    const healed = recoveredFailures(report).length;
    return `User action — ${clickPhrase}${pagePhrase} (${healed ? "no errors; failed requests later succeeded" : "no errors captured"})`;
  }

  // 6. Pure page/session fallback
  return `Bug report captured${pagePhrase}`;
}

function describeClickPhrase(click: ClickedElementSummary): string {
  const label = click.text?.trim() || click.ariaLabel || click.testId || click.id || click.tag || "element";
  const kind =
    click.tag === "button" ? "button" :
    click.tag === "a" ? "link" :
    click.tag === "input" ? "input" :
    "element";
  return `clicking '${truncateMsg(label, 40)}' ${kind}`;
}

function formatStatus(status: number): string {
  if (status === 0) return "Network Error";
  return String(status);
}

function shortPath(url: string): string {
  // Delegates to the shared hygiene helper: hash-like segments get a middle
  // ellipsis so no URL shape (camo hex, content hashes) can flood a hint.
  return shortDisplayPath(url);
}

function safePath(url: string): string {
  try { return new URL(url).pathname || "/"; } catch { return url; }
}

function classifyErrorType(msg: string): string {
  const m = (msg || "").toLowerCase();
  if (m.includes("typeerror")) return "TypeError";
  if (m.includes("referenceerror")) return "ReferenceError";
  if (m.includes("syntaxerror")) return "SyntaxError";
  if (m.includes("rangeerror")) return "RangeError";
  const match = (msg || "").match(/^(\w+Error)/);
  if (match) return match[1];
  return "Error";
}

function truncateMsg(msg: string, n: number): string {
  if (!msg) return "";
  const single = msg.replace(/\s+/g, " ").trim();
  return single.length > n ? single.slice(0, n) + "…" : single;
}

// ── Session Steps ─────────────────────────────────────────────────────────
// Last ~10 user-facing actions as plain-English strings.

const SESSION_STEPS_LIMIT = 10;

/** Produce up to 10 readable user-action strings, newest last. */
export function generateSessionSteps(events: TraceBugEvent[]): string[] {
  const steps: string[] = [];
  let last: { line: string; at: number } | null = null;
  for (const ev of events) {
    const line = describeStep(ev);
    if (!line) continue;
    // One click can arrive as two events (a link and its inner element): the
    // same line again within a moment is that click, not a second one (U6).
    if (last && last.line === line && ev.type === "click" && Math.abs((ev.timestamp || 0) - last.at) < 1000) continue;
    steps.push(line);
    last = { line, at: ev.timestamp || 0 };
  }
  // Keep only the last N (FIFO)
  return steps.slice(-SESSION_STEPS_LIMIT);
}

function describeStep(ev: TraceBugEvent): string | null {
  switch (ev.type) {
    case "click": {
      const el = ev.data.element;
      const label = (el?.text || el?.ariaLabel || el?.id || el?.tag || "element").toString().trim().split("\n")[0];
      const kind =
        el?.tag === "button" || el?.buttonType ? "button" :
        el?.tag === "a" ? "link" :
        el?.tag || "element";
      return `Clicked '${truncateMsg(label, 40)}' ${kind}`;
    }
    case "route_change":
      return `Navigated to ${ev.data.to || "/"}`;
    case "form_submit": {
      const id = ev.data.form?.id;
      return id ? `Submitted '${id}' form` : "Submitted form";
    }
    case "select_change": {
      const name = ev.data.element?.name || "dropdown";
      const val = ev.data.element?.selectedText || ev.data.element?.value || "";
      return `Selected '${truncateMsg(val, 30)}' in ${name}`;
    }
    // Inputs intentionally skipped — too noisy for a 10-step summary.
    default:
      return null;
  }
}

// ── Clicked Element ───────────────────────────────────────────────────────
// Extract the most recent click's element info for use in smart summary
// and in downstream export formats (GitHub / Jira).

export function extractClickedElement(events: TraceBugEvent[]): ClickedElementSummary | null {
  // The click that led to the first failure, not the session's last click —
  // the summary and root-cause hint name this element ("thrown when clicking …").
  const failure = firstFailureIndex(events);
  for (let i = failure >= 0 ? failure : events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.type !== "click") continue;
    const el = ev.data.element || {};
    return {
      tag: el.tag || "",
      text: ((el.text || "").toString().trim().split("\n")[0] || "").slice(0, 120),
      selector: el.selector || undefined,
      id: el.id || undefined,
      ariaLabel: el.ariaLabel || undefined,
      testId: el.testId || undefined,
      page: ev.page || "/",
    };
  }
  return null;
}

// ── Root Cause Hint Engine ────────────────────────────────────────────────
// Deterministic, no API calls, no dependencies. Pure function of report data.
// Three-tier confidence based on which signal is strongest:
//   HIGH   → a failed network request with a server status is present
//   MEDIUM → a request that never completed (status 0), or a JS runtime
//            error (but no network failure)
//   LOW    → only a click / fallback

const RC_LABEL_MAX = 40;

/** The root-cause hint's opening when nothing failed — also how the MCP
 *  investigation guide and the AI prompt recognize a no-failure report. */
export const NO_FAILURE_HINT = "No errors or failed requests were captured";

/**
 * Produce a best-guess cause for the bug. Runs in O(1) on report fields
 * that are already computed — no event scans, no async.
 */
export function generateRootCauseHint(report: BugReport): RootCauseHint {
  const netErrors = report.networkErrors || [];
  // rankFailure: a server failure, then an uncaught error, then a 4xx, then a logged error. A
  // failed badge/image/font/analytics request is page noise and never counts; neither does a
  // request the same endpoint later answered fine (wrong passwords before the right one, testbed D1).
  const pick = rankFailure(report);
  const firstNet = pick.kind === "network" ? pick.request : null;
  const firstErr = pick.kind === "console" ? pick.error : null;
  const healed = pick.kind === "none" ? recoveredFailures(report)[0] : undefined;
  const firstNoise = pick.kind === "none" ? netErrors.find(n => isNoiseRequest(n.url)) : undefined;
  const click = report.clickedElement;

  // ── HIGH confidence ── Application network failure tells us what broke ──
  if (firstNet) {
    const endpoint = shortPath(firstNet.url);
    const status = firstNet.status === 0 ? "Network Error" : String(firstNet.status);
    // Unknown method (a timing-only row): name the endpoint without a verb
    // rather than asserting a GET that may never have happened.
    const method = firstNet.method ? firstNet.method + " " : "";
    const actionPhrase = click ? ` after clicking '${clickLabel(click)}'` : "";
    // Status 0: the browser never finished the request, so it isn't the
    // server's answer. An ad blocker, being offline or CORS cause most of
    // these (a blocked Statsig call on chatgpt.com read as the bug, "high").
    if (firstNet.status === 0) {
      return {
        hint: `API ${method}${endpoint} failed with ${status}${actionPhrase} (status 0: the browser never completed it; usually an ad blocker or privacy extension, being offline, or CORS)`,
        confidence: "medium",
      };
    }
    return {
      hint: `API ${method}${endpoint} failed with ${status}${actionPhrase}`,
      confidence: "high",
    };
  }

  // ── MEDIUM confidence ── Runtime error with no network context ──────────
  if (firstErr && firstErr.message) {
    const errType = classifyErrorType(firstErr.message);
    const suggestion = suggestCauseFromError(firstErr.message);
    return {
      hint: `${errType} ${suggestion}`,
      confidence: "medium",
    };
  }

  // ── LOW confidence ── Only requests that later succeeded ────────────────
  if (healed) {
    const method = healed.method ? healed.method + " " : "";
    const status = healed.status === 0 ? "Network Error" : String(healed.status);
    return {
      hint: `API ${method}${shortPath(healed.url)} failed with ${status}, then succeeded on a later try (a retry or a corrected entry, such as a wrong password) — likely not the bug's cause. If something looked wrong, the reporter's description says what was expected.`,
      confidence: "low",
    };
  }

  // ── LOW confidence ── Only asset/third-party failures — say so honestly ─
  if (firstNoise) {
    return {
      hint: `A page resource failed to load (${shortDisplayPath(firstNoise.url)}) — likely a third-party image/analytics asset, not the bug's cause`,
      confidence: "low",
    };
  }

  // ── LOW confidence ── Click with no error / network signal ──────────────
  // Say what was (not) captured; never guess a cause. "Click on X did not
  // trigger any observable effect" used to be asserted here without checking
  // anything — a playground run showed it right after the click visibly placed
  // an order. No captured error does not mean no bug (a wrong total throws
  // nothing), so the reader is pointed at the description instead.
  // An incomplete capture (events evicted, console capture off) can't vouch
  // for "nothing failed" — say why, so the gap isn't read as a clean session.
  const caveat = report.evidence && !report.evidence.complete
    ? ` The capture is incomplete (${incompleteReason(report)}), so an error may have been missed.`
    : "";
  if (click) {
    const what = (click.tag || "").toLowerCase() === "a"
      ? `clicking the link '${clickLabel(click)}' (navigation)`
      : `clicking '${clickLabel(click)}'`;
    return {
      hint: `${NO_FAILURE_HINT} — last action was ${what}.${caveat} If something looked wrong, the reporter's description says what was expected.`,
      confidence: "low",
    };
  }

  // No actionable signal at all
  return {
    hint: `${NO_FAILURE_HINT}.${caveat} If something looked wrong, the reporter's description says what was expected.`,
    confidence: "low",
  };
}

/** Why a capture's evidence is incomplete, in a few words (see EvidenceSummary.complete). */
export function incompleteReason(report: BugReport): string {
  const reasons: string[] = [];
  const evicted = report.session?.droppedEvents || 0;
  if (evicted > 0) reasons.push(`${evicted} earliest event${evicted === 1 ? "" : "s"} dropped`);
  if (report.session?.consoleLevel === "none") reasons.push("console capture was off");
  return reasons.join(", ");
}

/**
 * Render a root-cause hint as a one-line label for report headers.
 * Shared by GitHub / Jira / PDF / Quick-Bug so the phrasing stays consistent.
 *
 * Example: "🔍 Possible Cause (high confidence): API POST /orders failed with 500"
 */
export function formatRootCauseLine(rc: RootCauseHint | null | undefined): string {
  if (!rc || !rc.hint) return "";
  return `\uD83D\uDD0D Possible Cause (${rc.confidence} confidence): ${rc.hint}`;
}

// \u2500\u2500 Severity Auto-Tag \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
// Top-level severity classification \u2014 drives the colored emoji prefix on
// every export title and the badge in the Quick Bug modal. Same rule ladder
// `determinePriority` used in jira-issue.ts; relocated so every export
// (GitHub / PDF / modal / Jira) maps from one source of truth.

const SEVERITY_EMOJI: Record<BugSeverity, string> = {
  critical: "\uD83D\uDD34", // \uD83D\uDD34
  high: "\uD83D\uDFE0",     // \uD83D\uDFE0
  medium: "\uD83D\uDFE1",   // \uD83D\uDFE1
  low: "\uD83D\uDFE2",      // \uD83D\uDFE2
};

const SEVERITY_LABEL: Record<BugSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function determineSeverity(report: BugReport): BugSeverity {
  // Critical errors (TypeError, ReferenceError, SyntaxError) \u2192 critical
  const hasCriticalError = report.consoleErrors.some(e =>
    /TypeError|ReferenceError|SyntaxError/i.test(e.message)
  );
  if (hasCriticalError) return "critical";

  // Server errors (5xx) \u2192 high
  const hasServerError = report.networkErrors.some(r => r.status >= 500);
  if (hasServerError) return "high";

  // Client errors (4xx) or network failures \u2192 medium
  if (report.networkErrors.length > 0) return "medium";

  // Tester-reported critical/major annotation \u2192 medium
  if (report.annotations.some(a => a.severity === "critical" || a.severity === "major")) return "medium";

  // Console errors only \u2192 low
  if (report.consoleErrors.length > 0) return "low";

  return "low";
}

/** Emoji + label, e.g. "\uD83D\uDD34 Critical". */
export function severityBadge(sev: BugSeverity): string {
  return `${SEVERITY_EMOJI[sev]} ${SEVERITY_LABEL[sev]}`;
}

/** Title prefix string, e.g. "\uD83D\uDD34 Critical \u00B7 " \u2014 caller appends raw title. */
export function severityTitlePrefix(sev: BugSeverity): string {
  return `${SEVERITY_EMOJI[sev]} ${SEVERITY_LABEL[sev]} \u00B7 `;
}

function clickLabel(click: ClickedElementSummary): string {
  const raw = click.text || click.ariaLabel || click.testId || click.id || click.tag || "element";
  return truncateMsg(raw, RC_LABEL_MAX);
}

// Heuristic mapping from error message shape → human cause suggestion.
// First tries the categorized Pattern Library v2 (~60 patterns across React,
// Vue, Angular, network, auth, storage, general). Falls back to the legacy
// inline rules if nothing matches — keeps previous behavior on edge cases.
function suggestCauseFromError(msg: string): string {
  const match = matchErrorPattern(msg);
  if (match) return formatPatternMatch(match);

  const m = msg.toLowerCase();

  if (m.includes("cannot read prop") || m.includes("cannot read properties") ||
      m.includes("of undefined") || m.includes("of null")) {
    return "suggests undefined/null data — the response or upstream value was likely missing";
  }
  if (m.includes("cannot set prop") || m.includes("cannot assign to read only")) {
    return "suggests writing to an undefined/null or frozen object";
  }
  if (m.includes("is not a function")) {
    return "suggests the target is not callable — check imports, typos, or a wrong value shape";
  }
  if (m.includes("is not defined") || m.includes("is not a constructor")) {
    return "suggests a missing variable, import, or stale build";
  }
  if (m.includes("maximum call stack")) {
    return "suggests infinite recursion or a render loop";
  }
  if (m.includes("unexpected token") || m.includes("unexpected end of")) {
    return "suggests malformed JSON or a parsing issue in the response";
  }
  if (m.includes("failed to fetch") || m.includes("networkerror") || m.includes("load failed")) {
    return "suggests a blocked or failed request — check CORS, offline, or DNS";
  }
  if (m.includes("aborted") || m.includes("abort")) {
    return "suggests the request was cancelled before completion";
  }
  if (m.includes("timeout") || m.includes("timed out")) {
    return "suggests an upstream service is slow or unreachable";
  }
  if (m.includes("cors")) {
    return "suggests a CORS policy mismatch on the server";
  }
  if (m.includes("permission") || m.includes("denied")) {
    return "suggests a missing permission or authorization failure";
  }
  if (m.includes("quota") || m.includes("exceeded")) {
    return "suggests a storage or rate limit was exceeded";
  }

  return "suggests an unexpected runtime value — inspect inputs and data sources";
}
