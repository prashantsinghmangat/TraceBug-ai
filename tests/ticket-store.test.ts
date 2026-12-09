// ADR 011: saved tickets move to the extension's IndexedDB. Two things must
// hold before any UI is built on it:
//   1. a save is verified before it reports ok (ticket-flow invariant 2);
//   2. a site reaches only its own tickets — it cannot list, read, overwrite
//      or delete another site's, even by guessing an id (ADR 011 rule 4).
// The store core runs on the in-memory backend here; the worker's caller
// checks run against the real background.js in the chrome mock.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { createChromeMock, loadBackground, type ChromeMock } from "./helpers/chrome-mock";

type Store = {
  save(origin: string, t: unknown): Promise<any>;
  list(scope: string | null): Promise<any>;
  get(id: string, scope: string | null): Promise<any>;
  remove(id: string, scope: string | null): Promise<any>;
  usage(scope: string | null): Promise<any>;
};

function loadStoreModule(): any {
  const sandbox: Record<string, unknown> = { URL, JSON, Map, Array, Object, Promise, Date, Number, String };
  sandbox.self = sandbox;
  const ctx = createContext(sandbox);
  const file = join(__dirname, "..", "tracebug-extension", "ticket-store.js");
  runInContext(readFileSync(file, "utf8"), ctx, { filename: "ticket-store.js" });
  return sandbox.TBTicketStore;
}

const A = "https://app.example.com";
const B = "https://shop.example.org";

function ticket(id: string, extra: Record<string, unknown> = {}) {
  return {
    sessionId: id, projectId: "p", createdAt: 1, updatedAt: 2,
    errorMessage: null, errorStack: null, reproSteps: null, errorSummary: "TypeError: x",
    events: [{ type: "click" }, { type: "route" }], annotations: [], environment: null,
    screenshots: [{ dataUrl: "data:image/png;base64,AAAA" }], title: "Checkout breaks",
    ...extra,
  };
}

