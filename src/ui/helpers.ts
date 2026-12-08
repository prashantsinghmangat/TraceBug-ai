// ── Dashboard UI Helpers ─────────────────────────────────────────────────
// Shared utility functions used across all dashboard modules.

import type { TraceBugEvent } from "../types";
import { signalSuccess } from "../success-signal";

// ── Defensive style isolation (no Shadow DOM) ────────────────────────────
// Returns a conservative, scoped CSS reset for an injected-widget root so
// host-page styles can't leak in. It asserts our own base and neutralizes the
// common leak vectors (box-sizing, inherited text properties, button/input
// casing, svg/img sizing, link decoration) — it does NOT nuke our own rules,
// so it is safe to prepend to any widget's <style> block. Zero dependencies.
// Prepend it so our own, more-specific rules always win the cascade.
export function tbIsolationCss(root: string): string {
  return `
    ${root} {
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 14px; font-weight: 400; line-height: 1.5; font-style: normal;
      letter-spacing: normal; text-transform: none; text-align: left;
      text-indent: 0; white-space: normal; word-spacing: normal; text-shadow: none;
      -webkit-font-smoothing: antialiased;
    }
    ${root} *, ${root} *::before, ${root} *::after { box-sizing: border-box; }
    ${root} button, ${root} input, ${root} select, ${root} textarea {
      font-family: inherit; font-size: inherit; letter-spacing: normal;
      text-transform: none; margin: 0;
    }
    ${root} svg { max-width: none; max-height: none; vertical-align: middle; }
    ${root} img { max-width: none; }
    ${root} a { text-decoration: none; }
  `;
}

// ── Keyboard shortcut parsing ────────────────────────────────────────────
// Accepts strings like "ctrl+shift+s", "cmd+b", "alt+shift+a". Treats
// "ctrl" and "cmd" as interchangeable — on macOS we match Cmd, on other
// platforms we match Ctrl. Either one matches when the config says "ctrl".
// Order of modifiers in the string does not matter; the final segment
// (after the last "+") is the key.

interface ParsedShortcut {
  mod: boolean;  // ctrl OR cmd (cross-platform)
  shift: boolean;
  alt: boolean;
  key: string;
}

export function parseShortcut(shortcut: string): ParsedShortcut {
  const parts = (shortcut || "").toLowerCase().split("+").map(s => s.trim());
  return {
    mod: parts.includes("ctrl") || parts.includes("control") || parts.includes("cmd") || parts.includes("meta"),
    shift: parts.includes("shift"),
    alt: parts.includes("alt") || parts.includes("option"),
    key: parts[parts.length - 1] || "",
  };
}

export function matchesShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (!shortcut) return false;
  const s = parseShortcut(shortcut);
  const mod = e.ctrlKey || e.metaKey;
  const key = (e.key || "").toLowerCase();
  return (
    mod === s.mod &&
    e.shiftKey === s.shift &&
    e.altKey === s.alt &&
    key === s.key
  );
}

export const eventConfig: Record<string, { label: string; icon: string; color: string; bg: string }> = {
  click:                { label: "Click",        icon: "\uD83D\uDC46", color: "#60a5fa", bg: "#1e293b" },
  input:                { label: "Input",        icon: "\u2328\uFE0F", color: "#c084fc", bg: "#1e1533" },
  select_change:        { label: "Select",       icon: "\uD83D\uDCCB", color: "#818CF8", bg: "#052015" },
  form_submit:          { label: "Form Submit",  icon: "\uD83D\uDCE4", color: "#fb923c", bg: "#2a1505" },
  route_change:         { label: "Navigate",     icon: "\uD83D\uDD00", color: "#22d3ee", bg: "#0c2e33" },
  api_request:          { label: "API",          icon: "\uD83C\uDF10", color: "#fbbf24", bg: "#2a2005" },
  error:                { label: "Error",        icon: "\uD83D\uDCA5", color: "#f87171", bg: "#2a0505" },
  console_error:        { label: "Console Err",  icon: "\u26A0\uFE0F", color: "#fb923c", bg: "#2a1505" },
  unhandled_rejection:  { label: "Rejection",    icon: "\uD83D\uDCA5", color: "#f87171", bg: "#2a0505" },
};

