import type { AuditCategory, AuditEvidence, AuditRunOf } from "./audit/types";
// ── Configuration ──────────────────────────────────────────────────────────

export interface TraceBugConfig {
  projectId: string;
  maxEvents?: number;       // Max events stored per session (default 500)
  maxSessions?: number;     // Max sessions kept in localStorage (default 50)
  enableDashboard?: boolean; // Show floating dashboard button (default true)

  /**
   * Controls when TraceBug is active. Default: "auto"
   *
   * - "auto"        → Enabled in dev/staging, disabled in production.
   *                    Detects via: import.meta.env, process.env.NODE_ENV,
   *                    or hostname (localhost/127.0.0.1/staging).
   * - "development" → Only enabled when NODE_ENV is "development"
   * - "staging"     → Enabled in dev + staging (hostname contains "staging", "stg", "uat", "qa")
   * - "all"         → Always enabled, including production (USE WITH CAUTION)
   * - "off"         → Completely disabled — SDK does nothing
   * - string[]      → Custom list of allowed hostnames, e.g. ["localhost", "staging.myapp.com"]
   * - true / false  → Aliases for "all" / "off" — the values people reach for first
   */
  enabled?: "auto" | "development" | "staging" | "all" | "off" | string[] | boolean;

  /**
   * Color theme. Default: "light"
   * - "light" → Light background (default)
   * - "dark"  → Dark (cyber-graphite) background
   * - "auto"  → Follows system prefers-color-scheme
   */
  theme?: "light" | "dark" | "auto";

  /**
   * Toolbar position. Default: "right"
   * - "right"        → Vertical rail on right edge (default)
   * - "left"         → Vertical rail on left edge
   * - "bottom-right" → Horizontal bar at bottom-right
   * - "bottom-left"  → Horizontal bar at bottom-left
   */
  toolbarPosition?: "right" | "left" | "bottom-right" | "bottom-left";

  /** Start toolbar in minimized (single FAB) mode. Default: false */
  minimized?: boolean;

  /**
   * Custom keyboard shortcuts.
   * Default: { screenshot: 'ctrl+shift+s', annotate: 'ctrl+shift+a', draw: 'ctrl+shift+d' }
   */
  shortcuts?: {
    screenshot?: string;
    annotate?: string;
    draw?: string;
  };

  /**
   * GitHub repo for one-click issue creation, format: "owner/repo".
   * When set, the Quick Bug modal shows an "Open in GitHub" button that
   * opens GitHub's new-issue page with title + body prefilled — no API key
   * needed.
   *
   * Example: TraceBug.init({ projectId: "my-app", githubRepo: "myorg/myapp" })
   */
  githubRepo?: string;

  /**
   * Console log capture level. Default: "all" — warn/info often hold the
   * state-transition breadcrumbs that explain an error, so the repro
   * timeline and Console tab get DevTools parity out of the box. Drop to
   * "warnings" or "errors" for chatty or PII-heavy apps.
   * - "errors"   → Only console.error
   * - "warnings" → console.error + console.warn + console.info
   * - "all"      → adds console.log (default; each non-error level capped at 50/session)
   * - "none"     → No console interception
   */
  captureConsole?: "errors" | "warnings" | "all" | "none";

  /**
   * App-specific redaction rules, applied at capture time on top of the
   * built-in token/secret masking. Use for PII the built-ins can't know
   * about — customer emails, account numbers, internal IDs.
   *
   * Example: TraceBug.init({ projectId: "my-app",
   *   redact: { fields: ["email", "customer_id"], patterns: ["\\b\\d{10}\\b"] } })
   */
  redact?: RedactRules;

  /**
   * Capture a snapshot of localStorage + sessionStorage in each report.
   * Default: true. Values under sensitive-looking keys (token, secret, auth,
   * password, jwt, session, key, …) are redacted before storing. Set false to
   * skip Web Storage capture entirely.
   */
  captureStorage?: boolean;

