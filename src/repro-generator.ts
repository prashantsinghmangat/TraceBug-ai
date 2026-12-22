// ── Reproduction step generator ───────────────────────────────────────────
// Runs entirely in the browser — no AI API needed.
// Analyzes the event timeline and produces human-readable steps.

import { TraceBugEvent } from "./types";
import { describeCheck } from "./checks";
import { isNoiseRequest, isIdSegment } from "./url-hygiene";
import { isFailedRequest } from "./request-status";
// Second pass over page-logged text for sessions stored before the capture
// scrub (audit PRIV-4): repro steps go into every ticket and AI prompt.
import { sanitizeLogText } from "./sanitize/cloud-upload";
import { fieldName as fieldDisplayName } from "./field-name";

export interface ReproResult {
  reproSteps: string;
  errorSummary: string;
}

/** What the tester does; a failed request repeated across one of these is a
 *  new step, not a repeat. */
const USER_ACTION_TYPES = new Set(["click", "input", "select_change", "form_submit", "route_change", "assertion"]);

const TYPING_BOUNDARY = new Set([
  "click", "input", "select_change", "form_submit", "route_change",
  "error", "unhandled_rejection", "console_error", "assertion",
]);

/**
 * Drop each text `input` event that the user's next action merely continues:
 * typing into the same field again, with no click, navigation or error in
 * between. Inputs are recorded after a 300 ms pause, so slow typing used to
 * become `Type "SA"`, `Type "SAV"`, … `Type "SAVE20"` — five steps, and five
 * `fill()` calls in the generated test, for one value. Only the final value
 * is kept. Checkbox/radio toggles are each a real action and are kept.
 */
export function collapseTyping(events: TraceBugEvent[]): TraceBugEvent[] {
  const fieldOf = (e: TraceBugEvent) => {
    const el = e.data?.element;
    if (e.type !== "input" || !el || el.type === "checkbox" || el.type === "radio") return null;
    return el.selector || el.name || el.id || null;
  };
  return events.filter((e, i) => {
    const field = fieldOf(e);
    if (!field) return true;
    for (let j = i + 1; j < events.length; j++) {
      if (!TYPING_BOUNDARY.has(events[j].type)) continue; // background requests, logs
      return fieldOf(events[j]) !== field; // continued typing in the same field → drop this one
    }
    return true;
  });
}

/**
 * Takes a list of session events and the error info, and produces numbered
 * reproduction steps + a short error summary.
 */
