// ADR 011, page side. In extension mode Save goes to the extension's store
// through the content script; the page must only treat a save as done when the
// worker says ok, keep the toolbar's list in step, and turn the local session
// into a working copy (never a second "saved" copy that eats localStorage).
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { setTransportMode } from "../src/ext-transport";
import {
  usesTicketStore, saveTicketToStore, listStoredTickets, deleteStoredTicket,
  cachedStoredTickets, resetTicketStoreCacheForTests,
} from "../src/ticket-store-client";
import {
  getCachedSessions, getAllSessions, clearAllSessions, flushPendingEvents,
  markSessionInStore, adoptStoredSession, markSessionSaved,
} from "../src/storage";
import type { StoredSession } from "../src/types";

type Reply = (type: string, data: any) => unknown;

/** Stand-in for the content script: answers tracebug-rec-request events. */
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
  return { seen, stop: () => window.removeEventListener("tracebug-rec-request", handler) };
}

function session(id: string, extra: Partial<StoredSession> = {}): StoredSession {
  return {
    sessionId: id, projectId: "p", createdAt: 1, updatedAt: 2, errorMessage: null, errorStack: null,
    reproSteps: null, errorSummary: null, events: [], annotations: [], environment: null, ...extra,
  };
}

const meta = (id: string, updatedAt = 2) => ({
  id, origin: "https://app.example.com", title: "T", errorSummary: "", createdAt: 1, updatedAt,
  savedAt: 1, eventsCount: 0, shotsCount: 0, size: 100, screenshotsDropped: false, thumbnail: "",
});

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

describe("ticket store client", () => {
  it("is used only in extension mode", () => {
    expect(usesTicketStore()).toBe(true);
    setTransportMode("page");
    expect(usesTicketStore()).toBe(false);
  });

  it("saves a plain copy, updates the cached list and announces the change", async () => {
    ext = fakeExtension((type) => (type === "tb:tickets:save" ? { ok: true, meta: meta("s1") } : null));
    let changed = 0;
    const onChange = () => { changed++; };
    window.addEventListener("tracebug:tickets-changed", onChange);
    const s = session("s1", { inStore: true });
    const res = await saveTicketToStore(s);
    window.removeEventListener("tracebug:tickets-changed", onChange);
    expect(res.ok).toBe(true);
    expect(ext.seen[0].type).toBe("tb:tickets:save");
    expect(ext.seen[0].data.ticket.sessionId).toBe("s1");
    // The page-only flag never goes into the store.
    expect(ext.seen[0].data.ticket.inStore).toBeUndefined();
    expect(cachedStoredTickets()?.map((m) => m.id)).toEqual(["s1"]);
    expect(changed).toBe(1);
  });

  it("passes the store's refusal code through, and does not cache a failed save", async () => {
    ext = fakeExtension(() => ({ ok: false, code: "storage_full", error: "full" }));
    const res = await saveTicketToStore(session("s1"));
    expect(res).toMatchObject({ ok: false, code: "storage_full" });
    expect(cachedStoredTickets()).toBeNull();
  });

  it("reports a dead extension as a transport failure", async () => {
    ext = fakeExtension(() => new Error("Extension context invalidated"));
    const res = await saveTicketToStore(session("s1"));
    expect(res).toMatchObject({ ok: false, code: "transport" });
  });

  it("lists and deletes, keeping the cache in step", async () => {
    ext = fakeExtension((type) => {
      if (type === "tb:tickets:list") return { ok: true, tickets: [meta("a", 5), meta("b", 3)] };
      if (type === "tb:tickets:delete") return { ok: true };
      return null;
    });
    await listStoredTickets();
    expect(cachedStoredTickets()?.map((m) => m.id)).toEqual(["a", "b"]);
    expect((await deleteStoredTicket("a")).ok).toBe(true);
    expect(cachedStoredTickets()?.map((m) => m.id)).toEqual(["b"]);
  });
});

describe("local working copies", () => {
  it("markSessionInStore turns a saved session into an unsaved working copy", () => {
    getCachedSessions().push(session("s1"));
    expect(markSessionSaved("s1")).toBe(true);
    markSessionInStore("s1");
    flushPendingEvents();
    const s = getAllSessions().find((x) => x.sessionId === "s1")!;
    expect(s.saved).toBe(false);
    expect(s.inStore).toBe(true);
  });

  it("adoptStoredSession adds a stored ticket, or replaces a stale copy", () => {
    getCachedSessions().push(session("s1", { title: "old" }));
    adoptStoredSession(session("s1", { title: "from store", saved: true }));
    adoptStoredSession(session("s2"));
    flushPendingEvents();
    const all = getAllSessions();
    expect(all.filter((x) => x.sessionId === "s1")).toHaveLength(1);
    const s1 = all.find((x) => x.sessionId === "s1")!;
    expect(s1.title).toBe("from store");
    expect(s1.saved).toBe(false);
    expect(s1.inStore).toBe(true);
    expect(all.some((x) => x.sessionId === "s2")).toBe(true);
  });
});
