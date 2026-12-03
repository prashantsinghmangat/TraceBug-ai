// ── Home: the page (ADR 011) ───────────────────────────────────────────────
// home.html is an extension page, so it may list every site's saved tickets
// (the worker allows that only for TICKET_UI_PAGES). It never writes tickets:
// it lists, reads, exports and deletes.
//
// Everything a ticket contains came from a web page, so it is only ever set
// with textContent / attributes, never parsed as HTML.
// ─────────────────────────────────────────────────────────────────────────────

import type { TicketMeta } from "../ticket-store-client";
import type { BugReport, StoredSession } from "../types";
import { buildReport } from "../report-builder";
import { exportSessionAsHtml } from "../exporters/html-replay";
import {
  generateAIPrompt, generateMcpPrompt, exportReportAsMarkdown, exportReportAsAiHtml,
  openInClaude, openInChatGPT, openInClaudeCode, openInClaudeApp, CLAUDE_CODE_HINT,
} from "../exporters/ai-prompt";
import { MCP_SETUP } from "../exporters/agent-setup";
import { issueTitle, issueBody, jiraIssueWiki } from "../integrations/tracker-client";
import { buildReplayBlob } from "../exporters/html-replay";
import { parseFixes, latestPerTicket, withFixNote } from "../agent-fixes";
import { endReasonText, isEndReason } from "../recording-end";
import { copyText } from "../agent-handoff";
import {
  DETAIL_TABS, isDetailTab, offset, consoleRows, filterConsole, networkRows, filterNetwork, actionRows,
  agentPrompt, firstShotAttachment, issueLink,
  type DetailTab, type ConsoleFilter, type NetworkFilter, type IssueAttachment,
} from "./detail";
import { renderAudits, renderConnections, renderUsage, renderAccount, renderShare, renderHelp, renderChecklist, setChecklistFlag } from "./sections";
import { openIssuePanel, panelCapable } from "./issue-panel";
import { icon, mark } from "./icons";
import { renderMarkdownView } from "../ui/md-view";
import { ask, send, h, safeHttpUrl, announce, section, copyRow, type Child } from "./dom";
import {
  DEFAULT_FILTER, SORTS, statusCounts, repeatGroups, errorKey, type CaptureSort, STATUSES, statusOf, statusLabel, type TicketStatus, filterCaptures, siteOptions, statsLine, formatWhen, formatSize, displayTitle,
  hostOf, captureTime, parseRoute, captureHash, type CaptureFilter, type DateRange,
} from "./model";

const THEME_KEY = "tracebug_popup_theme";
const DEMO_URL = "https://tracebug.dev/try.html?utm_source=home";
const SECTION_TITLES = { audits: "Site Audits", connections: "Connections", usage: "Usage", account: "Account", share: "Share TraceBug", help: "Report a problem" } as const;

// ── State ───────────────────────────────────────────────────────────────────
interface State {
  tickets: TicketMeta[] | null;
  loadError: string;
  filter: CaptureFilter;
  /** Ticket ids ticked for a bulk action (owner, 2026-12-01). */
  selected: Set<string>;
}
const state: State = { tickets: null, loadError: "", filter: { ...DEFAULT_FILTER }, selected: new Set() };

let content: HTMLElement;
let countEl: HTMLElement | null;

async function loadTickets(): Promise<void> {
  const res = await send<{ tickets: TicketMeta[] }>("tb:tickets:list", {});
  if (res.ok) {
    state.tickets = Array.isArray(res.tickets) ? res.tickets : [];
    state.loadError = "";
  } else {
    state.loadError = res.error || "Couldn't load your tickets.";
  }
  if (countEl) countEl.textContent = state.tickets ? String(state.tickets.length) : "";
}

// ── Actions ─────────────────────────────────────────────────────────────────
async function loadTicket(id: string): Promise<{ meta: TicketMeta; ticket: StoredSession } | null> {
  const res = await send<{ meta: TicketMeta; ticket: StoredSession }>("tb:tickets:get", { id });
  return res.ok ? { meta: res.meta, ticket: res.ticket } : null;
}

/** The ticket's report, with the title the tester typed. For an issue, their
 *  description goes on top of the steps, as the ticket's own send does. */
function ticketReport(ticket: StoredSession, forIssue = false): BugReport {
  const report = buildReport(ticket);
  if (ticket.title && ticket.title.trim()) report.title = ticket.title.trim();
  const desc = (ticket.description || "").trim();
  if (forIssue && desc) report.steps = `${desc}\n\n---\n\n${report.steps}`;
  return report;
}

// ── The saved recording (owner, 2026-12-01) ─────────────────────────────────
let _videoUrl = "";
function dropVideoUrl(): void {
  if (_videoUrl) { try { URL.revokeObjectURL(_videoUrl); } catch { /* gone */ } _videoUrl = ""; }
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The ticket's recording, read back piece by piece from the worker. */
async function loadTicketVideo(id: string, v: NonNullable<TicketMeta["video"]>): Promise<Blob | null> {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < v.pieces; i++) {
    const res = await send<{ data: string }>("tb:tickets:video-get", { id, i });
    if (!res.ok || typeof res.data !== "string") return null;
    try { parts.push(b64ToBytes(res.data)); } catch { return null; }
  }
  return new Blob(parts as BlobPart[], { type: v.mimeType || "video/webm" });
}

/** Resolves to the file name, or "" if the export failed. */
/**
 * A button with an icon and a label. `labelVisible: false` keeps the label for
 * screen readers (and the tooltip) only, for icon-only buttons.
 */
function iconButton(glyph: SVGSVGElement, label: string, attrs: Record<string, string>, labelVisible = true): HTMLButtonElement {
  const b = h("button", { type: "button", title: label, ...attrs });
  b.appendChild(glyph);
  b.appendChild(h("span", { class: labelVisible ? "btn-label" : "sr-only", text: label }));
  if (!labelVisible) b.classList.add("icon-only");
  return b;
}

/** Show a short status in a button, then put its icon and label back. */
function swapLabel(btn: HTMLButtonElement, text: string): () => void {
  const kids = Array.from(btn.childNodes);
  const wasIcon = btn.classList.contains("icon-only");
  btn.classList.remove("icon-only");
  btn.textContent = text;
  return () => { btn.replaceChildren(...kids); if (wasIcon) btn.classList.add("icon-only"); };
}

