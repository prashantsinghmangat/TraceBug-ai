// ── Home: Site Audits, Connections, Usage, Account (ADR 011, Phase 5) ──────
// Mostly reuse: the audit allowance comes from the worker's TB_AUDIT_PERMIT,
// sign-in stays on signin.html, trackers are the popup's integrations hub
// (integrations-hub.js), agent setup is MCP_SETUP. Nothing here is gated and
// nothing is sent anywhere.

import { MCP_SETUP } from "../exporters/agent-setup";
import { formatWhen, formatSize } from "./model";
import {
  allowanceText, auditPlace, categoryScores, findingsText, scanLabel, band, roomForTickets, roomText, storageText,
  usedPercent, type AuditLogEntry, type Permit, type UsageInput,
} from "./sections-model";
import { send, ask, h, announce, section, sectionHead, twoClick, copyRow } from "./dom";
import {
  SHARE_CHANNELS, SHARE_TEXT, shareLink, shareUrl, checklistSteps, showChecklist, type ChecklistFlags,
} from "./share";
import { copyText } from "../agent-handoff";

declare const chrome: {
  storage: { local: {
    get(keys: string[]): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  } };
};

interface HubApi {
  mount(el: HTMLElement, host: { mode: "popup"; handoff(kind: string, tracker: string): void; onSummary?(s: unknown): void }): { reload(): void };
}

const GATE_KEY = "tb_audit_gate_v1";

async function permit(): Promise<Permit | null> {
  const p = await ask<Permit>({ type: "TB_AUDIT_PERMIT" });
  return p && typeof p.allowed === "boolean" ? p : null;
}

async function signedInEmail(): Promise<string> {
  try {
    const g = (await chrome.storage.local.get([GATE_KEY]))[GATE_KEY] as { account?: { email?: unknown } } | undefined;
    return g && g.account && typeof g.account.email === "string" ? g.account.email : "";
  } catch { return ""; }
}

function signInLink(signedIn: boolean): HTMLElement {
  return h("a", {
    class: signedIn ? "btn secondary" : "btn", href: "signin.html", target: "_blank", rel: "noopener",
    "data-home": signedIn ? "manage-account" : "sign-in", text: signedIn ? "Manage" : "Sign in",
  });
}

function loading(content: HTMLElement, head: HTMLElement): void {
  content.textContent = "";
  content.appendChild(head);
  content.appendChild(h("p", { class: "muted", text: "Loading…" }));
}

// ── Site Audits ─────────────────────────────────────────────────────────────
export async function renderAudits(content: HTMLElement, isCurrent: () => boolean): Promise<void> {
  const head = sectionHead("Site Audits", "Audits run in this browser. Home keeps a summary of each; the full results stay on the page and in the report you export.");
  loading(content, head);
  const [log, p] = await Promise.all([send<{ audits: AuditLogEntry[] }>("tb:audits:list"), permit()]);
  if (!isCurrent()) return;
  content.textContent = "";
  content.appendChild(head);

  content.appendChild(h("div", { class: "card allowance", "data-home": "allowance" },
    h("p", { text: allowanceText(p) }),
    p && !p.signedIn ? signInLink(false) : null));

  if (!log.ok) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "audits-error" },
      h("h2", { text: "Couldn't load your audits" }), h("p", { text: log.error || "Reload the page to try again." })));
    return;
  }
  const audits = Array.isArray(log.audits) ? log.audits : [];
  if (!audits.length) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "audits-empty" },
      h("h2", { text: "No audits yet" }),
      h("p", { text: "Open any site and choose Site Audit in the TraceBug toolbar. Its score shows up here." })));
    return;
  }

  const ul = h("ul", { class: "audit-list", "data-home": "audit-list" });
  for (const a of audits) ul.appendChild(auditCard(a, () => { void renderAudits(content, isCurrent); }));
  content.appendChild(ul);
}

function auditCard(a: AuditLogEntry, onDeleted: () => void): HTMLElement {
  const place = auditPlace(a);
  const score = typeof a.overall === "number"
    ? h("span", { class: `score s-${band(a.overall)}`, title: "Overall score", text: String(a.overall) })
    : h("span", { class: "score s-none", title: "No scored checks ran", text: "–" });
  const chips = h("div", { class: "chips" });
  for (const c of categoryScores(a)) chips.appendChild(h("span", { class: `chip s-${c.band}`, text: `${c.name} ${c.score}` }));
  const open = place.link
    ? h("a", { class: "btn secondary small-btn", href: place.link, target: "_blank", rel: "noopener noreferrer", "data-action": "open-audit-page", text: "Open page" })
    : null;
  const del = h("button", { type: "button", class: "secondary small", "data-action": "delete-audit", text: "Delete" });
  twoClick(del, "Click again to delete", async () => {
    const res = await send("tb:audits:delete", { id: a.id });
    announce(res.ok ? "Audit removed" : "Couldn't remove it");
    if (res.ok) onDeleted();
  });
  return h("li", { class: "card audit", "data-id": a.id },
    score,
    h("div", { class: "audit-body" },
      h("div", { class: "audit-place" }, h("strong", { text: place.host }), place.path === "/" ? null : h("span", { class: "muted", text: ` ${place.path}` })),
      h("div", { class: "capture-meta", text: `${scanLabel(a.scan)} · ${formatWhen(a.scannedAt, Date.now())} · ${findingsText(a.counts, a.truncated)}` }),
      chips.childElementCount ? chips : null),
    h("div", { class: "audit-actions" }, open, del));
}

