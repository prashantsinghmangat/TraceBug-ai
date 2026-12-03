// ── Check picker (Record & Replay, Phase A) ───────────────────────────────
// "Check" on the recording bar: hover outlines an element, click it, choose
// what it should show (text contains / text is / value is / is visible),
// confirm. The check lands in the session as an `assertion` event
// (src/checks.ts) and becomes an `expect()` in the generated Playwright spec.
//
// The picking click must not reach the page (it would press the button the
// tester is checking) or the click recorder (it would add a fake step), so the
// listeners sit on `window` in the capture phase, which runs before both.

import { setInlineStyle } from "./helpers";
import { isTraceBugUiElement } from "../dom-helpers";
import {
  CHECK_KINDS,
  CheckKind,
  addCheckForElement,
  buildCheckEvent,
  canAddChecks,
  describeCheckTarget,
  isSensitiveCheckTarget,
  kindsFor,
  suggestedExpected,
} from "../checks";

const LAYER_ID = "tracebug-check-layer";
const HINT = "✓ Check — click the element whose result you expect · Esc to cancel";

let _layer: HTMLElement | null = null;
let _box: HTMLElement | null = null;
let _panel: HTMLElement | null = null;
let _picked: HTMLElement | null = null;
let _onDone: ((added: boolean) => void) | null = null;
let _sink: ((data: Record<string, unknown>) => boolean) | null = null;
let _raf = 0;

export function isCheckPickerActive(): boolean {
  return !!_layer;
}

const BLOCKED = ["pointerdown", "mousedown", "pointerup", "mouseup", "touchstart", "touchend", "dblclick", "auxclick", "contextmenu"] as const;

/** Start picking. `onDone(true)` after a check was added, `onDone(false)` on
 *  cancel. Without `sink` the check goes to the capture in progress (returns
 *  false when nothing is capturing); with `sink` the caller stores it (the
 *  ticket adds a check to a capture that has already stopped). */
export function activateCheckPicker(opts: {
  onDone?: (added: boolean) => void;
  sink?: (data: Record<string, unknown>) => boolean;
} = {}): boolean {
  if (_layer) return true;
  if (!opts.sink && !canAddChecks()) return false;
  _onDone = opts.onDone ?? null;
  _sink = opts.sink ?? null;

  const layer = document.createElement("div");
  layer.id = LAYER_ID;
  layer.dataset.tracebug = "check-picker";
  setInlineStyle(layer, "position:fixed;inset:0;pointer-events:none;z-index:2147483600;");

  const box = document.createElement("div");
  setInlineStyle(box, "position:fixed;display:none;pointer-events:none;outline:2px solid #34D399;background:rgba(52,211,153,0.12);border-radius:3px;");
  layer.appendChild(box);

  const hint = document.createElement("div");
  hint.textContent = HINT;
  setInlineStyle(hint, "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#0B0B10;color:#EAECF3;border:1px solid #26262E;border-radius:999px;padding:7px 16px;font:12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.4);pointer-events:none;max-width:calc(100vw - 32px);box-sizing:border-box;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
  layer.appendChild(hint);

  document.body.appendChild(layer);
  _layer = layer;
  _box = box;
  document.documentElement.style.cursor = "crosshair";

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);
  for (const t of BLOCKED) window.addEventListener(t, block, true);
  return true;
}

export function deactivateCheckPicker(added = false): void {
  if (!_layer) return;
  window.removeEventListener("mousemove", onMove, true);
  window.removeEventListener("click", onClick, true);
  window.removeEventListener("keydown", onKey, true);
  for (const t of BLOCKED) window.removeEventListener(t, block, true);
  if (_raf) cancelAnimationFrame(_raf);
  _raf = 0;
  _layer.remove();
  _layer = _box = _panel = _picked = null;
  _sink = null;
  document.documentElement.style.cursor = "";
  const done = _onDone;
  _onDone = null;
  try { done?.(added); } catch {}
}

function isOurs(t: EventTarget | null): boolean {
  return t instanceof Element && isTraceBugUiElement(t);
}

/** Pickable target under the pointer, or null (our UI, body, html). */
function targetAt(t: EventTarget | null): HTMLElement | null {
  if (!(t instanceof HTMLElement)) return null;
  if (isOurs(t) || t === document.body || t === document.documentElement) return null;
  return t;
}