async function exportTicket(id: string, btn: HTMLButtonElement, filename?: string): Promise<string> {
  btn.disabled = true;
  const restore = swapLabel(btn, "Exporting…");
  let name = "";
  try {
    const got = await loadTicket(id);
    if (!got) throw new Error("not found");
    const report = ticketReport(got.ticket);
    const v = got.meta.video;
    const blob = v ? await loadTicketVideo(id, v) : null;
    if (v && blob) {
      // The saved recording rides in the export, like the ticket's own export.
      const url = URL.createObjectURL(blob);
      try {
        report.video = {
          ...(report.video || {}),
          url, dataUrl: undefined, mimeType: v.mimeType, durationMs: v.durationMs, sizeBytes: v.sizeBytes || blob.size,
          comments: report.video?.comments || [], startedAt: report.video?.startedAt || got.ticket.createdAt,
          ...(isEndReason(v.endReason) ? { endReason: v.endReason } : {}),
        };
        name = (await exportSessionAsHtml(got.ticket, report, { includeVideo: true, filename })).filename;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } else {
      report.video = undefined;
      name = (await exportSessionAsHtml(got.ticket, report, { includeVideo: false, filename })).filename;
    }
    announce("Replay exported (.html)");
  } catch {
    announce("Export failed");
  }
  btn.disabled = false;
  restore();
  return name;
}

/** Two clicks: the first arms, the second deletes. Resolves true if deleted. */
async function armedDelete(id: string, btn: HTMLButtonElement): Promise<boolean> {
  if (btn.dataset.armed !== "true") {
    btn.dataset.armed = "true";
    const restore = swapLabel(btn, "Click again to delete");
    btn.classList.add("danger");
    btn.classList.remove("secondary");
    setTimeout(() => {
      if (!btn.isConnected || btn.dataset.armed !== "true") return;
      btn.dataset.armed = "false";
      restore();
      btn.classList.remove("danger");
      btn.classList.add("secondary");
    }, 3000);
    return false;
  }
  btn.disabled = true;
  const res = await send<object>("tb:tickets:delete", { id });
  if (!res.ok && res.code !== "not_found") {
    btn.disabled = false;
    announce("Couldn't delete this ticket");
    return false;
  }
  if (state.tickets) state.tickets = state.tickets.filter((m) => m.id !== id);
  if (countEl && state.tickets) countEl.textContent = String(state.tickets.length);
  announce("Ticket deleted");
  return true;
}

// ── Import agent fixes (ADR 012) ────────────────────────────────────────────
// A coding agent's MCP `mark_fixed` writes tracebug-fixes.json next to the
// report. The user picks that file here; each ticket it names moves to Dev
// done (unless it's already further on) with the agent's note added to its
// description. Re-importing the same file changes nothing.

const DONE_OR_LATER: readonly string[] = ["dev_done", "qa_ready", "uat_ready", "closed"];

function fixesControl(): HTMLElement {
  const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, "data-home": "fixes-file", "aria-label": "tracebug-fixes.json from your coding agent" }) as HTMLInputElement;
  const btn = h("button", {
    type: "button", class: "secondary", "data-action": "import-fixes",
    title: "When your coding agent fixes a bug it can record it (MCP mark_fixed) in tracebug-fixes.json next to the report. Pick that file.",
  }, icon("upload"), h("span", { text: "Import agent fixes…" })) as HTMLButtonElement;
  const status = h("p", { class: "muted", role: "status", "data-home": "fixes-status" });
  btn.addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    const f = file.files && file.files[0];
    file.value = "";
    if (f) void importFixes(f, btn, status);
  });
  return h("div", { class: "actions" }, btn, file, status);
}

async function importFixes(f: File, btn: HTMLButtonElement, status: HTMLElement): Promise<void> {
  btn.disabled = true;
  let text = "";
  try { text = await f.text(); } catch { /* unreadable: no fixes */ }
  const fixes = latestPerTicket(parseFixes(text.length > 2 * 1024 * 1024 ? "" : text));
  let moved = 0, noted = 0, missing = 0, failed = 0;
  for (const fix of fixes) {
    const got = await send<{ meta: TicketMeta; ticket: StoredSession }>("tb:tickets:get", { id: fix.id });
    if (!got.ok) { missing++; continue; }
    const next = withFixNote(got.ticket.description || "", fix);
    if (next !== null) {
      const r = await send("tb:tickets:set-description", { id: fix.id, description: next });
      if (r.ok) noted++; else failed++;
    }
    if (!DONE_OR_LATER.includes(statusOf(got.meta))) {
      const r = await send("tb:tickets:set-status", { id: fix.id, status: "dev_done" });
      if (r.ok) moved++; else failed++;
    }
  }
  btn.disabled = false;
  const words = !fixes.length
    ? "That file has no agent fixes in it. It's the tracebug-fixes.json your agent's mark_fixed writes next to the report."
    : [
      `${moved} ticket${moved === 1 ? "" : "s"} moved to Dev done`,
      noted ? `${noted} note${noted === 1 ? "" : "s"} added` : "",
      missing ? `${missing} not in this browser` : "",
      failed ? `${failed} couldn't be saved` : "",
    ].filter(Boolean).join(" · ") + ".";
  status.textContent = words;
  announce(words);
  if (moved || noted) { await refresh(); const s2 = content.querySelector<HTMLElement>('[data-home="fixes-status"]'); if (s2) s2.textContent = words; }
}

// ── Captures grid ───────────────────────────────────────────────────────────
function renderCaptures(): void {
  content.textContent = "";
  const head = h("div", { class: "sec-head" },
    h("h1", { text: "Captures", tabindex: "-1", id: "pageTitle" }),
    h("p", { text: "Every ticket you saved with TraceBug, from every site. Kept in this browser only." }),
  );
  content.appendChild(head);
  if (state.tickets && state.tickets.length) head.appendChild(fixesControl());

  if (state.tickets === null) {
    if (state.loadError) {
      const retry = h("button", { type: "button", class: "secondary", text: "Try again" });
      retry.addEventListener("click", () => { void refresh(); });
      content.appendChild(h("div", { class: "card empty-state", "data-home": "error" },
        h("p", { text: `Couldn't load your tickets: ${state.loadError}` }), retry));
    } else {
      content.appendChild(h("p", { class: "muted", text: "Loading…" }));
    }
    return;
  }

  if (state.tickets.length === 0) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "empty" },
      h("h2", { text: "No saved tickets yet" }),
      h("p", { text: "Capture a bug on any site, then click Save Ticket in the ticket. It shows up here." }),
      h("a", { class: "btn", href: DEMO_URL, target: "_blank", rel: "noopener", text: "Try it on the demo page" }),
    ));
    return;
  }

  content.appendChild(renderFilters());

  const all = state.tickets;
  // Drop ticks for tickets that are gone.
  for (const id of [...state.selected]) if (!all.some((t) => t.id === id)) state.selected.delete(id);
  const shown = filterCaptures(all, state.filter, Date.now());
  const groups = repeatGroups(all);
  const summary = h("p", { class: "muted result-count", "data-home": "result-count", "aria-live": "polite" });
  summary.textContent = shown.length === all.length
    ? `${shown.length} ticket${shown.length === 1 ? "" : "s"}`
    : `${shown.length} of ${all.length} tickets`;
  const selAll = h("input", { type: "checkbox", id: "sel-all", "data-home": "select-all" });
  selAll.checked = shown.length > 0 && shown.every((m) => state.selected.has(m.id));
  selAll.indeterminate = !selAll.checked && shown.some((m) => state.selected.has(m.id));
  selAll.addEventListener("change", () => {
    for (const m of shown) { if (selAll.checked) state.selected.add(m.id); else state.selected.delete(m.id); }
    rerenderGridOnly();
  });
  content.appendChild(h("div", { class: "result-row" },
    h("div", { class: "result-left" },
      h("label", { class: "check-row select-all", for: "sel-all" }, selAll, h("span", { text: "Select all" })),
      statusStrip(all)),
    summary));
  const bar = bulkBar();
  if (bar) content.appendChild(bar);

  if (shown.length === 0) {
    const clear = h("button", { type: "button", class: "secondary", text: "Clear filters" });
    clear.addEventListener("click", () => { state.filter = { ...DEFAULT_FILTER }; renderCaptures(); });
    content.appendChild(h("div", { class: "card empty-state", "data-home": "no-match" },
      h("p", { text: "No tickets match these filters." }), clear));
    return;
  }

  const grid = h("ul", { class: "grid", "data-home": "grid", "aria-label": "Saved tickets" });
  for (const m of shown) grid.appendChild(renderCard(m, groups));
  content.appendChild(grid);
}