describe("ticket store core", () => {
  let M: any;
  let store: Store;
  beforeEach(() => {
    M = loadStoreModule();
    store = M.createTicketStore(M.memoryBackend(), () => 1000);
  });

  it("saves, verifies and lists card data without the body", async () => {
    const res = await store.save(A, ticket("t1"));
    expect(res.ok).toBe(true);
    expect(res.meta).toMatchObject({ id: "t1", origin: A, title: "Checkout breaks", eventsCount: 2, shotsCount: 1, savedAt: 1000 });
    expect(res.meta.thumbnail).toBe("data:image/png;base64,AAAA");
    const listed = await store.list(A);
    expect(listed.tickets.map((m: any) => m.id)).toEqual(["t1"]);
    expect(listed.tickets[0].events).toBeUndefined();
    const got = await store.get("t1", A);
    expect(got.ticket.saved).toBe(true);
    expect(got.ticket.events).toHaveLength(2);
  });

  it("keeps the first savedAt when a ticket is saved again", async () => {
    await store.save(A, ticket("t1"));
    const again = await store.save(A, ticket("t1", { updatedAt: 3 }));
    expect(again.meta.savedAt).toBe(1000);
    expect(again.meta.updatedAt).toBe(3);
  });

  it("scopes list, get and delete to the caller's site", async () => {
    await store.save(A, ticket("a1"));
    await store.save(B, ticket("b1"));
    expect((await store.list(A)).tickets.map((m: any) => m.id)).toEqual(["a1"]);
    // Another site's id looks exactly like a missing one.
    expect(await store.get("b1", A)).toMatchObject({ ok: false, code: "not_found" });
    expect(await store.remove("b1", A)).toMatchObject({ ok: false, code: "not_found" });
    expect((await store.get("b1", B)).ok).toBe(true);
    // Every site at once (extension pages only, decided by the worker).
    expect((await store.list(null)).tickets.map((m: any) => m.id).sort()).toEqual(["a1", "b1"]);
  });

  it("refuses to overwrite another site's ticket with the same id", async () => {
    await store.save(B, ticket("same", { title: "B's ticket" }));
    const res = await store.save(A, ticket("same", { title: "hijack" }));
    expect(res).toMatchObject({ ok: false, code: "conflict" });
    expect((await store.get("same", B)).ticket.title).toBe("B's ticket");
  });

  it("rejects bad origins, bad tickets and oversized tickets", async () => {
    expect((await store.save("null", ticket("x"))).code).toBe("bad_origin");
    expect((await store.save("https://a.com/path", ticket("x"))).code).toBe("bad_origin");
    expect((await store.save(A, null)).code).toBe("bad_ticket");
    expect((await store.save(A, { sessionId: "" })).code).toBe("bad_ticket");
    expect((await store.save(A, { sessionId: "x".repeat(200) })).code).toBe("bad_ticket");
    // STO-5: "#" / "$" would let one ticket's video key range cover another's.
    expect((await store.save(A, ticket("a#1"))).code).toBe("bad_ticket");
    expect((await store.save(A, ticket("a$"))).code).toBe("bad_ticket");
    const huge = ticket("big", { description: "x".repeat(M.MAX_TICKET_BYTES / 2 + 10) });
    expect((await store.save(A, huge)).code).toBe("too_large");
    expect((await store.list("not an origin")).ok).toBe(false);
  });

  it("does not report ok when the write did not persist", async () => {
    const backend = M.memoryBackend();
    const lossy = { ...backend, put: async () => { /* silently drops the write */ } };
    const s = M.createTicketStore(lossy, () => 1);
    expect(await s.save(A, ticket("t1"))).toMatchObject({ ok: false, code: "unverified" });
  });

  it("reports a full store as storage_full, not as saved", async () => {
    const backend = M.memoryBackend();
    const full = { ...backend, put: async () => { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } };
    const s = M.createTicketStore(full, () => 1);
    expect(await s.save(A, ticket("t1"))).toMatchObject({ ok: false, code: "storage_full" });
  });

  it("deletes a ticket and its body, and counts usage per site", async () => {
    await store.save(A, ticket("a1"));
    await store.save(A, ticket("a2"));
    await store.save(B, ticket("b1"));
    const u = await store.usage(A);
    expect(u.count).toBe(2);
    expect(u.bytes).toBeGreaterThan(0);
    expect((await store.remove("a1", A)).ok).toBe(true);
    expect(await store.get("a1", A)).toMatchObject({ ok: false, code: "not_found" });
    expect((await store.usage(null)).count).toBe(2);
  });
});

