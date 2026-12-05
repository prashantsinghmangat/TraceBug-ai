// ── Home: the Captures list as data (ADR 011) ──────────────────────────────
// Pure functions over the store's card data, so filtering, search and sorting
// are tested without a browser. app.ts renders what these return.
// ─────────────────────────────────────────────────────────────────────────────

import type { TicketMeta } from "../ticket-store-client";

export type DateRange = "all" | "today" | "7d" | "30d";

export type TicketStatus = NonNullable<TicketMeta["status"]>;

/** Workflow order (owner, 2026-12-01). */
export const STATUSES: readonly { id: TicketStatus; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "in_progress", label: "In progress" },
  { id: "dev_done", label: "Dev done" },
  { id: "qa_ready", label: "QA ready" },
  { id: "uat_ready", label: "UAT ready" },
  { id: "closed", label: "Closed" },
];

export function statusOf(m: Pick<TicketMeta, "status">): TicketStatus {
  return STATUSES.some((s) => s.id === m.status) ? (m.status as TicketStatus) : "open";
}

export function statusLabel(id: string): string {
  return STATUSES.find((s) => s.id === id)?.label || "Open";
}

export interface CaptureFilter {
  /** An origin, or "" for every site. */
  site: string;
  /** A status, or "" for any. */
  status?: TicketStatus | "";
  date: DateRange;
  /** Free text: matched against title, site, page URL and error. */
  query: string;
  /** Only tickets with this repeated error (errorKey), or "" for all. */
  group?: string;
  /** Order of the grid. Default newest first. */
  sort?: CaptureSort;
}

export type CaptureSort = "newest" | "oldest" | "status" | "site";
export const SORTS: readonly { id: CaptureSort; label: string }[] = [
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "status", label: "By status" },
  { id: "site", label: "By site" },
];

export const DEFAULT_FILTER: CaptureFilter = { site: "", date: "all", query: "" };

const DAY = 24 * 60 * 60 * 1000;

/** When a ticket counts as "made": its last change, else when it was saved. */
export function captureTime(m: TicketMeta): number {
  return m.updatedAt || m.savedAt || m.createdAt || 0;
}