function renderFilters(): HTMLElement {
  const f = state.filter;
  const search = h("input", { type: "search", id: "q", placeholder: "Search title, site, URL or error", "aria-label": "Search tickets", autocomplete: "off" });
  search.value = f.query;
  search.addEventListener("input", () => {
    state.filter = { ...state.filter, query: search.value };
    rerenderGridOnly();
  });

  const site = h("select", { id: "site", "aria-label": "Site" });
  site.appendChild(h("option", { value: "", text: "All sites" }));
  for (const s of siteOptions(state.tickets || [])) {
    const o = h("option", { value: s.origin, text: `${s.host} (${s.count})` });
    if (s.origin === f.site) o.selected = true;
    site.appendChild(o);
  }
  site.addEventListener("change", () => { state.filter = { ...state.filter, site: site.value }; rerenderGridOnly(); });

  const date = h("select", { id: "date", "aria-label": "Date" });
  const ranges: [DateRange, string][] = [["all", "Any time"], ["today", "Today"], ["7d", "Last 7 days"], ["30d", "Last 30 days"]];
  for (const [v, label] of ranges) {
    const o = h("option", { value: v, text: label });
    if (v === f.date) o.selected = true;
    date.appendChild(o);
  }
  date.addEventListener("change", () => { state.filter = { ...state.filter, date: date.value as DateRange }; rerenderGridOnly(); });

  const status = h("select", { id: "status-filter", "aria-label": "Status" });
  status.appendChild(h("option", { value: "", text: "Any status" }));
  for (const s of STATUSES) {
    const o = h("option", { value: s.id, text: s.label });
    if (s.id === f.status) o.selected = true;
    status.appendChild(o);
  }
  status.addEventListener("change", () => { state.filter = { ...state.filter, status: status.value as TicketStatus | "" }; rerenderGridOnly(); });

  const sort = h("select", { id: "sort", "aria-label": "Sort" });
  for (const s of SORTS) {
    const o = h("option", { value: s.id, text: s.label });
    if (s.id === (f.sort || "newest")) o.selected = true;
    sort.appendChild(o);
  }
  sort.addEventListener("change", () => { state.filter = { ...state.filter, sort: sort.value as CaptureSort }; rerenderGridOnly(); });

  const row = h("div", { class: "filters", role: "search" }, search, site, status, date, sort);
  if (!f.group) return row;
  const clearGroup = h("button", { type: "button", class: "secondary small", id: "group-clear", "data-action": "group-clear", text: "Show all" });
  clearGroup.addEventListener("click", () => { state.filter = { ...state.filter, group: "" }; rerenderGridOnly(); });
  return h("div", {}, row, h("p", { class: "note group-note", "data-home": "group-note" }, "Showing tickets with the same error. ", clearGroup));
}

/** Re-render below the filters, keeping focus and caret in the search box. */
function rerenderGridOnly(): void {
  const active = document.activeElement as HTMLInputElement | null;
  const activeId = active?.id;
  const caret = active && "selectionStart" in active ? active.selectionStart : null;
  renderCaptures();
  if (activeId) {
    const again = document.getElementById(activeId) as HTMLInputElement | null;
    if (again) {
      again.focus();
      if (caret !== null && typeof again.setSelectionRange === "function" && again.type === "search") {
        try { again.setSelectionRange(caret, caret); } catch { /* not a text input */ }
      }
    }
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** A small stroke icon, built as nodes. */
function mediaIcon(kind: "image" | "play", size = 14): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const shapes: Array<[string, Record<string, string>]> = kind === "image"
    ? [["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }], ["circle", { cx: "8.5", cy: "8.5", r: "1.5" }], ["path", { d: "M21 15l-5-5L5 21" }]]
    : [["polygon", { points: "6 4 20 12 6 20 6 4", fill: "currentColor" }]];
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

function mediaBadges(m: TicketMeta): HTMLElement | null {
  const wrap = h("div", { class: "thumb-badges", "data-home": "media-badges" });
  if (m.shotsCount > 0) {
    const n = m.shotsCount;
    wrap.appendChild(h("span", { class: "media-badge", "data-media": "shots", title: `${n} screenshot${n === 1 ? "" : "s"}` },
      mediaIcon("image"), String(n), h("span", { class: "sr-only", text: ` screenshot${n === 1 ? "" : "s"}` })));
  }
  if (m.video) {
    const secs = Math.round((m.video.durationMs || 0) / 1000);
    const len = secs ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "Video";
    wrap.appendChild(h("span", { class: "media-badge", "data-media": "video", title: secs ? `Video, ${len}` : "Video" },
      mediaIcon("play", 12), h("span", { class: "sr-only", text: "video " }), len));
  }
  return wrap.childElementCount ? wrap : null;
}

function renderCard(m: TicketMeta, groups: Map<string, number> = new Map()): HTMLElement {
  const title = displayTitle(m);
  const thumb = h("div", { class: "thumb" });
  const pick = h("input", { type: "checkbox", id: `sel-${m.id}`, "data-home": "select" });
  pick.checked = state.selected.has(m.id);
  pick.addEventListener("change", () => {
    if (pick.checked) state.selected.add(m.id); else state.selected.delete(m.id);
    rerenderGridOnly();
  });
  thumb.appendChild(h("label", { class: "pick", for: `sel-${m.id}`, title: "Select" }, pick, h("span", { class: "sr-only", text: `Select ${title}` })));
  if (m.thumbnail && m.thumbnail.startsWith("data:image/")) {
    thumb.appendChild(h("img", { src: m.thumbnail, alt: "", loading: "lazy" }));
  } else if (m.video) {
    thumb.classList.add("thumb-video");
    thumb.appendChild(mediaIcon("play", 34));
  } else {
    thumb.appendChild(h("span", { "aria-hidden": "true", text: "📋" }));
  }
  // What's inside, at a glance (owner, 2026-12-01): screenshots and video.
  const badges = mediaBadges(m);
  if (badges) thumb.appendChild(badges);
  const open = h("a", { class: "card-title", href: captureHash(m.id), text: title, title });
  const exportBtn = iconButton(icon("download"), "Export .html", { class: "secondary small", "data-action": "export" }, false);
  const delBtn = iconButton(icon("trash"), "Delete", { class: "secondary small", "data-action": "delete" }, false);
  exportBtn.addEventListener("click", () => { void exportTicket(m.id, exportBtn); });
  delBtn.addEventListener("click", async () => {
    if (await armedDelete(m.id, delBtn)) renderCaptures();
  });
  const li = h("li", { class: "capture card clickable", "data-id": m.id },
    thumb,
    h("div", { class: "capture-body" },
      open,
      h("div", { class: "capture-site" }, statusChip(m), hostOf(m.origin)),
      h("div", { class: "capture-meta" }, formatWhen(captureTime(m), Date.now()), " · ", statsLine(m)),
      m.screenshotsDropped ? h("div", { class: "warn-text", text: "Saved without screenshots (storage was full)" }) : null,
      issueBadge(m),
      repeatBadge(m, groups),
    ),
    h("div", { class: "capture-actions" }, exportBtn, delBtn),
  );
  // Anywhere on the card opens it, except its buttons and links (and a text
  // selection the user is making).
  li.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("button, a, input, label, select")) return;
    if (String(window.getSelection?.() || "")) return;
    location.hash = captureHash(m.id);
  });
  return li;
}

// ── One capture ─────────────────────────────────────────────────────────────
// Head (title, Create issue, Copy for agent, Export, Open site, Delete),
// then Jam-style tabs. The tab lives in the hash (#capture/<id>/<tab>), set with
// replaceState so switching tabs doesn't reload the ticket.
interface Detail {
  id: string;
  meta: TicketMeta;
  ticket: StoredSession;
  report: BugReport | null;
  tab: DetailTab;
  console: ConsoleFilter;
  network: NetworkFilter;
  agentTool: string;
  exportedAs: string;
}
let detail: Detail | null = null;

async function renderCapture(id: string, tab: string | undefined): Promise<void> {
  dropVideoUrl();
  content.textContent = "";
  const back = h("a", { href: "#", class: "back", text: "← All captures" });
  content.appendChild(back);
  content.appendChild(h("p", { class: "muted", text: "Loading…" }));

  const got = await loadTicket(id);
  // The route may have changed while loading.
  const now = parseRoute(location.hash);
  if (now.view !== "capture" || now.id !== id) return;
  content.textContent = "";
  content.appendChild(back);

  if (!got) {
    detail = null;
    content.appendChild(h("div", { class: "card empty-state", "data-home": "not-found" },
      h("h1", { text: "Ticket not found", tabindex: "-1", id: "pageTitle" }),
      h("p", { text: "It may have been deleted. Go back to see your saved tickets." })));
    return;
  }

  let report: BugReport | null = null;
  try { report = ticketReport(got.ticket); } catch { report = null; }
  detail = {
    id, meta: got.meta, ticket: got.ticket, report,
    tab: isDetailTab(tab) ? tab : "info",
    console: "all", network: "all", agentTool: detail?.agentTool || "claude", exportedAs: "",
  };
  const d = detail;
  const { meta, ticket } = d;
  const title = ticket.title || displayTitle(meta) || report?.title || "Untitled ticket";
  const link = safeHttpUrl(ticket.environment?.url || meta.url || "");

  // Opens the Create panel on the default tracker; the panel can switch.
  const issueBtn = iconButton(icon("upload"), "Create issue", { class: "secondary", "data-action": "create-issue" });
  issueBtn.addEventListener("click", () => { void createIssue(d, issueBtn); });
  const exportBtn = iconButton(icon("download"), "Export .html", { "data-action": "export" });
  exportBtn.addEventListener("click", () => { void exportTicket(id, exportBtn); });
  const agentBtn = sendToAgent(d, exportBtn);
  const shareBtn = iconButton(icon("external"), "Share link", { class: "secondary", "data-action": "share-gist", title: "A secret GitHub Gist with this report's .html replay: a link you can paste anywhere" });
  shareBtn.addEventListener("click", () => { askShare(d, shareBtn); });
  const delBtn = iconButton(icon("trash"), "Delete", { class: "secondary", "data-action": "delete" }, false);
  delBtn.addEventListener("click", async () => {
    if (await armedDelete(id, delBtn)) location.hash = "";
  });
  const openSite = link
    ? h("a", { class: "btn secondary icon-only", href: link, target: "_blank", rel: "noopener noreferrer", "data-action": "open-site", title: "Open site" },
      icon("external"), h("span", { class: "sr-only", text: "Open site" }))
    : null;

  content.appendChild(h("div", { class: "detail-head", "data-home": "detail" },
    h("div", { class: "detail-title" },
      h("div", { class: "title-row" }, h("h1", { text: title, tabindex: "-1", id: "pageTitle" }), renameButton(d)),
      h("div", { class: "meta-row" },
        statusPicker(d),
        h("span", { class: "muted" }, hostOf(meta.origin), " · ", formatWhen(captureTime(meta), Date.now()), " · ", statsLine(meta)),
        h("span", { "data-home": "issue-slot" }, issueBadge(meta))),
    ),
    h("div", { class: "actions" }, exportBtn, moreExports(d), issueBtn, agentBtn, shareBtn, openSite, delBtn),
  ));
  content.appendChild(h("div", { class: "note", "data-home": "issue-note", hidden: true }));

  // Tabs (WAI-ARIA tabs, automatic activation, roving tabindex).
  const list = h("div", { class: "tabs", role: "tablist", "aria-label": "Capture details" });
  const counts = tabCounts(report);
  for (const t of DETAIL_TABS) {
    const n = counts[t.id];
    const btn = h("button", {
      type: "button", role: "tab", class: "tab", id: `tab-${t.id}`, "data-tab": t.id,
      "aria-controls": "tabpanel", "aria-selected": t.id === d.tab ? "true" : "false", tabindex: t.id === d.tab ? "0" : "-1",
    }, t.label, n ? h("span", { class: "tab-count", text: String(n) }) : null);
    btn.addEventListener("click", () => selectTab(t.id, false));
    list.appendChild(btn);
  }
  list.addEventListener("keydown", (e) => {
    const i = DETAIL_TABS.findIndex((t) => t.id === d.tab);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % DETAIL_TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + DETAIL_TABS.length) % DETAIL_TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = DETAIL_TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    selectTab(DETAIL_TABS[next].id, true);
  });
  content.appendChild(list);
  content.appendChild(h("div", { id: "tabpanel", role: "tabpanel", class: "tabpanel", "aria-labelledby": `tab-${d.tab}`, tabindex: "0" }));
  renderTab();
}