export function generateReproSteps(
  events: TraceBugEvent[],
  errorMessage: string,
  errorStack?: string,
  // false when errorMessage is only a stand-in ("Issue reported by tester").
  hadError = !!errorMessage,
  options: { screenshots?: ReadonlyArray<{ timestamp: number; filename: string }> } = {},
): ReproResult {
  const steps: string[] = [];
  let stepNum = 1;
  // When each step happened (the event that wrote it), so a screenshot can be
  // listed under the step it followed. Filled lazily at the top of the next
  // iteration, which also covers a `continue` inside the switch.
  const stepTs: number[] = [];
  let prevTs = 0;
  // The same failed request again, with no user action since, is one step
  // with a count: a blocked analytics call retried 18 times was 18 steps.
  const failRuns = new Map<string, { idx: number; num: number; count: number }>();

  // Track state for smarter descriptions
  // Track last step text to avoid duplicates
  let lastStepText = "";
  // Last value typed per field, so click context doesn't repeat a "Type" step
  const typed = new Map<string, string>();

  for (const event of collapseTyping(events)) {
    while (stepTs.length < steps.length) stepTs.push(prevTs);
    prevTs = event.timestamp;
    if (USER_ACTION_TYPES.has(event.type)) failRuns.clear();
    switch (event.type) {
      case "route_change": {
        const to = event.data.to || event.page;
        const pageName = friendlyPageName(to);
        steps.push(`${stepNum++}. Navigate to ${pageName} (${to})`);
        break;
      }

      case "click": {
        const el = event.data.element;
        const label = describeElement(el);
        // Values the click acted on that no "Type" step shows (typed before the
        // capture started, or autofilled) — e.g. (coupon = "SAVE20").
        // Named as the "Type" steps name them (label first), so a value already typed isn't repeated.
        const context = ((event.data.fields || []) as Array<{ name: string; value: string; label?: string }>)
          .filter((f) => typed.get(fieldDisplayName(f)) !== f.value)
          .slice(0, 3)
          .map((f) => `${fieldDisplayName(f)} = "${f.value.length > 40 ? f.value.slice(0, 40) + "…" : f.value}"`);
        const stepText = `Click ${label}${context.length ? ` (${context.join(", ")})` : ""}`;
        if (stepText !== lastStepText) {
          steps.push(`${stepNum++}. ${stepText}`);
          lastStepText = stepText;
        }
        break;
      }

      case "input": {
        const inp = event.data.element;
        const fieldName = fieldDisplayName(inp);
        const inputType = inp?.type || "text";

        if (inputType === "checkbox" || inputType === "radio") {
          steps.push(`${stepNum++}. ${inp?.checked ? "Check" : "Uncheck"} "${fieldName}"`);
        } else {
          const val = inp?.value;
          if (val) typed.set(fieldName, val);
          if (val && val !== "[REDACTED]" && val.length <= 60) {
            steps.push(`${stepNum++}. Type "${val}" in "${fieldName}" field`);
          } else {
            steps.push(
              `${stepNum++}. Type in "${fieldName}" field (${inp?.valueLength || 0} characters)`
            );
          }
        }
        break;
      }

      case "select_change": {
        const sel = event.data.element;
        const fieldName = fieldDisplayName(sel, "dropdown");
        const selectedText = sel?.selectedText || sel?.value || "unknown";
        steps.push(`${stepNum++}. Select "${selectedText}" from "${fieldName}" dropdown`);
        break;
      }

      case "form_submit": {
        const f = event.data.form;
        const formName = f?.id || f?.action || "form";
        const fieldCount = f?.fieldCount || 0;
        steps.push(`${stepNum++}. Submit ${formName} form (${fieldCount} fields)`);
        break;
      }

      case "api_request": {
        const req = event.data.request;
        // A failed favicon/image/font/beacon is page noise, not a repro step —
        // as step 1 it sent readers (and the AI) after the wrong request.
        // Aborted, opaque and status-unknown rows are not failures either.
        if (isFailedRequest(req) && !isNoiseRequest(req?.url)) {
          const text = `API call fails: ${req.method ? req.method + " " : ""}${shortenUrl(req.url)} → ${
            req.statusCode === 0 ? "Network Error" : `HTTP ${req.statusCode}`
          }`;
          const run = failRuns.get(text);
          if (run) {
            run.count++;
            steps[run.idx] = `${run.num}. ${text} (×${run.count})`;
          } else {
            failRuns.set(text, { idx: steps.length, num: stepNum, count: 1 });
            steps.push(`${stepNum++}. ${text}`);
          }
        }
        // Skip successful API calls — they clutter the steps
        break;
      }

      case "error":
      case "unhandled_rejection": {
        const errMsg = sanitizeLogText(event.data.error?.message || errorMessage || "");
        const stepText = `❌ Error: "${errMsg}"`;
        if (stepText !== lastStepText) {
          steps.push(`${stepNum++}. ${stepText}`);
          lastStepText = stepText;
        }
        break;
      }

      case "assertion": {
        // The tester's expected result at this point: what "fixed" looks like.
        steps.push(`${stepNum++}. Expected: ${describeCheck(event.data)}`);
        lastStepText = "";
        break;
      }

      case "console_error": {
        const msg = sanitizeLogText(event.data.error?.message || "");
        // Only include if it looks like a real error, skip React dev warnings etc.
        if (msg.length > 0 && !msg.includes("Warning:") && !msg.includes("DevTools")) {
          const stepText = `Console error: "${msg.slice(0, 120)}"`;
          if (stepText !== lastStepText) {
            steps.push(`${stepNum++}. ${stepText}`);
            lastStepText = stepText;
          }
        }
        break;
      }
    }
  }

  while (stepTs.length < steps.length) stepTs.push(prevTs);
  linkScreenshots(steps, stepTs, options.screenshots);

  // If no steps were generated, add a generic one — "before the error" only
  // when there was one (U6).
  if (steps.length === 0) {
    steps.push(hadError ? "1. (No user interactions recorded before the error)" : "1. (No user interactions recorded)");
  }

  // Build error summary
  const summary = buildErrorSummary(errorMessage, errorStack, events);

  return {
    reproSteps: steps.join("\n"),
    errorSummary: summary,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────

/** Name each screenshot on the step it followed: the last step at or before
 *  the moment it was taken ("4. Click Pay → screenshot 02_click_Pay.png").
 *  A shot taken before the first step goes on step 1 as "before". An agent
 *  reading the steps then knows which image shows which moment. */
function linkScreenshots(
  steps: string[],
  stepTs: number[],
  shots: ReadonlyArray<{ timestamp: number; filename: string }> | undefined,
): void {
  if (!shots?.length || !steps.length) return;
  const after = new Map<number, string[]>();
  const before: string[] = [];
  for (const s of [...shots].sort((a, b) => a.timestamp - b.timestamp)) {
    if (!s.filename) continue;
    let idx = -1;
    for (let i = 0; i < stepTs.length; i++) if (stepTs[i] <= s.timestamp) idx = i;
    if (idx < 0) before.push(s.filename);
    else after.set(idx, [...(after.get(idx) || []), s.filename]);
  }
  const label = (names: string[]) => `screenshot${names.length > 1 ? "s" : ""} ${names.join(", ")}`;
  if (before.length) steps[0] += ` (${label(before)} taken before this step)`;
  for (const [i, names] of after) steps[i] += ` → ${label(names)}`;
}

/** The element-summary fields captured by the click collector that this
 *  helper reads. Payloads come off `event.data`, so everything is optional. */
interface ClickedElementInfo {
  tag?: string;
  text?: string;
  id?: string;
  ariaLabel?: string;
  buttonType?: string;
}

function describeElement(el: ClickedElementInfo | null | undefined): string {
  if (!el) return "an element";

  const tag = (el.tag || "").toLowerCase();
  const rawText = (el.text || "").trim();
  // Clean multi-line text (e.g. dropdown showing "Active\nInactive") — take first line only
  const text = rawText.includes("\n") ? rawText.split("\n")[0].trim() : rawText;
  const id = el.id || "";
  const ariaLabel = el.ariaLabel || "";

  // Map raw tag to a reader-friendly noun. Falls back to "element" so we never
  // emit a stray HTML tag name in user-facing repro steps.
  const kind =
    tag === "button" || el.buttonType ? "button"
    : tag === "a" ? "link"
    : tag === "input" ? "input"
    : tag === "select" ? "dropdown"
    : tag === "textarea" ? "text area"
    : tag === "img" || tag === "svg" || tag === "picture" ? "image"
    : tag === "li" ? "list item"
    : tag === "nav" ? "navigation"
    : "element";

  // Prefer aria-label, then text, then id. Truncate (don't discard) long
  // labels — a partial label is far more useful than "a span element".
  const label = ariaLabel || text || (id ? `#${id}` : "");
  if (label) {
    const trimmed = label.length > 60 ? label.slice(0, 60).trimEnd() + "…" : label;
    return `the "${trimmed}" ${kind}`;
  }
  // For unlabeled images we want "an image" not "a image" (article fix).
  const article = /^[aeiou]/i.test(kind) ? "an" : "a";
  return `${article} ${kind}`;
}

function friendlyPageName(path: string): string {
  if (path === "/") return "Home page";
  // "/vendor/edit" → "Vendor Edit page"
  const parts = path
    .split("/")
    .filter(Boolean)
    .filter((p) => !isIdSegment(p)) // the path in brackets still has the ID
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return parts.length ? parts.join(" ") + " page" : "Home page";
}

function shortenUrl(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return u.pathname + (u.search ? "..." : "");
  } catch {
    return url.slice(0, 60);
  }
}

function buildErrorSummary(
  errorMessage: string,
  errorStack: string | undefined,
  events: TraceBugEvent[]
): string {
  const parts: string[] = [];

  parts.push(`Error: ${sanitizeLogText(errorMessage || "")}`);

  // Try to extract the source location from the stack
  if (errorStack) {
    const match = errorStack.match(/at\s+(\S+)\s+\(([^)]+)\)/);
    if (match) {
      parts.push(`Thrown in: ${match[1]} at ${match[2]}`);
    }
  }

  // What page it happened on
  const errorEvents = events.filter(
    (e) => e.type === "error" || e.type === "unhandled_rejection"
  );
  if (errorEvents.length > 0) {
    parts.push(`Page: ${errorEvents[0].page}`);
  }

  // What was the last user action before the error
  const userActions = events.filter((e) =>
    ["click", "input", "select_change", "form_submit", "route_change"].includes(e.type)
  );
  if (userActions.length > 0) {
    const last = userActions[userActions.length - 1];
    if (last.type === "click") {
      parts.push(
        `Last action: clicked "${last.data.element?.text || last.data.element?.id || "element"}"`
      );
    } else if (last.type === "input") {
      const val = last.data.element?.value;
      if (val && val !== "[REDACTED]") {
        parts.push(`Last action: typed "${val}" in "${fieldDisplayName(last.data.element)}"`);
      } else {
        parts.push(`Last action: typed in "${fieldDisplayName(last.data.element)}"`);
      }
    } else if (last.type === "select_change") {
      parts.push(`Last action: selected "${last.data.element?.selectedText}" from "${fieldDisplayName(last.data.element, "dropdown")}"`);
    } else if (last.type === "form_submit") {
      parts.push(`Last action: submitted form "${last.data.form?.id || ""}"`);
    }
  }

  return parts.join("\n");
}
