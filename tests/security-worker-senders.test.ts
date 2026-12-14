// Worker sender checks from the 2026-12 security audit (docs-internal/security-audit/).
// The real background.js runs in a vm against the chrome mock; each test plays
// a sender a web page or another extension could be.
//  - EXT-4: only TraceBug's own Home may start, stop or watch a Replay; a page
//    can neither reach the verb through the content script nor send it itself.
//  - EXT-1: a finished recording is handed only to the site that made it.
//  - EXT-2: only the tab that is showing gets a screenshot.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createChromeMock, loadBackground, type ChromeMock } from "./helpers/chrome-mock";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const BASE = `chrome-extension://${EXT_ID}/`;
const SITE = "https://shop.example";
const OTHER = "https://evil.example";

function ask(mock: ChromeMock, message: Record<string, unknown>, sender: Record<string, unknown>): Promise<any> {
  return new Promise((resolve) => {
    const keep = mock.chrome.runtime.onMessage.emit(message, sender, (res: unknown) => resolve(res));
    // A handler that answers synchronously returns no `true`; give it a moment.
    if (!(Array.isArray(keep) && keep.includes(true))) setTimeout(() => resolve(undefined), 1000);
  });
}

const home = { id: EXT_ID, url: BASE + "home.html#tests", frameId: 0 };
const page = (origin: string, tabId = 7) => ({ id: EXT_ID, tab: { id: tabId, windowId: 1 }, frameId: 0, origin, url: origin + "/checkout" });