function tabCounts(report: BugReport | null): Partial<Record<DetailTab, number>> {
  if (!report) return {};
  return {
    console: consoleRows(report).length,
    network: networkRows(report).length,
    actions: actionRows(report).length,
  };
}

function selectTab(tab: DetailTab, focus: boolean): void {
  const d = detail;
  if (!d) return;
  d.tab = tab;
  try { history.replaceState(null, "", captureHash(d.id, tab)); } catch { /* sandboxed */ }
  document.querySelectorAll<HTMLElement>('[role="tab"]').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  document.getElementById("tabpanel")?.setAttribute("aria-labelledby", `tab-${tab}`);
  renderTab();
}

function renderTab(): void {
  const d = detail;
  const panel = document.getElementById("tabpanel");
  if (!d || !panel) return;
  panel.textContent = "";
  panel.dataset.tab = d.tab;
  if (d.tab === "info") return renderInfo(panel, d);
  if (!d.report) {
    panel.appendChild(h("p", { class: "muted", text: "This ticket's data couldn't be read." }));
    return;
  }
  if (d.tab === "console") return renderConsole(panel, d, d.report);
  if (d.tab === "network") return renderNetwork(panel, d, d.report);
  if (d.tab === "actions") return renderActions(panel, d.report);
  renderAgent(panel, d);
}

/**
 * A MediaRecorder WebM has no length in its header, so the browser reports
 * Infinity (a live-style progress bar) until it has scanned the file. Seek
 * past the end to make it scan, then back to 0:00 — the ticket's player
 * (quick-bug.ts) and the export do the same.
 */
function fixVideoLength(video: HTMLVideoElement, expectedS: number): void {
  const check = () => {
    const d = video.duration;
    if (isFinite(d) && d > 0 && !(expectedS > 1 && d < expectedS - 1.5)) return;
    let done = false;
    const back = () => {
      if (done) return;
      done = true;
      video.removeEventListener("seeked", back);
      try { video.currentTime = 0; } catch { /* not seekable yet */ }
    };
    video.addEventListener("seeked", back);
    setTimeout(back, 2500);
    try { video.currentTime = 1e7; } catch { back(); }
  };
  if (video.readyState >= 1) check();
  else video.addEventListener("loadedmetadata", check, { once: true });
}

function renderInfo(panel: HTMLElement, d: Detail): void {
  const { meta, ticket, report } = d;
  if (meta.video) {
    const v = meta.video;
    const player = h("video", { controls: true, preload: "metadata", playsinline: true, class: "ticket-video", "data-home": "ticket-video" });
    const note = h("p", { class: "muted", "data-home": "video-note", text: "Loading the recording…" });
    const secs = Math.round((v.durationMs || 0) / 1000);
    const len = secs ? ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "";
    const ended = isEndReason(v.endReason) ? h("p", { class: "muted", "data-home": "video-ended", text: endReasonText(v.endReason) }) : null;
    panel.appendChild(section(`Recording (${formatSize(v.sizeBytes) || "video"}${len})`, player, note, ended));
    void (async () => {
      const blob = _videoUrl && player.dataset.src === _videoUrl ? null : await loadTicketVideo(d.id, v);
      if (!player.isConnected) return;
      if (!blob) { note.textContent = "The recording couldn't be read."; return; }
      dropVideoUrl();
      _videoUrl = URL.createObjectURL(blob);
      player.src = _videoUrl;
      player.dataset.src = _videoUrl;
      note.remove();
      fixVideoLength(player as HTMLVideoElement, (v.durationMs || 0) / 1000);
    })();
  }
  const errorText = ticket.errorSummary || ticket.errorMessage || "";
  if (report?.summary || errorText) {
    panel.appendChild(section("Summary",
      report?.summary ? h("p", { text: report.summary }) : null,
      errorText ? h("pre", { class: "error-box", text: errorText }) : null));
  }
  panel.appendChild(descriptionSection(d));
  const steps = report?.steps || "";
  if (steps) panel.appendChild(section("Steps to reproduce", h("pre", { class: "steps-box", text: steps })));

  const shots = (ticket.screenshots || []).filter((s) => typeof s.dataUrl === "string" && s.dataUrl.startsWith("data:image/"));
  if (shots.length) {
    const gal = h("div", { class: "gallery" });
    shots.forEach((s, i) => {
      const img = h("img", { src: s.dataUrl, alt: s.eventContext ? `Screenshot ${i + 1}: ${s.eventContext}` : `Screenshot ${i + 1}`, loading: "lazy" });
      const a = h("a", { href: s.dataUrl, target: "_blank", rel: "noopener", title: "Open full size" }, img);
      gal.appendChild(h("figure", {}, a, s.eventContext ? h("figcaption", { text: s.eventContext }) : null));
    });
    panel.appendChild(section(`Screenshots (${shots.length})`, gal));
  } else if (ticket.screenshotsDropped) {
    panel.appendChild(section("Screenshots", h("p", { class: "warn-text", text: "Saved without screenshots: storage was full at the time." })));
  }

  const env = ticket.environment;
  if (env) {
    const rows: [string, string][] = [
      ["Page", ticket.environment?.url || meta.url || ""],
      ["Browser", [env.browser, env.browserVersion].filter(Boolean).join(" ")],
      ["OS", env.os],
      ["Viewport", env.viewport],
      ["Language", env.language],
      ["Time zone", env.timezone],
      ["Saved", meta.savedAt ? new Date(meta.savedAt).toLocaleString() : ""],
      ["Size", formatSize(meta.size)],
    ];
    const dl = h("dl", { class: "env" });
    for (const [k, v] of rows) {
      if (!v) continue;
      dl.appendChild(h("dt", { text: k }));
      dl.appendChild(h("dd", { text: v }));
    }
    panel.appendChild(section("Environment", dl));
  }
}

