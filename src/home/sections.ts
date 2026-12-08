// ── Home: Site Audits, Connections, Usage, Account (ADR 011, Phase 5) ──────
// Mostly reuse: the audit allowance comes from the worker's TB_AUDIT_PERMIT,
// sign-in stays on signin.html, trackers are the popup's integrations hub
// (integrations-hub.js), agent setup is MCP_SETUP. Nothing here is gated and
// nothing is sent anywhere.

import { MCP_SETUP } from "../exporters/agent-setup";
import { icon, mark } from "./icons";
import { BACKUP_FORMAT, BACKUP_VERSION, backupFilename, readBackup, base64Pieces, restoreSummary, type RestoreCounts } from "./backup";
import type { TicketMeta } from "../ticket-store-client";
import { formatWhen, formatSize, staleClosed } from "./model";
import {
  allowanceText, auditPlace, categoryScores, findingsText, scanLabel, band, roomForTickets, roomText, storageText,
  usedPercent, type AuditLogEntry, type Permit, type UsageInput,
} from "./sections-model";
import { send, ask, h, announce, section, sectionHead, twoClick, copyRow } from "./dom";
import {
  SHARE_CHANNELS, SHARE_TEXT, shareLink, shareUrl, checklistSteps, showChecklist, type ChecklistFlags,
} from "./share";
import { copyText } from "../agent-handoff";
import { problemIssueUrl, problemMailto, SUPPORT_EMAIL } from "./report-problem";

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
    mountEl.appendChild(h("p", {}, "Manage GitHub, Linear, Jira and Slack in ", h("a", { href: "options.html#integrations", text: "Settings" }), "."));
  }

  const agents = h("div", { class: "agents", "data-home": "agents" });
  for (const [id, s] of Object.entries(MCP_SETUP)) {
    agents.appendChild(h("div", { class: "agent", "data-agent": id },
      h("h3", {}, mark(id, 16), s.label),
      copyRow(`${s.label} setup`, s.cmd, `copy-mcp-${id}`, () => { void setChecklistFlag("agentCopied"); }),
      h("p", { class: "muted", text: s.where })));
  }
  content.appendChild(section("AI coding agents",
    h("p", { class: "muted", text: "TraceBug's MCP server runs on your computer and reads the reports you export, so TraceBug can't see whether an agent is set up. Check it from a terminal: it lists the agents that have it and the reports it can see." }),
    copyRow("Check the connection", "npx -y tracebug check", "copy-mcp-check"),
    agents));
}

// ── Usage ───────────────────────────────────────────────────────────────────
async function estimate(): Promise<UsageInput["estimate"]> {
  try {
    const nav = navigator as Navigator & { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } };
    return nav.storage && nav.storage.estimate ? await nav.storage.estimate() : null;
  } catch { return null; }
}

