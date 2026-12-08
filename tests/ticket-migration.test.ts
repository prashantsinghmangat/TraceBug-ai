// ADR 011 step 3: tickets saved on the page move into the extension's store.
// Invariant 1 (docs/ticket-flow.md): a saved ticket never disappears, so a
// local ticket stops being `saved` only after the store verified its copy.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { setTransportMode } from "../src/ext-transport";
import { resetTicketStoreCacheForTests } from "../src/ticket-store-client";
import { migrateSavedTicketsToStore } from "../src/ticket-migration";
import { getCachedSessions, getAllSessions, clearAllSessions, flushPendingEvents } from "../src/storage";
import type { StoredSession } from "../src/types";

type Reply = (type: string, data: any) => unknown;

function fakeExtension(reply: Reply) {
  const seen: { type: string; data: any }[] = [];
  const handler = (e: Event) => {
    const { id, type, data } = (e as CustomEvent).detail || {};
    seen.push({ type, data });
    const result = reply(type, data);
    queueMicrotask(() => window.dispatchEvent(new CustomEvent("tracebug-rec-response", {
      detail: result instanceof Error ? { id, result: null, error: result.message } : { id, result, error: null },
    })));
  };
  window.addEventListener("tracebug-rec-request", handler);
  return { seen, saves: () => seen.filter((x) => x.type === "tb:tickets:save"), stop: () => window.removeEventListener("tracebug-rec-request", handler) };
}

function session(id: string, extra: Partial<StoredSession> = {}): StoredSession {
  return {
    sessionId: id, projectId: "p", createdAt: 1, updatedAt: 10, errorMessage: null, errorStack: null,
    reproSteps: null, errorSummary: null, events: [], annotations: [], environment: null, ...extra,
  };
}

const meta = (id: string, updatedAt = 10) => ({
  id, origin: "https://app.example.com", title: "T", errorSummary: "", createdAt: 1, updatedAt,
  savedAt: 1, eventsCount: 0, shotsCount: 0, size: 100, screenshotsDropped: false, thumbnail: "",
});

function seed(...s: StoredSession[]) {
  getCachedSessions().push(...s);
  flushPendingEvents();
}
const local = (id: string) => getAllSessions().find((s) => s.sessionId === id);

let ext: ReturnType<typeof fakeExtension> | null = null;

beforeEach(() => {
  localStorage.clear();
  clearAllSessions();
  resetTicketStoreCacheForTests();
  setTransportMode("extension");
});
afterEach(() => {
  ext?.stop();
  ext = null;
  setTransportMode("page");
});

/** A store that accepts every save, optionally refusing some ids. */
function store(stored: ReturnType<typeof meta>[] = [], refuse: Record<string, string> = {}) {
  return (type: string, data: any) => {
    if (type === "tb:tickets:list") return { ok: true, tickets: stored };
    if (type === "tb:tickets:save") {
      const id = data.ticket.sessionId;
      if (refuse[id]) return { ok: false, code: refuse[id], error: refuse[id] };
      return { ok: true, meta: meta(id, data.ticket.updatedAt) };
    }
    return null;
  };
}

describe("migrating saved tickets to the store", () => {
  it("does nothing outside extension mode", async () => {
    setTransportMode("page");
    seed(session("a", { saved: true }));
    ext = fakeExtension(store());
    expect(await migrateSavedTicketsToStore()).toEqual({ moved: 0, kept: 0 });
    expect(ext.seen).toHaveLength(0);
    expect(local("a")?.saved).toBe(true);
  });

  it("moves only saved tickets, and each becomes a working copy", async () => {
    seed(session("a", { saved: true }), session("b", { saved: true }), session("draft"), session("w", { inStore: true }));
    ext = fakeExtension(store());
    const res = await migrateSavedTicketsToStore();
    expect(res).toEqual({ moved: 2, kept: 0 });
    expect(ext.saves().map((x) => x.data.ticket.sessionId).sort()).toEqual(["a", "b"]);
    for (const id of ["a", "b"]) {
      expect(local(id)).toMatchObject({ saved: false, inStore: true });
    }
    expect(local("draft")?.saved).toBeFalsy();
    expect(local("draft")?.inStore).toBeFalsy();
  });

  it("keeps a refused ticket saved on the page and carries on with the next", async () => {
    seed(session("big", { saved: true }), session("ok", { saved: true }));
    ext = fakeExtension(store([], { big: "too_large" }));
    const res = await migrateSavedTicketsToStore();
    expect(res).toEqual({ moved: 1, kept: 1 });
    expect(local("big")).toMatchObject({ saved: true });
    expect(local("big")?.inStore).toBeFalsy();
    expect(local("ok")).toMatchObject({ saved: false, inStore: true });
  });

  it("never drops screenshots to force a ticket in", async () => {
    seed(session("big", { saved: true, screenshots: [{ id: "x", dataUrl: "data:image/png;base64,AA" } as any] }));
    ext = fakeExtension(store([], { big: "too_large" }));
    await migrateSavedTicketsToStore();
    expect(ext.saves()).toHaveLength(1);
    expect(local("big")?.screenshots).toHaveLength(1);
    expect(local("big")?.screenshotsDropped).toBeFalsy();
  });

  it("stops when the store is full, leaving the rest saved", async () => {
    seed(session("a", { saved: true }), session("b", { saved: true }));
    ext = fakeExtension(store([], { a: "storage_full" }));
    const res = await migrateSavedTicketsToStore();
    expect(res).toMatchObject({ moved: 0, kept: 2, stopped: "storage_full" });
    expect(ext.saves()).toHaveLength(1);
    expect(local("a")?.saved).toBe(true);
    expect(local("b")?.saved).toBe(true);
  });

  it("leaves everything saved when the extension doesn't answer", async () => {
    seed(session("a", { saved: true }));
    ext = fakeExtension(() => new Error("Extension context invalidated"));
    const res = await migrateSavedTicketsToStore();
    expect(res).toMatchObject({ moved: 0, kept: 1, stopped: "transport" });
    expect(local("a")).toMatchObject({ saved: true });
  });

  it("does not overwrite a newer copy already in the store", async () => {
    seed(session("a", { saved: true, updatedAt: 10 }), session("b", { saved: true, updatedAt: 50 }));
    ext = fakeExtension(store([meta("a", 20), meta("b", 40)]));
    const res = await migrateSavedTicketsToStore();
    expect(res).toEqual({ moved: 2, kept: 0 });
    // a: the store's copy is newer, so no write; b: the page's is newer.
    expect(ext.saves().map((x) => x.data.ticket.sessionId)).toEqual(["b"]);
    expect(local("a")).toMatchObject({ saved: false, inStore: true });
  });

  it("shares one run between concurrent calls", async () => {
    seed(session("a", { saved: true }));
    ext = fakeExtension(store());
    const [r1, r2] = await Promise.all([migrateSavedTicketsToStore(), migrateSavedTicketsToStore()]);
    expect(r1).toEqual(r2);
    expect(ext.saves()).toHaveLength(1);
  });

  it("a second load finds nothing left to move", async () => {
    seed(session("a", { saved: true }));
    ext = fakeExtension(store());
    await migrateSavedTicketsToStore();
    const again = await migrateSavedTicketsToStore();
    expect(again).toEqual({ moved: 0, kept: 0 });
    expect(ext.saves()).toHaveLength(1);
  });
});