/**
 * The description, read as formatted text (the ticket's own renderer, which
 * escapes everything first); Edit markdown shows the raw text to change, and
 * Save writes it through the worker (owner, 2026-12-01).
 */
function descriptionSection(d: Detail): HTMLElement {
  const view = h("div", { class: "desc-view", "data-home": "desc-view" });
  const paint = () => {
    const md = d.ticket.description || "";
    // renderMarkdownView escapes the text before adding its own tags; parsed
    // into an inert document, then its nodes moved in (no innerHTML).
    view.textContent = "";
    if (md.trim()) {
      const doc = new DOMParser().parseFromString(`<body>${renderMarkdownView(md)}</body>`, "text/html");
      view.append(...Array.from(doc.body.childNodes));
    }
    if (!md.trim()) view.appendChild(h("p", { class: "muted", text: "No description yet." }));
  };
  paint();
  const edit = iconButton(icon("pencil", 14), "Edit markdown", { class: "secondary small", "data-action": "edit-desc" });
  const sec = section("Description", view);
  const hdr = sec.querySelector("h2");
  if (hdr) { const row = h("div", { class: "sec-row" }); hdr.replaceWith(row); row.append(hdr, edit); }
  edit.addEventListener("click", () => {
    const area = h("textarea", { class: "desc-edit", "data-home": "desc-edit", "aria-label": "Description (markdown)", rows: "12" });
    area.value = d.ticket.description || "";
    const save = iconButton(icon("check", 14), "Save", { class: "small", "data-action": "save-desc" });
    const cancel = iconButton(icon("close", 14), "Cancel", { class: "secondary small", "data-action": "cancel-desc" });
    const box = h("div", { class: "desc-editor" }, area, h("div", { class: "actions" }, save, cancel));
    view.replaceWith(box);
    edit.hidden = true;
    area.focus();
    const close = () => { box.replaceWith(view); edit.hidden = false; edit.focus(); };
    cancel.addEventListener("click", close);
    area.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } });
    save.addEventListener("click", async () => {
      save.disabled = true;
      const res = await send<{ ticket: StoredSession; meta: TicketMeta }>("tb:tickets:set-description", { id: d.id, description: area.value });
      save.disabled = false;
      if (res.ok && res.ticket) {
        d.ticket = res.ticket;
        if (res.meta) d.meta = res.meta;
        try { d.report = ticketReport(d.ticket); } catch { /* keep the old one */ }
        paint();
        close();
        announce("Description saved");
      } else {
        announce(res.ok ? "Couldn't save the description" : res.error || "Couldn't save the description");
      }
    });
  });
  return sec;
}

/** A row of toggle buttons (aria-pressed) that re-renders the tab. */
function segmented<T extends string>(label: string, options: [T, string, SVGSVGElement?][], value: T, set: (v: T) => void): HTMLElement {
  const g = h("div", { class: "seg", role: "group", "aria-label": label });
  for (const [v, text, glyph] of options) {
    const b = h("button", { type: "button", class: "seg-btn", "data-filter": v, "aria-pressed": v === value ? "true" : "false" }, glyph || null, text);
    b.addEventListener("click", () => { set(v); renderTab(); (document.querySelector(`.seg-btn[data-filter="${v}"]`) as HTMLElement | null)?.focus(); });
    g.appendChild(b);
  }
  return g;
}

function emptyTab(text: string): HTMLElement {
  return h("p", { class: "muted tab-empty", "data-home": "tab-empty", text });
}

function renderConsole(panel: HTMLElement, d: Detail, report: BugReport): void {
  const all = consoleRows(report);
  if (!all.length) { panel.appendChild(emptyTab("No console output was captured.")); return; }
  const nErr = all.filter((r) => r.level === "error").length;
  const nWarn = all.filter((r) => r.level === "warn").length;
  panel.appendChild(segmented<ConsoleFilter>("Show", [["all", `All ${all.length}`], ["error", `Errors ${nErr}`], ["warn", `Warnings ${nWarn}`]],
    d.console, (v) => { d.console = v; }));
  const rows = filterConsole(all, d.console);
  if (!rows.length) { panel.appendChild(emptyTab("Nothing at this level.")); return; }
  const start = d.ticket.createdAt;
  const ol = h("ol", { class: "rows", "data-home": "console-rows" });
  for (const r of rows) {
    ol.appendChild(h("li", { class: `row lvl-${r.level}` },
      h("span", { class: `badge b-${r.level}`, text: r.level }),
      h("span", { class: "row-time", text: offset(r.timestamp, start) }),
      h("div", { class: "row-main" },
        h("pre", { class: "row-msg", text: r.message }),
        r.stack ? h("details", {}, h("summary", { text: "Stack" }), h("pre", { class: "row-stack", text: r.stack })) : null),
    ));
  }
  panel.appendChild(ol);
}

function renderNetwork(panel: HTMLElement, d: Detail, report: BugReport): void {
  const all = networkRows(report);
  if (!all.length) { panel.appendChild(emptyTab("No network requests were captured.")); return; }
  const nFail = all.filter((r) => r.failed).length;
  panel.appendChild(segmented<NetworkFilter>("Show", [["all", `All ${all.length}`], ["failed", `Failed ${nFail}`]],
    d.network, (v) => { d.network = v; }));
  const rows = filterNetwork(all, d.network);
  if (!rows.length) { panel.appendChild(emptyTab("No failed requests.")); return; }
  const start = d.ticket.createdAt;
  const ol = h("ol", { class: "rows", "data-home": "network-rows" });
  for (const r of rows) {
    ol.appendChild(h("li", { class: `row${r.failed ? " failed" : ""}` },
      h("span", { class: `badge ${r.failed ? "b-error" : "b-ok"}`, text: r.status }),
      h("span", { class: "row-time", text: r.beforeCapture ? "before" : offset(r.timestamp, start) }),
      h("div", { class: "row-main" },
        h("div", { class: "row-msg mono" }, h("strong", { text: r.method }), " ", r.url),
        h("div", { class: "row-sub", text: [r.duration, r.beforeCapture ? "started before the capture" : ""].filter(Boolean).join(" · ") }),
        r.response ? h("details", {}, h("summary", { text: "Response" }), h("pre", { class: "row-stack", text: r.response })) : null),
    ));
  }
  panel.appendChild(ol);
}

function renderActions(panel: HTMLElement, report: BugReport): void {
  const rows = actionRows(report);
  if (!rows.length) { panel.appendChild(emptyTab("No actions were captured.")); return; }
  const start = rows[0].timestamp;
  const ol = h("ol", { class: "rows", "data-home": "action-rows" });
  for (const r of rows) {
    ol.appendChild(h("li", { class: `row${r.isError ? " failed" : ""}` },
      h("span", { class: `badge k-${r.kind}`, text: r.verb }),
      h("span", { class: "row-time", text: offset(r.timestamp, start) }),
      h("div", { class: "row-main" },
        h("div", { class: "row-msg" }, r.frustration ? h("span", { class: "frus", text: r.frustration }) : null, r.text || r.detail),
        r.element ? h("code", { class: "row-el", text: r.element }) : null,
        r.text && r.detail ? h("div", { class: "row-sub", text: r.detail }) : null),
    ));
  }
  panel.appendChild(ol);
}


