// ── Expected-result checks (Record & Replay, Phase A) ─────────────────────
// A tester picks an element and says what it should show: "this text
// contains $40", "this field's value is X", "this message is visible". Each
// check is an `assertion` event in the session, at the moment it was made,
// so the generated Playwright spec (exporters/playwright-test.ts) asserts it
// at the same point in the replay. Without checks a spec can only prove the
// captured error is gone; a silent bug (wrong total, missing element) passes.
//
// Pure data + one emitter hook. The picker UI lives in ui/check-picker.ts.

import { EventType, TraceBugEvent } from "./types";
import { buildSelector, isSensitiveElement, isSensitiveField } from "./collectors";
import { sanitizeTokenShapes } from "./sanitize/cloud-upload";
import { isInMaskedRegion, unmaskedText } from "./mask-regions";

/** `url`: the page the flow ends on (its path). It has no element (PLAN-suggested-checks.md, S1). */
export type CheckKind = "contains" | "text" | "value" | "visible" | "url";

export const CHECK_KINDS: Record<CheckKind, { label: string; needsValue: boolean }> = {
  contains: { label: "Text contains", needsValue: true },
  text: { label: "Text is exactly", needsValue: true },
  value: { label: "Field value is", needsValue: true },
  visible: { label: "Is visible", needsValue: false },
  url: { label: "Page address is", needsValue: true },
};

/** Longest expected value kept. Long enough for a sentence, short enough that
 *  a check never becomes a copy of the page. */
export const CHECK_VALUE_MAX = 200;

/** The element fields the spec generator's locators read (same shape as a
 *  click's `element`). */
export interface CheckElement {
  tag: string;
  text?: string;
  id?: string;
  testId?: string;
  ariaLabel?: string;
  role?: string;
  name?: string;
  type?: string;
  selector?: string;
  /** Human name for the Actions tab: label, aria-label, text or tag. */
  label: string;
}

export interface CheckData {
  kind: CheckKind;
  expected?: string;
}

type Emit = (type: EventType, data: TraceBugEvent["data"]) => void;
let _emit: Emit | null = null;

/** Wired by the SDK's init() (same pipeline as clicks), cleared by destroy(). */
export function setCheckEmitter(fn: Emit | null): void {
  _emit = fn;
}

export function canAddChecks(): boolean {
  return !!_emit;
}

function oneLine(s: string, max: number): string {
  return (s || "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Is this a form field whose value (not text) is what a check reads? */
export function isFieldElement(el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const tag = el.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

/** A field whose value we must never copy into a test (passwords, tokens…),
 *  or anything in a masked region (its text is not read either). */
export function isSensitiveCheckTarget(el: Element): boolean {
  if (isInMaskedRegion(el)) return true;
  if (!isFieldElement(el)) return false;
  const name = el.getAttribute("name") || el.id || el.getAttribute("aria-label") || el.getAttribute("autocomplete") || "";
  const type = (el.getAttribute("type") || "").toLowerCase();
  return isSensitiveField(name, type) || isSensitiveElement(el, type);
}

/** Capture what the generator needs to find this element again. */
export function describeCheckTarget(el: HTMLElement): CheckElement {
  const tag = el.tagName.toLowerCase();
  const masked = isInMaskedRegion(el);
  const text = isFieldElement(el) ? "" : oneLine(unmaskedText(el), 120);
  const out: CheckElement = { tag, label: "" };
  if (text) out.text = text;
  if (el.id) out.id = el.id;
  const testId = el.getAttribute("data-testid");
  if (testId) out.testId = testId;
  const aria = masked ? "" : el.getAttribute("aria-label");
  if (aria) out.ariaLabel = aria;
  const role = el.getAttribute("role");
  if (role) out.role = role;
  const name = el.getAttribute("name");
  if (name) out.name = name;
  const type = el.getAttribute("type");
  if (type) out.type = type;
  try { out.selector = buildSelector(el); } catch {}
  // Compare htmlFor directly: no selector to escape, works where CSS.escape doesn't exist.
  const labelText = isFieldElement(el) && el.id
    ? oneLine(Array.from(document.getElementsByTagName("label")).find((l) => l.htmlFor === el.id)?.textContent || "", 60)
    : "";
  out.label = labelText || aria || oneLine(text, 60) || name || el.id || tag;
  return out;
}

/** What a check would expect if the tester accepts the default: the element's
 *  current text (first 80 chars) or the field's current value. */
export function suggestedExpected(el: HTMLElement, kind: CheckKind): string {
  if (kind === "visible") return "";
  if (kind === "value") return isFieldElement(el) && !isSensitiveCheckTarget(el) ? oneLine(el.value || "", CHECK_VALUE_MAX) : "";
  return oneLine(unmaskedText(el), kind === "contains" ? 80 : CHECK_VALUE_MAX);
}

/** Kinds that make sense for this element. A sensitive field, or anything
 *  masked, offers only "visible": its value or text is never read. */
export function kindsFor(el: HTMLElement): CheckKind[] {
  if (isSensitiveCheckTarget(el)) return ["visible"];
  if (isFieldElement(el)) return ["value", "visible"];
  return ["contains", "text", "visible"];
}

/**
 * Build the event payload, or null when the check is not allowed: a value
 * check on a sensitive field, or an empty expected value for a kind that
 * needs one. Text passes through the same token scrub as captured text.
 */
export function buildCheckEvent(element: CheckElement, kind: CheckKind, expected: string, sensitive = false): TraceBugEvent["data"] | null {
  if (!CHECK_KINDS[kind]) return null;
  // A page-address check has no element: it is never an element's check event.
  if (kind === "url") return null;
  if (sensitive && kind !== "visible") return null;
  const check: CheckData = { kind };
  if (CHECK_KINDS[kind].needsValue) {
    const v = oneLine(sanitizeTokenShapes(String(expected || "")), CHECK_VALUE_MAX);
    if (!v) return null;
    check.expected = v;
  }
  const el: CheckElement = { ...element };
  if (el.text) el.text = sanitizeTokenShapes(el.text);
  el.label = sanitizeTokenShapes(el.label || el.tag);
  return { element: el, check };
}

/** Add a check to the live session. Returns false when nothing is recording
 *  or the check is not allowed. */
export function addCheck(element: CheckElement, kind: CheckKind, expected: string, sensitive = false): boolean {
  if (!_emit) return false;
  const data = buildCheckEvent(element, kind, expected, sensitive);
  if (!data) return false;
  try { _emit("assertion", data); return true; } catch { return false; }
}

/** Add a check on a live DOM element (the picker and `TraceBug.addCheck`). */
export function addCheckForElement(el: HTMLElement, kind: CheckKind, expected?: string): boolean {
  const sensitive = isSensitiveCheckTarget(el);
  const value = expected ?? suggestedExpected(el, kind);
  return addCheck(describeCheckTarget(el), kind, value, sensitive);
}

/** One line for the Actions tab, repro steps and the timeline:
 *  `"Total" text contains "$40"`. */
export function describeCheck(data: TraceBugEvent["data"] | undefined): string {
  const check = (data?.check || {}) as CheckData;
  const el = (data?.element || {}) as Partial<CheckElement>;
  const target = `"${oneLine(String(el.label || el.text || el.tag || "element"), 50)}"`;
  const v = check.expected ? ` "${oneLine(check.expected, 60)}"` : "";
  switch (check.kind) {
    case "contains": return `${target} text contains${v}`;
    case "text": return `${target} text is${v}`;
    case "value": return `${target} value is${v}`;
    case "visible": return `${target} is visible`;
    case "url": return `page is at${v}`;
    default: return `${target} checked`;
  }
}
