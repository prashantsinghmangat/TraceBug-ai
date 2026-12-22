// ── Event collectors ──────────────────────────────────────────────────────
// Each collector attaches browser listeners and calls `emit()` with raw data.
// Returns a cleanup function to detach everything.

import { EventType } from "./types";
import { sanitizeLogText, sanitizeTokenShapes } from "./sanitize/cloud-upload";
import { isCustomSensitiveKey } from "./sanitize/custom-redaction";
import { redactUrl } from "./url-hygiene";
import { looksGeneratedId, looksGeneratedClass } from "./stable-id";
import { isInMaskedRegion, unmaskedText } from "./mask-regions";

type Emit = (type: EventType, data: Record<string, unknown>) => void;

const ROOT_ID = "tracebug-root";
const PANEL_ID = "tracebug-dashboard-panel";
const BTN_ID = "tracebug-dashboard-btn";

// ── Network failure buffer ────────────────────────────────────────────────
// Ring buffer of the last 10 failed network requests with response snippets.
// Populated asynchronously from fetch/XHR wrappers; never blocks a request.

export interface NetworkFailure {
  url: string;
  method: string;
  status: number;
  response: string;
  timestamp: number;
}

const NETWORK_FAILURE_LIMIT = 10;
const RESPONSE_SNIPPET_CHARS = 200;
/** How much of a failed body is read and scrubbed BEFORE it is cut to the
 *  snippet: cutting first could split `"password":"…"` mid-value and slip
 *  past the key-based scrub (audit PRIV-4). */
const SCRUB_WINDOW_CHARS = 4000;
const _networkFailures: NetworkFailure[] = [];

/** Told about each failure (snippet already scrubbed) so the SDK can persist
 *  the snippet on the stored request event — the buffer above is memory only
 *  and was lost on reload and in saved tickets. */
let _failureListener: ((f: NetworkFailure) => void) | null = null;
export function onNetworkFailure(fn: (f: NetworkFailure) => void): () => void {
  _failureListener = fn;
  return () => { if (_failureListener === fn) _failureListener = null; };
}

function pushNetworkFailure(failure: NetworkFailure): void {
  try {
    // Scrub token shapes (JWT, sk-, Bearer, cloud keys…) from the response
    // snippet at capture — error bodies like `{"error":"bad key: sk_live_…"}`
    // would otherwise flow verbatim into the modal and the shared .html
    // export (the cloud path re-sanitizes, but local export didn't).
    if (failure.response) failure.response = sanitizeLogText(failure.response).slice(0, RESPONSE_SNIPPET_CHARS);
    _networkFailures.push(failure);
    if (_failureListener) try { _failureListener({ ...failure }); } catch {}
    if (_networkFailures.length > NETWORK_FAILURE_LIMIT) {
      _networkFailures.splice(0, _networkFailures.length - NETWORK_FAILURE_LIMIT);
    }
  } catch {}
}

/** Get the last 10 failed network requests (newest last). Returns a copy. */
export function getNetworkFailures(): NetworkFailure[] {
  return _networkFailures.slice();
}

/** Clear the network failure buffer. Called on SDK destroy. */
export function clearNetworkFailures(): void {
  _networkFailures.length = 0;
}

// ── URL redaction ─────────────────────────────────────────────────────────
// Sensitive query/fragment params are masked before a URL enters an event.
// One redactor (url-hygiene redactUrl) for every URL a report keeps.

// ── Safe response body reader ─────────────────────────────────────────────
// Only invoked on failed responses. Caps memory by streaming and stopping
// once we have enough bytes for a 200-char snippet. Skips binary content
// types so we never decode PDFs, images, or octet-streams into strings.

const MAX_BODY_BYTES = 10 * 1024; // 10KB hard cap — never more than this is read.
const BINARY_CONTENT_TYPE_RE = /^(image|video|audio)\/|^application\/(octet-stream|pdf|zip|x-protobuf|x-msgpack|wasm|vnd\.)/i;

/**
 * Safely read up to ~RESPONSE_SNIPPET_CHARS of a response body.
 * - Skips binary content types.
 * - Reads via ReadableStream so we can stop early (memory-safe).
 * - Never throws — returns "" on any failure.
 */
async function readResponseBodySafe(response: Response): Promise<string> {
  try {
    const ct = response.headers.get("content-type") || "";
    if (BINARY_CONTENT_TYPE_RE.test(ct)) return "";

    if (!response.body || typeof response.body.getReader !== "function") {
      // No streaming available — last-resort text() read.
      // (Truncate after the fact; we can't do better without streams.)
      try {
        const text = await response.text();
        return typeof text === "string" ? text.slice(0, SCRUB_WINDOW_CHARS) : "";
      } catch { return ""; }
    }

    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let collected = "";
    let bytesRead = 0;

    while (bytesRead < MAX_BODY_BYTES && collected.length < SCRUB_WINDOW_CHARS) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        bytesRead += value.byteLength;
        collected += decoder.decode(value, { stream: true });
      }
    }
    try { await reader.cancel(); } catch {}

    return collected.slice(0, SCRUB_WINDOW_CHARS);
  } catch {
    return "";
  }
}

/** Internal/framework URLs that should not be tracked */
const INTERNAL_URL_PATTERNS = [
  /__nextjs_original-stack-frame/,
  /\/_next\/static\/webpack/,
  /\/__webpack_hmr/,
  /\.hot-update\./,
  /\/sockjs-node\//,
  /\/turbopack-hmr\//,
  /\/_next\/webpack-hmr/,
  /\/webpack-dev-server\//,
  /\/__vite_ping/,
  /\/@vite\/client/,
  /\/@react-refresh/,
];

/** Check if a URL is internal framework traffic that should be skipped */
function isInternalUrl(url: string): boolean {
  return INTERNAL_URL_PATTERNS.some(pattern => pattern.test(url));
}

/** Cached reference to the TraceBug root element */
let _rootCache: HTMLElement | null | undefined;
function getRoot(): HTMLElement | null {
  if (_rootCache === undefined) {
    _rootCache = document.getElementById(ROOT_ID);
  }
  // Re-check if cached value was removed from DOM
  if (_rootCache && !_rootCache.isConnected) {
    _rootCache = document.getElementById(ROOT_ID);
  }
  return _rootCache;
}

/** Check if an element belongs to TraceBug UI — skip our own events */
function isTraceBugElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  // Quick ID checks
  if (el.id === ROOT_ID || el.id === BTN_ID || el.id === PANEL_ID) return true;
  // Direct attribute check on the element itself
  if (el.dataset && el.dataset.tracebug) return true;
  // Walk up the DOM — if any ancestor is #tracebug-root, it's ours
  const root = getRoot();
  if (root && root.contains(el)) return true;
  // Also check for TraceBug annotation overlays, voice dialogs, and modals
  // (they may be appended outside #tracebug-root in some edge cases)
  let node: HTMLElement | null = el;
  while (node) {
    const id = node.id || "";
    if (id.startsWith("tracebug-") || id.startsWith("bt-")) return true;
    const cn = typeof node.className === "string" ? node.className : "";
    if (cn.includes("tracebug-") || cn.includes("bt-ann") || cn.includes("bt-voice")) return true;
    if (node.dataset && node.dataset.tracebug) return true;
    node = node.parentElement;
  }
  return false;
}

// ── Clicks ────────────────────────────────────────────────────────────────

