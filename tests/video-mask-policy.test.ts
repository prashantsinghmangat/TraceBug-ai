// @vitest-environment jsdom
// PRIV-7 video policy (owner, 2026-12-05): a video cannot hide a masked area
// (blur tool, tb-mask / tb-block / data-tb-mask), so video fails closed — it
// does not start while anything is masked, and if a mask appears during a
// recording the recording stops and the WHOLE video is dropped (page copy and
// the extension recorder's stored copy). The DOM replay, which masks, is kept.
// The recorder runs for real here against a fake screen share.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../src/ext-rpc", () => ({ rpcCall: (...a: unknown[]) => rpc(...a) }));
const stashed: unknown[] = [];
vi.mock("../src/rrweb-recorder", () => ({
  startDomRecording: vi.fn(async () => true),
  stopDomRecording: vi.fn(() => [{ type: 2, data: {} }]),
  snapshotDomEvents: vi.fn(() => [{ type: 2, data: {} }]),
  stashDomReplay: vi.fn((events: unknown[]) => { stashed.push(events); }),
}));

import {
  startVideoRecording, stopVideoRecording, captureRollingBuffer, getLastVideoRecording,
  isVideoRecording, setAutoStopHandler, takeLastEndReason, abortVideoRecording, clearVideoRecording,
} from "../src/video-recorder";
import { endReasonText, isEndReason, MASKED_VIDEO_TEXT } from "../src/recording-end";
import { hasMaskedRegions, watchMaskedRegions } from "../src/mask-regions";

// ── A fake screen share ──────────────────────────────────────────────────
let displayCalls = 0;
class FakeRecorder {
  static isTypeSupported() { return true; }
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() { this.state = "recording"; }
  requestData() { this.ondataavailable?.({ data: new Blob([new Uint8Array(400)], { type: "video/webm" }) }); }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(400)], { type: "video/webm" }) });
    setTimeout(() => this.onstop?.(), 0);
  }
}
function fakeStream() {
  const track = { stop: vi.fn(), addEventListener: vi.fn(), kind: "video" };
  return { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [], addTrack: vi.fn() };
}

const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  displayCalls = 0;
  rpc.mockReset();
  stashed.length = 0;
  document.body.innerHTML = `<p id="plain">Order total</p>`;
  (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getDisplayMedia: vi.fn(async () => { displayCalls++; return fakeStream(); }), getUserMedia: vi.fn() },
  });
  delete (window as unknown as { __TRACEBUG_INITIALIZED__?: boolean }).__TRACEBUG_INITIALIZED__;
  takeLastEndReason();
});
afterEach(() => {
  setAutoStopHandler(null);
  if (isVideoRecording()) abortVideoRecording();
  clearVideoRecording();
});

const mask = (html = `<span class="tb-mask">4111 1111 1111 1111</span>`) => document.body.insertAdjacentHTML("beforeend", html);

describe("masked-region watch", () => {
  it("finds marks in the document and in open shadow roots", () => {
    expect(hasMaskedRegions(document)).toBe(false);
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.attachShadow({ mode: "open" }).innerHTML = `<i data-tb-mask>000-12-3456</i>`;
    expect(hasMaskedRegions(document)).toBe(true);
  });

  it("fires once: at once, on a DOM change, or from the timer for shadow roots", async () => {
    mask();
    const now = vi.fn();
    watchMaskedRegions(now)();
    expect(now).toHaveBeenCalledTimes(1);
    document.body.innerHTML = "<p>x</p>";

    const later = vi.fn();
    const stop = watchMaskedRegions(later);
    expect(later).not.toHaveBeenCalled();
    document.querySelector("p")!.classList.add("tb-blurred-el", "tb-mask"); // what the blur tool does
    await flush();
    expect(later).toHaveBeenCalledTimes(1);
    stop();

    document.body.innerHTML = "<div id='h'></div>";
    const inShadow = vi.fn();
    const stop2 = watchMaskedRegions(inShadow, document, 30);
    document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML = `<b class="tb-block">x</b>`;
    await flush(80);
    expect(inShadow).toHaveBeenCalledTimes(1);
    stop2();
  });
});