  /**
   * Include cookie values in the storage snapshot. Default: false — cookies
   * are listed by name only, because `document.cookie` holds every
   * non-HttpOnly cookie of the host (on localhost, other local apps' too).
   * Sensitive-looking values stay masked even when this is true.
   */
  captureCookieValues?: boolean;

  /**
   * Optional team/company name for custom branding in exported reports
   * (premium feature). When set and the user is on the premium plan, a
   * "Reported via TraceBug — {companyName}" header is prepended to GitHub
   * issues, Jira tickets, and plain-text exports. Ignored on the free plan.
   */
  companyName?: string;

  /**
   * Base URL of the TraceBug cloud (auth, storage, dashboard). Defaults to
   * `https://tracebug.dev`. Override for local development or
   * self-hosted deployments. Used by `TraceBug.shareReport()` to mount the
   * hidden iframe bridge.
   */
  cloudEndpoint?: string;

  /**
   * How the SDK was loaded. Default: "page" (the npm SDK, embedded by the app).
   *
   * "extension" is declared only by the browser extension's injector
   * (`tracebug-init.js`) and changes where secrets live: integration tokens and
   * the AI key are kept in `chrome.storage.local` and provider calls are made by
   * the background service worker, because in extension mode the SDK runs in
   * the host page's main world where the site under test could read them.
   *
   * Declared explicitly rather than inferred — `projectId` is user-settable and
   * page-side feature detection can be faked by a hostile page.
   */
  transport?: "page" | "extension";
}

/**
 * User-declared redaction rules — see `TraceBugConfig.redact`.
 * Enforced by sanitize/custom-redaction.ts at capture time.
 */
export interface RedactRules {
  /** Sensitive field names, matched case-insensitively as substrings against
   *  form/input names, storage keys, URL query params, and JSON/urlencoded
   *  keys inside captured text ("email" also covers "customer_email"). */
  fields?: string[];
  /** Custom regexes (string or RegExp) masked wherever they appear in
   *  captured text. Strings compile case-insensitive; invalid ones are skipped. */
  patterns?: (string | RegExp)[];
}

// ── Event types ───────────────────────────────────────────────────────────

export type EventType =
  | "click"
  | "input"
  | "select_change"
  | "form_submit"
  | "route_change"
  | "api_request"
  | "error"
  | "console_error"
  | "console_warn"
  | "console_info"
  | "console_log"
  | "unhandled_rejection"
  /** Developer breadcrumb (`TraceBug.mark()`) — manually-placed semantic checkpoint. */
  | "mark"
  /** Expected-result check the tester added (`src/checks.ts`) — becomes an `expect()` in the generated spec. */
  | "assertion";

/**
 * Custom context attached to every report this session via `TraceBug.context()`.
 * Merged shallow into `BugReport.context`. Stays in memory; not persisted.
 */
export type ContextData = Record<string, string | number | boolean | null>;

/**
 * A value that has round-tripped through `JSON.parse` — dynamic by nature.
 * Event payload shapes vary per event type (`element` for clicks/inputs,
 * `request` for API calls, `error` for exceptions, `form` for submits,
 * `from`/`to` for route changes, `label`/`payload` for marks) and are
 * persisted to localStorage as JSON, so per-event typing happens at the
 * consumer sites via optional chaining.
 */
export type JsonParsedValue = ReturnType<typeof JSON.parse>;

export interface TraceBugEvent {
  id: string;
  sessionId: string;
  projectId: string;
  type: EventType;
  page: string;
  timestamp: number;
  data: Record<string, JsonParsedValue>;
}

// ── Stored session ────────────────────────────────────────────────────────

export interface TraceBugUser {
  id: string;
  email?: string;
  name?: string;
  [key: string]: string | undefined;
}