export function collectClicks(emit: Emit): () => void {
  const handler = (e: MouseEvent) => {
    try {
      const t = e.target as HTMLElement;
      if (!t || isTraceBugElement(t)) return;

      const tag = t.tagName.toLowerCase();
      const isSvg = typeof SVGElement !== "undefined" && (t as Element) instanceof SVGElement;
      // A masked region (tb-mask / tb-block / blur tool) keeps nothing it shows:
      // no text, accessible name, chart label or link. Masked parts of a
      // clicked parent's text become "[masked]". Selector and box stay, so the
      // step can still be replayed.
      const masked = isInMaskedRegion(t);
      // SVG has no innerText: a chart label's words are its textContent.
      const words = unmaskedText(t);
      const el: Record<string, unknown> = {
        tag,
        // Token shapes in what was clicked (a <code>ghp_…</code>) never reach
        // the issue or the AI prompt (A-29); typed values already get this.
        text: sanitizeTokenShapes(isSvg ? words.replace(/\s+/g, " ").trim().slice(0, 120) : words.slice(0, 120)),
        id: t.id || "",
        className: t.getAttribute("class") || "",
      };
      if (masked) el.masked = true;
      // A chart point or icon has no words of its own: name it after its title or a labelled ancestor.
      if (isSvg && !masked) { const name = svgName(t as unknown as SVGElement); if (name) el.label = sanitizeTokenShapes(name); }
      const data: Record<string, unknown> = { element: el };
      if (tag === "a" && !masked) el.href = redactUrl((t as HTMLAnchorElement).href || "");
      if (tag === "button" || (t as HTMLButtonElement).type === "submit") {
        el.buttonType = (t as HTMLButtonElement).type || "button";
        el.disabled = (t as HTMLButtonElement).disabled;
      }
      if (tag === "label") el.forField = (t as HTMLLabelElement).htmlFor || "";
      const ariaLabel = masked ? "" : t.getAttribute("aria-label");
      if (ariaLabel) el.ariaLabel = sanitizeTokenShapes(ariaLabel);
      const role = t.getAttribute("role");
      if (role) el.role = role;
      const testId = t.getAttribute("data-testid");
      if (testId) el.testId = testId;
      const form = t.closest("form");
      // form.action defaults to the page URL, query and all: mask it like every other URL.
      if (form) { el.formId = form.id || ""; el.formAction = redactUrl(form.action || ""); }
      try {
        const fields = clickContextFields(t);
        if (fields.length) data.fields = fields;
      } catch {}

      // CSS selector for precise reproduction
      try { el.selector = buildSelector(t); } catch {}

      // Bounding box for visual reproduction, and where in it the click landed
      // (Replay clicks the same spot: the middle of a large box can be something else).
      try {
        const r = t.getBoundingClientRect();
        el.boundingBox = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
        if (typeof e.clientX === "number" && (e.clientX || e.clientY)) {
          const ox = Math.round(e.clientX - r.left), oy = Math.round(e.clientY - r.top);
          if (ox >= 0 && oy >= 0 && ox <= r.width && oy <= r.height) el.clickAt = { x: ox, y: oy };
        }
      } catch {}

      emit("click", data);
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[TraceBug] Click capture error:', err);
    }
  };
  document.addEventListener("click", handler, { capture: true });
  return () => document.removeEventListener("click", handler, { capture: true });
}

/** A name for an SVG part (chart point, legend item, icon): its own aria-label or <title>, its words, or those of
 *  the nearest labelled ancestor inside the drawing. "" when there is none. */
export function svgName(t: SVGElement): string {
  const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const own = (n: Element): string => {
    const aria = clean(n.getAttribute("aria-label"));
    if (aria) return aria;
    const title = Array.from(n.children).find((c) => c.tagName.toLowerCase() === "title");
    if (title) return clean(title.textContent);
    const tag = n.tagName.toLowerCase();
    if (tag === "text" || tag === "tspan" || tag === "textpath") return clean(n.textContent);
    return "";
  };
  let n: Element | null = t;
  for (let i = 0; n && i < 6; i++, n = n.parentElement) {
    const name = own(n);
    if (name) return name;
    if (n.tagName.toLowerCase() === "svg") break;
  }
  // A group with a single text inside (a legend item: swatch + words).
  const g = t.closest("g");
  const texts = g ? g.querySelectorAll("text") : null;
  if (texts && texts.length === 1) return clean(texts[0].textContent);
  // An icon inside a button or link (GitHub's toolbars): the control's own name, not "svg".
  const host = t.closest('button, a, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"]');
  if (!host) return "";
  const aria = clean(host.getAttribute("aria-label"));
  if (aria) return aria;
  const by = (host.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean)
    .map((id) => clean(host.ownerDocument.getElementById(id)?.textContent)).filter(Boolean).join(" ");
  if (by) return clean(by);
  return clean((host as HTMLElement).innerText || host.textContent) || clean(host.getAttribute("title"));
}

/**
 * Build a stable CSS selector for an element. Prefers id, then data-testid,
 * then walks up the tree using nth-of-type for uniqueness.
 * Capped at 4 levels deep to keep selectors readable.
 */
