// ── Suggested checks (PLAN-suggested-checks.md) ───────────────────────────
// When a tester saves a capture as a test, propose up to three checks from
// what the page shows right now: a message that is showing (alert, status,
// toast), the page the flow ended on (when it moved pages) and the heading.
// TraceBug suggests, the tester confirms: this module only proposes; nothing
// becomes a step until the tester ticks it.
//
// Never suggested: anything masked or sensitive (its text is not read), the
// TraceBug UI itself, hidden elements, text with no letters, text that looks
// like a token, and text an existing check already covers.

import { redactPathTokens } from "./url-hygiene";
import { routePattern } from "./route-pattern";
import type { TestStep } from "./test-steps";
import { describeCheckTarget, isSensitiveCheckTarget, type CheckElement, type CheckKind } from "./checks";
import { isInMaskedRegion, unmaskedText } from "./mask-regions";
import { sanitizeTokenShapes } from "./sanitize/cloud-upload";

export const MAX_SUGGESTIONS = 3;
/** Shortest and longest text a suggestion is built from. */
const MIN_TEXT = 2;
const MAX_TEXT = 120;
/** Longest expected value proposed (the tester can edit it). */
const EXPECTED_MAX = 80;
/** Elements looked at when hunting for messages: enough for a real page, bounded on a huge one. */
const SCAN_LIMIT = 3000;

export type SuggestionReason = "message" | "page" | "heading";

export interface SuggestedCheck {
  /** Absent for a page-address check (`kind: "url"`). */
  element?: CheckElement;
  kind: CheckKind;
  expected: string;
  /** What the review shows: `Message shows "Saved"`. */
  label: string;
  reason: SuggestionReason;
}

export interface SuggestOptions {
  /** Is the element on screen? Injected by tests (jsdom has no layout). */
  isVisible?: (el: Element) => boolean;
  max?: number;
  /** The test's start page: when the page now is another one, "Ends on /path" is suggested. */
  startUrl?: string;
}

/** The path the flow ended on, when it isn't where it started (and holds no token). */
function endPath(doc: Document, startUrl: string | undefined, steps: readonly TestStep[]): string {
  let now = "";
  try { now = doc.location?.pathname || ""; } catch { return ""; }
  if (!now || !startUrl) return "";
  let start = "";
  try { start = new URL(startUrl).pathname; } catch { return ""; }
  if (now === start) return "";
  if (sanitizeTokenShapes(now) !== now || redactPathTokens(now) !== now || now.length > 300) return "";
  if (steps.some((s) => s.kind === "assert" && s.assert?.kind === "url")) return "";
  // The record a flow just created has a new id each run: check the route (/orders/*), not the row (testbed D9).
  return routePattern(now);
}

const MESSAGE_CLASS = /(^|[\s_-])(toast|alert|notice|notification|flash|snackbar|banner|success|error|message|msg)([\s_-]|$)/i;

function oneLine(s: string): string {
  return (s || "").split("\n").map((x) => x.replace(/\s+/g, " ").trim()).find(Boolean) || "";
}

function defaultVisible(el: Element): boolean {
  const anyEl = el as Element & { checkVisibility?: (o?: Record<string, boolean>) => boolean };
  if (typeof anyEl.checkVisibility === "function") {
    try { return anyEl.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); } catch { /* old engine */ }
  }
  for (let e: Element | null = el; e; e = e.parentElement) {
    if ((e as HTMLElement).hidden || e.getAttribute("aria-hidden") === "true") return false;
    const cs = e.ownerDocument?.defaultView?.getComputedStyle(e);
    if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) return false;
  }
  return true;
}

function isTraceBugUi(el: Element): boolean {
  return !!el.closest("#tracebug-root, [data-tracebug], [id^='tb-qb'], [class*='tb-qb']");
}

/** Text a check could expect: one line, letters in it, no token shapes. Empty when unusable. */
function usableText(el: Element): string {
  const line = oneLine(unmaskedText(el));
  if (line.length < MIN_TEXT || line.length > MAX_TEXT) return "";
  if (!/\p{L}/u.test(line)) return "";
  if (sanitizeTokenShapes(line) !== line) return "";
  return line;
}