describe("worker: who may use the ticket store", () => {
  let mock: ChromeMock;

  function send(message: Record<string, unknown>, sender: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, (res: any) => resolve(res));
    });
  }
  const page = (origin: string, extra: Record<string, unknown> = {}) => ({ tab: { id: 3 }, frameId: 0, origin, url: `${origin}/x`, ...extra });
  const extPage = (file: string) => ({ tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}${file}` });

  beforeEach(() => {
    mock = createChromeMock();
    const sb: any = loadBackground(mock);
    // No IndexedDB in the vm: give the lazily created store the memory backend.
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
  });

  it("a page saves and lists only its own site's tickets", async () => {
    expect((await send({ type: "tb:tickets:save", data: { ticket: ticket("a1") } }, page(A))).ok).toBe(true);
    expect((await send({ type: "tb:tickets:save", data: { ticket: ticket("b1") } }, page(B))).ok).toBe(true);
    const listA = await send({ type: "tb:tickets:list" }, page(A));
    expect(listA.tickets.map((m: any) => m.id)).toEqual(["a1"]);
    expect(listA.tickets[0].origin).toBe(A);
  });

  it("the origin comes from the sender, not from the message", async () => {
    await send({ type: "tb:tickets:save", data: { ticket: ticket("b1") } }, page(B));
    // Site A names site B's origin: ignored, still scoped to A.
    const res = await send({ type: "tb:tickets:list", data: { origin: B } }, page(A));
    expect(res.tickets).toEqual([]);
    expect(await send({ type: "tb:tickets:get", data: { id: "b1", origin: B } }, page(A))).toMatchObject({ ok: false, code: "not_found" });
  });

  it("an extension page sees every site and can narrow to one", async () => {
    await send({ type: "tb:tickets:save", data: { ticket: ticket("a1") } }, page(A));
    await send({ type: "tb:tickets:save", data: { ticket: ticket("b1") } }, page(B));
    const all = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(all.tickets.map((m: any) => m.id).sort()).toEqual(["a1", "b1"]);
    const onlyB = await send({ type: "tb:tickets:list", data: { origin: B } }, extPage("home.html"));
    expect(onlyB.tickets.map((m: any) => m.id)).toEqual(["b1"]);
    expect((await send({ type: "tb:tickets:delete", data: { id: "a1" } }, extPage("home.html"))).ok).toBe(true);
  });

  it("rejects iframes, unknown extension pages, other extensions and non-web pages", async () => {
    const save = { type: "tb:tickets:save", data: { ticket: ticket("x") } };
    expect((await send(save, page(A, { frameId: 2 }))).code).toBe("rejected");
    expect((await send({ type: "tb:tickets:list" }, extPage("offscreen.html"))).code).toBe("rejected");
    expect((await send(save, page("file://", { origin: "null", url: "file:///C:/x.html" }))).code).toBe("rejected");
    const other = await new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(
      { type: "tb:tickets:list" }, { id: "another-extension", ...page(A) }, (r: any) => resolve(r)));
    expect(other.code).toBe("rejected");
    // Extension pages don't save through this verb (tickets are saved by the page).
    expect((await send(save, extPage("home.html"))).code).toBe("rejected");
  });
});

describe("Home: file a saved ticket as a GitHub issue (Phase 4)", () => {
  let mock: ChromeMock;
  let sb: any;

  function send(message: Record<string, unknown>, sender: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, (res: any) => resolve(res));
    });
  }
  const page = (origin: string) => ({ tab: { id: 3 }, frameId: 0, origin, url: `${origin}/x` });
  const extPage = (file: string) => ({ tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}${file}` });
  const payload = { title: "Checkout breaks", body: "## Steps\n1. Click Pay" };
  const create = (extra: Record<string, unknown> = {}) => ({ type: "tb:home:create-issue", data: { ticketId: "a1", payload, ...extra } });

  beforeEach(async () => {
    mock = createChromeMock({ local: { tb_integrations_v1: { github: { token: "ghp_test" } } } });
    sb = loadBackground(mock);
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
    await send({ type: "tb:tickets:save", data: { ticket: ticket("a1") } }, page(A));
  });

  it("is accepted only from home.html", async () => {
    expect((await send(create(), page(A))).code).toBe("rejected");
    expect((await send(create(), extPage("player.html"))).code).toBe("rejected");
    expect((await send(create(), { ...extPage("home.html"), frameId: 1 })).code).toBe("rejected");
  });

  it("queues the ticket's issue for the confirm window, tied to the ticket", async () => {
    const res = await send(create(), extPage("home.html"));
    expect(res).toMatchObject({ ok: true, pending: true });
    const pending = Object.values(mock.sessionStore.tb_pending_sends_v1 as Record<string, any>);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ kind: "tracker", target: "github", origin: A, tabId: 9, ticketId: "a1", mode: "window" });
    expect(pending[0].payload).toEqual(payload);
  });

  it("refuses an unknown ticket, a bad payload and a missing connection", async () => {
    expect((await send(create({ ticketId: "nope" }), extPage("home.html"))).code).toBe("not_found");
    expect((await send(create({ payload: { title: "x", body: "y", repo: "o/r" } }), extPage("home.html"))).code).toBe("bad_payload");
    mock.localStore.tb_integrations_v1 = {};
    sb.connectableTrackers = () => ({});
    expect((await send(create(), extPage("home.html"))).code).toBe("not_connected");
  });

  it("writes the created issue onto the ticket, and a re-save keeps it", async () => {
    await sb.noteIssueOnTicket({ ticketId: "a1", target: "github" }, { url: "https://github.com/o/r/issues/12", ref: "#12" });
    let list = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(list.tickets[0].issue).toMatchObject({ url: "https://github.com/o/r/issues/12", ref: "#12" });
    await send({ type: "tb:tickets:save", data: { ticket: ticket("a1", { updatedAt: 5 }) } }, page(A));
    list = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(list.tickets[0].issue.ref).toBe("#12");
    // Only real issue links: a GitHub URL "filed" to Linear is not one.
    expect((await sb.ticketStore().setIssue("a1", { url: "https://evil.test/x" })).code).toBe("bad_issue");
    await sb.noteIssueOnTicket({ ticketId: "a1", target: "linear" }, { url: "https://github.com/o/r/issues/99", ref: "#99" });
    list = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(list.tickets[0].issue.ref).toBe("#12");
  });

  it("Share link: only Home may ask, and without GitHub it says to connect it", async () => {
    const share = { type: "tb:home:share-gist", data: { filename: "tracebug-report-a1.html", content: "<html></html>" } };
    expect((await send(share, page(A))).code).toBe("rejected");
    expect((await send(share, extPage("player.html"))).code).toBe("rejected");
    mock.localStore.tb_integrations_v1 = {};
    const res = await send(share, extPage("home.html"));
    expect(res).toMatchObject({ ok: false, code: "not_connected" });
    expect(res.error).toMatch(/gist/);
  });

  it("Jira: Home can start on Jira, and the Jira issue is written onto the ticket", async () => {
    mock.localStore.tb_integrations_v1 = { jira: { site: "https://acme.atlassian.net", email: "qa@acme.test", token: "ATATT3xFfGF0_tok=1A2B3C4D" } };
    const res = await send(create({ tracker: "jira", payload: { ...payload, wiki: "h3. Steps" } }), extPage("home.html"));
    expect(res).toMatchObject({ ok: true, pending: true });
    const pending = Object.values(mock.sessionStore.tb_pending_sends_v1 as Record<string, any>);
    expect(pending[0]).toMatchObject({ target: "jira", providerLabel: "Jira" });
    expect(pending[0].payload.wiki).toBe("h3. Steps");
    // Not connected to Jira: Home is told so (no Connect for Jira in the panel).
    mock.localStore.tb_integrations_v1 = {};
    expect((await send(create({ tracker: "jira" }), extPage("home.html"))).code).toBe("not_connected");

    await sb.noteIssueOnTicket({ ticketId: "a1", target: "jira" }, { url: "https://acme.atlassian.net/browse/ENG-4", ref: "ENG-4" });
    const list = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(list.tickets[0].issue).toMatchObject({ url: "https://acme.atlassian.net/browse/ENG-4", ref: "ENG-4", tracker: "jira" });
    // A Jira link must be a /browse/KEY-N page on https.
    expect((await sb.ticketStore().setIssue("a1", { url: "https://acme.atlassian.net/secure/x", tracker: "jira" })).code).toBe("bad_issue");
    expect((await sb.ticketStore().setIssue("a1", { url: "http://acme.atlassian.net/browse/ENG-4", tracker: "jira" })).code).toBe("bad_issue");
    // Linear (unfrozen in 2.0): its issue link is kept too, linear.app only.
    await sb.noteIssueOnTicket({ ticketId: "a1", target: "linear" }, { url: "https://linear.app/acme/issue/ENG-7/checkout", ref: "ENG-7" });
    const l = await send({ type: "tb:tickets:list" }, extPage("home.html"));
    expect(l.tickets[0].issue).toMatchObject({ url: "https://linear.app/acme/issue/ENG-7/checkout", tracker: "linear" });
    expect((await sb.ticketStore().setIssue("a1", { url: "https://evil.test/acme/issue/ENG-7", tracker: "linear" })).code).toBe("bad_issue");
  });
});

