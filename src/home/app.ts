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
import { generateAIPrompt } from "../exporters/ai-prompt";
import { MCP_SETUP } from "../exporters/agent-setup";
import { issueTitle, issueBody } from "../integrations/tracker-client";
import { copyText } from "../agent-handoff";
import {
  DETAIL_TABS, isDetailTab, offset, consoleRows, filterConsole, networkRows, filterNetwork, actionRows,
  agentPrompt, firstShotAttachment, issueLink,
  type DetailTab, type ConsoleFilter, type NetworkFilter,
} from "./detail";
import { renderAudits, renderConnections, renderUsage, renderAccount, renderShare, renderChecklist, setChecklistFlag } from "./sections";
import { send, h, safeHttpUrl, announce, section, copyRow, type Child } from "./dom";
import {
  DEFAULT_FILTER, filterCaptures, siteOptions, statsLine, formatWhen, formatSize, displayTitle,
  hostOf, captureTime, parseRoute, captureHash, type CaptureFilter, type DateRange,
} from "./model";

const THEME_KEY = "tracebug_popup_theme";
const DEMO_URL = "https://tracebug.dev/try.html?utm_source=home";
const SECTION_TITLES = { audits: "Site Audits", connections: "Connections", usage: "Usage", account: "Account", share: "Share TraceBug" } as const;

// ── State ───────────────────────────────────────────────────────────────────
interface State {
  tickets: TicketMeta[] | null;
  loadError: string;
  filter: CaptureFilter;
}
const state: State = { tickets: null, loadError: "", filter: { ...DEFAULT_FILTER } };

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

/** Resolves to the file name, or "" if the export failed. */
async function exportTicket(id: string, btn: HTMLButtonElement): Promise<string> {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Exporting…";
  let name = "";
  try {
    const got = await loadTicket(id);
    if (!got) throw new Error("not found");
    const report = ticketReport(got.ticket);
    report.video = undefined;
    name = (await exportSessionAsHtml(got.ticket, report, { includeVideo: false })).filename;
    announce("Replay exported (.html)");
  } catch {
    announce("Export failed");
  }
  btn.disabled = false;
  btn.textContent = label;
  return name;
}