export interface StoredSession {
  sessionId: string;
  projectId: string;
  createdAt: number;
  updatedAt: number;
  errorMessage: string | null;
  errorStack: string | null;
  reproSteps: string | null;
  errorSummary: string | null;
  events: TraceBugEvent[];
  annotations: Annotation[];
  environment: EnvironmentInfo | null;
  isBug?: boolean;
  user?: TraceBugUser | null;
  /** Tester-assigned priority for this session's report. Persisted so it
   *  survives reloads; read by buildReport. Unset → derived from severity. */
  priority?: BugPriority;
  /** Screenshots captured during this session — persisted so "View offline tickets" can show thumbnails. */
  screenshots?: ScreenshotData[];
  /** Set to true when the user explicitly clicks "Save Ticket". Only saved sessions appear in the Saved Tickets list. */
  saved?: boolean;
  /** Extension mode (ADR 011): this is the page's working copy of a ticket whose
   *  saved copy lives in the extension's store. Not `saved` here, so the local
   *  copy may be trimmed like any unsaved session; the store keeps the ticket. */
  inStore?: boolean;
  /** Tester-typed ticket title, persisted at Save Ticket — survives reopens
   *  (drafts expire in 1h) and gives the Saved Tickets card a real name. */
  title?: string;
  /** Tester-typed description, persisted at Save Ticket. */
  description?: string;
  /** Set when Save Ticket had to drop this ticket's screenshots because browser
   *  storage was full. Shown as a warning on the Saved Tickets card so the user
   *  isn't surprised by missing screenshots later. Cleared by a fresh save that
   *  includes screenshots. */
  screenshotsDropped?: boolean;
  /** Extension: a small JPEG frame of the ticket's recording, set at Save when the
   *  ticket has a video, so Home's card has a picture even without screenshots. */
  videoPoster?: string;
  /** startedAt of a recording the tester attached to this ticket although it
   *  began before this capture (the page changed mid-recording, say). Without
   *  it such a recording is never shown, which looked like a lost video. */
  attachedVideoAt?: number;
  /** How many of this session's oldest events were evicted (the `maxEvents`
   *  limit, or trimming to fit full browser storage). Reported so a missing
   *  lead-up is never mistaken for one that didn't happen. */
  droppedEvents?: number;
  /** The `captureConsole` level this capture ran with. */
  consoleLevel?: "errors" | "warnings" | "all" | "none";
  /** Web Storage as it was at the first error (or at stop), so a report —
   *  and a saved ticket reopened days later — shows the state the bug ran
   *  in, not the page's storage at the moment the report was built. */
  storageSnapshot?: StorageSnapshot;
}

// ── Annotation (tester notes) ─────────────────────────────────────────────

export interface Annotation {
  id: string;
  timestamp: number;
  text: string;
  expected?: string;
  actual?: string;
  severity: "critical" | "major" | "minor" | "info";
  screenshotId?: string;
}

// ── Element Annotation (onUI-style element feedback) ─────────────────────

export type AnnotationIntent = "fix" | "redesign" | "remove" | "question" | "inspect";

export interface ElementAnnotation {
  id: string;
  timestamp: number;
  selector: string;
  tagName: string;
  innerText: string;
  boundingRect: { x: number; y: number; width: number; height: number };
  intent: AnnotationIntent;
  severity: "critical" | "major" | "minor" | "info";
  comment: string;
  page: string;
  scrollX: number;
  scrollY: number;
  /** Computed-style snapshot taken at annotation time — the "receipts" for
   *  design-QA bugs (typography, colors as hex, box model, WCAG contrast). */
  styles?: import("./style-evidence").StyleEvidence;
  /** React component names + dev-build source location, when the page is
   *  React (src/framework-info.ts). Names and locations only, never props. */
  component?: import("./framework-info").ComponentInfo;
}

// ── Draw Region (layout/spacing markup) ──────────────────────────────────