describe("video fails closed (in-page recorder)", () => {
  it("does not start while anything is masked, and says why (blocked → capture without video)", async () => {
    mask();
    const status = vi.fn();
    expect(await startVideoRecording({ onStatus: status })).toBe(false);
    expect(displayCalls).toBe(0); // the share picker never opened
    expect(status).toHaveBeenCalledWith("blocked", MASKED_VIDEO_TEXT);
    expect(isVideoRecording()).toBe(false);
  });

  it("a mask appearing mid-recording stops it and drops the whole video; the replay is kept", async () => {
    const autoStop = vi.fn();
    setAutoStopHandler(autoStop);
    expect(await startVideoRecording({})).toBe(true);
    expect(isVideoRecording()).toBe(true);
    mask(); // e.g. the HUD's Blur, or the page adding a private panel
    await flush(60);
    expect(isVideoRecording()).toBe(false);
    expect(autoStop).toHaveBeenCalledWith(null);
    expect(getLastVideoRecording()).toBeNull();
    expect(takeLastEndReason()).toBe("masked");
    expect(stashed.length).toBe(1);
  });

  it("Stop after a mask was seen (even if it is gone again) keeps no video", async () => {
    expect(await startVideoRecording({})).toBe(true);
    const el = document.getElementById("plain")!;
    el.classList.add("tb-mask");
    await flush(0); // on screen for a moment (the observer sees it)…
    el.classList.remove("tb-mask"); // …then unblurred before Stop
    const rec = await stopVideoRecording();
    expect(rec).toBeNull();
    expect(getLastVideoRecording()).toBeNull();
  });

  it("'capture the last seconds' gives no clip once something is masked", async () => {
    expect(await startVideoRecording({ mode: "rolling" })).toBe(true);
    mask();
    expect(await captureRollingBuffer()).toBeNull();
    await flush(60);
    expect(isVideoRecording()).toBe(false);
  });

  it("with nothing masked, video works as before", async () => {
    expect(await startVideoRecording({})).toBe(true);
    const rec = await stopVideoRecording();
    expect(rec).not.toBeNull();
    expect(rec!.sizeBytes).toBeGreaterThan(0);
    expect(getLastVideoRecording()).toBe(rec);
    expect(takeLastEndReason()).toBeNull();
  });
});

describe("video fails closed (extension recorder)", () => {
  const raw = { dataUrl: "data:video/webm;base64," + "A".repeat(400), mimeType: "video/webm", durationMs: 1000, sizeBytes: 300, comments: [], startedAt: 1 };
  beforeEach(() => {
    (window as unknown as { __TRACEBUG_INITIALIZED__?: boolean }).__TRACEBUG_INITIALIZED__ = true;
    rpc.mockImplementation(async (type: string) => {
      if (type === "tb:rec:start") return { ok: true };
      if (type === "tb:rec:stop") return raw;
      if (type === "tb:rec:discard") return { ok: true };
      return null;
    });
  });

  it("refuses to start without asking the recorder", async () => {
    mask();
    expect(await startVideoRecording({ surfaceMode: "tab" })).toBe(false);
    expect(rpc).not.toHaveBeenCalledWith("tb:rec:start", expect.anything());
  });

  it("drops the recorder's stored copy too, so a ticket cannot restore it", async () => {
    expect(await startVideoRecording({ surfaceMode: "tab" })).toBe(true);
    mask();
    await flush(60);
    expect(rpc).toHaveBeenCalledWith("tb:rec:stop");
    expect(rpc).toHaveBeenCalledWith("tb:rec:discard");
    expect(getLastVideoRecording()).toBeNull();
  });

  it("keeps the video when nothing was masked (no discard)", async () => {
    expect(await startVideoRecording({ surfaceMode: "tab" })).toBe(true);
    expect(await stopVideoRecording()).not.toBeNull();
    expect(rpc).not.toHaveBeenCalledWith("tb:rec:discard");
  });
});

describe("end reason", () => {
  it("'masked' is a reason, in words", () => {
    expect(isEndReason("masked")).toBe(true);
    expect(endReasonText("masked")).toBe(MASKED_VIDEO_TEXT);
    expect(MASKED_VIDEO_TEXT).toMatch(/video can't hide it/);
  });
});
