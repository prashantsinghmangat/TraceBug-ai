// Home (ADR 011): the Captures list's filtering, search, sorting and routes.
import { describe, it, expect } from "vitest";
import {
  filterCaptures, siteOptions, statsLine, formatSize, displayTitle, hostOf, parseRoute, captureHash,
  rangeStart, DEFAULT_FILTER,
} from "../src/home/model";
import type { TicketMeta } from "../src/ticket-store-client";

const NOW = new Date(2026, 11, 1, 15, 0, 0).getTime();
const DAY = 86400000;

function meta(id: string, extra: Partial<TicketMeta> = {}): TicketMeta {
  return {
    id, origin: "https://a.example.com", title: id, errorSummary: "", url: "https://a.example.com/page",
    createdAt: NOW - DAY, updatedAt: NOW - DAY, savedAt: NOW - DAY, eventsCount: 0, shotsCount: 0, size: 0,
    screenshotsDropped: false, thumbnail: "", ...extra,
  };
}

const list = [
  meta("old", { updatedAt: NOW - 40 * DAY }),
  meta("week", { updatedAt: NOW - 3 * DAY, origin: "https://b.example.org", url: "https://b.example.org/checkout" }),
  meta("today", { updatedAt: NOW - 60000, title: "Login button broken", errorSummary: "TypeError: x is undefined" }),
  meta("b2", { updatedAt: NOW - 10 * DAY, origin: "https://b.example.org" }),
];

describe("filterCaptures", () => {
  it("lists everything newest first by default", () => {
    expect(filterCaptures(list, DEFAULT_FILTER, NOW).map((m) => m.id)).toEqual(["today", "week", "b2", "old"]);
  });

  it("does not reorder the input", () => {
    const copy = list.map((m) => m.id);
    filterCaptures(list, DEFAULT_FILTER, NOW);
    expect(list.map((m) => m.id)).toEqual(copy);
  });

  it("filters by site", () => {
    expect(filterCaptures(list, { ...DEFAULT_FILTER, site: "https://b.example.org" }, NOW).map((m) => m.id)).toEqual(["week", "b2"]);
  });

  it("filters by date range", () => {
    expect(filterCaptures(list, { ...DEFAULT_FILTER, date: "today" }, NOW).map((m) => m.id)).toEqual(["today"]);
    expect(filterCaptures(list, { ...DEFAULT_FILTER, date: "7d" }, NOW).map((m) => m.id)).toEqual(["today", "week"]);
    expect(filterCaptures(list, { ...DEFAULT_FILTER, date: "30d" }, NOW).map((m) => m.id)).toEqual(["today", "week", "b2"]);
  });

  it("searches title, site, page URL and error, every word, any case", () => {
    const q = (query: string) => filterCaptures(list, { ...DEFAULT_FILTER, query }, NOW).map((m) => m.id);
    expect(q("login")).toEqual(["today"]);
    expect(q("TYPEERROR")).toEqual(["today"]);
    expect(q("checkout")).toEqual(["week"]);
    expect(q("example.org")).toEqual(["week", "b2"]);
    expect(q("login checkout")).toEqual([]);
    expect(q("   ")).toHaveLength(4);
  });

  it("combines filters", () => {
    expect(filterCaptures(list, { site: "https://b.example.org", date: "7d", query: "" }, NOW).map((m) => m.id)).toEqual(["week"]);
  });

  it("copes with tickets saved before url was recorded", () => {
    const noUrl = [meta("x", { url: undefined })];
    expect(filterCaptures(noUrl, { ...DEFAULT_FILTER, query: "x" }, NOW)).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("siteOptions counts tickets per site, most first", () => {
    expect(siteOptions(list)).toEqual([
      { origin: "https://a.example.com", host: "a.example.com", count: 2 },
      { origin: "https://b.example.org", host: "b.example.org", count: 2 },
    ]);
  });

  it("hostOf keeps the port and tolerates junk", () => {
    expect(hostOf("http://localhost:4231")).toBe("localhost:4231");
    expect(hostOf("not a url")).toBe("not a url");
  });

  it("statsLine and formatSize", () => {
    expect(statsLine({ eventsCount: 1, shotsCount: 2, size: 2048 })).toBe("1 event · 2 shots · 2 KB");
    expect(statsLine({ eventsCount: 0, shotsCount: 0, size: 0 })).toBe("No events or screenshots");
    expect(formatSize(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(formatSize(10)).toBe("1 KB");
  });

  it("displayTitle falls back to the error, then a placeholder", () => {
    expect(displayTitle({ title: "", errorSummary: "Boom" })).toBe("Boom");
    expect(displayTitle({ title: "", errorSummary: "" })).toBe("Untitled ticket");
  });

  it("rangeStart today is local midnight", () => {
    const d = new Date(rangeStart("today", NOW));
    expect([d.getHours(), d.getMinutes(), d.getDate()]).toEqual([0, 0, 1]);
    expect(rangeStart("all", NOW)).toBe(0);
  });

  it("routes round-trip ids with odd characters", () => {
    const id = "abc/def?x=1#y";
    expect(parseRoute(captureHash(id))).toEqual({ view: "capture", id });
    expect(parseRoute("")).toEqual({ view: "captures" });
    expect(parseRoute("#nonsense")).toEqual({ view: "captures" });
    expect(parseRoute("#capture/%E0%A4%A")).toEqual({ view: "captures" });
  });
});