describe("worker: Site Audits log (Phase 5)", () => {
  let mock: ChromeMock;
  function send(message: Record<string, unknown>, sender: Record<string, unknown>): Promise<any> {
    return new Promise((resolve) => {
      mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, (res: any) => resolve(res));
    });
  }
  const page = (origin: string, extra: Record<string, unknown> = {}) => ({ tab: { id: 3 }, frameId: 0, origin, url: `${origin}/x`, ...extra });
  const extPage = (file: string) => ({ tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}${file}` });
  const summary = (id: string, extra: Record<string, unknown> = {}) => ({
    id, url: `${A}/cart`, scan: "full", scannedAt: 1000, overall: 80, categories: { seo: 90, bogus: 5 },
    counts: { critical: 1, serious: 0, moderate: 0, minor: 3 }, truncated: 0, ...extra,
  });
  const record = (s: unknown, sender = page(A)) => send({ type: "tb:audits:record", data: { summary: s } }, sender);

  beforeEach(() => {
    mock = createChromeMock();
    loadBackground(mock);
  });

  it("a page adds its own audit; Home lists it with the sender's origin", async () => {
    expect((await record(summary("r1", { origin: B, evil: "x" }))).ok).toBe(true);
    const res = await send({ type: "tb:audits:list" }, extPage("home.html"));
    expect(res.audits).toHaveLength(1);
    expect(res.audits[0]).toEqual({
      id: "r1", origin: A, url: `${A}/cart`, scan: "full", scannedAt: 1000, overall: 80,
      categories: { seo: 90 }, counts: { critical: 1, serious: 0, moderate: 0, minor: 3 }, truncated: 0,
    });
  });

  it("refuses another site's URL, a page listing or deleting, and extension pages adding", async () => {
    expect((await record(summary("r1", { url: `${B}/x` }))).code).toBe("bad_summary");
    expect((await record("nope")).code).toBe("bad_summary");
    expect((await send({ type: "tb:audits:list" }, page(A))).code).toBe("rejected");
    expect((await send({ type: "tb:audits:delete", data: { id: "r1" } }, page(A))).code).toBe("rejected");
    expect((await record(summary("r1"), extPage("home.html"))).code).toBe("rejected");
    expect((await record(summary("r1"), page(A, { frameId: 1 }))).code).toBe("rejected");
  });

  it("keeps the newest 50, replaces a re-sent id, and deletes", async () => {
    await Promise.all(Array.from({ length: 55 }, (_, i) => record(summary(`r${i}`, { scannedAt: 1000 + i }))));
    await record(summary("r54", { scannedAt: 9999, overall: 10 }));
    const res = await send({ type: "tb:audits:list" }, extPage("home.html"));
    expect(res.audits).toHaveLength(50);
    expect(res.audits[0]).toMatchObject({ id: "r54", overall: 10 });
    expect(res.audits.map((a: any) => a.id)).not.toContain("r0");
    expect((await send({ type: "tb:audits:delete", data: { id: "r54" } }, extPage("home.html"))).ok).toBe(true);
    expect((await send({ type: "tb:audits:list" }, extPage("home.html"))).audits).toHaveLength(49);
  });
});

describe("ticket store: recordings saved with tickets (owner, 2026-12-01)", () => {
  let M: any;
  let store: any;
  const piece = (s: string) => Buffer.from(s).toString("base64");
  const put = (origin: string, extra: Record<string, unknown>) => store.putVideo(origin, {
    id: "v1", mimeType: "video/webm", sizeBytes: 12, durationMs: 3000, ...extra,
  });
  beforeEach(async () => {
    M = loadStoreModule();
    store = M.createTicketStore(M.memoryBackend(), () => 1000);
    await store.save(A, ticket("v1"));
  });

  it("stores pieces and claims a video only after the last one checks out", async () => {
    const r0 = await put(A, { i: 0, total: 2, data: piece("abc") });
    expect(r0).toMatchObject({ ok: true, done: false });
    expect((await store.list(null)).tickets[0].video).toBeUndefined();
    const r1 = await put(A, { i: 1, total: 2, data: piece("def") });
    expect(r1).toMatchObject({ ok: true, done: true });
    expect(r1.meta.video).toMatchObject({ mimeType: "video/webm", sizeBytes: 12, durationMs: 3000, pieces: 2 });
    expect((await store.getVideo("v1", 1, null))).toMatchObject({ ok: true, data: piece("def"), pieces: 2 });
    const usage = await store.usage(null);
    expect(usage).toMatchObject({ videos: 1, videoBytes: 12 });
  });

  it("keeps why the recording stopped by itself, only a known reason", async () => {
    const r = await put(A, { i: 0, total: 1, data: piece("abc"), endReason: "time-limit" });
    expect(r.meta.video.endReason).toBe("time-limit");
    const r2 = await put(A, { i: 0, total: 1, data: piece("abc"), endReason: "<script>" });
    expect(r2.meta.video.endReason).toBeUndefined();
  });

  it("refuses a missing piece, another site, bad data and a non-video type", async () => {
    await put(A, { i: 0, total: 3, data: piece("abc") });
    expect((await put(A, { i: 2, total: 3, data: piece("ghi") })).code).toBe("unverified");
    expect((await put(B, { i: 0, total: 1, data: piece("abc") })).code).toBe("not_found");
    expect((await put(A, { i: 0, total: 1, data: "not base64!" })).code).toBe("bad_video");
    expect((await put(A, { i: 0, total: 1, data: piece("abc"), mimeType: "text/html" })).code).toBe("bad_video");
    expect((await put(A, { i: 5, total: 2, data: piece("abc") })).code).toBe("bad_video");
    expect((await store.putVideo(A, { id: "nope", i: 0, total: 1, data: piece("abc"), mimeType: "video/webm" })).code).toBe("not_found");
  });

  it("a new recording replaces the old one; a re-save keeps it; delete removes it", async () => {
    await put(A, { i: 0, total: 1, data: piece("old") });
    await put(A, { i: 0, total: 1, data: piece("new"), sizeBytes: 3 });
    expect((await store.getVideo("v1", 0, null)).data).toBe(piece("new"));
    await store.save(A, ticket("v1", { updatedAt: 9 }));
    expect((await store.list(null)).tickets[0].video).toMatchObject({ pieces: 1, sizeBytes: 3 });
    expect((await store.getVideo("v1", 0, B)).code).toBe("not_found");
    await store.remove("v1", null);
    expect((await store.getVideo("v1", 0, null)).ok).toBe(false);
  });

  it("an upload that stops half way keeps the saved video (audit A-15)", async () => {
    await put(A, { i: 0, total: 2, data: piece("abc") });
    await put(A, { i: 1, total: 2, data: piece("def") });
    // Save again: piece 0 of 3 arrives, then the tab closes.
    expect(await put(A, { i: 0, total: 3, data: piece("xyz") })).toMatchObject({ ok: true, done: false });
    expect((await store.list(null)).tickets[0].video).toMatchObject({ pieces: 2 });
    expect((await store.getVideo("v1", 0, null)).data).toBe(piece("abc"));
    expect((await store.getVideo("v1", 1, null)).data).toBe(piece("def"));
    // A later full upload replaces it, fewer pieces than before included.
    expect(await put(A, { i: 0, total: 1, data: piece("one") })).toMatchObject({ ok: true, done: true });
    expect((await store.getVideo("v1", 0, null)).data).toBe(piece("one"));
    expect((await store.getVideo("v1", 1, null)).ok).toBe(false);
  });

  it("drops pieces that belong to no video when the ticket is saved (audit A-23)", async () => {
    const backend = M.memoryBackend();
    const s = M.createTicketStore(backend, () => 1000);
    await s.save(A, ticket("v2"));
    await backend.putVideoPiece({ k: "v2#0", id: "v2", i: 0, data: piece("orphan") });
    expect(await backend.countVideo("v2")).toBe(1);
    await s.save(A, ticket("v2", { updatedAt: 9 }));
    expect(await backend.countVideo("v2")).toBe(0);
  });
});

describe("card picture (owner, 2026-12-01)", () => {
  it("uses the first screenshot, or the video's poster when there is none", async () => {
    const M = loadStoreModule();
    const store = M.createTicketStore(M.memoryBackend(), () => 1000);
    await store.save(A, ticket("s1"));
    await store.save(A, ticket("p1", { screenshots: [], videoPoster: "data:image/jpeg;base64,AAAA" }));
    await store.save(A, ticket("n1", { screenshots: [], videoPoster: "javascript:alert(1)" }));
    const byId = Object.fromEntries((await store.list(null)).tickets.map((m: any) => [m.id, m.thumbnail]));
    expect(byId.s1).toBe("data:image/png;base64,AAAA");
    expect(byId.p1).toBe("data:image/jpeg;base64,AAAA");
    expect(byId.n1).toBe("");
  });
});

describe("ticket status (owner, 2026-12-01)", () => {
  it("is set from Home only, kept on re-save, and refuses unknown values", async () => {
    const M = loadStoreModule();
    const store = M.createTicketStore(M.memoryBackend(), () => 1000);
    await store.save(A, ticket("t1"));
    expect((await store.setStatus("t1", "qa_ready", null))).toMatchObject({ ok: true, meta: { status: "qa_ready" } });
    expect((await store.setStatus("t1", "shipped", null)).code).toBe("bad_status");
    expect((await store.setStatus("nope", "closed", null)).code).toBe("not_found");
    expect((await store.setStatus("t1", "closed", B)).code).toBe("not_found");
    await store.save(A, ticket("t1", { updatedAt: 7 }));
    expect((await store.list(null)).tickets[0].status).toBe("qa_ready");
  });
});

describe("worker: status is for extension pages", () => {
  it("a page can't set it; Home can", async () => {
    const mock = createChromeMock();
    const sb: any = loadBackground(mock);
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
    const send = (message: any, sender: any) => new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, resolve));
    const page = { tab: { id: 3 }, frameId: 0, origin: A, url: `${A}/x` };
    const home = { tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}home.html` };
    await send({ type: "tb:tickets:save", data: { ticket: ticket("t1") } }, page);
    expect((await send({ type: "tb:tickets:set-status", data: { id: "t1", status: "closed" } }, page)).code).toBe("rejected");
    expect((await send({ type: "tb:tickets:set-status", data: { id: "t1", status: "closed" } }, home)).ok).toBe(true);
  });
});

