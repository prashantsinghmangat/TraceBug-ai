// ── Home: shared DOM and messaging helpers ──────────────────────────────────
// Everything Home shows came from a web page or the worker, so it is set with
// textContent / attributes only, never parsed as HTML.

import { copyText } from "../agent-handoff";

declare const chrome: {
  runtime: { sendMessage(msg: unknown): Promise<unknown> };
};

export type Res<T> = ({ ok: true } & T) | { ok: false; code?: string; error?: string };

/** A worker request; never throws. */
export async function send<T>(type: string, data?: unknown): Promise<Res<T>> {
  try {
    const res = (await chrome.runtime.sendMessage({ type, data })) as Res<T> | undefined;
    if (res && typeof res === "object" && "ok" in res) return res;
    return { ok: false, code: "transport", error: "No answer from TraceBug." };
  } catch (err) {
    return { ok: false, code: "transport", error: (err as Error)?.message || "No answer from TraceBug." };
  }
}

/** A worker message that answers with a plain object (no `ok`), or null. */
export async function ask<T>(message: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await chrome.runtime.sendMessage(message);
    return res && typeof res === "object" ? (res as T) : null;
  } catch { return null; }
}

export type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Record<string, string | boolean | undefined> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "text") el.textContent = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

/** Only http(s) links leave Home; anything else is shown, not linked. */
export function safeHttpUrl(u: string | undefined): string {
  if (!u) return "";
  try {
    const url = new URL(u);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}

/** Status for screen readers (#status) and the toast. */
export function announce(msg: string): void {
  const statusEl = document.getElementById("status");
  if (statusEl) {
    statusEl.textContent = "";
    // A fresh text node so screen readers re-read the same message twice.
    setTimeout(() => { statusEl.textContent = msg; }, 30);
  }
  const t = document.getElementById("toast") as (HTMLElement & { _tm?: number }) | null;
  if (t) {
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._tm);
    t._tm = window.setTimeout(() => { t.hidden = true; }, 2600);
  }
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h("section", { class: "card detail-sec" }, h("h2", { text: title }), ...children);
}

/** Section page heading; the h1 takes focus on navigation. */
export function sectionHead(title: string, sub: string): HTMLElement {
  return h("header", { class: "sec-head" }, h("h1", { text: title, tabindex: "-1", id: "pageTitle" }), h("p", { text: sub }));
}

/**
 * A button with an icon and a label. `labelVisible: false` keeps the label for
 * screen readers (and the tooltip) only, for icon-only buttons.
 */
export function iconButton(glyph: SVGSVGElement, label: string, attrs: Record<string, string>, labelVisible = true): HTMLButtonElement {
  const b = h("button", { type: "button", title: label, ...attrs });
  b.appendChild(glyph);
  b.appendChild(h("span", { class: labelVisible ? "btn-label" : "sr-only", text: label }));
  if (!labelVisible) b.classList.add("icon-only");
  return b;
}

/** Two clicks: the first arms the button, the second runs `act`. Icons come back with the label. */
export function twoClick(btn: HTMLButtonElement, armedLabel: string, act: () => Promise<void> | void): void {
  let kids: Node[] = [];
  let wasIcon = false;
  let timer = 0;
  const restore = () => { btn.dataset.armed = ""; btn.replaceChildren(...kids); if (wasIcon) btn.classList.add("icon-only"); };
  btn.addEventListener("click", async () => {
    if (btn.dataset.armed !== "true") {
      kids = Array.from(btn.childNodes);
      wasIcon = btn.classList.contains("icon-only");
      btn.classList.remove("icon-only");
      btn.dataset.armed = "true";
      btn.textContent = armedLabel;
      timer = window.setTimeout(restore, 4000);
      return;
    }
    clearTimeout(timer);
    restore();
    await act();
  });
}

/** A read-only text box with a Copy button. */
export function copyRow(label: string, text: string, action: string, onCopied?: () => void): HTMLElement {
  const code = h("pre", { class: "copy-box", "data-home": `${action}-text`, text });
  const btn = h("button", { type: "button", class: "secondary small", "data-action": action, text: "Copy" });
  btn.addEventListener("click", async () => {
    const ok = await copyText(code.textContent || "");
    announce(ok ? `${label} copied` : "Your browser blocked the copy. Select the text and copy it.");
    if (ok && onCopied) onCopied();
  });
  return h("div", { class: "copy-row" }, code, btn);
}

export interface MenuItem { label: string; sub?: string; action: string; run: () => void }

/** A button that opens a small menu (Escape and outside clicks close it). */
export function dropMenu(btn: HTMLButtonElement, items: MenuItem[], hint?: string): HTMLElement {
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  const menu = h("div", { class: "menu", role: "menu", hidden: true });
  for (const it of items) {
    const b = h("button", { type: "button", role: "menuitem", class: "menu-item", "data-action": it.action },
      h("span", { text: it.label }), it.sub ? h("span", { class: "menu-sub", text: it.sub }) : null);
    b.addEventListener("click", () => { close(); it.run(); });
    menu.appendChild(b);
  }
  if (hint) menu.appendChild(h("p", { class: "menu-hint", text: hint }));
  const wrap = h("div", { class: "menu-wrap" }, btn, menu);
  const onDoc = (e: MouseEvent) => { if (!wrap.contains(e.target as Node)) close(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); btn.focus(); } };
  function close() {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", onDoc);
    document.removeEventListener("keydown", onKey);
  }
  btn.addEventListener("click", () => {
    if (!menu.hidden) { close(); return; }
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    (menu.querySelector("button") as HTMLElement | null)?.focus();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
  });
  return wrap;
}