function renderAgent(panel: HTMLElement, d: Detail): void {
  // 1. Set up once, per agent.
  const tools = Object.entries(MCP_SETUP);
  const setup = MCP_SETUP[d.agentTool] || MCP_SETUP.claude;
  const picker = segmented<string>("Your coding agent", tools.map(([k, v]) => [k, v.label, mark(k, 14)] as [string, string, SVGSVGElement]), d.agentTool, (v) => { d.agentTool = v; });
  panel.appendChild(section("1. Connect TraceBug to your agent (once)",
    h("p", { class: "muted", text: "TraceBug's MCP server runs on your computer and reads the reports you export. Nothing is uploaded." }),
    picker,
    copyRow("Setup command", setup.cmd, "copy-setup", () => { void setChecklistFlag("agentCopied"); }),
    h("p", { class: "muted", "data-home": "setup-where", text: setup.where })));

  // 2. Export.
  const exp = h("button", { type: "button", "data-action": "agent-export", text: "Export .html" });
  exp.addEventListener("click", async () => {
    const name = await exportTicket(d.id, exp);
    if (name && detail === d) { d.exportedAs = name; renderTab(); }
  });
  panel.appendChild(section("2. Export this report",
    h("p", { class: "muted", text: "Save it to Downloads or Desktop, where the MCP server looks for reports." }),
    h("div", { class: "actions" }, exp, d.exportedAs ? h("span", { class: "muted", "data-home": "exported-as", text: `Saved as ${d.exportedAs}` }) : null)));

  // 3. Prompt.
  panel.appendChild(section("3. Paste this into your agent",
    copyRow("Prompt", agentPrompt(d.exportedAs || undefined), "copy-prompt"),
    h("p", { class: "muted", text: "Using a chat instead of a coding agent? Copy for agent (at the top) copies the whole report as text." })));
}

/** "4 Open · 2 QA ready · 7 Closed": each count filters (owner, 2026-12-01). */
function statusStrip(list: TicketMeta[]): HTMLElement {
  const strip = h("div", { class: "status-strip", role: "group", "aria-label": "Tickets by status", "data-home": "status-strip" });
  for (const s of statusCounts(list)) {
    if (!s.count) continue;
    const on = state.filter.status === s.id;
    const b = h("button", {
      type: "button", class: `count-btn st-${s.id}`, id: `cnt-${s.id}`, "data-status": s.id, "aria-pressed": on ? "true" : "false",
      title: on ? "Show every status" : `Show only ${s.label}`,
    }, h("strong", { text: String(s.count) }), " ", s.label);
    b.addEventListener("click", () => { state.filter = { ...state.filter, status: on ? "" : s.id }; rerenderGridOnly(); });
    strip.appendChild(b);
  }
  return strip;
}

/** The same error in other tickets: a badge that filters to them. */
function repeatBadge(m: TicketMeta, groups: Map<string, number>): HTMLElement | null {
  const key = errorKey(m);
  const n = key ? groups.get(key) || 0 : 0;
  if (n < 2 || state.filter.group === key) return null;
  const b = h("button", { type: "button", class: "repeat-badge", "data-home": "repeat-badge", title: "Show the tickets with this error" },
    `Seen in ${n} tickets`);
  b.addEventListener("click", () => { state.filter = { ...state.filter, group: key }; rerenderGridOnly(); });
  return b;
}

/** Ticked tickets: set status, export or delete them together. */
function bulkBar(): HTMLElement | null {
  const ids = [...state.selected];
  if (!ids.length || !state.tickets) return null;
  const n = ids.length;
  const statusSel = h("select", { id: "bulk-status", "data-home": "bulk-status", "aria-label": "Set status of the selected tickets" });
  statusSel.appendChild(h("option", { value: "", text: "Set status…" }));
  for (const s of STATUSES) statusSel.appendChild(h("option", { value: s.id, text: s.label }));
  statusSel.addEventListener("change", async () => {
    const want = statusSel.value as TicketStatus;
    if (!want) return;
    statusSel.disabled = true;
    let done = 0;
    for (const id of ids) {
      const res = await send<{ meta: TicketMeta }>("tb:tickets:set-status", { id, status: want });
      if (res.ok && res.meta && state.tickets) { state.tickets = state.tickets.map((t) => (t.id === id ? res.meta : t)); done++; }
    }
    announce(`${done} ticket${done === 1 ? "" : "s"} set to ${statusLabel(want)}`);
    rerenderGridOnly();
  });
  const exp = iconButton(icon("download"), "Export", { class: "secondary small", id: "bulk-export", "data-action": "bulk-export" });
  exp.addEventListener("click", async () => {
    exp.disabled = true;
    let i = 0;
    for (const id of ids) { exp.textContent = `Exporting ${++i} of ${n}…`; await exportTicket(id, h("button")); }
    announce(`Exported ${n} ticket${n === 1 ? "" : "s"}`);
    rerenderGridOnly();
  });
  const del = iconButton(icon("trash"), `Delete ${n}`, { class: "secondary small", id: "bulk-delete", "data-action": "bulk-delete" });
  let armed = false;
  del.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      del.classList.add("danger");
      del.textContent = `Delete ${n} ticket${n === 1 ? "" : "s"}? Click again`;
      setTimeout(() => { if (del.isConnected && armed) rerenderGridOnly(); }, 4000);
      return;
    }
    del.disabled = true;
    let gone = 0;
    for (const id of ids) {
      const res = await send<object>("tb:tickets:delete", { id });
      if (res.ok || res.code === "not_found") gone++;
    }
    state.selected.clear();
    await loadTickets();
    announce(`Deleted ${gone} ticket${gone === 1 ? "" : "s"}`);
    renderCaptures();
  });
  const clear = h("button", { type: "button", class: "secondary small", id: "bulk-clear", "data-action": "bulk-clear", text: "Clear" });
  clear.addEventListener("click", () => { state.selected.clear(); rerenderGridOnly(); });
  return h("div", { class: "bulk-bar card", role: "region", "aria-label": "Selected tickets", "data-home": "bulk-bar" },
    h("strong", { text: `${n} selected` }), statusSel, exp, del, clear);
}

/** Rename in place (owner, 2026-12-01): the worker writes the title. */
function renameButton(d: Detail): HTMLElement {
  const btn = iconButton(icon("pencil", 14), "Rename", { class: "secondary small", "data-action": "rename" }, false);
  btn.addEventListener("click", () => {
    const h1 = document.getElementById("pageTitle");
    const row = btn.parentElement;
    if (!h1 || !row) return;
    const input = h("input", { type: "text", class: "title-input", "data-home": "title-input", "aria-label": "Ticket title", maxlength: "300" });
    input.value = d.ticket.title || d.meta.title || "";
    const save = iconButton(icon("check", 14), "Save", { class: "small", "data-action": "save-title" });
    const cancel = iconButton(icon("close", 14), "Cancel", { class: "secondary small", "data-action": "cancel-title" });
    const editor = h("div", { class: "title-editor" }, input, save, cancel);
    row.replaceWith(editor);
    input.focus();
    input.select();
    const close = () => { editor.replaceWith(row); btn.focus(); };
    const commit = async () => {
      save.disabled = true;
      const res = await send<{ meta: TicketMeta; ticket: StoredSession }>("tb:tickets:set-title", { id: d.id, title: input.value });
      save.disabled = false;
      if (!res.ok || !res.meta) { announce(res.ok ? "Couldn't rename it" : res.error || "Couldn't rename it"); return; }
      d.meta = res.meta;
      if (res.ticket) d.ticket = res.ticket;
      if (state.tickets) state.tickets = state.tickets.map((t) => (t.id === d.id ? res.meta : t));
      h1.textContent = d.ticket.title || displayTitle(d.meta);
      close();
      announce("Renamed");
    };
    save.addEventListener("click", () => { void commit(); });
    cancel.addEventListener("click", close);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); void commit(); }
      if (e.key === "Escape") { e.preventDefault(); close(); }
    });
  });
  return btn;
}