function block(e: Event): void {
  if (isOurs(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

function outline(el: HTMLElement | null): void {
  if (!_box) return;
  if (!el) { _box.style.display = "none"; return; }
  const r = el.getBoundingClientRect();
  setInlineStyle(_box, `position:fixed;display:block;pointer-events:none;outline:2px solid #34D399;background:rgba(52,211,153,0.12);border-radius:3px;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`);
}

function onMove(e: MouseEvent): void {
  if (_panel) return; // frozen on the picked element while choosing
  const t = e.target;
  if (_raf) cancelAnimationFrame(_raf);
  _raf = requestAnimationFrame(() => outline(targetAt(t)));
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (_panel) { closePanel(); return; }
  deactivateCheckPicker(false);
}

function onClick(e: MouseEvent): void {
  if (isOurs(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (_panel) { closePanel(); return; } // click outside the panel = pick again
  const el = targetAt(e.target);
  if (!el) return;
  _picked = el;
  outline(el);
  openPanel(el);
}

function closePanel(): void {
  _panel?.remove();
  _panel = null;
  _picked = null;
  outline(null);
}

const BTN = "margin:0;border:0;border-radius:8px;padding:7px 12px;font:600 12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;";
const FIELD = "box-sizing:border-box;width:100%;margin:0;background:#16161D;color:#EAECF3;border:1px solid #33333D;border-radius:8px;padding:7px 10px;font:12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;outline:none;";

function openPanel(el: HTMLElement): void {
  if (!_layer) return;
  const kinds = kindsFor(el);
  const sensitive = isSensitiveCheckTarget(el);

  const panel = document.createElement("div");
  panel.dataset.tracebug = "check-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Add a check");
  const r = el.getBoundingClientRect();
  const w = 300;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
  const below = r.bottom + 8 + 190 < window.innerHeight;
  const top = below ? r.bottom + 8 : Math.max(8, r.top - 8 - 190);
  setInlineStyle(panel, `position:fixed;left:${left}px;top:${top}px;width:${w}px;box-sizing:border-box;pointer-events:auto;cursor:default;background:#0B0B10;color:#EAECF3;border:1px solid #26262E;border-radius:12px;padding:12px;box-shadow:0 12px 32px rgba(0,0,0,0.5);font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;flex-direction:column;gap:8px;`);

  const head = document.createElement("div");
  head.textContent = "Check this element";
  setInlineStyle(head, "font-weight:600;font-size:13px;");
  panel.appendChild(head);

  const sub = document.createElement("div");
  sub.textContent = "The replayed test will fail if this is not true.";
  setInlineStyle(sub, "color:#9AA0AE;");
  panel.appendChild(sub);

  const select = document.createElement("select");
  select.setAttribute("aria-label", "What to check");
  setInlineStyle(select, FIELD);
  for (const k of kinds) {
    const o = document.createElement("option");
    o.value = k;
    o.textContent = CHECK_KINDS[k].label;
    select.appendChild(o);
  }
  panel.appendChild(select);

  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 200;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Expected value");
  setInlineStyle(input, FIELD);
  panel.appendChild(input);

  const note = document.createElement("div");
  setInlineStyle(note, "color:#9AA0AE;");
  panel.appendChild(note);

  const sync = () => {
    const k = select.value as CheckKind;
    const needs = CHECK_KINDS[k].needsValue;
    input.style.display = needs ? "" : "none";
    if (needs) input.value = suggestedExpected(el, k);
    note.textContent = sensitive
      ? "This is a password or secret field: its value is never copied into a test."
      : k === "contains" ? "Tip: keep only the part that must not change (drop order numbers and dates)."
      : "";
    note.style.display = note.textContent ? "" : "none";
  };
  select.addEventListener("change", sync);
  sync();

  const row = document.createElement("div");
  setInlineStyle(row, "display:flex;gap:8px;justify-content:flex-end;");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  setInlineStyle(cancel, BTN + "background:#1E1E26;color:#EAECF3;");
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = "Add check";
  setInlineStyle(add, BTN + "background:#34D399;color:#0B0B10;");
  row.appendChild(cancel);
  row.appendChild(add);
  panel.appendChild(row);

  const submit = () => {
    const k = select.value as CheckKind;
    if (CHECK_KINDS[k].needsValue && !input.value.trim()) { input.focus(); return; }
    const value = CHECK_KINDS[k].needsValue ? input.value : "";
    let ok = false;
    if (_picked && _sink) {
      const data = buildCheckEvent(describeCheckTarget(_picked), k, value, sensitive);
      ok = !!data && _sink(data);
    } else if (_picked) {
      ok = addCheckForElement(_picked, k, CHECK_KINDS[k].needsValue ? value : undefined);
    }
    deactivateCheckPicker(ok);
  };
  add.addEventListener("click", submit);
  cancel.addEventListener("click", () => closePanel());
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });

  _layer.appendChild(panel);
  _panel = panel;
  (CHECK_KINDS[select.value as CheckKind].needsValue ? input : add).focus();
}