export interface DrawRegion {
  id: string;
  timestamp: number;
  /** "redact" draws a solid filled block that hides the underlying content —
   *  use to obscure PII/tokens/etc. before sharing a screenshot.
   *  "pen" is a freehand stroke — x/y/width/height hold its bounding box and
   *  `points` holds the captured path. */
  shape: "rect" | "ellipse" | "redact" | "pen";
  x: number;
  y: number;
  width: number;
  height: number;
  comment: string;
  color: string;
  page: string;
  scrollX: number;
  scrollY: number;
  /** Freehand path in document coords — present only when shape is "pen". */
  points?: Array<{ x: number; y: number }>;
}

// ── Annotation Report ────────────────────────────────────────────────────

export interface UIAnnotationReport {
  elementAnnotations: ElementAnnotation[];
  drawRegions: DrawRegion[];
  page: string;
  timestamp: number;
}

// ── Screenshot ────────────────────────────────────────────────────────────

export interface ScreenshotData {
  id: string;
  timestamp: number;
  dataUrl: string;
  /** Un-highlighted version, present only when smart-screenshot drew a click ring. */
  originalDataUrl?: string;
  filename: string;
  eventContext: string;
  page: string;
  width: number;
  height: number;
}

// ── Environment ───────────────────────────────────────────────────────────

export interface EnvironmentInfo {
  browser: string;
  browserVersion: string;
  os: string;
  viewport: string;
  screenResolution: string;
  language: string;
  timezone: string;
  userAgent: string;
  /** The page the bug happened on (origin + path) when a report is built. */
  url: string;
  /** The page the capture started on, when the bug happened elsewhere. */
  startUrl?: string;
  deviceType: "desktop" | "tablet" | "mobile";
  connectionType: string;
  timestamp: number;
}

// ── Bug Report ────────────────────────────────────────────────────────────

/** A failed network request with optional response body snippet. */
export interface NetworkErrorEntry {
  method: string;
  url: string;
  status: number;
  duration: number;
  timestamp: number;
  /** First ~200 chars of the response body (failures only). May be omitted. */
  response?: string;
}

/** A captured network request (any status). Used by the Network tab to render
 *  every request in chronological order, not just failures. URL is already
 *  sanitized (sensitive query params replaced with [REDACTED]). */
export interface NetworkRequestEntry {
  method: string;
  url: string;
  status: number;
  duration: number;
  timestamp: number;
  /** First ~200 chars of the response body — captured only on failures. */
  response?: string;
  /** `"page-load"` when the request started BEFORE this capture did — pulled
   *  from the browser's Resource Timing buffer when the session armed, and
   *  only kept when it failed or was slow. Lets the report group these under
   *  "Before capture" instead of implying the user triggered them. */
  phase?: "page-load";
  /** Status 0 here is not a failure: the browser didn't expose the status
   *  (a Resource Timing record), the app aborted the request, or the response
   *  was opaque (`no-cors`). See src/request-status.ts. */
  statusUnknown?: boolean;
  aborted?: boolean;
  opaque?: boolean;
}

/** One attribute on an ActionChip's element preview (rendered as name="value"). */
export interface ActionChipAttr {
  name: string;
  value: string;
}

/**
 * A single action card for the Actions tab. Each event in the
 * session produces one chip with a verb ("Clicked", "Typed", etc.) plus an
 * HTML-element preview showing the tag and a curated set of attributes.
 *
 * Picked attribute priority (most-informative first): id, class, type, name,
 * href, aria-label, role, data-testid, placeholder, value. Top 4 are shown
 * inline; the rest count toward `moreCount` and render as "+N more".
 */