interface MenuItem { label: string; sub?: string; action: string; run: () => void }

/** A button that opens a small menu (Escape and outside clicks close it). */
function dropMenu(btn: HTMLButtonElement, items: MenuItem[], hint?: string): HTMLElement {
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

/**
 * Send to agent (owner, 2026-12-01: open the app, like Jam). Claude Code gets
 * the replay saved to Downloads and a short prompt naming it, so the agent
 * reads the whole report through TraceBug's MCP server (the prompt carries the
 * one-line setup too). The link opens first: browsers only let a page open an
 * app straight from a click. Chats get the report text; it is also copied.
 */
function sendToAgent(d: Detail, exportBtn: HTMLButtonElement): HTMLElement {
  const btn = h("button", { type: "button", class: "secondary", "data-action": "send-agent", title: "Send this ticket to an AI agent" },
    icon("sparkle"), h("span", { class: "btn-label", text: "Send to agent" }), icon("chevron", 14));
  const chatPrompt = () => d.report ? generateAIPrompt(d.report, { reporterNotes: d.ticket.description || undefined }) : "";
  const viaChat = (open: (p: string) => unknown, where: string) => () => {
    const p = chatPrompt();
    if (!p) { announce("This ticket's data couldn't be read."); return; }
    open(p);
    void copyText(p).then((ok) => announce(ok ? `Opened ${where}; the report is also on your clipboard` : `Opened ${where}`));
  };
  return dropMenu(btn, [
    { label: "Claude Code", sub: "terminal", action: "agent-claude-code", run: () => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const file = `tracebug-replay-${d.id.slice(0, 8)}-${stamp}.html`;
      openInClaudeCode(generateMcpPrompt(file));
      void exportTicket(d.id, exportBtn, file).then((name) => announce(name ? "Opened Claude Code; the report is in Downloads" : "Opened Claude Code, but the export failed"));
    } },
    { label: "Claude", sub: "desktop app", action: "agent-claude-app", run: viaChat(openInClaudeApp, "the Claude app") },
    { label: "Claude", sub: "web", action: "agent-claude-web", run: viaChat(openInClaude, "claude.ai") },
    { label: "ChatGPT", sub: "web", action: "agent-chatgpt", run: viaChat(openInChatGPT, "ChatGPT") },
    { label: "Copy prompt", action: "copy-agent", run: () => { void copyForAgent(d); } },
  ], CLAUDE_CODE_HINT);
}

/** More exports: the ticket's .md report and AI report (.html), like the ticket has. */
function moreExports(d: Detail): HTMLElement {
  const btn = iconButton(icon("chevron", 14), "More exports", { class: "secondary icon-only-sm", "data-action": "more-exports", "aria-haspopup": "menu", "aria-expanded": "false" }, false);
  const menu = h("div", { class: "menu", role: "menu", "data-home": "export-menu", hidden: true });
  const item = (label: string, action: string, run: () => void) => {
    const b = h("button", { type: "button", role: "menuitem", class: "menu-item", "data-action": action, text: label });
    b.addEventListener("click", () => { close(); try { run(); announce(`${label} downloaded`); } catch { announce("Export failed"); } });
    menu.appendChild(b);
  };
  const report = () => { const r = ticketReport(d.ticket); return r; };
  item("Report (.md)", "export-md", () => { exportReportAsMarkdown(report(), { reporterNotes: d.ticket.description || undefined }); });
  item("AI report (.html)", "export-ai", () => { exportReportAsAiHtml(report(), { reporterNotes: d.ticket.description || undefined }); });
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
    (menu.firstElementChild as HTMLElement | null)?.focus();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
  });
  const wrap = h("div", { class: "menu-wrap" }, btn, menu);
  return wrap;
}

function statusChip(m: TicketMeta): HTMLElement {
  const s = statusOf(m);
  return h("span", { class: `status-chip st-${s}`, "data-home": "status-chip", "data-status": s, text: statusLabel(s) });
}

/** The ticket's status, changed in place (the worker writes it). */
function statusPicker(d: Detail): HTMLElement {
  const sel = h("select", { class: "status-select", "data-home": "status-select", "aria-label": "Status" });
  const cur = statusOf(d.meta);
  for (const s of STATUSES) {
    const o = h("option", { value: s.id, text: s.label });
    if (s.id === cur) o.selected = true;
    sel.appendChild(o);
  }
  sel.dataset.status = cur;
  sel.addEventListener("change", async () => {
    const want = sel.value as TicketStatus;
    sel.disabled = true;
    const res = await send<{ meta: TicketMeta }>("tb:tickets:set-status", { id: d.id, status: want });
    sel.disabled = false;
    if (res.ok && res.meta) {
      d.meta = res.meta;
      sel.dataset.status = want;
      if (state.tickets) state.tickets = state.tickets.map((t) => (t.id === d.id ? res.meta : t));
      announce(`Status: ${statusLabel(want)}`);
    } else {
      sel.value = statusOf(d.meta);
      announce(res.ok ? "Couldn't change the status" : res.error || "Couldn't change the status");
    }
  });
  return h("label", { class: "status-label" }, h("span", { class: "sr-only", text: "Status" }), sel);
}

function issueBadge(meta: TicketMeta): HTMLElement | null {
  const link = issueLink(meta.issue);
  if (!link) return null;
  const name = link.tracker === "jira" ? "Jira" : link.tracker === "linear" ? "Linear" : "GitHub";
  return h("a", {
    class: "issue-badge", href: link.url, target: "_blank", rel: "noopener noreferrer",
    "data-home": "issue-badge", title: `Open the ${name} issue`, text: `${name} ${link.ref}`,
  });
}

async function copyForAgent(d: Detail): Promise<void> {
  if (!d.report) { announce("This ticket's data couldn't be read."); return; }
  const text = generateAIPrompt(d.report, { reporterNotes: d.ticket.description || undefined });
  announce((await copyText(text)) ? "Report copied for your agent" : "Your browser blocked the copy.");
}

function showIssueNote(...children: Child[]): void {
  const el = content.querySelector<HTMLElement>('[data-home="issue-note"]');
  if (!el) return;
  el.textContent = "";
  for (const c of children) if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  el.hidden = children.length === 0;
}

// ── Share link: a secret Gist (competitor gap "share without a server") ─────
// Stored by GitHub in the user's own account, never by TraceBug. Asked first:
// a secret Gist isn't listed, but anyone with the link can open it.

function askShare(d: Detail, btn: HTMLButtonElement): void {
  const go = h("button", { type: "button", "data-action": "share-gist-go", text: "Create link" }) as HTMLButtonElement;
  const cancel = h("button", { type: "button", class: "secondary", text: "Cancel" });
  cancel.addEventListener("click", () => { showIssueNote(); btn.focus(); });
  go.addEventListener("click", () => { void shareGist(d, go); });
  showIssueNote(
    "Creates a secret Gist in your GitHub with this report's .html replay. It isn't listed anywhere, but anyone with the link can open it, with everything the report holds. ",
    h("span", { class: "actions" }, go, cancel));
  go.focus();
}

async function shareGist(d: Detail, go: HTMLButtonElement): Promise<void> {
  if (!d.report) { announce("This ticket's data couldn't be read."); return; }
  go.disabled = true;
  go.textContent = "Creating…";
  let content = "";
  try { content = await (await buildReplayBlob(d.ticket, ticketReport(d.ticket), {})).text(); } catch { /* reported below */ }
  if (!content) { showIssueNote("Couldn't build the report. Try Export .html instead."); return; }
  const res = await send<{ url: string }>("tb:home:share-gist", { filename: `tracebug-report-${d.id.slice(0, 8).replace(/[^\w-]/g, "")}.html`, content });
  if (!res.ok) {
    const connect = res.code === "not_connected" || res.code === "no_gist"
      ? h("a", { href: "options.html#integrations:token=github", text: "GitHub in Settings" }) : null;
    showIssueNote(`${res.error || "Couldn't create the Gist."} `, connect);
    announce(res.error || "Couldn't create the Gist.");
    return;
  }
  if (typeof res.url !== "string" || !/^https:\/\/gist\.github\.com\//.test(res.url)) {
    showIssueNote("GitHub didn't return the Gist's link.");
    return;
  }
  showIssueNote("Secret Gist created. Whoever opens it: Raw → save the page → open the file in a browser to replay. ",
    copyRow("Share link", res.url, "share-link"),
    h("a", { href: res.url, target: "_blank", rel: "noopener noreferrer", text: "Open the Gist" }));
  announce("Share link created");
}