describe("Replay is Home-only (EXT-4)", () => {
  const start = { type: "tb:replay:start", data: { id: "tst_1", values: { 0: "Synthetic-Pass-9931" } } };

  it("the content script relays no tb:replay verb to the worker", () => {
    const cs = readFileSync(join(__dirname, "..", "tracebug-extension", "content-script.js"), "utf8");
    expect(cs).not.toMatch(/tb:replay/);
  });

  it("a web page's own tb:replay:start is rejected", async () => {
    const mock = createChromeMock();
    loadBackground(mock);
    for (const type of ["tb:replay:start", "tb:replay:stop", "tb:replay:status"]) {
      const res = await ask(mock, { ...start, type }, page(SITE));
      expect(res).toMatchObject({ ok: false, code: "rejected" });
    }
  });

  it("another extension, or a forged sender, is rejected", async () => {
    const mock = createChromeMock();
    loadBackground(mock);
    const forged = [
      { ...home, id: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" },             // another extension
      { ...home, url: `chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/home.html` },
      { ...home, frameId: 2 },                                          // Home inside a frame
      { ...home, url: BASE + "popup.html" },                            // not a Replay page
      { ...home, url: BASE + "home.html.evil" },                        // prefix trick
      { id: EXT_ID, url: OTHER + "/" + BASE + "home.html", frameId: 0 }, // URL that only contains the base
      {},                                                               // no sender at all
    ];
    for (const sender of forged) {
      const res = await ask(mock, start, sender);
      expect(res, JSON.stringify(sender)).toMatchObject({ ok: false, code: "rejected" });
    }
  });

  it("Home itself is accepted", async () => {
    const mock = createChromeMock();
    loadBackground(mock);
    const res = await ask(mock, { type: "tb:replay:status" }, home);
    expect(res.ok).toBe(true);
  });
});

describe("a finished recording goes back only to its own site (EXT-1)", () => {
  const meta = { tb_rec_meta_v2: { mimeType: "video/webm", durationMs: 4000, sizeBytes: 10, comments: [], startedAt: 1 } };

  it("another site gets nothing; the recording site and Home get it", async () => {
    const mock = createChromeMock({ local: { ...meta, tb_rec_owner_v1: { origin: SITE, tabId: 7 } } });
    loadBackground(mock);
    expect(await ask(mock, { type: "tb:rec:last-recording" }, page(OTHER, 8))).toBeNull();
    expect(await ask(mock, { type: "tb:rec:last-recording" }, page(SITE))).toMatchObject({ durationMs: 4000 });
    expect(await ask(mock, { type: "tb:rec:last-recording" }, home)).toMatchObject({ durationMs: 4000 });
  });

  it("with no recorded owner, a page gets nothing", async () => {
    const mock = createChromeMock({ local: meta });
    loadBackground(mock);
    expect(await ask(mock, { type: "tb:rec:last-recording" }, page(SITE))).toBeNull();
  });
});

// Audit 2026-12-09 A-01 (P1): the browser's own "Stop sharing" button ends the
// recording in the offscreen document, which broadcasts tb:rec:auto-stopped.
// The worker used to forward it, recording included, to EVERY tab, and each
// content script handed the video to its page. It must reach only the tab that
// recorded; with no known tab, every tab gets the stop without the recording.
describe("browser Stop sharing hands the recording only to its own tab (A-01)", () => {
  const offscreen = { id: EXT_ID, url: BASE + "offscreen.html" };
  const recording = { dataUrl: "data:video/webm;base64,U1lOVEhFVElD", mimeType: "video/webm", durationMs: 4000, sizeBytes: 9, comments: [] };
  const stop = { type: "tb:rec:auto-stopped", recording, reason: "user-stopped" };

  function withTabs(local: Record<string, unknown>) {
    const mock = createChromeMock({ local });
    // Three open tabs, each with TraceBug running: 7 recorded, 8 and 9 are other sites.
    (mock.chrome.tabs as any).query = async () => [{ id: 7, windowId: 1 }, { id: 8, windowId: 1 }, { id: 9, windowId: 2 }];
    (mock.chrome.tabs as any).get = async (id: number) => ({ id, windowId: 1 });
    (mock.chrome.tabs as any).update = async () => ({});
    (mock.chrome as any).windows = { ...(mock.chrome as any).windows, update: async () => ({}) };
    for (const id of [7, 8, 9]) mock.setTabLive(id, true, true);
    loadBackground(mock);
    return mock;
  }
  const settle = () => new Promise((r) => setTimeout(r, 150));

  it("only the recording's tab gets the video, in its top frame", async () => {
    const mock = withTabs({ tb_rec_owner_v1: { origin: SITE, tabId: 7 } });
    mock.chrome.runtime.onMessage.emit(stop, offscreen, () => {});
    await settle();
    const sent = mock.sentOfType("tb:rec:auto-stopped");
    expect(sent.map((s) => s.tabId)).toEqual([7]);
    expect((sent[0].message as any).recording).toMatchObject({ dataUrl: recording.dataUrl });
    expect(sent[0].options).toMatchObject({ frameId: 0 });
  });

  it("with no known recording tab, every tab hears the stop but none gets the video", async () => {
    const mock = withTabs({});
    mock.chrome.runtime.onMessage.emit(stop, offscreen, () => {});
    await settle();
    const sent = mock.sentOfType("tb:rec:auto-stopped");
    expect(sent.map((s) => s.tabId).sort()).toEqual([7, 8, 9]);
    for (const s of sent) expect((s.message as any).recording).toBeNull();
  });

  it("the content script still delivers whatever the worker sends (the worker is the gate)", () => {
    const cs = readFileSync(join(__dirname, "..", "tracebug-extension", "content-script.js"), "utf8");
    // If this listener ever starts filtering, the worker tests above stop being
    // the whole story: re-check both together.
    expect(cs).toMatch(/message\.type === "tb:rec:auto-stopped"[\s\S]{0,200}dispatchToPage\("tracebug-rec-auto-stopped"/);
  });
});

describe("only the showing tab gets a screenshot (EXT-2)", () => {
  function withTabs(active: Record<number, boolean>) {
    const mock = createChromeMock();
    (mock.chrome.tabs as any).get = (id: number, cb: (t?: unknown) => void) => cb(id in active ? { id, active: active[id] } : undefined);
    loadBackground(mock);
    return mock;
  }

  it("a background tab is refused", async () => {
    const mock = withTabs({ 7: true, 8: false });
    const res = await ask(mock, { type: "CAPTURE_SCREENSHOT" }, page(OTHER, 8));
    expect(res.error).toBeTruthy();
    expect(res.dataUrl).toBeUndefined();
  });

  it("the tab in front still gets its picture", async () => {
    const mock = withTabs({ 7: true });
    const res = await ask(mock, { type: "CAPTURE_SCREENSHOT" }, page(SITE, 7));
    expect(res.dataUrl).toMatch(/^data:image\/png/);
  });
});