// ── Connections ─────────────────────────────────────────────────────────────
export function renderConnections(content: HTMLElement): void {
  content.textContent = "";
  content.appendChild(sectionHead("Connections", "Where your bug reports go: issue trackers, and the coding agents that read them."));

  const mountEl = h("div", { class: "hub-mount", "data-home": "hub" });
  content.appendChild(h("section", { class: "card detail-sec" }, h("h2", { text: "Issue trackers" }), mountEl));
  const Hub = (window as unknown as { TraceBugIntegrationsHub?: HubApi; TraceBugTrackerConnect?: unknown }).TraceBugIntegrationsHub;
  const hasConnect = !!(window as unknown as { TraceBugTrackerConnect?: unknown }).TraceBugTrackerConnect;
  if (Hub && hasConnect) {
    // Signing in and pasting tokens run in Settings, at the same dialog the
    // popup hands off to; Settings moves into Home in Phase 6.
    Hub.mount(mountEl, {
      mode: "popup",
      handoff(kind, tracker) {
        const hash = "#integrations:" + (kind === "signin" ? "connect" : "token") + "=" + encodeURIComponent(tracker);
        window.open("options.html" + hash, "_blank", "noopener");
      },
    });
  } else {
    mountEl.appendChild(h("p", {}, "Manage GitHub, Linear and Slack in ", h("a", { href: "options.html#integrations", text: "Settings" }), "."));
  }

  const agents = h("div", { class: "agents", "data-home": "agents" });
  for (const [id, s] of Object.entries(MCP_SETUP)) {
    agents.appendChild(h("div", { class: "agent", "data-agent": id },
      h("h3", { text: s.label }),
      copyRow(`${s.label} setup`, s.cmd, `copy-mcp-${id}`, () => { void setChecklistFlag("agentCopied"); }),
      h("p", { class: "muted", text: s.where })));
  }
  content.appendChild(section("AI coding agents",
    h("p", { class: "muted", text: "TraceBug's MCP server runs on your computer and reads the reports you export, so TraceBug can't see whether an agent is set up. To check, ask your agent to run list_bug_reports." }),
    agents));
}

// ── Usage ───────────────────────────────────────────────────────────────────
async function estimate(): Promise<UsageInput["estimate"]> {
  try {
    const nav = navigator as Navigator & { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } };
    return nav.storage && nav.storage.estimate ? await nav.storage.estimate() : null;
  } catch { return null; }
}

export async function renderUsage(content: HTMLElement, isCurrent: () => boolean): Promise<void> {
  const head = sectionHead("Usage", "What TraceBug keeps in this browser. Nothing counts against an account; there isn't one unless you sign in.");
  loading(content, head);
  const [u, log, est, p] = await Promise.all([
    send<{ count: number; bytes: number }>("tb:tickets:usage"),
    send<{ audits: AuditLogEntry[] }>("tb:audits:list"),
    estimate(),
    permit(),
  ]);
  if (!isCurrent()) return;
  content.textContent = "";
  content.appendChild(head);

  const input: UsageInput = {
    tickets: u.ok ? u.count : 0,
    ticketBytes: u.ok ? u.bytes : 0,
    audits: log.ok && Array.isArray(log.audits) ? log.audits.length : 0,
    estimate: est,
  };
  const pct = usedPercent(input);
  content.appendChild(section("Storage",
    pct === null ? null : h("div", {
      class: "meter", role: "meter", "aria-label": "Storage used", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct),
    }, h("span", { class: "meter-fill", style: `width:${Math.max(pct, 1)}%` })),
    h("p", { "data-home": "storage-text", text: storageText(input) }),
    h("p", { class: "muted", "data-home": "room-text", text: roomText(roomForTickets(input)) })));

  const dl = h("dl", { class: "env", "data-home": "counts" });
  const rows: [string, string][] = [
    ["Saved tickets", u.ok ? `${input.tickets}${input.ticketBytes ? ` · ${formatSize(input.ticketBytes)}` : ""}` : "Couldn't read"],
    ["Site Audits kept", String(input.audits)],
    ["Site Audit allowance", allowanceText(p)],
  ];
  for (const [k, v] of rows) { dl.appendChild(h("dt", { text: k })); dl.appendChild(h("dd", { text: v })); }
  content.appendChild(section("Counts", dl,
    h("p", { class: "muted", text: "Screen recordings aren't saved with tickets. Export a ticket from the page while it's open to keep its video." })));
}