/** Two clicks: the first arms, the second deletes. Resolves true if deleted. */
async function armedDelete(id: string, btn: HTMLButtonElement): Promise<boolean> {
  if (btn.dataset.armed !== "true") {
    btn.dataset.armed = "true";
    btn.textContent = "Click again to delete";
    btn.classList.add("danger");
    btn.classList.remove("secondary");
    setTimeout(() => {
      if (!btn.isConnected || btn.dataset.armed !== "true") return;
      btn.dataset.armed = "false";
      btn.textContent = "Delete";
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

// ── Captures grid ───────────────────────────────────────────────────────────
function renderCaptures(): void {
  content.textContent = "";
  const head = h("div", { class: "sec-head" },
    h("h1", { text: "Captures", tabindex: "-1", id: "pageTitle" }),
    h("p", { text: "Every ticket you saved with TraceBug, from every site. Kept in this browser only." }),
  );
  content.appendChild(head);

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

  const shown = filterCaptures(state.tickets, state.filter, Date.now());
  const summary = h("p", { class: "muted result-count", "data-home": "result-count", "aria-live": "polite" });
  summary.textContent = shown.length === state.tickets.length
    ? `${shown.length} ticket${shown.length === 1 ? "" : "s"}`
    : `${shown.length} of ${state.tickets.length} tickets`;
  content.appendChild(summary);

  if (shown.length === 0) {
    const clear = h("button", { type: "button", class: "secondary", text: "Clear filters" });
    clear.addEventListener("click", () => { state.filter = { ...DEFAULT_FILTER }; renderCaptures(); });
    content.appendChild(h("div", { class: "card empty-state", "data-home": "no-match" },
      h("p", { text: "No tickets match these filters." }), clear));
    return;
  }

  const grid = h("ul", { class: "grid", "data-home": "grid", "aria-label": "Saved tickets" });
  for (const m of shown) grid.appendChild(renderCard(m));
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

  return h("div", { class: "filters", role: "search" }, search, site, date);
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

function renderCard(m: TicketMeta): HTMLElement {
  const title = displayTitle(m);
  const thumb = h("div", { class: "thumb", "aria-hidden": "true" });
  if (m.thumbnail && m.thumbnail.startsWith("data:image/")) {
    thumb.appendChild(h("img", { src: m.thumbnail, alt: "", loading: "lazy" }));
  } else {
    thumb.textContent = "📋";
  }
  const open = h("a", { class: "card-title", href: captureHash(m.id), text: title, title });
  const exportBtn = h("button", { type: "button", class: "secondary small", "data-action": "export", text: "Export" });
  const delBtn = h("button", { type: "button", class: "secondary small", "data-action": "delete", text: "Delete" });
  exportBtn.addEventListener("click", () => { void exportTicket(m.id, exportBtn); });
  delBtn.addEventListener("click", async () => {
    if (await armedDelete(m.id, delBtn)) renderCaptures();
  });
  const li = h("li", { class: "capture card", "data-id": m.id },
    thumb,
    h("div", { class: "capture-body" },
      open,
      h("div", { class: "capture-site", text: hostOf(m.origin) }),
      h("div", { class: "capture-meta" }, formatWhen(captureTime(m), Date.now()), " · ", statsLine(m)),
      m.screenshotsDropped ? h("div", { class: "warn-text", text: "Saved without screenshots (storage was full)" }) : null,
      issueBadge(m),
    ),
    h("div", { class: "capture-actions" }, exportBtn, delBtn),
  );
  return li;
}

// ── One capture ─────────────────────────────────────────────────────────────
// Head (title, Create GitHub issue, Copy for agent, Export, Open site, Delete),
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

  const issueBtn = h("button", { type: "button", class: "secondary", "data-action": "create-issue", text: "Create GitHub issue" });
  issueBtn.addEventListener("click", () => { void createIssue(d, issueBtn); });
  const agentBtn = h("button", { type: "button", class: "secondary", "data-action": "copy-agent", text: "Copy for agent" });
  agentBtn.addEventListener("click", () => { void copyForAgent(d); });
  const exportBtn = h("button", { type: "button", "data-action": "export", text: "Export .html" });
  exportBtn.addEventListener("click", () => { void exportTicket(id, exportBtn); });
  const delBtn = h("button", { type: "button", class: "secondary", "data-action": "delete", text: "Delete" });
  delBtn.addEventListener("click", async () => {
    if (await armedDelete(id, delBtn)) location.hash = "";
  });
  const openSite = link
    ? h("a", { class: "btn secondary", href: link, target: "_blank", rel: "noopener noreferrer", "data-action": "open-site", text: "Open site" })
    : null;

  content.appendChild(h("div", { class: "detail-head", "data-home": "detail" },
    h("div", { class: "detail-title" },
      h("h1", { text: title, tabindex: "-1", id: "pageTitle" }),
      h("p", { class: "muted" }, hostOf(meta.origin), " · ", formatWhen(captureTime(meta), Date.now()), " · ", statsLine(meta)),
      h("div", { "data-home": "issue-slot" }, issueBadge(meta)),
    ),
    h("div", { class: "actions" }, exportBtn, issueBtn, agentBtn, openSite, delBtn),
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

function renderInfo(panel: HTMLElement, d: Detail): void {
  const { meta, ticket, report } = d;
  const errorText = ticket.errorSummary || ticket.errorMessage || "";
  if (report?.summary || errorText) {
    panel.appendChild(section("Summary",
      report?.summary ? h("p", { text: report.summary }) : null,
      errorText ? h("pre", { class: "error-box", text: errorText }) : null));
  }
  if (ticket.description) panel.appendChild(section("Description", h("p", { class: "pre", text: ticket.description })));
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

/** A row of toggle buttons (aria-pressed) that re-renders the tab. */
function segmented<T extends string>(label: string, options: [T, string][], value: T, set: (v: T) => void): HTMLElement {
  const g = h("div", { class: "seg", role: "group", "aria-label": label });
  for (const [v, text] of options) {
    const b = h("button", { type: "button", class: "seg-btn", "data-filter": v, "aria-pressed": v === value ? "true" : "false", text });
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
  const picker = segmented<string>("Your coding agent", tools.map(([k, v]) => [k, v.label] as [string, string]), d.agentTool, (v) => { d.agentTool = v; });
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

function issueBadge(meta: TicketMeta): HTMLElement | null {
  const link = issueLink(meta.issue);
  if (!link) return null;
  return h("a", {
    class: "issue-badge", href: link.url, target: "_blank", rel: "noopener noreferrer",
    "data-home": "issue-badge", title: "Open the GitHub issue", text: `GitHub ${link.ref}`,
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

async function createIssue(d: Detail, btn: HTMLButtonElement): Promise<void> {
  if (!d.report) { announce("This ticket's data couldn't be read."); return; }
  const report = ticketReport(d.ticket, true);
  const files = firstShotAttachment(d.ticket.screenshots);
  const payload: Record<string, unknown> = { title: issueTitle(report, true), body: issueBody(report, true) };
  if (files.length) payload.attachments = files;
  btn.disabled = true;
  const res = await send<{ pending: boolean }>("tb:home:create-issue", { ticketId: d.id, payload });
  btn.disabled = false;
  if (res.ok) {
    showIssueNote("Pick the repository and press Create in the TraceBug window. The issue link shows here afterwards.");
    announce("Opened the Create issue window");
    return;
  }
  if (res.code === "not_connected") {
    showIssueNote("GitHub isn't connected yet. ",
      h("a", { href: "options.html#integrations:connect=github", "data-home": "connect-github", text: "Connect GitHub in Settings" }), ".");
    announce("Connect GitHub first");
    return;
  }
  showIssueNote(res.error || "Couldn't start the issue.");
  announce(res.error || "Couldn't start the issue.");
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
    else if (r.view === "usage") await renderUsage(content, current("usage"));
    else if (r.view === "share") renderShare(content);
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
  else if (v === "usage") void renderUsage(content, current);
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