export interface ActionChip {
  /** Headline verb shown to the left — "Clicked" | "Typed" | "Selected" | ... */
  verb: string;
  /** The session event this chip came from (checks: lets the Actions tab remove it). */
  eventId?: string;
  /** Category — drives the verb color. */
  kind: "click" | "input" | "select" | "submit" | "navigate" | "api" | "error" | "mark" | "check";
  /** Human-readable target — the button text, field name, form purpose, etc.
   *  Renders as `"Checkout" button` between the verb and the technical
   *  element preview. Missing when no nice label exists. */
  target?: string;
  /** Friendly noun for the target ("button" / "link" / "field" / "form").
   *  Renders after `target` for grammar — "Clicked 'Checkout' button". */
  nounLabel?: string;
  /** Optional element preview (present for click / input / select / submit). */
  element?: {
    tag: string;
    attrs: ActionChipAttr[];
    moreCount: number;
  };
  /** Trailing detail — e.g. typed value, route path, error message. */
  detail?: string;
  /** Frustration heuristic that fired for this action ("rage" = 3+ rapid
   *  clicks on same selector, "dead" = click had no visible effect,
   *  "abandon" = form filled but never submitted). UI prefixes the chip
   *  with an icon when set. */
  frustration?: "rage" | "dead" | "abandon";
  /** Originating event timestamp — used to sync with the scrubber. */
  timestamp: number;
  /** True for error/failure rows so the UI can style them red. */
  isError?: boolean;
}

/** Summary of the element the user interacted with right before the bug. */
export interface ClickedElementSummary {
  tag: string;
  text: string;
  selector?: string;
  id?: string;
  ariaLabel?: string;
  testId?: string;
  page: string;
}

/**
 * Deterministic root-cause hint generated from report signals.
 * Confidence reflects which signal drove the hint:
 *   high   → network failure available
 *   medium → runtime error message available
 *   low    → only a click / no strong signal
 */
export interface RootCauseHint {
  hint: string;
  confidence: "high" | "medium" | "low";
}

/** Top-level severity classification — feeds the colored emoji prefix on titles. */
export type BugSeverity = "critical" | "high" | "medium" | "low";

/**
 * Tester-assigned priority. Distinct from `severity` (which is auto-derived
 * from the captured signals): priority is a human triage call. Defaults to a
 * value mapped from severity, overridable in the Quick Bug modal.
 */
export type BugPriority = "high" | "medium" | "low";

// ── Storage snapshot ────────────────────────────────────────────────────────

/** One localStorage/sessionStorage entry captured at report time. */
export interface StorageEntry {
  key: string;
  /** Value, possibly redacted/truncated. See `redacted`. */
  value: string;
  /** True when the value was masked because the key/value looked sensitive. */
  redacted?: boolean;
  /** True when only the name was captured (cookies, unless `captureCookieValues`). */
  valueOmitted?: boolean;
}

/** Snapshot of the page's Web Storage at the moment the report was built. */
export interface StorageSnapshot {
  local: StorageEntry[];
  session: StorageEntry[];
  /** Non-HttpOnly cookies visible to page JS — names only unless
   *  `captureCookieValues` (sensitive values redacted either way). */
  cookies?: StorageEntry[];
  /** Entries dropped to stay under the capture cap (per area), if any. */
  localTruncated?: number;
  sessionTruncated?: number;
  cookiesTruncated?: number;
}

