// ── Replay: functions that run INSIDE the replayed page (ADR 013) ──────────
// The engine sends each of these as source text to Runtime.evaluate, with
// resolveTarget passed in as the first argument. So every function here must
// be self-contained: no imports, no outer variables, plain JSON in and out.
// tests/replay-engine.test.ts runs them through Function(toString()) to keep
// them that way.

import type { TestLocator } from "../test-steps";

type Resolve = (loc: TestLocator, doc: Document, structural?: boolean) => Element | null;

export interface Probe {
  found: boolean;
  x?: number;
  y?: number;
  visible?: boolean;
  disabled?: boolean;
  /** The element (or one inside it) is what a click at (x, y) would hit. */
  hit?: boolean;
  /** What is on top instead, when not hit: a short tag/id description. */
  cover?: string;
  checked?: boolean;
  /** Why it counts as hidden: "0×0", "display: none", "visibility: hidden" or "opacity: 0". */
  hiddenWhy?: string;
}

/** Find the element, scroll it to the middle of the view, say where it is. */
export function probe(resolve: Resolve, loc: TestLocator, structural: boolean, at?: { x: number; y: number } | null): Probe {
  const el = resolve(loc, document, structural) as HTMLElement | null;
  if (!el) return { found: false };
  try { el.scrollIntoView({ block: "center", inline: "center" }); } catch { /* old engines */ }
  let r = el.getBoundingClientRect();
  // The spot the tester clicked: scroll it into view too (a tall box's middle may not be it).
  if (at && r.height > innerHeight && typeof scrollBy === "function") {
    try { scrollBy(0, r.top + Math.min(at.y, r.height - 1) - innerHeight / 2); r = el.getBoundingClientRect(); } catch { /* keep */ }
  }
  const st = getComputedStyle(el);
  const hiddenWhy = !(r.width > 0 && r.height > 0) ? `${Math.round(r.width)}×${Math.round(r.height)}`
    : st.display === "none" ? "display: none" : st.visibility === "hidden" ? "visibility: hidden"
    : Number(st.opacity || "1") <= 0 ? "opacity: 0" : "";
  const visible = !hiddenWhy;
  const inside = (v: number, size: number) => Math.max(1, Math.min(size - 1, v));
  const x = at ? r.left + inside(at.x, r.width) : r.left + r.width / 2;
  const y = at ? r.top + inside(at.y, r.height) : r.top + r.height / 2;
  const top = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
  // A click on the field's own <label> reaches the field too.
  const labels = (el as HTMLInputElement).labels;
  const hit = !!top && (top === el || el.contains(top) || (!!labels && Array.from(labels).some((l) => l === top || l.contains(top))));
  const describe = (n: Element | null) => (n ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") : "");
  return {
    found: true,
    x, y, visible, hit,
    ...(hiddenWhy ? { hiddenWhy } : {}),
    cover: hit ? "" : describe(top),
    disabled: !!(el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true",
    checked: typeof (el as HTMLInputElement).checked === "boolean" ? (el as HTMLInputElement).checked : undefined,
  };
}

/** Focus a field and select what is in it, so typing replaces it. */
export function focusField(resolve: Resolve, loc: TestLocator): { ok: boolean; hadText: boolean } {
  const el = resolve(loc, document, false) as HTMLInputElement | HTMLElement | null;
  if (!el) return { ok: false, hadText: false };
  el.focus();
  const input = el as HTMLInputElement;
  if (typeof input.select === "function" && "value" in input) {
    input.select();
    return { ok: true, hadText: String(input.value || "").length > 0 };
  }
  if ((el as HTMLElement).isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return { ok: true, hadText: (el.textContent || "").length > 0 };
  }
  return { ok: true, hadText: false };
}

/** The field's value now (to confirm typing landed). */
export function fieldValue(resolve: Resolve, loc: TestLocator): string | null {
  const el = resolve(loc, document, false) as HTMLInputElement | null;
  if (!el) return null;
  return "value" in el ? String(el.value) : (el as HTMLElement).innerText || "";
}

/** Pick an option of a <select> by its label. Native pickers can't be driven
 *  with the mouse, so this sets it and sends the events a choice sends. */
export function chooseOption(resolve: Resolve, loc: TestLocator, label: string): { ok: boolean; options?: string[] } {
  const el = resolve(loc, document, false) as HTMLSelectElement | null;
  if (!el || !el.options) return { ok: false };
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const opts = Array.from(el.options);
  const opt = opts.find((o) => norm(o.text) === norm(label)) || opts.find((o) => norm(o.text).startsWith(norm(label)));
  // A masked list's options never go into the run result (mask-regions.ts).
  if (!opt) return el.closest(".tb-mask, .tb-block, [data-tb-mask]") ? { ok: false } : { ok: false, options: opts.map((o) => norm(o.text)).slice(0, 20) };
  el.focus();
  el.value = opt.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true };
}

/** A checkbox the mouse can't reach (styled, hidden input): set it the way a
 *  click on its label would. */
export function toggleBox(resolve: Resolve, loc: TestLocator): boolean {
  const el = resolve(loc, document, false) as HTMLInputElement | null;
  if (!el) return false;
  el.click();
  return true;
}

export interface AssertResult { found: boolean; ok: boolean; actual: string }

/** One check, the same meaning as the Playwright matchers the export writes. */
export function checkElement(resolve: Resolve, loc: TestLocator, kind: string, expected: string): AssertResult {
  const el = resolve(loc, document, true) as HTMLElement | null;
  if (!el) return { found: false, ok: false, actual: "" };
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const text = norm(el.innerText || el.textContent || "");
  // The check compares the page's real text, but what goes into the run result
  // never holds a masked region (src/mask-regions.ts: same selector, kept in
  // step by tests/mask-regions.test.ts).
  const MASKED = ".tb-mask, .tb-block, [data-tb-mask]";
  let inMask = false;
  for (let n: Element | null = el, d = 0; n && d < 50 && !inMask; d++) {
    inMask = !!n.closest(MASKED);
    const root = n.getRootNode() as ShadowRoot;
    n = root && root.host ? root.host : null;
  }
  const shown = (s: string): string => {
    if (inMask) return "[masked]";
    if (!el.querySelector(MASKED)) return s.slice(0, 300);
    const copy = el.cloneNode(true) as HTMLElement;
    for (const m of Array.from(copy.querySelectorAll(MASKED))) if (copy.contains(m)) m.replaceWith(" [masked] ");
    return norm(copy.textContent || "").slice(0, 300);
  };
  const r = el.getBoundingClientRect();
  const st = getComputedStyle(el);
  const visible = r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  switch (kind) {
    case "contains": return { found: true, ok: text.includes(norm(expected)), actual: shown(text) };
    case "text": return { found: true, ok: text === norm(expected), actual: shown(text) };
    case "value": {
      const v = "value" in el ? String((el as HTMLInputElement).value) : text;
      return { found: true, ok: v === expected, actual: inMask ? "[masked]" : shown(v) };
    }
    default: return { found: true, ok: visible, actual: visible ? "visible" : "hidden" };
  }
}