export function getStatusColor(code: number): string {
  if (code === 0) return "#ef4444";
  if (code < 300) return "#22c55e";
  if (code < 400) return "#fbbf24";
  if (code < 500) return "#f97316";
  return "#ef4444";
}

export function getStatusLabel(code: number): string {
  if (code === 0) return "Network Error";
  const labels: Record<number, string> = {
    200:"OK",201:"Created",204:"No Content",301:"Moved",302:"Found",304:"Not Modified",
    400:"Bad Request",401:"Unauthorized",403:"Forbidden",404:"Not Found",405:"Method Not Allowed",
    408:"Timeout",409:"Conflict",413:"Payload Too Large",422:"Unprocessable",429:"Rate Limited",
    500:"Internal Server Error",502:"Bad Gateway",503:"Service Unavailable",504:"Gateway Timeout"
  };
  return labels[code] || (code < 300 ? "Success" : code < 400 ? "Redirect" : code < 500 ? "Client Error" : "Server Error");
}

export function getSpeedLabel(ms: number): { label: string; color: string } {
  if (ms < 200) return { label: "Fast", color: "#22c55e" };
  if (ms < 1000) return { label: "Normal", color: "#fbbf24" };
  if (ms < 5000) return { label: "Slow", color: "#f97316" };
  return { label: "Very Slow", color: "#ef4444" };
}

