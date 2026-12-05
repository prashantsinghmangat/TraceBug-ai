// ── Finding a recorded element again (ADR 013) ─────────────────────────────
// Shared by the saved-test review and the Replay engine, which sends this
// function's source into the replayed page. No imports at runtime.

import type { TestLocator } from "./test-steps";

/**
 * Find a step's element in `doc`. Self-contained on purpose: the Replay engine
 * runs it inside the page (its source is sent to Runtime.evaluate), so it may
 * not call anything outside itself. Order follows the Playwright export:
 * test id, id, aria-label, field name, role + name, CSS selector, text. For a
 * check (`structural`), text is tried last and never the expected value.
 */
export function resolveTarget(loc: TestLocator, doc: Document, structural = false): Element | null {
  const norm = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
  const first = (s: string | null | undefined) => norm((s || "").trim().split("\n")[0]).slice(0, 60);
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const one = (sel: string): Element | null => { try { return doc.querySelector(sel); } catch { return null; } };
  const visible = (el: Element) => {
    const r = (el as HTMLElement).getBoundingClientRect?.();
    return !r || r.width > 0 || r.height > 0 || (el as HTMLElement).offsetParent !== null;
  };
  const pick = (els: Element[]) => els.find(visible) || els[0] || null;

  if (loc.testId) {
    const el = one(`[data-testid="${esc(loc.testId)}"]`) || one(`[data-test-id="${esc(loc.testId)}"]`) || one(`[data-test="${esc(loc.testId)}"]`);
    if (el) return el;
  }
  if (loc.id) { const el = doc.getElementById(loc.id); if (el) return el; }
  if (loc.ariaLabel) {
    const want = norm(loc.ariaLabel);
    const el = pick(Array.from(doc.querySelectorAll("[aria-label]")).filter((e) => norm(e.getAttribute("aria-label")) === want));
    if (el) return el;
  }
  if (loc.name && /^(input|textarea|select)$/.test(loc.tag || "input")) {
    const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`)));
    if (el) return el;
  }
  const text = first(loc.text);
  const role = loc.role || (loc.tag === "button" ? "button" : loc.tag === "a" ? "link" : "");
  if (!structural && role && text) {
    const sel = role === "button" ? 'button, [role="button"], input[type="submit"], input[type="button"]'
      : role === "link" ? 'a[href], [role="link"]' : `[role="${esc(role)}"]`;
    const el = pick(Array.from(doc.querySelectorAll(sel)).filter((e) => {
      const t = first((e as HTMLElement).innerText || e.textContent || (e as HTMLInputElement).value);
      return t === text || t.startsWith(text);
    }));
    if (el) return el;
  }
  const all = (sel: string): Element[] => { try { return Array.from(doc.querySelectorAll(sel)); } catch { return []; } };
  if (loc.selector) {
    // A selector can fit several elements (each chart's first legend item): prefer the one with the recorded words.
    const els = all(loc.selector);
    const worded = text && els.length > 1 ? els.filter((e) => first((e as HTMLElement).innerText || e.textContent) === text) : [];
    const el = pick(worded.length ? worded : els);
    if (el) return el;
    // An id the page made up on that load (highcharts-q0az17f-0) is different now: keep its fixed parts.
    // Same rule as src/stable-id.ts, inlined because this function runs inside the replayed page.
    const made = (id: string) => /^(:r[0-9a-z]*:|ember\d+|highcharts-|radix-|headlessui-|mui-\d)/i.test(id) || /\d{4,}/.test(id)
      || id.split(/[-_:.]/).some((seg) => seg.length >= 5 && /[a-z]\d+[a-z]|\d[a-z]+\d/i.test(seg));
    let changed = false;
    const loose = loc.selector.replace(/#((?:\\.|[\w-])+)/g, (m, raw: string) => {
      const id = raw.replace(/\\(.)/g, "$1");
      if (!made(id)) return m;
      changed = true;
      const segs = id.split("-");
      const head: string[] = [];
      for (const s of segs) { if (/^[a-z]+$/i.test(s)) head.push(s); else break; }
      const tail = segs.length > 1 && /^\d{1,3}$/.test(segs[segs.length - 1]) ? segs[segs.length - 1] : "";
      const parts = (head.length ? `[id^="${esc(head.join("-") + "-")}"]` : "") + (tail ? `[id$="-${tail}"]` : "");
      return parts || "*";
    });
    if (changed) { const el2 = pick(all(loose)); if (el2) return el2; }
    // Positions (`g:nth-of-type(9)`) shift when the page adds a sibling later (a chart's tooltip, a
    // screen-reader region). Drop them, first above the element, then everywhere, and take the result
    // only when one element on the page fits (and has the recorded words, when there are any).
    const base = changed ? loose : loc.selector;
    if (/:nth-of-type\(\d+\)/.test(base)) {
      const parts = base.split(/\s*>\s*/);
      const lastKept = parts.map((p, i) => i === parts.length - 1 ? p : p.replace(/:nth-of-type\(\d+\)/g, "")).join(" > ");
      const none = base.replace(/:nth-of-type\(\d+\)/g, "");
      for (const sel of [lastKept, none]) {
        let found = all(sel).filter(visible);
        if (text) found = found.filter((e) => first((e as HTMLElement).innerText || e.textContent) === text);
        if (found.length === 1) return found[0];
      }
    }
  }
  if (loc.name) { const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`))); if (el) return el; }
  if (text && !structural) {
    const tag = loc.tag && /^[a-z][a-z0-9-]*$/i.test(loc.tag) ? loc.tag : "*";
    const matches = Array.from(doc.querySelectorAll(tag)).filter((e) => first((e as HTMLElement).innerText || e.textContent) === text);
    // The innermost match: a card's text also matches every ancestor's.
    const inner = matches.filter((e) => !matches.some((o) => o !== e && e.contains(o)));
    const el = pick(inner);
    if (el) return el;
  }
  return null;
}
