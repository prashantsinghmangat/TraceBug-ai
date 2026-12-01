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

/** Two clicks: the first arms the button, the second runs `act`. */
export function twoClick(btn: HTMLButtonElement, armedLabel: string, act: () => Promise<void> | void): void {
  const label = btn.textContent || "";
  let timer = 0;
  btn.addEventListener("click", async () => {
    if (btn.dataset.armed !== "true") {
      btn.dataset.armed = "true";
      btn.textContent = armedLabel;
      timer = window.setTimeout(() => { btn.dataset.armed = ""; btn.textContent = label; }, 4000);
      return;
    }
    clearTimeout(timer);
    btn.dataset.armed = "";
    btn.textContent = label;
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