export interface BugReport {
  title: string;
  /** One-line smart summary of what went wrong — top of every report. */
  summary: string;
  steps: string;
  environment: EnvironmentInfo;
  consoleErrors: { message: string; stack?: string; timestamp: number }[];
  /** Full console capture across all levels (error / warn / log / info).
   *  Populated when `captureConsole` is "all" — gives the Console tab
   *  parity with DevTools. `consoleErrors` stays errors-only for the
   *  legacy GitHub/Jira/markdown exports that don't have a level concept. */
  consoleLogs?: { level: "error" | "warn" | "log" | "info"; message: string; stack?: string; timestamp: number }[];
  networkErrors: NetworkErrorEntry[];
  /** Every captured request (success + failure), newest last. The Network tab
   *  in the bug viewer renders this. Existing exports (GitHub/Jira/markdown)
   *  continue to use `networkErrors` so failure-only summaries stay compact. */
  networkRequests: NetworkRequestEntry[];
  /** Last ~10 readable user actions ("Clicked 'Login' button", etc.). */
  sessionSteps: string[];
  /** Rich action cards for the Actions tab. Same source events
   *  as `sessionSteps`, but structured for HTML-element rendering. The text
   *  exports (GitHub/Jira/markdown) continue to use `sessionSteps`. */
  actionChips: ActionChip[];
  /** The element the user clicked just before the bug surfaced. */
  clickedElement: ClickedElementSummary | null;
  /** Best-guess cause, derived deterministically from report signals. */
  rootCause: RootCauseHint;
  /** Auto-classified severity from rule ladder in report-builder. */
  severity: BugSeverity;
  /** Tester-assigned triage priority. Defaults from severity, set in the modal. */
  priority: BugPriority;
  /** localStorage + sessionStorage snapshot (sensitive values redacted).
   *  Omitted when capture is disabled via `captureStorage: false`. */
  storage?: StorageSnapshot;
  annotations: Annotation[];
  /** Element-level annotations (annotate + inspect modes) with their
   *  computed-style evidence — surfaced in exports and over MCP. */
  elementAnnotations?: ElementAnnotation[];
  screenshots: ScreenshotData[];
  timeline: TimelineEntry[];
  voiceTranscripts: VoiceTranscriptData[];
  /** Optional screen recording — present only when QA hit Record before exporting. */
  video?: VideoRecordingData;
  /** What this report captured, didn't capture, masked and dropped — see
   *  src/evidence-summary.ts. Set by buildReport. */
  evidence?: import("./evidence-summary").EvidenceSummary;
  /** Custom context set via `TraceBug.context({...})` — empty object if none. */
  context: ContextData;
  session: StoredSession;
  generatedAt: number;
}

// ── Voice Transcript ─────────────────────────────────────────────────────

export interface VoiceTranscriptData {
  id: string;
  timestamp: number;
  text: string;
  duration: number;
}

// ── Scanner / Issues ─────────────────────────────────────────────────────

/**
 * Detector identifiers. Stable strings — used in the UI for grouping and in
 * the report builder when filing an issue as a bug ticket.
 */
export type IssueDetector =
  | "axe-a11y"
  | "broken-image"
  | "mixed-content"
  | "console-error"
  | "slow-api"
  | "failed-request"
  /** Frustration: ≥3 clicks on the same selector inside 1.5 s with no response. */
  | "frustration-rage"
  /** Frustration: click with no DOM/route/network response within 1.5 s. */
  | "frustration-dead"
  /** Frustration: form filled, then route_change before form_submit. */
  | "frustration-abandon"
  /** Frustration: error fired ≤2.5 s after a click — likely the trigger. */
  | "frustration-error-correlated"
  /** Site Audit: layout checks (overflow, overlap, clipped text, image sizing). */
  | "audit-ui"
  | "audit-mobile"
  /** Site Audit: page-level SEO checks (title, description, canonical, h1, robots, viewport). */
  | "audit-seo"
  /** Site Audit: page-load performance (lab timings, page weight, large and render-blocking files). */
  | "audit-perf"
  /** Site Audit: keyboard pass (positive tabindex, invisible focus targets, removed focus outlines). */
  | "audit-keyboard";

/** Severity buckets, lifted from axe-core's impact ladder for consistency. */
export type IssueSeverity = "critical" | "serious" | "moderate" | "minor";

// ── Site Audit (docs/audit-quality/implementation-plan.md §3) ──────────────

// Defined dependency-free in src/audit/types.ts (the MCP CLI imports them).
export type { AuditCategory, AuditEvidence, AuditCategoryResult, AuditRunOf } from "./audit/types";

/** One audit run of one page: what was checked, what was found, and what could
 *  not be checked. Rides in the exported report as `audit`. */