/** The start of the window a range covers, or 0 for no limit. */
export function rangeStart(range: DateRange, now: number): number {
  if (range === "today") {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (range === "7d") return now - 7 * DAY;
  if (range === "30d") return now - 30 * DAY;
  return 0;
}

/** "app.example.com" from "https://app.example.com"; the input if it isn't a URL. */
export function hostOf(origin: string): string {
  try { return new URL(origin).host || origin; } catch { return origin; }
}

/** Matching tickets, newest first. Never mutates the input. */
export function filterCaptures(list: readonly TicketMeta[], f: CaptureFilter, now: number): TicketMeta[] {
  const from = rangeStart(f.date, now);
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return list
    .filter((m) => !f.site || m.origin === f.site)
    .filter((m) => !f.status || statusOf(m) === f.status)
    .filter((m) => !from || captureTime(m) >= from)
    .filter((m) => {
      if (!words.length) return true;
      const hay = [m.title, hostOf(m.origin), m.url || "", m.errorSummary].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .filter((m) => !f.group || errorKey(m) === f.group)
    .slice()
    .sort(sorter(f.sort || "newest"));
}

function sorter(sort: CaptureSort): (a: TicketMeta, b: TicketMeta) => number {
  const newest = (a: TicketMeta, b: TicketMeta) => captureTime(b) - captureTime(a);
  if (sort === "oldest") return (a, b) => -newest(a, b);
  if (sort === "status") {
    const rank = (m: TicketMeta) => STATUSES.findIndex((x) => x.id === statusOf(m));
    return (a, b) => rank(a) - rank(b) || newest(a, b);
  }
  if (sort === "site") return (a, b) => hostOf(a.origin).localeCompare(hostOf(b.origin)) || newest(a, b);
  return newest;
}

/** How many tickets in each status, in workflow order (zeros included). */
export function statusCounts(list: readonly TicketMeta[]): { id: TicketStatus; label: string; count: number }[] {
  return STATUSES.map((s) => ({ ...s, count: list.filter((m) => statusOf(m) === s.id).length }));
}

/**
 * The same bug filed more than once: tickets whose error reads the same once
 * numbers, ids and quotes are taken out. "" when a ticket has no error.
 */
export function errorKey(m: Pick<TicketMeta, "errorSummary">): string {
  const e = (m.errorSummary || "").trim().toLowerCase();
  if (!e || /^no errors?\b/.test(e)) return "";
  return e
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/["'`][^"'`]{0,80}["'`]/g, "<str>")
    .replace(/\b[0-9a-f]{8,}\b/g, "<id>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .slice(0, 160);
}

/** errorKey → how many tickets share it (only keys seen 2+ times). */
export function repeatGroups(list: readonly TicketMeta[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of list) { const k = errorKey(m); if (k) counts.set(k, (counts.get(k) || 0) + 1); }
  for (const [k, n] of counts) if (n < 2) counts.delete(k);
  return counts;
}

/** Closed tickets last touched more than `days` ago (Usage's clean-up). */
export function staleClosed(list: readonly TicketMeta[], days: number, now: number): TicketMeta[] {
  const before = now - days * DAY;
  return list.filter((m) => statusOf(m) === "closed" && (m.statusAt || m.updatedAt || 0) < before);
}

/** Every site with tickets, most tickets first, then by name. */
export function siteOptions(list: readonly TicketMeta[]): { origin: string; host: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const m of list) counts.set(m.origin, (counts.get(m.origin) || 0) + 1);
  return [...counts.entries()]
    .map(([origin, count]) => ({ origin, host: hostOf(origin), count }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

export function formatSize(bytes: number): string {
  if (!(bytes > 0)) return "";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** "3 events · 1 shot · 187 KB", or a plain note when there's nothing. */
export function statsLine(m: Pick<TicketMeta, "eventsCount" | "shotsCount" | "size"> & { video?: TicketMeta["video"] }): string {
  const parts: string[] = [];
  if (m.eventsCount > 0) parts.push(`${m.eventsCount} event${m.eventsCount === 1 ? "" : "s"}`);
  if (m.shotsCount > 0) parts.push(`${m.shotsCount} shot${m.shotsCount === 1 ? "" : "s"}`);
  if (m.video) parts.push(`video${m.video.sizeBytes ? " " + formatSize(m.video.sizeBytes) : ""}`);
  const size = formatSize(m.size);
  if (size) parts.push(size);
  return parts.length ? parts.join(" · ") : "No events or screenshots";
}

/** "Today 14:05", "Yesterday 09:12", or "3 Nov 2026". */
export function formatWhen(ts: number, now: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = rangeStart("today", now);
  if (ts >= today) return `Today ${time}`;
  if (ts >= today - DAY) return `Yesterday ${time}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

/** The title a card shows. */
export function displayTitle(m: Pick<TicketMeta, "title" | "errorSummary">): string {
  return m.title || m.errorSummary || "Untitled ticket";
}

/** Home's routes: the grid, or one capture. */
export type SectionView = "tests" | "audits" | "connections" | "usage" | "account" | "share" | "help";
export const SECTION_VIEWS: readonly SectionView[] = ["tests", "audits", "connections", "usage", "account", "share", "help"];
export type Route = { view: "captures" } | { view: SectionView } | { view: "capture"; id: string; tab?: string } | { view: "test"; id: string };

/** `#capture/<id>` or `#capture/<id>/<tab>`. The id is URI-encoded, so it
 *  never contains a slash; the tab is checked by the view. */
export function parseRoute(hash: string): Route {
  const h = (hash || "").replace(/^#/, "");
  if ((SECTION_VIEWS as readonly string[]).includes(h)) return { view: h as SectionView };
  const t = /^test\/([^/]+)$/.exec(h);
  if (t) {
    try { return { view: "test", id: decodeURIComponent(t[1]) }; } catch { /* fall through */ }
  }
  const m = /^capture\/([^/]+)(?:\/([a-z]+))?$/.exec(h);
  if (m) {
    try {
      const id = decodeURIComponent(m[1]);
      return m[2] ? { view: "capture", id, tab: m[2] } : { view: "capture", id };
    } catch { /* fall through */ }
  }
  return { view: "captures" };
}

/** `#test/<id>`: one saved test (ADR 013). */
export function testHash(id: string): string {
  return `#test/${encodeURIComponent(id)}`;
}

export function captureHash(id: string, tab?: string): string {
  return `#capture/${encodeURIComponent(id)}${tab && tab !== "info" ? "/" + tab : ""}`;
}
