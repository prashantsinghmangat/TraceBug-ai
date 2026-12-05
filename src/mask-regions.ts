// ── Masked regions (PRIV-7) ───────────────────────────────────────────────
// A region is masked when it, or an ancestor (across shadow roots), carries
// `.tb-mask`, `.tb-block` or `[data-tb-mask]`: put there by the host page or
// by the blur tool (src/ui/blur-tool.ts). Nothing inside it may reach captured
// evidence: click text, checks, annotations, screenshots, Replay results. One
// selector and one walk here, so every capture point agrees.
//
// Screenshots: the blur tool's CSS blur is a look, not a guarantee (html2canvas
// does not render `filter` at all, and host markers have no look). So every
// capture paints masked regions as solid boxes first: a stylesheet adopted by
// the document (the live page for captureVisibleTab and CDP, html2canvas's
// clone otherwise), removed right after. The pixels never exist in the image.

/** Every marker, as one selector. */
export const MASK_SELECTOR = ".tb-mask, .tb-block, [data-tb-mask]";

/** Stands in for text that was inside a masked region. */
export const MASKED_TEXT = "[masked]";

const MARKERS = [".tb-mask", ".tb-block", "[data-tb-mask]"];
/** Elements whose content is not text: hidden outright when masked. */
const REPLACED = ["img", "video", "canvas", "iframe", "svg", "picture", "object", "embed", "input", "textarea", "select"];

/** Masked element = a solid box; everything inside it (text, images,
 *  pseudo-elements, fields) is not painted. Layout does not move. */
export const MASK_CAPTURE_CSS = [
  `${MARKERS.join(", ")} { background: #3b3f47 !important; background-image: none !important; color: transparent !important;` +
    ` -webkit-text-fill-color: transparent !important; text-shadow: none !important; filter: none !important; }`,
  [
    ...MARKERS.map((m) => `${m} *`),
    ...MARKERS.flatMap((m) => [`${m}::before`, `${m}::after`]),
    ...MARKERS.flatMap((m) => REPLACED.map((t) => `${t}${m}`)),
  ].join(", ") + " { visibility: hidden !important; }",
].join("\n");

/** For the shadow root of a masked host: `.marker *` does not reach into it. */
export const MASK_SHADOW_CSS = "* { visibility: hidden !important; }";

/** Is this node inside a masked region? Walks out of shadow roots to their
 *  hosts, which `closest` alone does not. */
export function isInMaskedRegion(node: Node | null | undefined): boolean {
  let el: Element | null = !node ? null
    : node.nodeType === 1 ? node as Element
    : node.parentElement || ((node.parentNode as ShadowRoot | null)?.host ?? null);
  for (let depth = 0; el && depth < 50; depth++) {
    try {
      if (typeof el.closest === "function" && el.closest(MASK_SELECTOR)) return true;
    } catch { return false; }
    const root = typeof el.getRootNode === "function" ? el.getRootNode() : null;
    el = root && (root as ShadowRoot).host ? (root as ShadowRoot).host : null;
  }
  return false;
}

/**
 * An element's text without what is inside masked regions: "" when the element
 * itself is masked; each masked descendant becomes `[masked]`. `innerText`
 * (what the user sees) when nothing inside is masked, else the text of a copy
 * with the masked parts swapped out.
 */
export function unmaskedText(el: Element | null | undefined): string {
  if (!el || isInMaskedRegion(el)) return "";
  const own = (el as HTMLElement).innerText;
  const read = () => (typeof own === "string" ? own : el.textContent || "");
  let inner: Element | null = null;
  try { inner = el.querySelector(MASK_SELECTOR); } catch {}
  if (!inner) return read();
  const copy = el.cloneNode(true) as Element;
  for (const m of Array.from(copy.querySelectorAll(MASK_SELECTOR))) {
    // A masked node inside another masked node is already gone with it.
    if (!copy.contains(m)) continue;
    m.replaceWith(copy.ownerDocument.createTextNode(` ${MASKED_TEXT} `));
  }
  return (copy.textContent || "").replace(/[ \t]+/g, " ").trim();
}

/** Is anything on the page masked, in the document or an open shadow root? */
export function hasMaskedRegions(doc: Document = document): boolean {
  const scan = (root: Document | ShadowRoot, depth: number): boolean => {
    try { if (root.querySelector(MASK_SELECTOR)) return true; } catch { return false; }
    if (depth > 20) return false;
    for (const el of Array.from(root.querySelectorAll("*"))) {
      const sr = (el as Element).shadowRoot;
      if (sr && scan(sr, depth + 1)) return true;
    }
    return false;
  };
  return scan(doc, 0);
}

/**
 * Call `onFound` once, as soon as a masked region exists on the page: now, on
 * any DOM change (a MutationObserver, before the next paint), and on a timer
 * that also looks inside shadow roots (which the observer cannot see).
 * Returns the stop function.
 */