export async function renderUsage(content: HTMLElement, isCurrent: () => boolean, onRestored?: () => void): Promise<void> {
  const head = sectionHead("Usage", "What TraceBug keeps in this browser. Nothing counts against an account; there isn't one unless you sign in.");
  loading(content, head);
  const [u, log, est, p] = await Promise.all([
    send<{ count: number; bytes: number; videos?: number; videoBytes?: number }>("tb:tickets:usage"),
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
    ["Videos saved with tickets", u.ok ? `${u.videos || 0}${u.videoBytes ? ` · ${formatSize(u.videoBytes)}` : ""}` : "Couldn't read"],
    ["Site Audits kept", String(input.audits)],
    ["Site Audit allowance", allowanceText(p)],
  ];
  for (const [k, v] of rows) { dl.appendChild(h("dt", { text: k })); dl.appendChild(h("dd", { text: v })); }
  content.appendChild(section("Counts", dl,
    h("p", { class: "muted", text: "A ticket's screen recording is saved with it. Over 50 MB, Save offers to trim it first." })));
  content.appendChild(backupSection(u.ok ? (u.videoBytes || 0) : 0, onRestored));
  const list = await send<{ tickets: TicketMeta[] }>("tb:tickets:list");
  if (list.ok && isCurrent()) content.appendChild(cleanupSection(list.tickets || [], () => { void renderUsage(content, isCurrent, onRestored); onRestored?.(); }));
}

// ── Clean up (owner, 2026-12-01): closed tickets nobody touched in 30 days ──
const CLEANUP_DAYS = 30;
function cleanupSection(tickets: TicketMeta[], onDone: () => void): HTMLElement {
  const stale = staleClosed(tickets, CLEANUP_DAYS, Date.now());
  const bytes = stale.reduce((n, m) => n + (m.size || 0) + (m.video?.sizeBytes || 0), 0);
  const sec = h("section", { class: "card detail-sec", "data-home": "cleanup" }, h("h2", { text: "Clean up" }));
  if (!stale.length) {
    sec.appendChild(h("p", { class: "muted", "data-home": "cleanup-text", text: `No closed tickets older than ${CLEANUP_DAYS} days.` }));
    return sec;
  }
  sec.appendChild(h("p", { "data-home": "cleanup-text", text: `${stale.length} closed ticket${stale.length === 1 ? " hasn't" : "s haven't"} changed in ${CLEANUP_DAYS} days (${formatSize(bytes) || "0 KB"}). Back up first if you might want them again.` }));
  const btn = h("button", { type: "button", class: "secondary", "data-action": "cleanup" }, icon("trash"), h("span", { text: `Delete ${stale.length} closed ticket${stale.length === 1 ? "" : "s"}` }));
  twoClick(btn, `Click again to delete ${stale.length}`, async () => {
    btn.disabled = true;
    let gone = 0;
    for (const m of stale) {
      const res = await send<object>("tb:tickets:delete", { id: m.id });
      if (res.ok || res.code === "not_found") gone++;
    }
    announce(`Deleted ${gone} closed ticket${gone === 1 ? "" : "s"}`);
    onDone();
  });
  sec.appendChild(h("div", { class: "actions" }, btn));
  return sec;
}

// ── Back up and restore (owner, 2026-12-01) ─────────────────────────────────
function backupSection(videoBytes: number, onRestored?: () => void): HTMLElement {
  const status = h("p", { class: "muted", "data-home": "backup-status", role: "status" });
  const withVideo = h("input", { type: "checkbox", id: "backupVideo", checked: true, "data-home": "backup-video" });
  const backupBtn = h("button", { type: "button", "data-action": "backup" }, icon("download"), h("span", { text: "Back up tickets and tests" }));
  const restoreBtn = h("button", { type: "button", class: "secondary", "data-action": "restore" }, icon("upload"), h("span", { text: "Restore from a backup…" }));
  const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, "data-home": "restore-file", "aria-label": "Backup file to restore" });
  backupBtn.addEventListener("click", () => { void runBackup(backupBtn, status, withVideo.checked); });
  restoreBtn.addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    const f = file.files && file.files[0];
    file.value = "";
    if (f) void runRestore(f, restoreBtn, status, onRestored);
  });
  return h("section", { class: "card detail-sec", id: "backup", "data-home": "backup" },
    h("h2", { text: "Backup" }),
    h("p", { text: "Your tickets and saved tests live only in this browser: removing TraceBug removes them. Keep a backup file somewhere safe, and restore it here (or in another browser) any time. Past test runs aren't included." }),
    h("label", { class: "check-row", for: "backupVideo" }, withVideo,
      h("span", { text: `Include videos${videoBytes ? ` (${formatSize(videoBytes)})` : ""}` })),
    h("div", { class: "actions" }, backupBtn, restoreBtn),
    file, status);
}