// ── Account ─────────────────────────────────────────────────────────────────
export async function renderAccount(content: HTMLElement, isCurrent: () => boolean): Promise<void> {
  const head = sectionHead("Account", "Optional. It only lifts the Site Audit limit. Capture, tickets, export and MCP never need it.");
  loading(content, head);
  const [email, p] = await Promise.all([signedInEmail(), permit()]);
  if (!isCurrent()) return;
  content.textContent = "";
  content.appendChild(head);
  const signedIn = !!email;
  content.appendChild(h("section", { class: "card detail-sec", "data-home": "account" },
    h("h2", { text: signedIn ? "Signed in" : "Not signed in" }),
    h("p", { "data-home": "account-text", text: signedIn ? `Signed in as ${email}. Site Audits are unlimited.` : allowanceText(p) }),
    h("p", { class: "muted", text: signedIn
      ? "Sign out or delete your account from the account page."
      : "Sign in with your email and a one-time code. No password, and TraceBug doesn't upload your captures." }),
    h("div", { class: "actions" }, signInLink(signedIn))));
}

// ── Share TraceBug (Phase 6) ────────────────────────────────────────────────
const CHECKLIST_KEY = "tb_home_checklist_v1";

async function checklistFlags(): Promise<ChecklistFlags> {
  try {
    const v = (await chrome.storage.local.get([CHECKLIST_KEY]))[CHECKLIST_KEY];
    return v && typeof v === "object" ? (v as ChecklistFlags) : {};
  } catch { return {}; }
}

/** Local only; never sent anywhere. */
export async function setChecklistFlag(flag: keyof ChecklistFlags): Promise<void> {
  try {
    const cur = await checklistFlags();
    if (cur[flag]) return;
    await chrome.storage.local.set({ [CHECKLIST_KEY]: { ...cur, [flag]: true } });
    void renderChecklist(lastDemoUrl, lastTickets);
  } catch { /* storage blocked */ }
}

export function renderShare(content: HTMLElement): void {
  content.textContent = "";
  content.appendChild(sectionHead("Share TraceBug", "Know someone who files bug reports? Send them TraceBug. Your reports aren't shared, only a link to the website."));
  const buttons = h("div", { class: "share-buttons", "data-home": "share-buttons" });
  for (const c of SHARE_CHANNELS) {
    const a = h("a", {
      class: "btn secondary", href: shareUrl(c.id), target: "_blank", rel: "noopener noreferrer", "data-share": c.id, text: c.label,
    });
    a.addEventListener("click", () => { void setChecklistFlag("shared"); });
    buttons.appendChild(a);
  }
  const copy = h("button", { type: "button", "data-share": "copy", text: "Copy link" });
  copy.addEventListener("click", async () => {
    const ok = await copyText(shareLink("copy"));
    announce(ok ? "Link copied" : "Your browser blocked the copy.");
    if (ok) void setChecklistFlag("shared");
  });
  buttons.appendChild(copy);
  content.appendChild(section("Share",
    h("p", { class: "muted", "data-home": "share-text", text: SHARE_TEXT }),
    buttons));
}

// ── Getting-started checklist (sidebar) ─────────────────────────────────────
let lastDemoUrl = "";
let lastTickets = 0;

export async function renderChecklist(demoUrl: string, tickets: number): Promise<void> {
  lastDemoUrl = demoUrl;
  lastTickets = tickets;
  const slot = document.getElementById("checklist");
  if (!slot) return;
  const [flags, p, status] = await Promise.all([
    checklistFlags(),
    permit(),
    ask<{ summary?: { connections?: { id: string; state: string }[] } }>({ type: "tb:tracker:status" }),
  ]);
  const auditsRun = !!p && (p.signedIn || (typeof p.remaining === "number" && p.remaining < (p.free || 3)));
  const githubConnected = !!status?.summary?.connections?.some((c) => c.id === "github" && c.state === "connected");
  const steps = checklistSteps({ tickets, auditsRun, githubConnected, flags }, demoUrl);
  slot.textContent = "";
  if (!showChecklist(steps, flags)) { slot.hidden = true; return; }
  slot.hidden = false;
  const done = steps.filter((s) => s.done).length;
  const list = h("ol", { class: "check-list" });
  for (const s of steps) {
    const label = s.done || !s.href
      ? h("span", { text: s.label })
      : h("a", s.href.startsWith("http")
        ? { href: s.href, target: "_blank", rel: "noopener", text: s.label }
        : { href: s.href, text: s.label });
    list.appendChild(h("li", { class: s.done ? "done" : "", "data-step": s.id },
      h("span", { class: "tick", "aria-hidden": "true", text: s.done ? "✓" : "" }),
      label,
      h("span", { class: "sr-only", text: s.done ? " (done)" : " (to do)" })));
  }
  const hide = h("button", { type: "button", class: "link-btn", "data-action": "dismiss-checklist", "aria-label": "Hide the getting-started list", text: "Hide" });
  hide.addEventListener("click", async () => {
    await setChecklistFlag("dismissed");
    slot.hidden = true;
    announce("Getting started list hidden");
  });
  slot.appendChild(h("div", { class: "check-head" },
    h("h2", { id: "checklistTitle", text: "Getting started" }),
    hide));
  slot.appendChild(h("p", { class: "check-progress", text: `${done} of ${steps.length} done` }));
  slot.appendChild(list);
}