export function watchMaskedRegions(onFound: () => void, doc: Document = document, intervalMs = 500): () => void {
  let done = false;
  let observer: MutationObserver | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    done = true;
    if (observer) { observer.disconnect(); observer = null; }
    if (timer) { clearInterval(timer); timer = null; }
  };
  const found = () => {
    if (done) return;
    stop();
    try { onFound(); } catch {}
  };
  if (hasMaskedRegions(doc)) { found(); return stop; }
  try {
    observer = new MutationObserver(() => {
      try { if (doc.querySelector(MASK_SELECTOR)) found(); } catch {}
    });
    observer.observe(doc.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ["class", "data-tb-mask"],
    });
  } catch {}
  timer = setInterval(() => { if (hasMaskedRegions(doc)) found(); }, intervalMs);
  return stop;
}

/** Result of `installCaptureMask`. */
export interface CaptureMask {
  /** Masked elements found (0: nothing was installed). */
  count: number;
  /** The mask took effect on every masked element checked. False means a
   *  capture now would show them: the caller must not keep that image. */
  applied: boolean;
  /** Take the mask off again. */
  off: () => void;
}

/**
 * Paint every masked region of `doc` as a solid box until `off()`.
 *
 * Self-contained on purpose: the Replay engine sends it to the page as source
 * text (like replay/page-fns.ts), so no imports and no names from outside.
 * Adopted stylesheets: no DOM node for the page to see, and not subject to a
 * strict CSP's `style-src`; a `<style>` with the page's nonce otherwise.
 */
export function installCaptureMask(doc: Document, css: string, shadowCss: string, selector: string): CaptureMask {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  const masked = (start: Element): boolean => {
    let el: Element | null = start;
    for (let d = 0; el && d < 50; d++) {
      try { if (el.closest(selector)) return true; } catch { return false; }
      const r = el.getRootNode() as ShadowRoot;
      el = r && r.host ? r.host : null;
    }
    return false;
  };
  const roots: Array<{ root: Document | ShadowRoot; css: string }> = [];
  const walk = (root: Document | ShadowRoot, depth: number) => {
    if (depth > 20) return;
    for (const el of Array.from(root.querySelectorAll("*"))) {
      const sr = (el as Element).shadowRoot;
      if (!sr) continue;
      roots.push({ root: sr, css: masked(el as Element) ? shadowCss : css });
      walk(sr, depth + 1);
    }
  };
  let count = 0;
  try { count = doc.querySelectorAll(selector).length; } catch {}
  try { walk(doc, 0); } catch {}
  const used = roots.filter((r) => {
    if (r.css === shadowCss) return true;
    let n = 0;
    try { n = r.root.querySelectorAll(selector).length; } catch {}
    count += n;
    return n > 0;
  });
  if (count === 0 && !used.length) return { count: 0, applied: true, off: () => {} };
  if (count > 0) used.unshift({ root: doc, css });

  const undo: Array<() => void> = [];
  for (const { root, css: text } of used) {
    try {
      // The sheet must come from the document's own window to be adopted there.
      const Sheet = win && win.CSSStyleSheet;
      if (!Sheet) throw new Error("no CSSStyleSheet");
      const sheet = new Sheet();
      sheet.replaceSync(text);
      const holder = root as unknown as { adoptedStyleSheets: CSSStyleSheet[] };
      holder.adoptedStyleSheets = [...holder.adoptedStyleSheets, sheet];
      undo.push(() => { holder.adoptedStyleSheets = holder.adoptedStyleSheets.filter((s) => s !== sheet); });
    } catch {
      const style = doc.createElement("style");
      style.textContent = text;
      const withNonce = doc.querySelector("style[nonce], script[nonce], link[nonce]") as HTMLElement | null;
      const nonce = withNonce && (withNonce.nonce || withNonce.getAttribute("nonce"));
      if (nonce) style.nonce = nonce;
      (root === doc ? (doc.head || doc.documentElement) : root).appendChild(style);
      undo.push(() => style.remove());
    }
  }

  // Check it took: a page CSP that blocks the fallback <style>, or a page rule
  // that wins anyway, would otherwise photograph the region in the clear.
  let applied = true;
  try {
    const sample = Array.from(doc.querySelectorAll(selector)).slice(0, 20);
    for (const el of sample) {
      const color = win ? win.getComputedStyle(el).color : "";
      if (color && color !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(color)) { applied = false; break; }
    }
  } catch { applied = false; }
  return { count, applied, off: () => { for (const u of undo.reverse()) { try { u(); } catch {} } } };
}

/** `installCaptureMask` on a document with TraceBug's rules. */
export function maskForCapture(doc: Document): CaptureMask {
  return installCaptureMask(doc, MASK_CAPTURE_CSS, MASK_SHADOW_CSS, MASK_SELECTOR);
}

/** Page expressions for the Replay engine's CDP screenshot (Runtime.evaluate). */
export function captureMaskOnExpression(): string {
  return `(() => { const m = (${installCaptureMask.toString()})(document, ${JSON.stringify(MASK_CAPTURE_CSS)}, ` +
    `${JSON.stringify(MASK_SHADOW_CSS)}, ${JSON.stringify(MASK_SELECTOR)}); ` +
    `Object.defineProperty(window, "__tracebugCaptureMaskOff", { value: m.off, configurable: true }); ` +
    `return { count: m.count, applied: m.applied }; })()`;
}

export const CAPTURE_MASK_OFF_EXPRESSION =
  `(() => { const off = window.__tracebugCaptureMaskOff; delete window.__tracebugCaptureMaskOff; if (off) off(); return true; })()`;