export type AuditRun = AuditRunOf<Issue>;

/**
 * One finding from the scanner. Detectors emit Issue[] which the orchestrator
 * collates into an in-memory store. Issues are not persisted to localStorage —
 * each scan is a fresh run, results clear on reload.
 */
export interface Issue {
  id: string;
  detector: IssueDetector;
  severity: IssueSeverity;
  /** Short human-readable headline (< 80 chars). */
  title: string;
  /** Longer plain-English explanation, including the value/cause. */
  description: string;
  /** CSS selector if the issue is anchored to a DOM element. */
  selector?: string;
  /** URL if the issue is anchored to a request/resource. */
  url?: string;
  /** Link to detector docs (e.g. axe-core deque-page). */
  helpUrl?: string;
  /** Page path where the issue was detected. */
  page: string;
  detectedAt: number;
  /** Set true when the user dismisses — kept in memory only this session. */
  dismissed?: boolean;
  /** Groups identical issues. Runtime detectors: SHA-1 over errorType+stackTop+page
   *  (src/fingerprint.ts). Audit findings: category+ruleId+URL path+normalized
   *  selector (src/audit/fingerprint.ts) — what `compareAudits` matches runs on. */
  fingerprint?: string;
  /** Audit only: second match key (category+ruleId+tag+visible text) for when the
   *  selector changed between runs. */
  fallbackFingerprint?: string;
  /** Audit only: which scan produced it. Absent on runtime detector issues. */
  category?: AuditCategory;
  /** Audit only: rule id — axe's own ("color-contrast") or ours ("ui/horizontal-overflow"). */
  ruleId?: string;
  /** Audit only: bounded, redacted evidence for the agent. */
  evidence?: AuditEvidence;
  /** Audit only: WCAG success criteria this finding maps to, e.g. ["1.4.3"] (src/audit/wcag.ts). */
  wcag?: string[];
  /** Audit only: what to change, in one or two sentences. May quote page values (colours, text). */
  fix?: string;
  /** When fingerprint dedup grouped multiple events into one issue, this is the count (≥1). */
  occurrences?: number;
  /** First and last timestamps when the underlying signal was seen — populated when occurrences > 1. */
  firstSeenAt?: number;
  lastSeenAt?: number;
  /** Compact ms timestamps of each occurrence's preceding click (max 10) — UI uses this to expand the row. */
  contextSamples?: Array<{ timestamp: number; precedingAction?: string }>;
}

// ── Video Recording ──────────────────────────────────────────────────────

/** A single comment timestamped against video playback time. */
export interface VideoCommentData {
  offsetMs: number;
  text: string;
}

/**
 * Metadata for a screen recording attached to a bug report. The blob lives
 * in memory only — `url` is a Blob URL valid until clearVideoRecording() or
 * page reload.
 */
export interface VideoRecordingData {
  url: string;
  /** Optional raw base64 data URL. Set when the SDK has it directly — the
   *  HTML exporter prefers this over `fetch(url)` because blob URLs go stale
   *  on page reload while the data URL keeps working. */
  dataUrl?: string;
  durationMs: number;
  mimeType: string;
  sizeBytes: number;
  comments: VideoCommentData[];
  startedAt: number;
  /** Optional rrweb DOM-replay event stream captured alongside the screen
   *  recording. When present, the .html export embeds this (KB, inspectable)
   *  in place of the base64 video. Loose `unknown[]` so the public type surface
   *  never depends on rrweb's types. */
  rrwebEvents?: unknown[];
  /** Why it stopped by itself (src/recording-end.ts); absent after a Stop. */
  endReason?: import("./recording-end").RecordingEndReason;
}

// ── Timeline ──────────────────────────────────────────────────────────────

export interface TimelineEntry {
  timestamp: number;
  elapsed: string;
  type: string;
  description: string;
  isError: boolean;
  page: string;
}