/** Buttons, links and fields are things you act on, not messages ("btn-success" is a button). */
const CONTROL = /^(button|a|input|select|textarea|label|option|summary)$/;
const CONTROL_ROLE = /^(button|link|menuitem|tab|checkbox|radio|switch|option|textbox|combobox)$/;

function isMessage(el: Element): boolean {
  const role = (el.getAttribute("role") || "").toLowerCase();
  if (CONTROL.test(el.tagName.toLowerCase()) || CONTROL_ROLE.test(role)) return false;
  if (role === "alert" || role === "status" || role === "alertdialog") return true;
  const live = el.getAttribute("aria-live");
  if (live && live !== "off") return true;
  const cls = typeof el.className === "string" ? el.className : el.getAttribute("class") || "";
  return MESSAGE_CLASS.test(cls);
}

function short(s: string, n = 40): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** Text already covered by an `assert` step (same text, either way round). */
function alreadyChecked(steps: readonly TestStep[], text: string): boolean {
  const t = text.toLowerCase();
  return steps.some((s) => {
    if (s.kind !== "assert") return false;
    const e = (s.assert?.expected || "").toLowerCase();
    const target = (s.target?.text || "").toLowerCase();
    return (!!e && (t.includes(e) || e.includes(t))) || (!!target && target === t);
  });
}

/**
 * Up to `max` (3) suggested checks for the page as it is now, best first:
 * messages that are showing, then the page heading. `steps` are the test's
 * steps so far (an existing check is not suggested again).
 */
export function suggestChecks(doc: Document, steps: readonly TestStep[] = [], opts: SuggestOptions = {}): SuggestedCheck[] {
  const visible = opts.isVisible || defaultVisible;
  const max = opts.max ?? MAX_SUGGESTIONS;
  const out: SuggestedCheck[] = [];
  const seen = new Set<string>();
  const taken: Element[] = [];

  const consider = (el: Element, reason: SuggestionReason): void => {
    if (out.length >= max) return;
    if (isTraceBugUi(el) || isInMaskedRegion(el) || isSensitiveCheckTarget(el)) return;
    // Inside or around one already suggested: the same message twice.
    if (taken.some((t) => t.contains(el) || el.contains(t))) return;
    if (!visible(el)) return;
    const text = usableText(el);
    if (!text || seen.has(text.toLowerCase()) || alreadyChecked(steps, text)) return;
    let element: CheckElement;
    try { element = describeCheckTarget(el as HTMLElement); } catch { return; }
    if (!element.selector && !element.id && !element.testId && !element.text) return;
    const expected = text.slice(0, EXPECTED_MAX).trim();
    seen.add(text.toLowerCase());
    taken.push(el);
    out.push({
      element, kind: "contains", expected, reason,
      label: `${reason === "message" ? "Message shows" : "Heading shows"} "${short(expected)}"`,
    });
  };

  const body = doc.body;
  if (!body) return out;

  // 1. Messages that are showing (outermost match first, so a toast and its inner span count once).
  const candidates = Array.from(body.querySelectorAll("[role], [aria-live], [class]")).slice(0, SCAN_LIMIT);
  for (const el of candidates) {
    if (out.length >= max) break;
    if (isMessage(el)) consider(el, "message");
  }

  // 2. The page the flow ended on, when it moved pages.
  const path = out.length < max ? endPath(doc, opts.startUrl, steps) : "";
  if (path) out.push({ kind: "url", expected: path, reason: "page", label: `Ends on ${short(path)}` });

  // 3. The page heading: the first h1 in main (or the page), else the first h2.
  const scope = doc.querySelector("main") || body;
  for (const sel of ["h1", "h2"]) {
    if (out.length >= max) break;
    const before = out.length;
    for (const el of Array.from(scope.querySelectorAll(sel))) {
      consider(el, "heading");
      if (out.length > before) break;
    }
    if (out.length > before) break;
  }
  return out;
}