export function getErrorType(msg: string): { type: string; color: string } {
  const m = msg.toLowerCase();
  if (m.includes("typeerror") || m.includes("cannot read prop")) return { type: "TypeError", color: "#f87171" };
  if (m.includes("referenceerror")) return { type: "ReferenceError", color: "#fb923c" };
  if (m.includes("syntaxerror")) return { type: "SyntaxError", color: "#f472b6" };
  if (m.includes("rangeerror")) return { type: "RangeError", color: "#c084fc" };
  if (m.includes("networkerror") || m.includes("fetch") || m.includes("network")) return { type: "NetworkError", color: "#fbbf24" };
  if (m.includes("timeout")) return { type: "TimeoutError", color: "#f97316" };
  if (m.includes("chunk") || m.includes("loading")) return { type: "ChunkLoadError", color: "#fb923c" };
  return { type: "RuntimeError", color: "#f87171" };
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

export function describeEvent(event: { type: string; data: TraceBugEvent["data"]; page: string }): string {
  const d = event.data;
  switch (event.type) {
    case "click":
      return `Clicked "${d.element?.text || d.element?.id || d.element?.tag || "element"}"`;
    case "input": {
      const val = d.element?.value;
      if (val && val !== "[REDACTED]") return `Typed "${val.slice(0, 40)}" in "${d.element?.name || "field"}"`;
      return `Typed in "${d.element?.name || "field"}" (${d.element?.valueLength || 0} chars)`;
    }
    case "select_change":
      return `Selected "${d.element?.selectedText || d.element?.value}" from "${d.element?.name || "dropdown"}"`;
    case "form_submit":
      return `Submitted form "${d.form?.id || ""}" (${d.form?.fieldCount || 0} fields)`;
    case "route_change":
      return `${d.from} \u2192 ${d.to}`;
    case "api_request":
      return `${d.request?.method} ${d.request?.url?.slice(0, 60)} \u2192 ${d.request?.statusCode} (${d.request?.durationMs}ms)`;
    case "error":
    case "unhandled_rejection":
      return d.error?.message || "Unknown error";
    case "console_error":
      return (d.error?.message || "").slice(0, 120);
    default:
      return JSON.stringify(d).slice(0, 100);
  }
}

export function timeAgo(ts: number): string {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function smallBtnStyle(color: string): string {
  return `background:${color}22;color:${color};border:1px solid ${color}44;border-radius:var(--tb-radius-sm, 4px);padding:4px 10px;cursor:pointer;font-size:11px;font-family:var(--tb-font-family, inherit);`;
}

export function tabBtnStyle(active: boolean): string {
  return active
    ? `background:transparent;border:none;border-bottom:2px solid var(--tb-accent, #FF5C6C);color:var(--tb-text-primary, #fff);padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--tb-font-family, system-ui,sans-serif);white-space:nowrap;`
    : `background:transparent;border:none;border-bottom:2px solid transparent;color:var(--tb-text-muted, #666);padding:8px 14px;font-size:12px;font-weight:500;cursor:pointer;font-family:var(--tb-font-family, system-ui,sans-serif);white-space:nowrap;`;
}

// ── Trusted Types ─────────────────────────────────────────────────────────
// A host page can enforce `require-trusted-types-for 'script'` CSP (several
// Google properties do, confirmed on stitch.withgoogle.com's own response
// headers — no backend here, just a live check). That gates EVERY HTML-
// producing sink: innerHTML/outerHTML/insertAdjacentHTML, but also
// DOMParser.parseFromString and Range.createContextualFragment — there is no
// string-to-DOM API Trusted Types leaves open. The only way through is to
// become a source of TrustedHTML ourselves, via our own policy.
//
// Cached: the real browser API only allows creating a given policy name once
// per page (a second createPolicy() call with the same name throws), and
// nothing here ever needs a second one.
let _ttPolicy: TrustedTypePolicy | null | undefined;

function getTrustedTypesPolicy(): TrustedTypePolicy | null {
  if (_ttPolicy !== undefined) return _ttPolicy;
  try {
    const tt = (window as Window & { trustedTypes?: { createPolicy: (name: string, rules: { createHTML: (s: string) => string }) => TrustedTypePolicy } }).trustedTypes;
    _ttPolicy = tt ? tt.createPolicy("tracebug-html", { createHTML: (s: string) => s }) : null;
  } catch {
    // The site's CSP also restricts WHICH policy names are allowed (a
    // `trusted-types <allow-list>` directive not naming ours) — confirmed
    // this throws rather than silently failing. Nothing left to try.
    _ttPolicy = null;
  }
  return _ttPolicy;
}

interface TrustedTypePolicy {
  createHTML(input: string): string;
}

/**
 * Assign HTML the way `el.innerHTML = html` does, but survive a host page
 * that enforces Trusted Types CSP — there, a raw innerHTML assignment throws
 * synchronously ("This document requires 'TrustedHTML' assignment"), partway
 * through mounting the dashboard, leaving it half-built or entirely absent.
 *
 * Three tiers, each tried only if the one before it isn't available:
 *   1. Our own Trusted Types policy, whenever the browser has Trusted Types,
 *      turning `html` into a value an enforcing CSP accepts. First, not as a
 *      fallback: a blocked raw assignment is caught, but Chrome still logs a
 *      violation for every one — on youtube.com (`require-trusted-types-for
 *      'script'`, no name allow-list) that filled chrome://extensions Errors
 *      while the UI rendered fine. TrustedHTML is accepted everywhere else too.
 *   2. The direct assignment — browsers without Trusted Types, or a page
 *      whose `trusted-types` allow-list refused our policy name.
 *   3. Give up on THIS element's markup rather than let the exception
 *      propagate and abort every statement after it in the caller — a page
 *      that both enforces Trusted Types AND locks the policy name allow-list
 *      has closed every string-to-HTML path there is; rendering nothing here
 *      is the least-bad outcome short of rewriting that surface in plain DOM
 *      APIs.
 */
export function setInnerHTML(el: Element, html: string): void {
  const policy = getTrustedTypesPolicy();
  if (policy) {
    try {
      // TrustedHTML satisfies the innerHTML setter at runtime; TypeScript's
      // lib.dom typings don't know that without the trusted-types package,
      // so the cast is a trust boundary we own, not a type-safety gap.
      el.innerHTML = policy.createHTML(html) as unknown as string;
      reviveInlineStylesForCsp(el);
      return;
    } catch { /* fall through */ }
  }

  try {
    el.innerHTML = html;
    reviveInlineStylesForCsp(el);
    return;
  } catch { /* fall through to the last resort */ }

  try { el.replaceChildren(); } catch { /* nothing left to try */ }
}

// ── CSP style-src-attr: reviving inline style="" attributes ────────────────
// A host page's CSP can restrict inline `style="..."` ATTRIBUTES specifically
// (`style-src` with no `unsafe-inline` gates these too, and unlike `<style>`
// elements below, Chrome has NO nonce or hash escape hatch for them without
// the separate `unsafe-hashes` keyword) — confirmed live on a claude.ai
// artifact page. Almost all of TraceBug's UI is positioned via inline
// `style=""` attributes baked straight into the HTML strings passed to
// `setInnerHTML()` above, so on such a page the entire toolbar/HUD/modal
// renders with no layout at all: present in the DOM, invisible.
//
// The escape hatch, confirmed experimentally against a real nonce-CSP page:
// when the browser blocks an inline style attribute, it does NOT remove the
// attribute or refuse to parse the markup — `el.getAttribute("style")` still
// returns the original string. What's blocked is folding that string into
// the element's live `CSSStyleDeclaration` (`el.style.cssText` reads back
// empty, nothing renders). Setting individual LONGHAND properties through the
// CSSOM instead (`el.style.setProperty(prop, value)`) is a direct mutation of
// that declaration object, not a reparse of the `style` content attribute —
// it does not go through the same CSP gate at all, and takes effect
// immediately. So after any markup is inserted, every element that carries a
// `style` attribute gets that attribute's value re-applied property-by-
// property through the CSSOM. Harmless when nothing was blocked (reapplying
// the same values is a no-op); the fix exactly when something was.
//
// The parser below only needs to split a flat declaration LIST (no selectors,
// no nested rules) — but must not split inside parentheses, or a value like
// `url(data:image/png;base64,AAAA==)` (a semicolon and colons inside a data
// URI) would be sliced into garbage declarations.
function splitStyleDeclarations(cssText: string): string[] {
  let depth = 0;
  let current = "";
  const decls: string[] = [];
  for (const ch of cssText) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) {
      decls.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) decls.push(current);
  return decls;
}

/**
 * Apply an inline style string via the CSSOM instead of the `style`
 * attribute/`cssText` setter — see the section comment above for why. Safe to
 * call on any page: a page with no CSP restriction on style attributes ends
 * up with the exact same computed style either way.
 */
export function setInlineStyle(el: ElementCSSInlineStyle, cssText: string): void {
  for (const decl of splitStyleDeclarations(cssText)) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim();
    let value = decl.slice(idx + 1).trim();
    if (!prop || !value) continue;
    let priority = "";
    if (/!\s*important\s*$/i.test(value)) {
      priority = "important";
      value = value.replace(/!\s*important\s*$/i, "").trim();
    }
    try { el.style.setProperty(prop, value, priority); } catch { /* an individual bad declaration shouldn't drop the rest */ }
  }
}