/** The tracker Create starts on: the default connection when it files issues, else GitHub. */
async function createTarget(): Promise<"github" | "linear" | "jira"> {
  const st = await ask<{ summary?: { defaultId?: string | null } } | null>({ type: "tb:tracker:status" }).catch(() => null);
  const id = st && st.summary ? st.summary.defaultId : null;
  return id === "linear" || id === "jira" ? id : "github";
}

const ATTACH_FILE = 20 * 1024 * 1024;
const ATTACH_TOTAL = 28 * 1024 * 1024;

/** Jira and Linear upload files: the screenshots and the replay .html, within the bridge's caps. */
async function uploadAttachments(d: Detail, report: BugReport): Promise<IssueAttachment[]> {
  const out: IssueAttachment[] = [];
  let total = 0;
  for (const s of (d.ticket.screenshots || []).slice(0, 5)) {
    const one = firstShotAttachment([s])[0];
    if (!one) continue;
    const bytes = Math.floor(one.data.length * 3 / 4);
    if (total + bytes > ATTACH_TOTAL) continue;
    total += bytes;
    out.push(one);
  }
  try {
    const blob = await buildReplayBlob(d.ticket, report, {});
    if (blob.size <= ATTACH_FILE && total + blob.size <= ATTACH_TOTAL) {
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      out.push({ name: `tracebug-report-${d.ticket.sessionId.slice(0, 8)}.html`, type: "text/html", data });
    }
  } catch { /* the issue is still filed without the report */ }
  return out;
}

async function createIssue(d: Detail, btn: HTMLButtonElement): Promise<void> {
  if (!d.report) { announce("This ticket's data couldn't be read."); return; }
  const report = ticketReport(d.ticket, true);
  btn.disabled = true;
  const tracker = await createTarget();
  const files = tracker === "github" ? firstShotAttachment(d.ticket.screenshots) : await uploadAttachments(d, report);
  // Markdown for GitHub/Linear and Jira's wiki markup: the panel can switch tracker.
  const payload: Record<string, unknown> = { title: issueTitle(report), body: issueBody(report), wiki: jiraIssueWiki(report) };
  if (files.length) payload.attachments = files;
  const inPage = panelCapable();
  const res = await send<{ pending: boolean; panel?: { id: string; nonce: string } | null }>(
    "tb:home:create-issue", { ticketId: d.id, payload, panel: inPage, tracker });
  btn.disabled = false;
  if (res.ok && res.panel && typeof res.panel.id === "string" && typeof res.panel.nonce === "string") {
    // On the page (Chrome): the Create panel slides in over Home.
    showIssueNote();
    const { id, nonce } = res.panel;
    openIssuePanel(id, nonce, {
      opener: btn,
      onClose: () => { void refresh(); },
      onFallback: () => {
        // The frame didn't come up: the worker opens its window instead.
        void fallbackToWindow(id, nonce);
      },
    });
    announce("Create issue panel opened");
    return;
  }
  if (res.ok) {
    showIssueNote("Pick where it goes and press Create in the TraceBug window. The issue link shows here afterwards.");
    announce("Opened the Create issue window");
    return;
  }
  if (res.code === "not_connected") {
    const name = tracker === "jira" ? "Jira" : tracker === "linear" ? "Linear" : "GitHub";
    const where = tracker === "github" ? "connect=github" : `token=${tracker}`;
    showIssueNote(`${name} isn't connected yet. `,
      h("a", { href: `options.html#integrations:${where}`, "data-home": `connect-${tracker}`, text: `Connect ${name} in Settings` }), ".");
    announce(`Connect ${name} first`);
    return;
  }
  showIssueNote(res.error || "Couldn't start the issue.");
  announce(res.error || "Couldn't start the issue.");
}

/** The panel frame never loaded: ask the worker for its window instead. */
async function fallbackToWindow(id: string, nonce: string): Promise<void> {
  const res = await ask<{ ok?: boolean; error?: string }>({ type: "tb:panel:fallback", id, nonce });
  if (res && res.ok) showIssueNote("Pick where it goes and press Create in the TraceBug window. The issue link shows here afterwards.");
  else showIssueNote((res && res.error) || "Couldn't open the Create issue window.");
}

/** Back on Home after the Create window: show the new issue's badge. */
function refreshDetailIssue(): void {
  const d = detail;
  if (!d || !state.tickets) return;
  const m = state.tickets.find((t) => t.id === d.id);
  if (!m || !issueLink(m.issue) || issueLink(d.meta.issue)?.url === issueLink(m.issue)?.url) return;
  d.meta = m;
  const slot = content.querySelector<HTMLElement>('[data-home="issue-slot"]');
  if (slot) { slot.textContent = ""; const b = issueBadge(m); if (b) slot.appendChild(b); }
  showIssueNote();
}


// ── Router and boot ─────────────────────────────────────────────────────────
async function route(focus = true): Promise<void> {
  const r = parseRoute(location.hash);
  const nav = r.view === "capture" ? "captures" : r.view;
  document.querySelectorAll<HTMLElement>("[data-nav]").forEach((a) => {
    if (a.dataset.nav === nav) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const current = (v: string) => () => parseRoute(location.hash).view === v;
  if (r.view === "capture") {
    document.title = "TraceBug Home — capture";
    await renderCapture(r.id, r.tab);
  } else if (r.view !== "captures") {
    detail = null;
    document.title = `TraceBug Home — ${SECTION_TITLES[r.view]}`;
    if (r.view === "audits") await renderAudits(content, current("audits"));
    else if (r.view === "connections") renderConnections(content);
    else if (r.view === "usage") await renderUsage(content, current("usage"), () => { void loadTickets(); });
    else if (r.view === "share") renderShare(content);
    else if (r.view === "help") renderHelp(content);
    else await renderAccount(content, current("account"));
  } else {
    detail = null;
    document.title = "TraceBug Home";
    renderCaptures();
  }
  if (focus) document.getElementById("pageTitle")?.focus({ preventScroll: false });
  void renderChecklist(DEMO_URL, state.tickets ? state.tickets.length : 0);
}

async function refresh(): Promise<void> {
  await loadTickets();
  const v = parseRoute(location.hash).view;
  if (v === "captures") rerenderGridOnly();
  else if (v === "capture") refreshDetailIssue();
}

/** Back from another tab (a sign-in, an audit): redraw the section's numbers. */
function refreshSection(): void {
  const v = parseRoute(location.hash).view;
  const current = () => parseRoute(location.hash).view === v;
  if (v === "audits") void renderAudits(content, current);
  else if (v === "usage") void renderUsage(content, current, () => { void loadTickets(); });
  else if (v === "account") void renderAccount(content, current);
}

function applyTheme(): void {
  let v = "auto";
  try { v = localStorage.getItem(THEME_KEY) || "auto"; } catch { /* storage blocked */ }
  if (v === "light" || v === "dark") document.documentElement.setAttribute("data-theme", v);
  else document.documentElement.removeAttribute("data-theme");
}

export async function startHome(): Promise<void> {
  content = document.getElementById("content") as HTMLElement;
  countEl = document.getElementById("navCount");
  applyTheme();
  window.addEventListener("storage", (e) => { if (e.key === THEME_KEY) applyTheme(); });
  window.addEventListener("hashchange", () => { void route(); });
  // Tickets saved in another tab: pick them up when Home is looked at again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    void refresh();
    refreshSection();
    void renderChecklist(DEMO_URL, state.tickets ? state.tickets.length : 0);
  });
  window.addEventListener("focus", () => { void refresh(); });
  renderCaptures();
  await loadTickets();
  await route(false);
}
