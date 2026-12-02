// ── Home: the Create panel on the page (owner, 2026-12-01) ──────────────────
// "Create GitHub issue" opens TraceBug's Create panel (create-issue.html, the
// same page the ticket docks) in a side panel on Home, instead of a separate
// window. The protocol is the ticket's (content-script.js mountCreatePanel):
// the worker queued the request in panel mode and handed Home a one-time
// nonce; Home frames the panel and posts it {id, nonce, theme, focus}; the
// panel says hello to the worker, which binds it to this frame and checks its
// parent is Home. Builds without the panel (Firefox) keep the window.

declare const chrome: {
  runtime: {
    getURL(path: string): string;
    getManifest(): { web_accessible_resources?: Array<{ resources?: string[] }> };
    id: string;
    sendMessage(msg: unknown): Promise<unknown>;
    onMessage: { addListener(cb: (msg: unknown, sender: unknown, reply: (r: unknown) => void) => boolean | void): void };
  };
};

const PANEL_PAGE = "create-issue.html";
const READY_MS = 3500;

/** Only builds that ship the panel (Chrome) frame it. */
export function panelCapable(): boolean {
  try {
    const war = chrome.runtime.getManifest().web_accessible_resources || [];
    return war.some((e) => !!e && Array.isArray(e.resources) && e.resources.includes(PANEL_PAGE));
  } catch { return false; }
}

interface Open { id: string; wrap: HTMLElement; frame: HTMLIFrameElement; opener: HTMLElement | null; onMessage: (e: MessageEvent) => void; onKey: (e: KeyboardEvent) => void; timer: number; ready: boolean }
let open: Open | null = null;
let probeWired = false;

function theme(): "auto" | "light" | "dark" {
  const t = document.documentElement.getAttribute("data-theme");
  return t === "light" || t === "dark" ? t : "auto";
}

export function closeIssuePanel(): void {
  const p = open;
  if (!p) return;
  open = null;
  window.removeEventListener("message", p.onMessage);
  document.removeEventListener("keydown", p.onKey, true);
  clearTimeout(p.timer);
  // Removing the frame closes its port; the worker cancels unless a create runs.
  p.wrap.remove();
  try { p.opener?.focus(); } catch { /* gone */ }
  onClosed?.();
}

let onClosed: (() => void) | null = null;

/**
 * Mount the panel for a queued request. `fallback` runs when the frame never
 * comes up (the worker then opens its window instead).
 */
export function openIssuePanel(id: string, nonce: string, opts: { opener: HTMLElement | null; onClose: () => void; onFallback: () => void }): void {
  closeIssuePanel();
  onClosed = opts.onClose;
  const src = chrome.runtime.getURL(PANEL_PAGE);
  let extOrigins: string[];
  try { extOrigins = [new URL(src).origin, "chrome-extension://" + chrome.runtime.id]; } catch { opts.onFallback(); return; }

  const frame = document.createElement("iframe");
  frame.src = src;
  frame.title = "Create a GitHub issue";
  frame.className = "issue-frame";
  frame.setAttribute("allow", "clipboard-write *");
  const wrap = document.createElement("div");
  wrap.className = "issue-panel";
  wrap.setAttribute("role", "dialog");
  wrap.setAttribute("aria-label", "Create a GitHub issue");
  wrap.dataset.home = "issue-panel";
  wrap.appendChild(frame);
  document.body.appendChild(wrap);

  const p: Open = {
    id, wrap, frame, opener: opts.opener, timer: 0, ready: false,
    onMessage: (e: MessageEvent) => {
      // Only our frame, from the extension's origin, in an exact shape.
      if (open !== p || e.source !== frame.contentWindow || !extOrigins.includes(e.origin)) return;
      const d = e.data as Record<string, unknown> | null;
      if (!d || typeof d !== "object" || Array.isArray(d) || typeof d.type !== "string") return;
      if (d.type === "tb-panel-ready" && Object.keys(d).length === 1) {
        p.ready = true;
        clearTimeout(p.timer);
        try { frame.focus(); } catch { /* fine */ }
      } else if (d.type === "tb-panel-close" && Object.keys(d).length === 1) {
        closeIssuePanel();
      }
    },
    onKey: (e: KeyboardEvent) => {
      // Escape on Home itself (focus outside the frame) closes it, like Cancel.
      if (e.key === "Escape" && open === p && document.activeElement !== frame) { e.preventDefault(); closeIssuePanel(); }
    },
  };
  window.addEventListener("message", p.onMessage);
  document.addEventListener("keydown", p.onKey, true);
  frame.addEventListener("load", () => {
    if (open !== p) return;
    const win = frame.contentWindow;
    if (!win) return;
    for (const o of extOrigins) {
      try { win.postMessage({ type: "tb-panel-init", id, nonce, theme: theme(), focus: "create" }, o); } catch { /* the timer falls back */ }
    }
  });
  p.timer = window.setTimeout(() => {
    if (open !== p || p.ready) return;
    closeIssuePanel();
    opts.onFallback();
  }, READY_MS);
  open = p;
  wireProbe();
}

/**
 * The panel asks (through the worker) for a second opinion when the browser's
 * visibility check says it's hidden. On Home the answer is simply whether our
 * frame is what's drawn at that point: Home has no page script to cover it.
 */
function wireProbe(): void {
  if (probeWired) return;
  probeWired = true;
  try {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      const m = msg as { type?: string; id?: string; rect?: { left: number; top: number; width: number; height: number } } | null;
      if (!m || m.type !== "tb:panel:probe") return;
      const p = open;
      if (!p || m.id !== p.id || !m.rect) { reply({ ok: false, reason: "gone" }); return; }
      const fr = p.frame.getBoundingClientRect();
      const x = fr.left + m.rect.left + m.rect.width / 2;
      const y = fr.top + m.rect.top + m.rect.height / 2;
      reply(document.elementFromPoint(x, y) === p.frame ? { ok: true } : { ok: false, reason: "covered" });
    });
  } catch { /* no runtime messaging */ }
}