/**
 * Walk a just-inserted subtree and re-apply every element's `style` attribute
 * through the CSSOM, so a CSP that silently dropped it (see above) doesn't
 * leave the markup `setInnerHTML()` just built invisible. Called
 * automatically by `setInnerHTML()` — exported only so a caller using
 * `insertAdjacentHTML`/direct DOM construction instead of `setInnerHTML` can
 * opt in the same way.
 */
export function reviveInlineStylesForCsp(root: Element): void {
  try {
    if (root instanceof HTMLElement) {
      const own = root.getAttribute("style");
      if (own) setInlineStyle(root, own);
    }
    const styled = root.querySelectorAll<HTMLElement>("[style]");
    for (let i = 0; i < styled.length; i++) {
      const attr = styled[i].getAttribute("style");
      if (attr) setInlineStyle(styled[i], attr);
    }
  } catch { /* best-effort robustness pass, never worth throwing over */ }
}

// ── CSP style-src nonces ─────────────────────────────────────────────────────
// A host page's CSP can require every <style> element to carry a nonce
// (`style-src 'nonce-...'`, no `unsafe-inline`) — confirmed live on a
// claude.ai artifact page, where TraceBug's own <style> elements (theme
// variables, the dashboard's CSS reset) were silently dropped: unlike Trusted
// Types above, the browser doesn't throw here, it just never applies the
// rules, so there is nothing to catch and no console error to react to —
// only an unstyled, broken-looking dashboard.
//
// The fix borrows the SAME nonce the host page already used on one of its own
// inline <script>/<style>/<link> tags. A CSP nonce is a per-request value the
// response header carries, but once a page actually uses it on a real
// element the browser hands it back through that element's `.nonce` IDL
// property — deliberately hidden from `getAttribute`/`outerHTML` so it can't
// leak out through injected markup, but readable here because this script is
// already trusted enough to be running at all. Cached per page load: the
// nonce does not change without a full navigation.
let _cspNonce: string | null | undefined;

