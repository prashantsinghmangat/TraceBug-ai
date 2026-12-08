// ── Inspect mode ──────────────────────────────────────────────────────────
// DevTools-style element inspection scoped to FILING A BUG, not browsing:
// hover shows a box-model highlight (margin/padding tint) plus a tooltip
// with the computed-style summary; click attaches the element + its full
// style evidence to the report as an "inspect" annotation. Esc exits.
//
// Deliberately not a site-explorer (palette/assets/responsive) — that's
// VisBug's job. This exists so design-QA bugs ship with the receipts.

import { setInnerHTML, setInlineStyle } from "./ui/helpers";
import { captureStyleEvidence, formatStyleSummary } from "./style-evidence";
import { captureComponentInfo, formatComponentLine } from "./framework-info";
import { addElementAnnotation, getElementAnnotations } from "./annotation-store";
import { copyElementsForAgent, INSPECT_DEFAULT_COMMENT } from "./agent-handoff";
import { computeElementSelector } from "./element-annotate";
import { isTraceBugUiElement } from "./dom-helpers";
import { ElementAnnotation } from "./types";
import { unmaskedText } from "./mask-regions";

let _active = false;
let _root: HTMLElement | null = null;
let _raf = 0;
let _onChange: (() => void) | null = null;

const LAYER_ID = "tracebug-inspect-layer";
const HINT = "🎯 Inspect — click an element to attach it · Esc to exit";

export function isInspectModeActive(): boolean {
  return _active;
}

/** `onChange` fires after each captured element (badge counts, toasts). */
export function activateInspectMode(onChange?: () => void): void {
  if (_active) return;
  _active = true;
  _onChange = onChange ?? null;

  const layer = document.createElement("div");
  layer.id = LAYER_ID;
  setInlineStyle(layer, "position:fixed;inset:0;pointer-events:none;z-index:2147483600;");
  setInnerHTML(layer, `
    <div data-tb-i="margin" style="position:fixed;background:rgba(246,178,107,0.25);pointer-events:none;display:none"></div>
    <div data-tb-i="padding" style="position:fixed;background:rgba(147,196,125,0.30);pointer-events:none;display:none"></div>
    <div data-tb-i="content" style="position:fixed;background:rgba(111,168,220,0.30);outline:1.5px solid #FF5C6C;pointer-events:none;display:none"></div>
    <div data-tb-i="tip" style="position:fixed;display:none;max-width:340px;background:#0B0B10;color:#EAECF3;border:1px solid #26262E;border-radius:8px;padding:8px 10px;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;box-shadow:0 8px 24px rgba(0,0,0,0.4);pointer-events:none;white-space:pre-wrap;word-break:break-word"></div>
    <div data-tb-i="bar" style="position:fixed;left:50%;bottom:58px;transform:translateX(-50%);display:none;gap:8px;align-items:center;pointer-events:auto;cursor:default;background:#0B0B10;border:1px solid #26262E;border-radius:12px;padding:6px;box-shadow:0 8px 24px rgba(0,0,0,0.4);font:12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:calc(100vw - 32px)">
      <input data-tb-i="note" type="text" maxlength="300" autocomplete="off" spellcheck="false" style="display:none;box-sizing:border-box;width:320px;max-width:60vw;margin:0;background:#16161D;color:#EAECF3;border:1px solid #33333D;border-radius:8px;padding:7px 10px;font:inherit;outline:none;cursor:text">
      <button data-tb-i="copy" type="button" style="flex:none;margin:0;background:#FF5C6C;color:#0B0B10;border:0;border-radius:8px;padding:8px 12px;font:600 12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer" title="Copy the captured elements (notes, selectors, components, styles) to paste into your AI agent. Doesn't save a ticket.">Copy for agent</button>
    </div>
    <div data-tb-i="hint" style="position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#0B0B10;color:#EAECF3;border:1px solid #26262E;border-radius:999px;padding:7px 16px;font:12px -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.4);pointer-events:none;max-width:calc(100vw - 32px);box-sizing:border-box;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>
  `);
  document.body.appendChild(layer);
  _root = layer;
  document.body.style.cursor = "crosshair";
  const hint = box("hint");
  if (hint) hint.textContent = HINT;
  box("copy")?.addEventListener("click", (e) => { void onCopyClick(e as MouseEvent); });
  refreshBar();

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
}

export function deactivateInspectMode(): void {
  if (!_active) return;
  _active = false;
  document.removeEventListener("mousemove", onMove, true);
  document.removeEventListener("click", onClick, true);
  document.removeEventListener("keydown", onKey, true);
  if (_raf) cancelAnimationFrame(_raf);
  saveNote();
  _pending = null;
  clearTimeout(_flashTimer);
  _root?.remove();
  _root = null;
  document.body.style.cursor = "";
}

function isOurs(el: Element | null): boolean {
  return isTraceBugUiElement(el);
}

function box(name: string): HTMLElement | null {
  return _root?.querySelector(`[data-tb-i="${name}"]`) ?? null;
}

function hideAll(): void {
  for (const n of ["margin", "padding", "content", "tip"]) {
    const el = box(n);
    if (el) el.style.display = "none";
  }
}

function onMove(e: MouseEvent): void {
  if (!_active) return;
  if (_raf) cancelAnimationFrame(_raf);
  const { clientX, clientY } = e;
  _raf = requestAnimationFrame(() => paint(clientX, clientY));
}