export function buildSelector(el: HTMLElement | null): string {
  if (!el) return "";
  // An id the page makes up on each load (highcharts-q0az17f-0) would never match again.
  if (el.id && !looksGeneratedId(el.id)) return `#${CSS.escape(el.id)}`;
  const testId = el.getAttribute("data-testid");
  if (testId) return `[data-testid="${testId}"]`;

  const parts: string[] = [];
  let node: HTMLElement | null = el;
  let depth = 0;
  while (node && node !== document.body && depth < 4) {
    let part = node.tagName.toLowerCase();
    if (node.id && !looksGeneratedId(node.id)) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    // getAttribute: an SVG element's className is an object, not a string.
    const cls = (node.getAttribute("class") || "").trim().split(/\s+/).filter((c) => c && !looksGeneratedClass(c))[0] || "";
    if (cls) part += `.${CSS.escape(cls)}`;
    // Add :nth-of-type if there are siblings with the same tag
    const parent: HTMLElement | null = node.parentElement;
    const currentTag = node.tagName;
    const currentNode: HTMLElement = node;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((c: Element) => c.tagName === currentTag);
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(currentNode) + 1})`;
    }
    parts.unshift(part);
    node = parent;
    depth++;
  }
  return parts.join(" > ");
}

// ── Inputs (debounced per element) ────────────────────────────────────────

/** Longest captured field value. The full length is reported separately as
 *  `valueLength`, so a cap never hides that more was typed. */
export const INPUT_VALUE_MAX = 200;

/** Does this field's name/id/label mark it as something we must not record?
 *  One function so `<input>` and `contenteditable` cannot drift apart. */
// Substrings, matched case-insensitively (also as CSS `*=` selectors in
// replay-masking.ts, so keep them specific enough not to hit ordinary words).
export const SENSITIVE_FIELD_WORDS = [
  "password", "passwd", "pwd", "secret", "token", "ssn", "credit",
  "cardnumber", "card-number", "card_number", "card number", "ccnum", "cvv", "cvc", "csc",
  "securitycode", "security-code", "security_code", "security code", "one-time", "onetime", "otp", "iban",
  // Owner decision 2026-12-07: typed email addresses and phone numbers are
  // personal data and are not recorded either (Replay asks for them at run).
  "email", "e-mail", "phone",
] as const;
const SENSITIVE_FIELD_RE = new RegExp(SENSITIVE_FIELD_WORDS.join("|"), "i");
/** `autocomplete` tokens that name card data, passwords, one-time codes,
 *  email addresses or phone numbers (tel, tel-national, ...). */
const SENSITIVE_AUTOCOMPLETE_RE = /\bcc-|password|one-time-code|\bemail\b|\btel\b/i;

/** Attributes that can carry a field's human name, best first. A rich editor
 *  rarely has name/id; it almost always has one of the rest. Exported so the
 *  DOM replay's mask selector covers exactly the same attributes. */
export const FIELD_LABEL_ATTRS = ["name", "id", "aria-label", "data-placeholder", "placeholder", "data-testid"] as const;

export function isSensitiveField(name: string, inputType = ""): boolean {
  return (
    ["password", "credit-card", "ssn", "email", "tel"].includes(inputType) ||
    SENSITIVE_FIELD_RE.test(name || "") ||
    isCustomSensitiveKey(name)
  );
}

/**
 * The one check for "must this field's value never be recorded?", used by
 * typed input, form submits, selects, click context and checks. Looks past
 * name/id: the `autocomplete` token (cc-number, cc-csc, one-time-code,
 * current-password), every label attribute, the original type of a
 * show-password field, and the `tb-mask`/`tb-block` markers the host page or
 * the blur tool put on a region.
 */
export function isSensitiveElement(el: Element | null | undefined, inputType = ""): boolean {
  if (!el || typeof (el as Element).getAttribute !== "function") return false;
  const type = (inputType || el.getAttribute("type") || "").toLowerCase();
  if (isSensitiveField("", type)) return true;
  if (SENSITIVE_AUTOCOMPLETE_RE.test(el.getAttribute("autocomplete") || "")) return true;
  const named = el as Element & { name?: unknown };
  const labels = [typeof named.name === "string" ? named.name : "", el.id || ""];
  for (const attr of FIELD_LABEL_ATTRS) labels.push(el.getAttribute(attr) || "");
  if (labels.some((l) => l && isSensitiveField(l))) return true;
  if (labelTextSensitive(el, type)) return true;
  return isInMaskedRegion(el);
}

// Whole words only: label text is prose, where the attribute substrings above
// would hit "hotpot" (otp) or "headphones" (phone).
const SENSITIVE_LABEL_TEXT_RE = /\b(e-?mail|phone|mobile|telephone|password|passcode|pin|otp|one-time|verification code|security code|cvv|cvc|card number|credit card|ssn|social security|iban|secret|token|api key)\b/i;
const NOT_TEXT_ENTRY = ["checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color", "hidden"];

/** A text field named only by its <label> or aria-labelledby text ("Email
 *  address" over name="user"): its typed value is not recorded either (A-16). */
function labelTextSensitive(el: Element, type: string): boolean {
  const tag = el.tagName;
  const textEntry = (tag === "INPUT" && !NOT_TEXT_ENTRY.includes(type)) || tag === "TEXTAREA" || (el as HTMLElement).isContentEditable === true;
  if (!textEntry) return false;
  const texts: string[] = [];
  const own = (el as HTMLInputElement).labels;
  if (own) for (const l of Array.from(own).slice(0, 3)) texts.push((l.textContent || "").slice(0, 200));
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    for (const id of by.split(/\s+/).slice(0, 3)) {
      const n = id ? el.ownerDocument?.getElementById(id) : null;
      if (n) texts.push((n.textContent || "").slice(0, 200));
    }
  }
  return texts.some((t) => SENSITIVE_LABEL_TEXT_RE.test(t));
}

// ── Click context: the fields a clicked button acts on ────────────────────

const CLICK_CONTEXT_MAX_FIELDS = 5;
/** Field types never reported as click context: not text, or too personal to
 *  record when the user did not type them during the capture. */
const CLICK_CONTEXT_SKIP_TYPES = new Set([
  "hidden", "file", "submit", "button", "reset", "image", "checkbox", "radio",
  "password", "email", "tel",
]);
const CLICK_CONTEXT_SKIP_AUTOCOMPLETE = /cc-|password|one-time-code/i;

/**
 * Values of the fields a clicked button (or link) acts on: those in its form,
 * else in the nearest ancestor (up to 3 levels) that holds a field.
 *
 * A value typed BEFORE the capture started never produced an `input` event,
 * so the report said `Click "Apply coupon"` without saying which code was
 * applied, and an AI agent fixing the bug had to guess. Stricter than typed
 * input: a sensitive field is left out entirely rather than listed as
 * "[REDACTED]", and email/phone/card/one-time-code fields are skipped, since
 * the user did not type them during this capture.
 */
export function clickContextFields(target: HTMLElement): Array<{ name: string; value: string; selector?: string }> {
  const actionable = target.closest(
    'button, [role="button"], input[type="submit"], input[type="button"], a',
  );
  if (!actionable) return [];
  let scope: Element | null = actionable.closest("form");
  if (!scope) {
    let node = actionable.parentElement;
    for (let depth = 0; node && node !== document.body && depth < 3; depth++, node = node.parentElement) {
      if (node.querySelector("input, textarea")) { scope = node; break; }
    }
  }
  if (!scope) return [];

  const out: Array<{ name: string; value: string; selector?: string; label?: string }> = [];
  for (const f of Array.from(scope.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"))) {
    if (out.length >= CLICK_CONTEXT_MAX_FIELDS) break;
    if (isTraceBugElement(f)) continue;
    const type = f.tagName.toLowerCase() === "textarea" ? "textarea" : (f.getAttribute("type") || "text").toLowerCase();
    if (CLICK_CONTEXT_SKIP_TYPES.has(type)) continue;
    if (CLICK_CONTEXT_SKIP_AUTOCOMPLETE.test(f.getAttribute("autocomplete") || "")) continue;
    const name = fieldLabel(f);
    if (!name || isSensitiveField(name, type) || isSensitiveElement(f, type)) continue;
    const value = (f.value || "").trim();
    if (!value) continue;
    const label = fieldLabelText(f);
    if (label && isSensitiveField(label)) continue;
    const field: { name: string; value: string; selector?: string; label?: string } = {
      name,
      value: sanitizeTokenShapes(value.slice(0, INPUT_VALUE_MAX)),
    };
    if (label && label !== name) field.label = label;
    try { field.selector = buildSelector(f); } catch {}
    out.push(field);
  }
  return out;
}

/**
 * The editing host a contenteditable `input` event belongs to, or null when
 * the event came from something else.
 *
 * Rich editors — ProseMirror, Lexical, Slate, Quill, TipTap — are a
 * `contenteditable` div, not an `<input>`, so `"value" in target` was false
 * and everything typed into them was dropped on the floor. That is most of
 * the text in a modern app: chat composers, comment boxes, document editors.
 *
 * Browsers target the editing host itself, but a nested editable (or a
 * browser that targets the inner node) still resolves upward.
 */
const EDITABLE_SELECTOR = '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';

export function contentEditableHost(t: HTMLElement | null): HTMLElement | null {
  if (!t) return null;
  // Resolve by attribute FIRST: an `input` event inside an editor can target
  // a child node that inherits editability without carrying the attribute, and
  // `closest` is what walks up to the host. `isContentEditable` is then the
  // backstop for cases the selector cannot see (it is also absent in jsdom,
  // where the unit tests run, so the attribute path is the tested one).
  //
  // Deliberately NOT wrapped in try/catch: a node that cannot answer
  // `closest()` leaves editability UNKNOWN, and the two callers want opposite
  // defaults for that. The capture path (collectInputs' own try/catch) drops
  // the event; the replay path (maskReplayText) masks the text. Swallowing it
  // here would silently give both the "not editable" answer, which leaks.
  if (typeof t.closest === "function") {
    const host = t.closest<HTMLElement>(EDITABLE_SELECTOR);
    if (host) return host;
  }
  return t.isContentEditable ? t : null;
}

/** Visible text of an editing host. `innerText` is what the user can see, so
 *  it is preferred; `textContent` is the fallback where innerText does not
 *  exist (jsdom) — never a silent empty string, which would record a typed
 *  message as blank. */
function editableText(el: HTMLElement): string {
  const it = (el as HTMLElement & { innerText?: string }).innerText;
  if (typeof it === "string") return it;
  return el.textContent || "";
}

const FIELD_LABEL_TEXT_MAX = 60;

/** The words a person sees as a field's name: `aria-labelledby`, its `<label>` (wrapping or `for=`),
 *  or `aria-label`. Never its value or placeholder, and not the text of controls inside the label
 *  (an "Apply" button, the field itself). Empty in a masked region. Testbed D2 (2026-12-20): forms
 *  whose inputs have no name or id were all reported as "field". */
export function fieldLabelText(el: HTMLElement): string {
  try {
    if (isInMaskedRegion(el)) return "";
    const tidy = (s: string | null | undefined) => sanitizeTokenShapes((s || "").replace(/\s+/g, " ").trim()).slice(0, FIELD_LABEL_TEXT_MAX);
    const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    if (ids.length) {
      const t = tidy(ids.map((id) => el.ownerDocument.getElementById(id)?.textContent || "").join(" "));
      if (t) return t;
    }
    const labels = (el as HTMLInputElement).labels;
    if (labels) {
      for (const l of Array.from(labels)) {
        if (isTraceBugElement(l)) continue;
        const copy = l.cloneNode(true) as HTMLElement;
        copy.querySelectorAll("input, select, textarea, button, script, style, [aria-hidden='true']").forEach((n) => n.remove());
        const t = tidy(copy.textContent);
        if (t) return t;
      }
    }
    return tidy(el.getAttribute("aria-label"));
  } catch {
    return "";
  }
}

/** The best human name for a field, for the repro steps and the timeline.
 *  A rich editor rarely has name/id, but almost always has one of the rest.
 *  Its label comes before its placeholder ("e.g. SAVE10" read as a name: testbed D8). */
export function fieldLabel(el: HTMLElement): string {
  const named = el as HTMLElement & { name?: string };
  if (named.name) return named.name;
  for (const attr of FIELD_LABEL_ATTRS) {
    if (attr === "data-placeholder") {
      const label = fieldLabelText(el);
      if (label) return label;
    }
    const v = attr === "id" ? el.id : el.getAttribute(attr);
    if (v) return v;
  }
  return "";
}

export function collectInputs(emit: Emit): () => void {
  // Pending debounced emits, per field. `fire` runs one now.
  const timers = new Map<EventTarget, { timer: ReturnType<typeof setTimeout>; fire: () => void }>();

  // Emit every pending value immediately. A value is otherwise recorded 300 ms
  // after the last keystroke, so typing and then clicking within 300 ms put the
  // click BEFORE the value it acted on, and stopping or leaving the page threw
  // the value away. Flushed on pointerdown/keydown (both precede the click or
  // submit they cause), on pagehide, and when capture stops.
  const flush = () => {
    for (const { timer, fire } of Array.from(timers.values())) { clearTimeout(timer); fire(); }
  };
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Enter") flush(); };

  const handler = (e: Event) => {
    try {
      const raw = e.target as HTMLElement | null;
      if (!raw || isTraceBugElement(raw)) return;
      // A contenteditable surface reports through the same debounce, the same
      // redaction and the same cap as a plain field — see contentEditableHost.
      const editable = ("value" in raw) ? null : contentEditableHost(raw);
      const t = (editable || raw) as HTMLInputElement | HTMLTextAreaElement;
      if (!editable && !("value" in t)) return;
      if (t.tagName.toLowerCase() === "select") return;

      const prev = timers.get(t);
      if (prev) clearTimeout(prev.timer);

      const fire = () => {
          timers.delete(t);
          try {
            const tag = t.tagName.toLowerCase();
            // `contenteditable` is not an input type the DOM knows about; it
            // is reported as one so the repro steps, the timeline and the
            // generated Playwright test can tell a rich editor from a field.
            const inputType = editable ? "contenteditable" : ((t as HTMLInputElement).type || "");
            const name = editable ? fieldLabel(editable) : (t.name || t.id || "");
            const label = fieldLabelText(editable || t);
            // innerText, not textContent: it is what the user can actually
            // see, and it keeps the line breaks a block editor renders.
            const rawValue = editable ? editableText(editable) : (t.value || "");
            const isSensitive = isSensitiveField(name, inputType) || (!!label && isSensitiveField(label))
              || isSensitiveElement(editable || t, editable ? "" : inputType);

            const element: Record<string, unknown> = {
              tag, name, type: inputType,
              valueLength: rawValue.length,
              value: isSensitive ? "[REDACTED]" : sanitizeTokenShapes(rawValue.slice(0, INPUT_VALUE_MAX)),
              placeholder: (editable ? (editable.getAttribute("data-placeholder") || editable.getAttribute("placeholder") || "") : t.placeholder) || "",
            };
            // What the page calls the field, for the steps ("Work email"). `name` stays the attribute: it finds the field again.
            if (label && label !== name) element.label = label;
            if (editable) element.contentEditable = true;
            // Stable selector so generated repro tests can target the field.
            try { element.selector = buildSelector(editable || t); } catch {}
            const data: Record<string, unknown> = { element };
            if (!editable && (inputType === "checkbox" || inputType === "radio")) {
              element.checked = (t as HTMLInputElement).checked;
              element.value = (t as HTMLInputElement).checked ? "checked" : "unchecked";
            }
            if (!editable && !isSensitive && (inputType === "number" || inputType === "range")) { element.value = t.value; }
            emit("input", data);
          } catch (err) {
            if (typeof console !== 'undefined') console.warn('[TraceBug] Input capture error:', err);
          }
      };
      timers.set(t, { timer: setTimeout(fire, 300), fire });
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[TraceBug] Input capture error:', err);
    }
  };

  document.addEventListener("input", handler, { capture: true });
  document.addEventListener("pointerdown", flush, { capture: true });
  document.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("pagehide", flush);
  return () => {
    // Flush, don't discard: a value typed just before Stop belongs in the report.
    flush();
    document.removeEventListener("input", handler, { capture: true });
    document.removeEventListener("pointerdown", flush, { capture: true });
    document.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("pagehide", flush);
  };
}

// ── Select/Dropdown changes ──────────────────────────────────────────────

export function collectSelectChanges(emit: Emit): () => void {
  const handler = (e: Event) => {
    try {
      const t = e.target as HTMLSelectElement;
      if (!t || t.tagName.toLowerCase() !== "select" || isTraceBugElement(t)) return;
      const selectedOption = t.options[t.selectedIndex];
      let selector = "";
      try { selector = buildSelector(t); } catch {}
      // A card-expiry or security-question select is as private as a typed field.
      const label = fieldLabelText(t);
      const hidden = isSensitiveElement(t) || (!!label && isSensitiveField(label));
      // The index and the option list together name the choice: neither is kept when it is hidden.
      emit("select_change", {
        element: {
          tag: "select", name: t.name || t.id || "", ...(label && label !== (t.name || t.id) ? { label } : {}), value: hidden ? "[REDACTED]" : t.value,
          selectedText: hidden ? "[REDACTED]" : selectedOption ? selectedOption.text : "",
          ...(hidden ? {} : { selectedIndex: t.selectedIndex }),
          optionCount: t.options.length,
          ...(hidden ? {} : { allOptions: Array.from(t.options).map(o => o.text).slice(0, 20) }),
          selector,
        },
      });
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[TraceBug] Select capture error:', err);
    }
  };
  document.addEventListener("change", handler, { capture: true });
  return () => document.removeEventListener("change", handler, { capture: true });
}

// ── Form submissions ─────────────────────────────────────────────────────

export function collectFormSubmits(emit: Emit): () => void {
  const handler = (e: Event) => {
    try {
      const form = e.target as HTMLFormElement;
      if (!form || form.tagName.toLowerCase() !== "form" || isTraceBugElement(form)) return;
      const formData: Record<string, string> = {};
      // Hidden fields carry CSRF tokens, ids and state the user never typed;
      // they are left out and counted, so the report can say so.
      let hiddenSkipped = 0;
      const elements = form.elements;
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i] as HTMLInputElement;
        if (!el.name) continue;
        if (el.type === "submit" || el.type === "button" || el.type === "file") continue;
        if (el.type === "hidden") { hiddenSkipped++; continue; }
        formData[el.name] = isSensitiveField(el.name, el.type) || isSensitiveElement(el)
          ? "[REDACTED]"
          : sanitizeTokenShapes((el.value || "").slice(0, INPUT_VALUE_MAX));
      }
      emit("form_submit", {
        form: {
          id: form.id || "", action: redactUrl(form.action || ""), method: form.method || "GET",
          fieldCount: elements.length, fields: formData,
          ...(hiddenSkipped ? { hiddenSkipped } : {}),
        },
      });
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[TraceBug] Form capture error:', err);
    }
  };
  document.addEventListener("submit", handler, { capture: true });
  return () => document.removeEventListener("submit", handler, { capture: true });
}

// ── Route changes (popstate + pushState/replaceState patches) ─────────────

export function collectRouteChanges(emit: Emit): () => void {
  let lastPath = window.location.pathname;
  // A page change that follows Back/Forward or a key (Escape closing a dialog
  // that owns a URL) has no click behind it. Saved tests replay it as a "Go to"
  // step; a wait after the previous click would never be met.
  let lastKey = { key: "", at: -Infinity };
  const KEY_NAV_MS = 1000;

  const check = (via?: "popstate") => {
    const current = window.location.pathname;
    if (current !== lastPath) {
      const from = lastPath;
      lastPath = current;
      const byKey = Date.now() - lastKey.at <= KEY_NAV_MS ? lastKey.key : "";
      emit("route_change", { from, to: current, ...(via ? { via } : byKey ? { via: "key", key: byKey } : {}) });
    }
  };
  const onPopState = () => check("popstate");
  const onKey = (e: KeyboardEvent) => {
    // Escape only (closes a dialog that owns a URL). Enter in a form is a
    // submit, which the form collector already marks as the cause.
    if (e.key === "Escape") lastKey = { key: e.key, at: Date.now() };
  };

  window.addEventListener("popstate", onPopState);
  document.addEventListener("keydown", onKey, { capture: true });

  const origPush = history.pushState.bind(history);
  const origReplace = history.replaceState.bind(history);

  history.pushState = function (...args: Parameters<typeof history.pushState>) {
    origPush(...args);
    check();
  };
  history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
    origReplace(...args);
    check();
  };

  return () => {
    window.removeEventListener("popstate", onPopState);
    document.removeEventListener("keydown", onKey, { capture: true });
    history.pushState = origPush;
    history.replaceState = origReplace;
  };
}

// ── Fetch interception ────────────────────────────────────────────────────

export function collectApiRequests(emit: Emit): () => void {
  const originalFetch = window.fetch;

  window.fetch = async function (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    // Extract URL/method safely — handle Request objects, URL objects, strings
    let url = '';
    let method = 'GET';
    try {
      if (typeof input === 'string') { url = input; }
      else if (input instanceof URL) { url = input.href; }
      else if (input && typeof input === 'object' && 'url' in input) { url = (input as Request).url; method = (input as Request).method || 'GET'; }
      if (init?.method) method = init.method;
    } catch {}

    const start = Date.now();

    // Skip internal framework requests
    try { if (url && isInternalUrl(url)) return originalFetch.call(window, input, init); } catch {}

    // Redact sensitive query params before the URL touches events/reports.
    const safeUrl = redactUrl(url).slice(0, 500);

    // ALWAYS call the original fetch — tracking failures must never break user requests
    try {
      const response = await originalFetch.call(window, input, init);
      // A `no-cors` response is opaque: status 0 by design, not a failure.
      const opaque = response.type === "opaque";
      try {
        emit("api_request", {
          request: {
            url: safeUrl, method: method.toUpperCase(), statusCode: response.status, durationMs: Date.now() - start,
            ...(opaque ? { opaque: true } : {}),
          },
        });
      } catch {} // tracking failure — swallow silently

      // Async body capture for failed responses — never awaited on the hot path.
      // readResponseBodySafe caps at 10KB and skips binary content types.
      try {
        if (!opaque && (response.status >= 400 || response.status === 0)) {
          const clone = response.clone();
          // Fire-and-forget; body read runs after the caller already has the response
          readResponseBodySafe(clone).then((snippet) => {
            pushNetworkFailure({
              url: safeUrl,
              method: method.toUpperCase(),
              status: response.status,
              response: snippet,
              timestamp: Date.now(),
            });
          }).catch(() => {
            pushNetworkFailure({
              url: safeUrl,
              method: method.toUpperCase(),
              status: response.status,
              response: "",
              timestamp: Date.now(),
            });
          });
        }
      } catch {} // clone unsupported (e.g. already consumed) — swallow silently

      return response;
    } catch (err) {
      // The app cancelled it (AbortController, a superseded search): status 0,
      // but not a network failure.
      const aborted = (err as Error)?.name === "AbortError";
      try {
        emit("api_request", {
          request: {
            url: safeUrl, method: method.toUpperCase(), statusCode: 0, durationMs: Date.now() - start,
            ...(aborted ? { aborted: true } : {}),
          },
        });
      } catch {} // tracking failure — swallow silently

      if (!aborted) try {
        pushNetworkFailure({
          url: safeUrl,
          method: method.toUpperCase(),
          status: 0,
          response: (err as Error)?.message?.slice(0, SCRUB_WINDOW_CHARS) || "",
          timestamp: Date.now(),
        });
      } catch {}

      throw err; // re-throw the original error to the caller
    }
  };

  return () => { window.fetch = originalFetch; };
}

// ── XMLHttpRequest interception ───────────────────────────────────────────

export function collectXhrRequests(emit: Emit): () => void {
  const OrigXHR = window.XMLHttpRequest;
  const origOpen = OrigXHR.prototype.open;
  const origSend = OrigXHR.prototype.send;

  const xhrMeta = new WeakMap<XMLHttpRequest, { method: string; url: string }>();

  OrigXHR.prototype.open = function (
    method: string,
    url: string | URL,
    ...rest: [async?: boolean, username?: string | null, password?: string | null]
  ) {
    try { xhrMeta.set(this, { method, url: typeof url === "string" ? url : url.toString() }); } catch {}
    return origOpen.apply(this, [method, url, ...rest] as Parameters<XMLHttpRequest["open"]>);
  };

  OrigXHR.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const xhr: XMLHttpRequest = this;
      const start = Date.now();
      const meta = xhrMeta.get(xhr);
      const method = meta?.method || "GET";
      const url = meta?.url || "";

      if (isInternalUrl(url)) return origSend.call(this, body);

      // Redact sensitive query params once, reuse for every handler below.
      const safeUrl = redactUrl(url).slice(0, 500);

      // `abort` fires before `loadend`: an aborted XHR is status 0 but not a failure.
      let aborted = false;
      xhr.addEventListener("abort", () => { aborted = true; });
      xhr.addEventListener("loadend", function () {
        try {
          emit("api_request", {
            request: {
              url: safeUrl, method: method.toUpperCase(), statusCode: xhr.status, durationMs: Date.now() - start,
              ...(aborted ? { aborted: true } : {}),
            },
          });
        } catch {}
        try {
          if (!aborted && (xhr.status >= 400 || xhr.status === 0)) {
            // responseText throws for non-text responseTypes — guard it.
            // Also skip binary content-type so we never stringify blobs/PDFs.
            let body = "";
            try {
              const ct = (xhr.getResponseHeader && xhr.getResponseHeader("content-type")) || "";
              if (!BINARY_CONTENT_TYPE_RE.test(ct)) {
                body = typeof xhr.responseText === "string" ? xhr.responseText : "";
              }
            } catch {}
            // Hard cap via slice — responseText is already in memory, but we
            // never allocate more than RESPONSE_SNIPPET_CHARS for the buffer entry.
            pushNetworkFailure({
              url: safeUrl,
              method: method.toUpperCase(),
              status: xhr.status,
              // Scrubbed, then cut to the snippet, in pushNetworkFailure.
              response: body.slice(0, SCRUB_WINDOW_CHARS),
              timestamp: Date.now(),
            });
          }
        } catch {}
      });
      xhr.addEventListener("error", function () {
        try { emit("api_request", { request: { url: safeUrl, method: method.toUpperCase(), statusCode: 0, durationMs: Date.now() - start } }); } catch {}
        try {
          pushNetworkFailure({
            url: safeUrl,
            method: method.toUpperCase(),
            status: 0,
            response: "",
            timestamp: Date.now(),
          });
        } catch {}
      });
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[TraceBug] XHR capture error:', err);
    }
    // ALWAYS call the original send — never eat a user's XHR request
    return origSend.call(this, body);
  };

  return () => { OrigXHR.prototype.open = origOpen; OrigXHR.prototype.send = origSend; };
}

// ── PerformanceObserver network backfill ──────────────────────────────────
// Our fetch/XHR wraps only catch calls that go through the still-attached
// global APIs. SPAs that cached references (axios, polyfills) or use service
// workers can bypass us entirely. The Performance API's "resource" entries
// are populated by the browser itself for EVERY network request — including
// images, fonts, CSS, and any cached-reference fetches. We use it as a
// belt-and-suspenders backfill.
//
// On attach we drain any entries that already exist (requests fired before
// our SDK loaded), then keep a PerformanceObserver running to pick up new
// ones as the page makes them. Each entry is emitted as an api_request so
// the Network tab includes it.

// Track emitted entries across both the observer and any explicit drains so
// we don't double-count when our fetch/XHR wraps also catch the same request.
// Module-level so drainPerformanceNetwork() and the observer share state.
const _perfSeen = new Set<string>();
// Bounded: a long-lived page loads resources forever. Well above the browser's
// Resource Timing buffer (250 by default), so a re-drain still finds every key
// it could see again; the oldest keys go first.
const PERF_SEEN_MAX = 2000;
function markPerfSeen(key: string): void {
  if (_perfSeen.size >= PERF_SEEN_MAX) _perfSeen.delete(_perfSeen.values().next().value as string);
  _perfSeen.add(key);
}

/** Resource Timing initiator types whose method is genuinely knowable: the
 *  browser issues these itself, always with GET. Anything else — fetch,
 *  xmlhttprequest, beacon, an empty initiator — has a method Resource Timing
 *  does not expose, and inventing GET for it put a request in the report that
 *  never happened. Those rows carry an empty method, rendered as "—". */
const GET_ONLY_INITIATORS = new Set([
  "img", "image", "css", "link", "script", "font",
  "media", "video", "audio", "track", "embed", "object", "iframe", "frame",
]);

/** A pre-capture request slower than this is worth reporting on its own. */
export const PAGE_LOAD_SLOW_MS = 1000;

/** Initiators the fetch/XHR wrappers already record while a capture runs. */
const WRAPPED_INITIATORS = new Set(["fetch", "xmlhttprequest"]);

function _emitPerfEntry(
  emit: Emit,
  e: PerformanceResourceTiming,
  opts?: { captureStartedAt?: number },
): void {
  if (!e || !e.name) return;
  try { if (isInternalUrl(e.name)) return; } catch {}
  // Skip our own injected scripts so we don't show up in our own report.
  if (typeof e.name === "string" && e.name.indexOf("tracebug") !== -1) return;
  const key = `${e.name}|${Math.round(e.startTime)}`;
  if (_perfSeen.has(key)) return;

  const navStart = (typeof performance.timeOrigin === "number") ? performance.timeOrigin : Date.now();
  // `method`/`responseStatus` are newer Resource Timing fields not present in
  // every lib.dom version — read them via a widened view of the entry.
  const ext = e as PerformanceResourceTiming & { method?: string; responseStatus?: number };
  const initiator = e.initiatorType || "";
  // Use the real method if a browser ever exposes one; otherwise GET only
  // where GET is a fact, and "" (unknown) everywhere else.
  const method = ext.method
    ? ext.method.toUpperCase()
    : GET_ONLY_INITIATORS.has(initiator) ? "GET" : "";
  // responseStatus needs same-origin (or Timing-Allow-Origin header) to be
  // exposed. When the browser hides it we report 0; report-builder treats
  // 0 as "unknown" rather than "error", so it lands in the Network tab
  // without polluting the Errors-only filter.
  const status = ext.responseStatus || 0;
  const url = redactUrl(e.name).slice(0, 500);
  const timestamp = Math.round(navStart + e.startTime);
  const durationMs = Math.round(e.duration || 0);

  // ── Requests from before the capture ────────────────────────────────────
  // The whole page load sits in this buffer when the session arms. Emitting
  // all of it buries the few events the user actually produced, so only the
  // two kinds that explain a bug on their own come through: it FAILED, or it
  // was SLOW. They are marked `phase: "page-load"` so the report can group
  // them under "Before capture" rather than implying the user caused them.
  //
  // Firefox does not implement `responseStatus` (Chrome 109+ only), so every
  // status reads 0 there and the failure half of this rule cannot fire — on
  // Firefox only the slow ones are included. That is a known, documented gap
  // (docs/compatibility.md): a guess at which pre-capture requests failed
  // would be worse than a smaller, honest set.
  let phase: "page-load" | undefined;
  if (typeof opts?.captureStartedAt === "number" && timestamp < opts.captureStartedAt) {
    const failed = status >= 400;
    const slow = durationMs > PAGE_LOAD_SLOW_MS;
    if (!failed && !slow) return; // uninteresting page-load noise — and NOT marked seen
    phase = "page-load";
  } else if (WRAPPED_INITIATORS.has(initiator) ||
             (status < 400 && durationMs <= PAGE_LOAD_SLOW_MS)) {
    // ── Requests during the capture ───────────────────────────────────────
    // Every row here takes a slot in the session's event buffer, and the
    // oldest events are the ones evicted — so a page's images and fonts used
    // to push out the clicks that caused the bug. A fetch/XHR is already
    // recorded by its wrapper (with method and status; this copy was only
    // ever dropped again by dedupe), and an asset load explains a bug only
    // when it failed or was slow, the same rule as page load above.
    markPerfSeen(key);
    return;
  }

  markPerfSeen(key);
  try {
    emit("api_request", {
      // `source` and `startedAt` are what let report-builder tell this row
      // apart from the fetch/XHR wrapper's row for the SAME request and drop
      // this one (see src/network-dedupe.ts). `startedAt` is the browser's own
      // request start — the wrapper only knows when it finished, so pairing on
      // start needs the exact value from this side.
      request: {
        url,
        method,
        statusCode: status,
        durationMs,
        initiatorType: initiator,
        source: "resource-timing",
        startedAt: timestamp,
        ...(phase ? { phase } : {}),
      },
      _ts: timestamp,
    });
  } catch {}
}

/**
 * Re-drain the browser's Resource Timing buffer. Called from
 * _startActiveSession() so any requests fired BEFORE the user armed
 * recording (e.g., the initial page load + lazy SDK inject window) still
 * make it into the bug ticket.
 */
export function drainPerformanceNetwork(emit: Emit, opts?: { captureStartedAt?: number }): void {
  if (typeof performance === "undefined") return;
  try {
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    for (const e of entries) _emitPerfEntry(emit, e, opts);
  } catch {}
}

/**
 * Forget which timing entries have already been emitted.
 *
 * `_perfSeen` means "already in the CURRENT session". The drain that runs when
 * collectors attach happens before any session is armed, so every emit from it
 * is dropped by the recording check — but the entries were still marked seen,
 * and the drain at session start then skipped the entire page load. The result
 * was a capture with no page-load network at all, which is exactly what the
 * backfill exists to prevent. Arming a session clears the set so that drain
 * sees a clean buffer.
 */
export function resetPerformanceSeen(): void {
  _perfSeen.clear();
}

/** `isRecording` (optional): while it returns false, entries are skipped
 *  outright — emit would drop them anyway, and marking them seen only grew
 *  `_perfSeen`. Arming a session re-drains the whole buffer (see above). */
export function collectPerformanceNetwork(emit: Emit, isRecording?: () => boolean): () => void {
  if (typeof performance === "undefined" || typeof PerformanceObserver === "undefined") {
    return () => {};
  }
  const off = () => !!isRecording && !isRecording();

  // Drain whatever's already in the buffer when we attach.
  if (!off()) drainPerformanceNetwork(emit);

  let observer: PerformanceObserver | null = null;
  try {
    observer = new PerformanceObserver((list) => {
      if (off()) return;
      for (const e of list.getEntries() as PerformanceResourceTiming[]) {
        _emitPerfEntry(emit, e);
      }
    });
    // buffered:false because we already drained above. Without this we'd
    // get the same entries twice (once from the drain, once from the
    // observer's initial flush).
    observer.observe({ type: "resource", buffered: false });
  } catch {}

  return () => {
    try { observer?.disconnect(); } catch {}
  };
}

// ── Errors (window.onerror + unhandledrejection + console.error) ──────────

/** Max chars for a single captured console/error message. A logged object can
 *  serialize to megabytes; capping here bounds report size and memory
 *  (a P1: `console.error("x", hugeResponse)` otherwise retained the whole
 *  serialized object in the event buffer and localStorage). */
export const CONSOLE_MSG_MAX = 10_000;

/** Cap a captured message/stack string, appending an explicit marker so a
 *  reader knows it was cut (rather than silently losing the tail). */
export function capMessage(s: string, max = CONSOLE_MSG_MAX): string {
  return s.length > max ? s.slice(0, max) + "…[truncated]" : s;
}

const STRINGIFY_STOP = {};

/** JSON.stringify that stops once the output passes `max` chars, so logging a
 *  multi-MB object costs ~`max` of work, not its whole size. Below the limit
 *  the output is JSON.stringify's; past it, a prefix longer than `max` (the
 *  caller caps it). Throws on a cycle or a BigInt, like JSON.stringify. */
function boundedStringify(value: unknown, max: number): string | undefined {
  const out: string[] = [];
  let len = 0;
  const path: object[] = [];
  const put = (s: string) => { out.push(s); len += s.length; if (len > max) throw STRINGIFY_STOP; };
  // Writes `v`; false when JSON.stringify would omit it (undefined, function, symbol).
  const walk = (v: unknown, key: string): boolean => {
    if ((v !== null && typeof v === "object") || typeof v === "bigint") {
      const toJSON = (v as { toJSON?: unknown }).toJSON;
      if (typeof toJSON === "function") v = toJSON.call(v, key);
    }
    if (v instanceof Number || v instanceof String || v instanceof Boolean) v = v.valueOf();
    switch (typeof v) {
      case "string": put(JSON.stringify(v.length > max ? v.slice(0, max + 1) : v)); return true;
      case "number": put(Number.isFinite(v) ? String(v) : "null"); return true;
      case "boolean": put(String(v)); return true;
      case "bigint": throw new TypeError("BigInt value can't be serialized in JSON");
      case "object": break;
      default: return false;
    }
    if (v === null) { put("null"); return true; }
    if (path.includes(v)) throw new TypeError("Converting circular structure to JSON");
    path.push(v);
    if (Array.isArray(v)) {
      put("[");
      for (let i = 0; i < v.length; i++) {
        if (i) put(",");
        if (!walk(v[i], String(i))) put("null");
      }
      put("]");
    } else {
      put("{");
      let first = true;
      for (const k of Object.keys(v)) {
        const mark = out.length, markLen = len;
        put((first ? "" : ",") + JSON.stringify(k) + ":");
        if (walk((v as Record<string, unknown>)[k], k)) first = false;
        else { out.length = mark; len = markLen; }
      }
      put("}");
    }
    path.pop();
    return true;
  };
  try {
    return walk(value, "") ? out.join("") : undefined;
  } catch (e) {
    if (e === STRINGIFY_STOP) return out.join("");
    throw e;
  }
}

/** Stringify console args safely: strings pass through, others are JSON-encoded
 *  but circular refs / throwers degrade to a tag instead of throwing (the old
 *  bare `JSON.stringify` threw on circular objects → the whole event was
 *  silently dropped by the caller's try/catch). The joined result is capped;
 *  each part stops just past the cap, so a huge arg is never built in full. */
export function formatConsoleArgs(args: unknown[]): string {
  const parts = args.map((a) => {
    if (typeof a === "string") return a.length > CONSOLE_MSG_MAX ? a.slice(0, CONSOLE_MSG_MAX + 1) : a;
    // An Error's own props are non-enumerable, so JSON.stringify gives "{}" —
    // `catch (err) { console.error(err) }` captured as an empty message.
    if (a instanceof Error) return `${a.name}: ${a.message}`;
    try {
      const s = boundedStringify(a, CONSOLE_MSG_MAX);
      return s === undefined ? String(a) : s;
    } catch {
      return "[unserializable]";
    }
  });
  return capMessage(parts.join(" "));
}

/**
 * Eager error capture — window.onerror + unhandledrejection. Cheap; both
 * are passive callbacks, neither pollutes the call stack of unrelated code.
 * Safe to attach at SDK init.
 */
export function collectErrors(emit: Emit): () => void {
  const prevOnError = window.onerror;

  window.onerror = (msg, source, line, col, error) => {
    try {
      emit("error", {
        error: {
          message: sanitizeLogText(capMessage(typeof msg === "string" ? msg : "Unknown error")),
          stack: error?.stack && sanitizeLogText(capMessage(error.stack)),
          source: typeof source === "string" ? redactUrl(source) : source, line, column: col,
        },
      });
    } catch {}
    if (prevOnError) { try { prevOnError(msg, source, line, col, error); } catch {} }
  };

  const onRejection = (e: PromiseRejectionEvent) => {
    try {
      emit("unhandled_rejection", {
        error: {
          message: sanitizeLogText(capMessage(e.reason?.message || String(e.reason))),
          stack: e.reason?.stack && sanitizeLogText(capMessage(e.reason.stack)),
        },
      });
    } catch {}
  };
  window.addEventListener("unhandledrejection", onRejection);

  return () => {
    window.onerror = prevOnError;
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/**
 * Lazy console.error wrap — installed only while a session is actively
 * recording. Wrapping console.error adds a frame to every call's stack
 * trace, which pollutes DevTools when devs are inspecting app errors.
 * Keeping this lazy means the wrapper is gone when the user isn't
 * actively capturing.
 */
type ConsoleMethod = "error" | "warn" | "info" | "log";

/**
 * Put `record` in front of console[method] for the length of a capture, in a
 * way the page can't silently undo.
 *
 * A plain `console.error = wrapper` lost every error after the page assigned
 * its own console.error. Ad and consent scripts do exactly that (they restore
 * the native function, taken from a fresh iframe); on an ad-funded shop the
 * real-site pass (2026-12) found the hook gone seconds into the capture. So
 * the method becomes an accessor: reads return our wrapper, and a write is
 * kept as the function the wrapper hands the call to. The page's function
 * still runs on every call, so nothing changes for the page; the stop
 * function puts back whatever the page last assigned.
 *
 * A page that wraps the method it read (our wrapper) and assigns the result
 * would loop wrapper -> page -> wrapper; while the page's function runs, a
 * call back into the wrapper goes straight to the function we found at the
 * start. Falls back to a plain assignment if the property can't be redefined.
 */
function stickyConsoleHook(method: ConsoleMethod, record: (args: unknown[]) => void): () => void {
  const base = console[method];
  let inner: (...args: unknown[]) => void = base;
  let calling = false;
  const wrapper = function (...args: unknown[]) {
    if (calling) return base.apply(console, args);
    record(args);
    calling = true;
    try { return inner.apply(console, args); } finally { calling = false; }
  };
  const prior = Object.getOwnPropertyDescriptor(console, method);
  const enumerable = prior ? !!prior.enumerable : true;
  try {
    Object.defineProperty(console, method, {
      configurable: true,
      enumerable,
      get: () => wrapper,
      set: (fn: unknown) => { if (typeof fn === "function" && fn !== wrapper) inner = fn as typeof inner; },
    });
  } catch {
    console[method] = wrapper;
    return () => { if (console[method] === wrapper) console[method] = inner; };
  }
  return () => {
    try {
      Object.defineProperty(console, method, { configurable: true, enumerable, writable: true, value: inner });
    } catch { /* leave the wrapper: it still calls the page's function */ }
  };
}

/** Per-session capture cap for console.error. Higher than the other levels
 *  (errors matter most), but an app logging an error every frame must not
 *  fill the event buffer and push out the clicks that led to the bug. */
export const CONSOLE_ERROR_CAP = 200;

export function collectConsoleErrors(emit: Emit): () => void {
  let _insideEmit = false;
  let _count = 0; // per install, i.e. per capture — like wrapConsoleLevel
  return stickyConsoleHook("error", (args) => {
    if (_insideEmit || _count >= CONSOLE_ERROR_CAP) return;
    _insideEmit = true;
    _count++;
    try {
      const err = args.find((a): a is Error => a instanceof Error);
      emit("console_error", {
        // Token-shape scrub at capture — a token logged to the console must
        // never reach the offline .html export unmasked (the cloud sanitizer
        // only covers the upload path). formatConsoleArgs caps + is circular-safe.
        error: {
          message: sanitizeLogText(formatConsoleArgs(args)),
          stack: err?.stack ? sanitizeLogText(capMessage(err.stack)) : undefined,
        },
      });
    } catch {} finally { _insideEmit = false; }
  });
}

/** Per-session capture cap for each non-error console level (warn/info/log)
 *  so a chatty app can't bloat the report — the level keeps working in
 *  DevTools after the cap, we just stop recording it. */
const CONSOLE_LEVEL_CAP = 50;

/** Console levels that hit CONSOLE_LEVEL_CAP and stopped being recorded in
 *  this capture — the report says so (src/evidence-summary.ts). In memory,
 *  current page only: the counters themselves reset per page. */
const _consoleCapped = new Set<"warn" | "info" | "log">();
export function getConsoleCapped(): Array<"warn" | "info" | "log"> {
  return Array.from(_consoleCapped);
}
export function resetConsoleCapped(): void {
  _consoleCapped.clear();
}

/**
 * Shared wrapper for console.warn/info/log capture. Skips TraceBug's own
 * "[TraceBug]" diagnostics — with warn captured by default, our own status
 * messages must never end up inside the bug report.
 */
function wrapConsoleLevel(method: "warn" | "info" | "log", type: EventType, emit: Emit): () => void {
  let _inside = false;
  let _count = 0;
  return stickyConsoleHook(method, (args) => {
    const own = typeof args[0] === "string" && args[0].startsWith("[TraceBug]");
    if (!_inside && !own && _count >= CONSOLE_LEVEL_CAP) _consoleCapped.add(method);
    if (_inside || own || _count >= CONSOLE_LEVEL_CAP) return;
    _inside = true;
    _count++;
    try {
      emit(type, {
        // Same capture-time token scrub as console_error — the offline
        // export path never runs the cloud sanitizer. Capped + circular-safe.
        error: { message: sanitizeLogText(formatConsoleArgs(args)) },
      });
    } catch {} finally { _inside = false; }
  });
}

/**
 * Capture console.warn events (capped at CONSOLE_LEVEL_CAP per session).
 */
export function collectConsoleWarnings(emit: Emit): () => void {
  return wrapConsoleLevel("warn", "console_warn", emit);
}

/**
 * Capture console.info events (capped at CONSOLE_LEVEL_CAP per session).
 */
export function collectConsoleInfo(emit: Emit): () => void {
  return wrapConsoleLevel("info", "console_info", emit);
}

/**
 * Capture console.log events (capped at CONSOLE_LEVEL_CAP per session).
 */
export function collectConsoleLogs(emit: Emit): () => void {
  return wrapConsoleLevel("log", "console_log", emit);
}