describe("description edited in Home (owner, 2026-12-01)", () => {
  it("replaces the text, verified, Home only", async () => {
    const M = loadStoreModule();
    const store = M.createTicketStore(M.memoryBackend(), () => 5000);
    await store.save(A, ticket("d1"));
    const r = await store.setDescription("d1", "**Steps**\n1. Click Pay", null);
    expect(r).toMatchObject({ ok: true, ticket: { description: "**Steps**\n1. Click Pay", updatedAt: 5000 } });
    expect((await store.setDescription("d1", "x".repeat(20001), null)).code).toBe("bad_text");
    expect((await store.setDescription("d1", "hi", B)).code).toBe("not_found");
    const mock = createChromeMock();
    const sb: any = loadBackground(mock);
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
    const send = (message: any, sender: any) => new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, resolve));
    const page = { tab: { id: 3 }, frameId: 0, origin: A, url: `${A}/x` };
    await send({ type: "tb:tickets:save", data: { ticket: ticket("d2") } }, page);
    expect((await send({ type: "tb:tickets:set-description", data: { id: "d2", description: "hack" } }, page)).code).toBe("rejected");
  });
});

describe("restore from a backup (owner, 2026-12-01)", () => {
  it("restores, keeps a newer copy, refuses another site's id, and applies status and issue", async () => {
    const M = loadStoreModule();
    const store = M.createTicketStore(M.memoryBackend(), () => 1000);
    const r1 = await store.importTicket(A, ticket("r1", { updatedAt: 10 }), { status: "qa_ready", issue: { url: "https://github.com/o/r/issues/4", ref: "#4" } });
    expect(r1).toMatchObject({ ok: true, imported: true, meta: { status: "qa_ready", issue: { ref: "#4" } } });
    expect(await store.importTicket(A, ticket("r1", { updatedAt: 5 }))).toMatchObject({ ok: true, kept: true });
    expect((await store.importTicket(B, ticket("r1", { updatedAt: 99 }))).code).toBe("conflict");
    expect((await store.importTicket("javascript:x", ticket("r2"))).code).toBe("bad_origin");
    expect((await store.list(null)).tickets.map((m: any) => m.id)).toEqual(["r1"]);
  });

  it("a page can't import; Home can, and its video goes to the ticket's own site", async () => {
    const mock = createChromeMock();
    const sb: any = loadBackground(mock);
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
    const send = (message: any, sender: any) => new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, resolve));
    const page = { tab: { id: 3 }, frameId: 0, origin: A, url: `${A}/x` };
    const home = { tab: { id: 9 }, frameId: 0, url: `${mock.chrome.runtime.getURL("")}home.html` };
    expect((await send({ type: "tb:tickets:import", data: { origin: A, ticket: ticket("i1") } }, page)).code).toBe("rejected");
    expect((await send({ type: "tb:tickets:import", data: { origin: A, ticket: ticket("i1") } }, home)).imported).toBe(true);
    const v = await send({ type: "tb:tickets:video-import", data: { id: "i1", i: 0, total: 1, data: "QUJD", mimeType: "video/webm", sizeBytes: 3 } }, home);
    expect(v).toMatchObject({ ok: true, done: true });
    expect((await send({ type: "tb:tickets:video-import", data: { id: "i1", i: 0, total: 1, data: "QUJD", mimeType: "video/webm" } }, page)).code).toBe("rejected");
  });
});

describe("rename in Home (owner, 2026-12-01)", () => {
  it("renames, verified; a page can't", async () => {
    const M = loadStoreModule();
    const store = M.createTicketStore(M.memoryBackend(), () => 7000);
    await store.save(A, ticket("n1"));
    expect(await store.setTitle("n1", "  Checkout total is wrong  ", null)).toMatchObject({ ok: true, meta: { title: "Checkout total is wrong", updatedAt: 7000 } });
    expect((await store.setTitle("n1", "x".repeat(301), null)).code).toBe("bad_text");
    const mock = createChromeMock();
    const sb: any = loadBackground(mock);
    sb.TBTicketStore.idbBackend = sb.TBTicketStore.memoryBackend;
    const send = (message: any, sender: any) => new Promise<any>((resolve) => mock.chrome.runtime.onMessage.emit(message, { id: mock.chrome.runtime.id, ...sender }, resolve));
    const page = { tab: { id: 3 }, frameId: 0, origin: A, url: `${A}/x` };
    await send({ type: "tb:tickets:save", data: { ticket: ticket("n2") } }, page);
    expect((await send({ type: "tb:tickets:set-title", data: { id: "n2", title: "x" } }, page)).code).toBe("rejected");
  });
});