function paint(x: number, y: number): void {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!el || el === document.body || el === document.documentElement || isOurs(el)) {
    hideAll();
    return;
  }

  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const m = {
    t: parseFloat(cs.marginTop) || 0, r: parseFloat(cs.marginRight) || 0,
    b: parseFloat(cs.marginBottom) || 0, l: parseFloat(cs.marginLeft) || 0,
  };
  const p = {
    t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0,
    b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0,
  };

  const place = (elBox: HTMLElement | null, left: number, top: number, w: number, h: number) => {
    if (!elBox) return;
    elBox.style.display = "block";
    elBox.style.left = `${left}px`;
    elBox.style.top = `${top}px`;
    elBox.style.width = `${Math.max(0, w)}px`;
    elBox.style.height = `${Math.max(0, h)}px`;
  };

  // DevTools-style nesting: margin (orange) around the rect, padding (green)
  // inside the border box, content (blue) inside the padding.
  place(box("margin"), r.left - m.l, r.top - m.t, r.width + m.l + m.r, r.height + m.t + m.b);
  place(box("padding"), r.left, r.top, r.width, r.height);
  place(box("content"), r.left + p.l, r.top + p.t, r.width - p.l - p.r, r.height - p.t - p.b);

  const tip = box("tip");
  if (tip) {
    let label = el.tagName.toLowerCase();
    if (el.id) label += `#${el.id}`;
    else if (typeof el.className === "string" && el.className.trim()) label += `.${el.className.trim().split(/\s+/)[0]}`;
    let summary = "";
    let hints: string[] = [];
    try {
      const ev = captureStyleEvidence(el);
      summary = formatStyleSummary(ev);
      hints = ev.spacing ?? [];
    } catch {}
    const component = captureComponentInfo(el);
    const compLine = component ? formatComponentLine(component) : "";
    tip.textContent = [label, compLine, summary, ...hints.map((h) => `⚠ ${h}`)].filter(Boolean).join("\n");
    tip.style.display = "block";
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = x + 14;
    let top = y + 14;
    if (left + tw > window.innerWidth - 8) left = x - tw - 14;
    if (top + th > window.innerHeight - 8) top = y - th - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${Math.max(4, top)}px`;
  }
}

function onClick(e: MouseEvent): void {
  if (!_active) return;
  const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
  if (!el || isOurs(el)) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  const rect = el.getBoundingClientRect();
  const annotation: ElementAnnotation = {
    id: `ea_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    selector: computeElementSelector(el),
    tagName: el.tagName.toLowerCase(),
    innerText: unmaskedText(el).slice(0, 100),
    boundingRect: { x: rect.x + window.scrollX, y: rect.y + window.scrollY, width: rect.width, height: rect.height },
    intent: "inspect",
    severity: "info",
    comment: INSPECT_DEFAULT_COMMENT,
    page: window.location.pathname,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
  };
  try { annotation.styles = captureStyleEvidence(el); } catch {}
  const component = captureComponentInfo(el);
  if (component) annotation.component = component;
  // A note typed for the previous element but not yet saved is kept.
  saveNote();
  addElementAnnotation(annotation);

  flash(`✓ <${el.tagName.toLowerCase()}> attached · add a note or click another`);
  refreshBar();
  openNote(annotation);
  if (_onChange) { try { _onChange(); } catch {} }
}

function onKey(e: KeyboardEvent): void {
  const note = box("note") as HTMLInputElement | null;
  if (note && e.target === note) {
    // Keep the page's own shortcuts out of the note field.
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      saveNote();
      closeNote();
      flash("✓ Note saved");
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeNote(); // drop the typed text; Esc again exits inspect
    }
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    deactivateInspectMode();
  }
}

// ── Note field + "Copy for agent" ─────────────────────────────────────────

let _pending: ElementAnnotation | null = null;

/** Show the bar once any element is in the store; label carries the count. */
function refreshBar(): void {
  const bar = box("bar");
  const copy = box("copy");
  if (!bar || !copy) return;
  let n = 0;
  try { n = getElementAnnotations().length; } catch {}
  bar.style.display = n > 0 ? "flex" : "none";
  copy.textContent = `Copy ${n} for agent`;
}

function openNote(a: ElementAnnotation): void {
  const note = box("note") as HTMLInputElement | null;
  if (!note) return;
  _pending = a;
  note.value = "";
  note.placeholder = `Note for <${a.tagName}> (optional) · Enter to save`;
  note.style.display = "block";
  try { note.focus({ preventScroll: true }); } catch {}
}

function saveNote(): void {
  const note = box("note") as HTMLInputElement | null;
  if (!note || !_pending) return;
  const text = note.value.trim().slice(0, 300);
  if (text) _pending.comment = text;
}

function closeNote(): void {
  const note = box("note") as HTMLInputElement | null;
  _pending = null;
  if (!note) return;
  note.value = "";
  note.style.display = "none";
  note.blur();
}

async function onCopyClick(e: MouseEvent): Promise<void> {
  e.preventDefault();
  e.stopPropagation();
  saveNote();
  closeNote();
  let anns: ElementAnnotation[] = [];
  try { anns = getElementAnnotations(); } catch {}
  const n = await copyElementsForAgent(anns);
  if (n > 0) flash(`✓ Copied ${n} element${n === 1 ? "" : "s"} for your agent · no ticket saved`);
  else flash("Couldn't copy: the browser blocked the clipboard", false);
}

let _flashTimer = 0;
function flash(message: string, ok = true): void {
  const hint = box("hint");
  if (!hint) return;
  hint.textContent = message;
  hint.style.background = ok ? "#14532d" : "#7f1d1d";
  clearTimeout(_flashTimer);
  _flashTimer = window.setTimeout(() => {
    if (!hint.isConnected) return;
    hint.textContent = HINT;
    hint.style.background = "#0B0B10";
  }, 1800);
}