async function runBackup(btn: HTMLButtonElement, status: HTMLElement, includeVideo: boolean): Promise<void> {
  btn.disabled = true;
  try {
    const list = await send<{ tickets: TicketMeta[] }>("tb:tickets:list");
    if (!list.ok) throw new Error(list.error || "Couldn't read your tickets.");
    const metas = list.tickets || [];
    const testList = await send<{ tests: Record<string, unknown>[] }>("tb:tests:list", {});
    if (!testList.ok) throw new Error(testList.error || "Couldn't read your saved tests.");
    const tests = testList.tests || [];
    if (!metas.length && !tests.length) { status.textContent = "There are no tickets or tests to back up yet."; return; }
    // Built as Blob parts so a backup with videos never becomes one giant string.
    const parts: BlobPart[] = [`{"format":"${BACKUP_FORMAT}","version":${BACKUP_VERSION},"exportedAt":${Date.now()},"tickets":[`];
    let n = 0, videos = 0;
    for (const m of metas) {
      status.textContent = `Backing up ${n + 1} of ${metas.length}…`;
      const got = await send<{ meta: TicketMeta; ticket: Record<string, unknown> }>("tb:tickets:get", { id: m.id });
      if (!got.ok) continue;
      const item: Record<string, unknown> = { origin: got.meta.origin, ticket: got.ticket };
      if (got.meta.status) item.status = got.meta.status;
      if (got.meta.issue) item.issue = { url: got.meta.issue.url, ref: got.meta.issue.ref };
      const v = got.meta.video;
      if (includeVideo && v) {
        let data = "";
        for (let i = 0; i < v.pieces; i++) {
          const piece = await send<{ data: string }>("tb:tickets:video-get", { id: m.id, i });
          if (!piece.ok) { data = ""; break; }
          data += piece.data;
        }
        if (data) { item.video = { mimeType: v.mimeType, sizeBytes: v.sizeBytes, durationMs: v.durationMs, data }; videos++; }
      }
      parts.push((n ? "," : "") + JSON.stringify(item));
      n++;
    }
    parts.push(`],"tests":${JSON.stringify(tests)}}`);
    const blob = new Blob(parts, { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: backupFilename(new Date()) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    const tn = tests.length;
    status.textContent = `Backed up ${n} ticket${n === 1 ? "" : "s"}${videos ? ` and ${videos} video${videos === 1 ? "" : "s"}` : ""}${tn ? `, ${tn} test${tn === 1 ? "" : "s"}` : ""} (${formatSize(blob.size)}). Keep the file somewhere safe.`;
    announce("Backup downloaded");
  } catch (err) {
    status.textContent = (err as Error).message || "The backup failed.";
    announce("The backup failed");
  } finally {
    btn.disabled = false;
  }
}

// STO-2: a backup is read whole into one string; past this size the browser
// can't hold it anyway, so refuse it up front with a clear message.
export const MAX_RESTORE_BYTES = 500 * 1024 * 1024;

async function runRestore(f: File, btn: HTMLButtonElement, status: HTMLElement, onRestored?: () => void): Promise<void> {
  btn.disabled = true;
  try {
    if (f.size > MAX_RESTORE_BYTES) throw new Error("This backup is larger than 500 MB, too large to restore in one go.");
    status.textContent = "Reading the backup…";
    let parsed: unknown;
    try { parsed = JSON.parse(await f.text()); } catch { throw new Error("This file isn't a TraceBug backup (it isn't valid JSON)."); }
    const r = readBackup(parsed);
    if (!r.ok) throw new Error(r.error);
    const c: RestoreCounts = { restored: 0, withVideo: 0, kept: 0, failed: 0, skipped: r.skipped };
    let i = 0;
    for (const t of r.tickets) {
      status.textContent = `Restoring ${++i} of ${r.tickets.length}…`;
      const res = await send<{ kept?: boolean; imported?: boolean }>("tb:tickets:import", {
        origin: t.origin, ticket: t.ticket, extras: { status: t.status, issue: t.issue },
      });
      if (!res.ok) { c.failed++; continue; }
      if (res.kept) { c.kept++; continue; }
      c.restored++;
      if (t.video) {
        const pieces = base64Pieces(t.video.data);
        let ok = true;
        for (let p = 0; p < pieces.length && ok; p++) {
          const vr = await send("tb:tickets:video-import", {
            id: t.ticket.sessionId, i: p, total: pieces.length, data: pieces[p],
            mimeType: t.video.mimeType, sizeBytes: t.video.sizeBytes, durationMs: t.video.durationMs,
          });
          ok = vr.ok;
        }
        if (ok) c.withVideo++;
      }
    }
    // Saved tests: a new test only; one already here (same id) is kept as it is.
    c.tests = { restored: 0, kept: 0, failed: 0 };
    let k = 0;
    for (const t of r.tests) {
      status.textContent = `Restoring test ${++k} of ${r.tests.length}…`;
      const res = await send("tb:tests:save", { create: true, test: t });
      if (res.ok) c.tests.restored++;
      else if (res.code === "conflict") c.tests.kept++;
      else c.tests.failed++;
    }
    status.textContent = restoreSummary(c);
    announce(restoreSummary(c));
    onRestored?.();
  } catch (err) {
    status.textContent = (err as Error).message || "The restore failed.";
    announce("The restore failed");
  } finally {
    btn.disabled = false;
  }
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
  // Just signed in (signin.html sends people here): say so once, then drop the flag.
  if (signedIn && /[?&]signedin=1\b/.test(location.search)) {
    content.appendChild(h("div", { class: "note ok-note", "data-home": "signed-in-note", role: "status" },
      h("strong", { text: "You're signed in. " }), "Site Audit is unlocked: go back to your tab and press Re-scan."));
    try { history.replaceState(null, "", location.pathname + location.hash); } catch { /* fine */ }
  }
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

// ── Help → Report a problem (PLAN-qa-workflow P0) ───────────────────────────
// A short form plus the scrubbed diagnostics (diagnostics.js, shown before
// anything opens). The user picks GitHub or email and sends it themselves:
// TraceBug sends nothing.

declare const TraceBugDiagnostics: { build(opts: { pageState: string }): Promise<string> } | undefined;

export function renderHelp(content: HTMLElement): void {
  content.textContent = "";
  content.appendChild(sectionHead("Report a problem", "Something in TraceBug didn't work? Tell us here. Nothing is sent until you send it yourself."));
  const what = h("textarea", { id: "probWhat", rows: "4", "data-home": "problem-what", placeholder: "Save Ticket said Saved, but the ticket isn't in Home." }) as HTMLTextAreaElement;
  const expected = h("textarea", { id: "probExpected", rows: "2", "data-home": "problem-expected", placeholder: "The ticket listed under Captures." }) as HTMLTextAreaElement;
  const withDiag = h("input", { type: "checkbox", id: "probDiag", checked: true, "data-home": "problem-diag" }) as HTMLInputElement;
  const diagText = h("pre", { class: "diag-text", "data-home": "problem-diag-text", text: "Reading diagnostics…" });
  const status = h("p", { class: "muted", role: "status", "data-home": "problem-status" });
  let diagnostics = "";
  const ready = (async () => {
    try {
      diagnostics = typeof TraceBugDiagnostics !== "undefined" ? await TraceBugDiagnostics.build({ pageState: "opened from TraceBug Home" }) : "";
    } catch { diagnostics = ""; }
    diagText.textContent = diagnostics || "Diagnostics aren't available in this build.";
  })();
  const problem = async () => {
    await ready;
    return { what: what.value, expected: expected.value, diagnostics: withDiag.checked ? diagnostics : "" };
  };
  const needsWhat = () => {
    if (what.value.trim()) return false;
    status.textContent = "Say what happened first.";
    what.focus();
    return true;
  };
  const gh = h("button", { type: "button", "data-action": "problem-github" }, mark("github", 16), h("span", { text: "Open as a GitHub issue" }));
  const mail = h("button", { type: "button", class: "secondary", "data-action": "problem-email" }, h("span", { text: "Email it" }));
  gh.addEventListener("click", async () => {
    if (needsWhat()) return;
    window.open(problemIssueUrl(await problem()), "_blank", "noopener");
    status.textContent = "Opened on GitHub, filled in. Check it, then submit it there.";
  });
  mail.addEventListener("click", async () => {
    if (needsWhat()) return;
    window.open(problemMailto(await problem()), "_blank", "noopener");
    status.textContent = `Opened in your mail app, to ${SUPPORT_EMAIL}. Check it, then send it.`;
  });
  content.appendChild(section("Tell us what happened",
    h("label", { class: "field-label", for: "probWhat", text: "What happened?" }), what,
    h("label", { class: "field-label", for: "probExpected", text: "What did you expect?" }), expected,
    h("label", { class: "check-row", for: "probDiag" }, withDiag,
      h("span", { text: "Include diagnostics: TraceBug's version, your browser, its permissions and recent TraceBug errors. No web addresses, page content or saved tickets." })),
    h("details", { class: "diag" }, h("summary", { text: "See the diagnostics" }), diagText),
    h("div", { class: "actions" }, gh, mail),
    status));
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
  const hide = h("button", { type: "button", class: "link-btn", "data-action": "dismiss-checklist", "aria-label": "Hide the getting-started list", text: "Hide checklist" });
  hide.addEventListener("click", async () => {
    await setChecklistFlag("dismissed");
    slot.hidden = true;
    announce("Getting started list hidden");
  });

  // Collapsible like Jam's (owner, 2026-12-02): the header names the next step
  // and the progress, with a ring; the chevron opens and closes the list. Open
  // or closed is this browser's own choice, remembered; open the first time.
  const next = steps.find((s) => !s.done);
  const open = checklistOpen();
  const body = h("div", { class: "check-body", id: "checklistBody", hidden: !open },
    h("div", { class: "check-dismiss" }, hide), list);
  const toggle = h("button", {
    type: "button", class: "check-toggle", "data-action": "toggle-checklist",
    "aria-expanded": String(open), "aria-controls": "checklistBody",
  },
    progressRing(done, steps.length),
    h("span", { class: "check-titles" },
      h("span", { class: "check-next", text: next ? next.label : "All set" }),
      h("span", { class: "check-progress", text: `${done} of ${steps.length} done` })),
    icon("chevron", 16)) as HTMLButtonElement;
  toggle.addEventListener("click", () => {
    const nowOpen = body.hidden;
    body.hidden = !nowOpen;
    toggle.setAttribute("aria-expanded", String(nowOpen));
    setChecklistOpen(nowOpen);
  });
  slot.appendChild(h("h2", { id: "checklistTitle", class: "sr-only", text: "Getting started" }));
  slot.appendChild(toggle);
  slot.appendChild(body);
}

const CHECKLIST_OPEN_KEY = "tb_home_checklist_open";
function checklistOpen(): boolean {
  try { return localStorage.getItem(CHECKLIST_OPEN_KEY) !== "0"; } catch { return true; }
}
function setChecklistOpen(on: boolean): void {
  try { localStorage.setItem(CHECKLIST_OPEN_KEY, on ? "1" : "0"); } catch { /* not remembered: fine */ }
}

/** A small ring filled by the share of steps done. Decorative: the text says it. */
function progressRing(done: number, total: number): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const r = 9;
  const c = 2 * Math.PI * r;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "check-ring");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const circle = (cls: string, dash?: string) => {
    const el = document.createElementNS(NS, "circle");
    el.setAttribute("class", cls);
    el.setAttribute("cx", "12");
    el.setAttribute("cy", "12");
    el.setAttribute("r", String(r));
    el.setAttribute("fill", "none");
    el.setAttribute("stroke-width", "3");
    if (dash) { el.setAttribute("stroke-dasharray", dash); el.setAttribute("stroke-linecap", "round"); el.setAttribute("transform", "rotate(-90 12 12)"); }
    return el;
  };
  const filled = total ? (Math.min(done, total) / total) * c : 0;
  svg.append(circle("ring-track"), circle("ring-fill", `${filled.toFixed(2)} ${c.toFixed(2)}`));
  return svg;
}