function pageStyleNonce(): string | null {
  if (_cspNonce !== undefined) return _cspNonce;
  try {
    const carrier = document.querySelector("script[nonce], style[nonce], link[nonce]") as
      | (Element & { nonce?: string })
      | null;
    _cspNonce = (carrier && carrier.nonce) || null;
  } catch {
    _cspNonce = null;
  }
  return _cspNonce;
}

/**
 * Create a `<style>` element the way `document.createElement("style")` does,
 * but carry the host page's own CSP nonce when it uses one. Safe everywhere
 * else: a page with no nonce-based `style-src` ignores the extra attribute.
 */
/** Keeps TraceBug's outline icons outlined on pages that style every SVG. Mirrored in
 *  tracebug-extension/tracebug-injected-styles.css (tests/svg-guard.test.ts keeps them equal). */
export const SVG_GUARD_CSS = `
/* TraceBug's icons are outline SVGs drawn with fill="none". A page rule such as
   "svg path { fill: currentColor }" beats an SVG attribute and turns every outline
   into a solid blob (seen on app.netlify.com). Put the attributes back. */
:is([id^="tracebug-"], [data-tracebug]) svg[fill="none"],
:is([id^="tracebug-"], [data-tracebug]) svg[fill="none"] :is(path, circle, rect, line, polyline, polygon, ellipse):not([fill]),
:is([id^="tracebug-"], [data-tracebug]) svg [fill="none"] { fill: none !important; }
:is([id^="tracebug-"], [data-tracebug]) svg[fill="currentColor"],
:is([id^="tracebug-"], [data-tracebug]) svg[fill="currentColor"] :is(path, circle, rect, line, polyline, polygon, ellipse):not([fill]),
:is([id^="tracebug-"], [data-tracebug]) svg [fill="currentColor"] { fill: currentColor !important; }
:is([id^="tracebug-"], [data-tracebug]) svg[stroke="currentColor"],
:is([id^="tracebug-"], [data-tracebug]) svg[stroke="currentColor"] :is(path, circle, rect, line, polyline, polygon, ellipse):not([stroke]),
:is([id^="tracebug-"], [data-tracebug]) svg [stroke="currentColor"] { stroke: currentColor !important; }
`;

export function createStyleTag(id?: string): HTMLStyleElement {
  const style = document.createElement("style");
  if (id) style.id = id;
  const nonce = pageStyleNonce();
  if (nonce) style.nonce = nonce;
  return style;
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  signalSuccess("export");
}
