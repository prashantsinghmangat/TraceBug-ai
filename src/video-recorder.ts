// ── Video Recorder ────────────────────────────────────────────────────────
// Two transports — both expose the same public API:
//
//   1. Extension transport (preferred when present):
//      Recording lives in an offscreen document owned by the Chrome extension,
//      so it survives host-page reloads, navigations, and tab switches. Page
//      sends RPC commands via CustomEvent → content script → background →
//      offscreen. Persistent until Stop is clicked or the user hits the
//      browser's native "Stop sharing" button.
//
//   2. In-page transport (npm SDK / non-extension fallback):
//      MediaStream + MediaRecorder live in the page's JS context. Page reload
//      kills the recording — there is no browser-supported way around this.
//      We harden this path with a beforeunload warning + pagehide auto-save
//      so the user never silently loses footage.
//
// Comments added during recording are timestamped relative to recording start
// so they can be synced to the video on playback in the Quick Bug modal.
// No backend, no API keys.

import { startDomRecording, stopDomRecording, snapshotDomEvents, stashDomReplay, type RrwebEvent } from "./rrweb-recorder";
import { hasMaskedRegions, watchMaskedRegions } from "./mask-regions";
// The page→content-script→background RPC helper moved to src/ext-rpc.ts in
// Phase 2b so the provider bridge could share its id/timeout shape.
import { rpcCall } from "./ext-rpc";
import { isEndReason, RECORDING_LIMIT_S, MASKED_VIDEO_TEXT, type RecordingEndReason } from "./recording-end";
import { showPickerHint, hidePickerHint } from "./ui/pre-record";
import { isSystemPermissionDenial, explainCaptureFailure } from "./capture-errors";

export interface VideoComment {
  /** Milliseconds since recording started. */
  offsetMs: number;
  text: string;
}

export interface VideoRecording {
  /** Blob URL (in-memory). Revokes on clearVideoRecording(). */
  url: string;
  /** Underlying Blob — caller can re-download or upload. */
  blob: Blob;
  /** Raw base64 data URL, preserved across modal re-opens / page reloads.
   *  We hand this to the HTML export so it doesn't depend on the blob URL
   *  still being attached to a live document context. */
  dataUrl?: string;
  durationMs: number;
  mimeType: string;
  sizeBytes: number;
  comments: VideoComment[];
  /** Wall-clock timestamp of when recording started. */
  startedAt: number;
  /** rrweb DOM-replay event stream captured for this recording (in-page
   *  transport). Embedded in the .html export in place of the base64 video. */
  rrwebEvents?: unknown[];
  /** Set when it stopped by itself, not from Stop (src/recording-end.ts). */
  endReason?: RecordingEndReason;
}

// ── Extension wire formats ────────────────────────────────────────────────
// Shapes of the payloads the offscreen document sends back over the RPC
// bridge (CustomEvent → content script → background → offscreen). Blob can't
// cross chrome.runtime messaging, so recordings travel as base64 dataUrls.

interface RawRecording {
  dataUrl?: string;
  mimeType?: string;
  durationMs?: number;
  sizeBytes?: number;
  comments?: VideoComment[];
  startedAt?: number;
  error?: string;
  endReason?: string;
}

interface OffscreenStatus {
  active?: boolean;
  mode?: string;
  capturesTaken?: number;
  comments?: VideoComment[];
  mimeType?: string;
  startedAt?: number;
  elapsedMs?: number;
  micIncluded?: boolean;
  micMuted?: boolean;
  /** When the first real video data landed (0 = not yet). */
  liveAt?: number;
}

// ── Shadow state (read by sync getters in both transports) ───────────────

let _active = false;
let _startedAt = 0;
let _mimeType = "";
let _mode: "rolling" | "standard" = "rolling";
let _comments: VideoComment[] = [];
let _capturesTaken = 0;
let _lastRecording: VideoRecording | null = null;
// "blocked" is distinct from "error" on purpose (Phase 4): it means the capture
// never started because the OPERATING SYSTEM refused, which is the one failure
// here that has a specific fix and a one-click fallback. Callers render it as
// an actionable notice rather than another red toast; the union makes TypeScript
// point at any caller that forgets.
let _onStatus: ((status: "recording" | "stopped" | "error" | "warning" | "blocked", message?: string) => void) | null = null;

// ── Recording length limit (recording-end.ts RECORDING_LIMIT_S) ──────────
// Warn 30 s and 5 s before, then stop and say why. Counted from when the
// recording STARTED (the recorder's own start time), not from this page's
// load: a recording carried across pages re-arms here and must not get a
// fresh allowance each time.

const WARN_BEFORE_S = 30;
const FINAL_WARN_BEFORE_S = 5;

let _warnTimer: ReturnType<typeof setTimeout> | null = null;
let _finalWarnTimer: ReturnType<typeof setTimeout> | null = null;
let _autoStopTimer: ReturnType<typeof setTimeout> | null = null;

function clearDurationCapTimers(): void {
  if (_warnTimer) { clearTimeout(_warnTimer); _warnTimer = null; }
  if (_finalWarnTimer) { clearTimeout(_finalWarnTimer); _finalWarnTimer = null; }
  if (_autoStopTimer) { clearTimeout(_autoStopTimer); _autoStopTimer = null; }
}

/** ms until the limit, from the recording's own start (exported for tests). */
export function msLeftInRecording(startedAt: number, now: number = Date.now()): number {
  const elapsed = startedAt > 0 && startedAt <= now ? now - startedAt : 0;
  return Math.max(0, RECORDING_LIMIT_S * 1000 - elapsed);
}

function scheduleDurationCap(): void {
  clearDurationCapTimers();
  const left = msLeftInRecording(_startedAt);
  const warnIn = left - WARN_BEFORE_S * 1000;
  if (warnIn > 0) {
    _warnTimer = setTimeout(() => {
      if (!_active) return;
      _onStatus?.("warning", `${WARN_BEFORE_S} seconds left: recordings stop at ${RECORDING_LIMIT_S / 60} minutes`);
    }, warnIn);
  }
  const finalIn = left - FINAL_WARN_BEFORE_S * 1000;
  if (finalIn > 0) {
    _finalWarnTimer = setTimeout(() => {
      if (!_active) return;
      _onStatus?.("warning", `Recording stops in ${FINAL_WARN_BEFORE_S} seconds`);
    }, finalIn);
  }
  _autoStopTimer = setTimeout(async () => {
    if (!_active) return;
    _lastEndReason = "time-limit";
    try {
      const recording = await stopVideoRecording();
      if (recording) recording.endReason = "time-limit";
      _onAutoStop?.(recording);
    } catch {
      _onAutoStop?.(null);
    }
  }, left);
}

// ── Masked regions (PRIV-7) ──────────────────────────────────────────────
// A video cannot hide a masked area: the blur tool's CSS blur leaves large
// text readable, and a region the site marks private (tb-mask / tb-block /
// data-tb-mask) has no look at all. Redacting the recorded frames is not
// reliable (the page and the recorder run in different processes and the
// boxes would lag scrolling), so video fails closed: it does not start while
// anything is masked, and once a mask appears the recording stops and the
// whole video is dropped — the frames just before it was noticed may already
// show the region. The DOM replay (which masks) and the rest are kept.

let _maskSeen = false;
let _stopMaskWatch: (() => void) | null = null;
let _maskStopping = false;

function armMaskWatch(): void {
  _stopMaskWatch?.();
  _maskSeen = false;
  if (typeof document === "undefined") return;
  _stopMaskWatch = watchMaskedRegions(() => {
    _maskSeen = true;
    // A task later: when armed by a restore, the caller mounts the HUD first.
    setTimeout(() => { void stopBecauseMasked(); }, 0);
  });
}

function disarmMaskWatch(): void {
  _stopMaskWatch?.();
  _stopMaskWatch = null;
}

/** Was anything masked during this recording (or is it now)? */
function maskedDuringRecording(): boolean {
  return _maskSeen || (typeof document !== "undefined" && hasMaskedRegions(document));
}

async function stopBecauseMasked(): Promise<void> {
  if (!_active || _maskStopping) return;
  _maskStopping = true;
  try {
    const recording = await stopVideoRecording(); // null: masked, so dropped
    _onAutoStop?.(recording);
  } catch {
    _onAutoStop?.(null);
  } finally {
    _maskStopping = false;
  }
}

/** Drop a recording made while something was masked: the page copy, and the
 *  extension recorder's stored copy (a ticket would restore it from there).
 *  Keeps its DOM replay for the ticket, which masks. */
async function dropMaskedVideo(recording: VideoRecording | null, startedAt: number, domEvents: unknown[]): Promise<null> {
  _lastEndReason = "masked";
  const events = recording?.rrwebEvents?.length ? recording.rrwebEvents : domEvents;
  if (events.length && startedAt > 0) {
    try { stashDomReplay(events as RrwebEvent[], startedAt, Date.now() - startedAt); } catch {}
  }
  clearVideoRecording();
  if (isExtensionContext()) await rpcCall("tb:rec:discard").catch(() => {});
  return null;
}

// ── In-page-only state (null when extension transport is in use) ─────────

let _recorder: MediaRecorder | null = null;
let _stream: MediaStream | null = null;
let _chunks: Blob[] = [];
// Guards against the native-"Stop sharing" track `ended` handler re-entering
// the stop flow when WE call track.stop() during finalization (which would
// double-fire _onAutoStop → the ticket modal opening twice).
let _stopping = false;

// ── Auto-stop callback (when user hits browser's "Stop sharing" button) ──
// SDK init wires this so the HUD can dismiss + Quick Bug modal can open with
// the finalized recording.

let _onAutoStop: ((recording: VideoRecording | null) => void) | null = null;
/** Why the last recording stopped by itself; null after a Stop. Read once by the ticket. */
let _lastEndReason: RecordingEndReason | null = null;
export function takeLastEndReason(): RecordingEndReason | null {
  const r = _lastEndReason;
  _lastEndReason = null;
  return r;
}

export function setAutoStopHandler(cb: ((recording: VideoRecording | null) => void) | null): void {
  _onAutoStop = cb;
}

// ── Transport detection ──────────────────────────────────────────────────

/** True when the SDK is running inside the browser extension (the init script
 *  sets this flag), rather than as the npm SDK on a plain page. Exported so
 *  capture-ownership can decide whether there is a worker to ask at all. */
export function isExtensionContext(): boolean {
  return !!(window as Window & { __TRACEBUG_INITIALIZED__?: boolean }).__TRACEBUG_INITIALIZED__;
}

// ── Public sync queries ──────────────────────────────────────────────────

export function isVideoSupported(): boolean {
  if (isExtensionContext()) return true; // offscreen handles capability
  return !!(
    typeof navigator !== "undefined" &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === "function" &&
    typeof window.MediaRecorder === "function"
  );
}

export function isVideoRecording(): boolean {
  return _active;
}

export function isRollingMode(): boolean {
  return _active && _mode === "rolling";
}

export function getCaptureCount(): number {
  return _capturesTaken;
}

export function getVideoElapsedMs(): number {
  if (!_active) return 0;
  // Subtract any time spent paused so the HUD timer matches the actual
  // recorded duration.
  return Date.now() - _startedAt - _pausedMs - (_paused ? Date.now() - _pausedAt : 0);
}

export function getLastVideoRecording(): VideoRecording | null {
  return _lastRecording;
}

// ── Pause / Resume ───────────────────────────────────────────────────────
// Only the in-page transport supports pause/resume today — the extension's
// MediaRecorder lives in the offscreen doc and would need an additional RPC
// pair to drive it. Pause on the extension path is a no-op for now; the HUD
// button is still wired so the UI is consistent across both transports.

let _paused = false;
let _pausedAt = 0;
let _pausedMs = 0;

export function isVideoPaused(): boolean {
  return _paused;
}

export function pauseVideoRecording(): void {
  if (!_active || _paused) return;
  _paused = true;
  _pausedAt = Date.now();
  if (_recorder && _recorder.state === "recording") {
    try { _recorder.pause(); } catch {}
  }
}

export function resumeVideoRecording(): void {
  if (!_active || !_paused) return;
  _pausedMs += Date.now() - _pausedAt;
  _paused = false;
  _pausedAt = 0;
  if (_recorder && _recorder.state === "paused") {
    try { _recorder.resume(); } catch {}
  }
}

// ── Microphone mute ──────────────────────────────────────────────────────
// Toggling `enabled` on the mic track sends silence downstream without
// detaching the track — resume just flips it back. Works regardless of
// whether the mic came from displayMedia's audio:true or a separately
// captured getUserMedia track.

/**
 * Is screen recording offered in the EXTENSION? Not in 1.11.
 *
 * ── THE ONE SWITCH. Set this true in 1.11.2 to bring video back. ──
 *
 * The extension's recorder runs in an offscreen document and the page only
 * holds a handle to it. Four bugs in that seam surfaced in real use and are
 * written up in docs/launch/video-1.11.1.md: a lost recording on stop, no
 * fullscreen in the preview, a microphone that cannot be granted from any
 * surface that can prompt, and a HUD mute button wired to a stream the page
 * does not own. Events-only capture - the 1.11 default and the headline
 * feature - is unaffected by all of them, so video is paused rather than
 * shipped broken.
 *
 * This gates the EXTENSION only. The npm SDK records in the page, owns its own
 * stream, and is untouched.
 *
 * The stored preference (`tb_record_opts.video`) is deliberately NOT cleared,
 * so a user who had video on gets it back in 1.11.2 without re-choosing.
 */
export const VIDEO_ENABLED_IN_EXTENSION = true;

/** Can this transport start a screen recording at all? */
export function isVideoOffered(): boolean {
  return !isExtensionContext() || VIDEO_ENABLED_IN_EXTENSION;
}

// Extension-mode mic state, mirrored from the offscreen document (which owns
// the real stream — see _extMicIncluded's write sites below). Bug 4
// (video-1.11.1.md): the three functions below used to read `_stream`
// unconditionally, which is always null in the extension since the stream
// lives in offscreen.js, so the HUD mic button was permanently dead there.
let _extMicIncluded = false;
let _extMicMuted = false;

// ── "Live": frames are really reaching the recording ─────────────────────
// Measured 2026-12-01 (e2e/probe-first-frame.mjs, Chromium + Chrome): the
// capturer delivers one frame, then usually nothing for 2.1–2.6 s, so whatever
// the user does in that window is a still picture in the video. Frames resume
// ~0.1–0.2 s before the first non-empty MediaRecorder chunk, which makes that
// chunk the signal: content-independent (a static page sends no frames at
// all, so counting frames can't work) and the same in every browser. The HUD
// says "Starting…" until then, so the user knows when to begin.
let _liveAt = 0;
let _onLive: (() => void) | null = null;
/** Past this, call it live anyway: the HUD must not say "Starting…" forever
 *  because a signal got lost (e.g. it fired while the page was navigating). */
export const LIVE_FALLBACK_MS = 6000;

export function isVideoLive(): boolean {
  if (!_active) return false;
  return _liveAt > 0 || getVideoElapsedMs() >= LIVE_FALLBACK_MS;
}

/** One listener (the HUD), told the moment the recording goes live. */
export function setVideoLiveListener(cb: (() => void) | null): void { _onLive = cb; }

function markVideoLive(at: number = Date.now()): void {
  if (_liveAt) return;
  _liveAt = at;
  try { _onLive?.(); } catch { /* a HUD refresh is never worth a recording */ }
}

/** Called from wireStartedListener (tb:rec:started) and
 *  restoreFromOffscreenIfActive (tb:rec:status) once the offscreen document
 *  reports whether a mic track actually made it into the recording. */
export function _setExtMicState(included: boolean, muted: boolean): void {
  _extMicIncluded = included;
  _extMicMuted = muted;
}

export function hasMicrophoneTrack(): boolean {
  if (isExtensionContext()) return _extMicIncluded;
  if (!_stream) return false;
  // Audio tracks from getDisplayMedia's `audio: true` are system/tab audio,
  // not the mic. The mic track is the one we added via getUserMedia in
  // startVideoRecordingInPage and is tagged with label containing
  // "microphone" or kind === "audio" with a non-empty deviceId.
  return _stream.getAudioTracks().length > 0;
}

export function isMicrophoneMuted(): boolean {
  if (isExtensionContext()) return _extMicIncluded && _extMicMuted;
  if (!_stream) return false;
  const tracks = _stream.getAudioTracks();
  if (tracks.length === 0) return false;
  return tracks.some(t => !t.enabled);
}

export function setMicrophoneMuted(muted: boolean): void {
  if (isExtensionContext()) {
    if (!_extMicIncluded) return;
    _extMicMuted = muted; // optimistic — the HUD updates immediately
    rpcCall("tb:rec:mic-mute", { muted }).catch(() => {});
    return;
  }
  if (!_stream) return;
  _stream.getAudioTracks().forEach(t => { t.enabled = !muted; });
}

// ── Public mutators — dispatch to the right transport ────────────────────

/**
 * The sentence shown when an extension Tab-mode recording fell back to the
 * browser's share picker. `reason` comes from background.js
 * (resolveTabCaptureStreamId) or offscreen.js ("expired").
 */
export function explainTabModeFallback(reason?: string): string {
  const tail = " — used the browser's share dialog instead.";
  switch (reason) {
    case "permission": return "Tab recording permission was declined" + tail;
    case "expired": return "Chrome's tab recording link expired before it could be used" + tail;
    case "not-allowed": return "Chrome doesn't allow recording this page directly" + tail;
    default: return "Tab recording isn't available here" + tail;
  }
}

// Coalesces concurrent startVideoRecording() calls (e.g., the SDK listener
// firing twice for some reason, or the popup dispatching the action while
// a previous start is still mid-flight awaiting getDisplayMedia). Without
// this, two concurrent calls each fire their own tb:rec:start RPC and the
// user sees the share-picker twice.
let _startInFlight: Promise<boolean> | null = null;

export async function startVideoRecording(options?: {
  mode?: "rolling" | "standard";
  /** "tab" prefers the current tab silently (extension) or via
   *  `preferCurrentTab` (SDK). "desktop" shows the full screen-picker.
   *  "auto" (extension) follows the popup's stored Tab/Desktop choice,
   *  resolved in background.js. Default "desktop" for backwards compatibility. */
  surfaceMode?: "tab" | "desktop" | "auto";
  withMicrophone?: boolean;
  onStatus?: (status: "recording" | "stopped" | "error" | "warning" | "blocked", message?: string) => void;
}): Promise<boolean> {
  if (_active) return false;
  if (_startInFlight) return _startInFlight;
  // The one line explaining the browser's share dialog, shown here because
  // every transport and every caller — popup, keyboard command, toolbar,
  // SDK — funnels through this function. Cleared in the finally, which covers
  // started, cancelled and failed alike. Guarded for non-DOM callers (tests,
  // SSR): this module is otherwise DOM-agnostic at import time.
  // Extension Tab mode opens no dialog at all, so there is nothing to explain;
  // if it falls back to the picker, the reason is shown once recording starts.
  const hintable = typeof document !== "undefined" && !!document.body &&
    !((options?.surfaceMode === "tab" || options?.surfaceMode === "auto") && isExtensionContext());
  if (hintable) showPickerHint(options?.surfaceMode === "auto" ? "desktop" : options?.surfaceMode);
  _startInFlight = _startVideoRecordingInner(options).finally(() => {
    _startInFlight = null;
    if (hintable) hidePickerHint();
  });
  return _startInFlight;
}

async function _startVideoRecordingInner(options?: {
  mode?: "rolling" | "standard";
  surfaceMode?: "tab" | "desktop" | "auto";
  withMicrophone?: boolean;
  onStatus?: (status: "recording" | "stopped" | "error" | "warning" | "blocked", message?: string) => void;
}): Promise<boolean> {
  _onStatus = options?.onStatus || null;
  _liveAt = 0;
  const requestedMode = options?.mode === "standard" ? "standard" : "rolling";
  const surfaceMode = options?.surfaceMode === "tab" || options?.surfaceMode === "auto" ? options.surfaceMode : "desktop";

  // Refuse here, not just in the UI. Entry points that never touch the popup -
  // the Alt+B command, a replayed message, a stored pref read at startup - all
  // funnel through this function, so this is the only place that can make the
  // guarantee hold. See VIDEO_ENABLED_IN_EXTENSION.
  if (!isVideoOffered()) {
    _onStatus?.("error", "Screen recording is paused in this version — capturing console, network and a replay instead.");
    return false;
  }
  // PRIV-7: never record video while part of the page is masked. "blocked":
  // callers show it with a one-click capture without video.
  if (typeof document !== "undefined" && hasMaskedRegions(document)) {
    _onStatus?.("blocked", MASKED_VIDEO_TEXT);
    return false;
  }

  if (isExtensionContext()) {
    const result = await rpcCall<{ ok: boolean; error?: string; tabModeFallback?: boolean; tabModeReason?: string }>("tb:rec:start", {
      mode: requestedMode,
      surfaceMode,
      withMicrophone: !!options?.withMicrophone,
    }).catch((err) => ({ ok: false, error: (err && err.message) || String(err), tabModeFallback: undefined, tabModeReason: undefined }));

    if (!result || !result.ok) {
      if (result?.error === "cancelled") _onStatus?.("stopped", "cancelled");
      else if (result?.error === "system-permission") {
        // The recorder host could not even get a stream: the OS refused. Only
        // the page can say so — the offscreen document has no UI, and a code is
        // all that survives the RPC boundary.
        _onStatus?.("blocked", explainCaptureFailure("system-permission")!);
      }
      else _onStatus?.("error", result?.error || "Could not start screen capture.");
      return false;
    }

    // Tab mode wasn't usable this time and the recording fell back to the
    // share picker — the one the user chose Tab to avoid. Say why.
    if (surfaceMode !== "desktop" && result.tabModeFallback) {
      _onStatus?.("warning", explainTabModeFallback(result.tabModeReason));
    }

    _active = true;
    _startedAt = Date.now();
    _mode = requestedMode;
    _capturesTaken = 0;
    _comments = [];
    _mimeType = "video/webm";
    // Capture the DOM replay in the page context alongside the offscreen video.
    // Best-effort + lazy: no-op if rrweb is unavailable (stubbed in the ext bundle).
    void startDomRecording();
    // Same 2-min cloud-share cap as the in-page path. Previously the extension
    // transport had NO client cap, so a long recording would silently blow past
    // the 50 MB cloud-upload limit. Cleared by finalizeStop on any stop.
    scheduleDurationCap();
    armMaskWatch();
    _onStatus?.("recording");
    return true;
  }

  // No popup choice to follow in the npm SDK: "auto" means the full picker.
  return startVideoRecordingInPage(requestedMode, { ...options, surfaceMode: surfaceMode === "auto" ? "desktop" : surfaceMode });
}

/** Stop and finalize. Resolves null, with the video dropped, when anything was
 *  masked during the recording (see "Masked regions" above). */
export async function stopVideoRecording(): Promise<VideoRecording | null> {
  if (!_active) return null;
  const startedAt = _startedAt;
  _lastDomEvents = [];
  const recording = await stopRecordingTransport();
  const masked = maskedDuringRecording();
  disarmMaskWatch();
  return masked ? dropMaskedVideo(recording, startedAt, _lastDomEvents) : recording;
}

/** The DOM replay of the last extension stop, kept even when no video came back. */
let _lastDomEvents: unknown[] = [];

function stopRecordingTransport(): Promise<VideoRecording | null> {
  if (!_active) return Promise.resolve(null);
  if (isExtensionContext()) {
    return rpcCall<RawRecording | null>("tb:rec:stop").then((rec) => {
      const domEvents = stopDomRecording();
      _lastDomEvents = domEvents;
      const recording = rec && !rec.error ? hydrateRecording(rec) : null;
      if (recording) { recording.rrwebEvents = domEvents; revokeAndStash(recording); }
      finalizeStop(recording);
      return recording;
    }).catch(() => {
      finalizeStop(null);
      return null;
    });
  }
  return stopVideoRecordingInPage();
}

export async function captureRollingBuffer(): Promise<VideoRecording | null> {
  if (!_active) return null;
  // Masked now or earlier: no clip; the recording itself stops (PRIV-7).
  if (maskedDuringRecording()) { void stopBecauseMasked(); return null; }
  const recording = await captureRollingTransport();
  if (recording && maskedDuringRecording()) {
    clearVideoRecording();
    void stopBecauseMasked();
    return null;
  }
  return recording;
}

function captureRollingTransport(): Promise<VideoRecording | null> {
  if (!_active) return Promise.resolve(null);
  if (isExtensionContext()) {
    return rpcCall<RawRecording | null>("tb:rec:capture").then((rec) => {
      if (!rec || rec.error) return null;
      const recording = hydrateRecording(rec);
      recording.rrwebEvents = snapshotDomEvents();
      revokeAndStash(recording);
      _capturesTaken += 1;
      // Comments reset for the next capture (mirroring offscreen behavior).
      _comments = [];
      return recording;
    }).catch(() => null);
  }
  return captureRollingBufferInPage();
}

/** Drop the cached recording and revoke its blob URL. */
/**
 * Swap the page's last recording for an edited copy (the ticket modal's trim).
 * Page memory only: the extension's stored copy keeps the original, so a page
 * reload before export brings the full recording back.
 */
export async function replaceLastVideoRecording(
  next: Omit<VideoRecording, "url" | "dataUrl" | "sizeBytes">,
): Promise<VideoRecording> {
  const dataUrl = await blobToDataUrl(next.blob);
  const recording: VideoRecording = { ...next, url: URL.createObjectURL(next.blob), dataUrl, sizeBytes: next.blob.size };
  revokeAndStash(recording);
  return recording;
}

export function clearVideoRecording(): void {
  if (_lastRecording) {
    try { URL.revokeObjectURL(_lastRecording.url); } catch {}
    _lastRecording = null;
  }
}

/** Force-stop without resolving a recording (used in destroy()). */
export function abortVideoRecording(): void {
  if (isExtensionContext()) {
    if (_active) rpcCall("tb:rec:stop").catch(() => {});
  } else {
    if (_recorder && _recorder.state !== "inactive") {
      try { _recorder.stop(); } catch {}
    }
    _stream?.getTracks().forEach(t => t.stop());
    _recorder = null;
    _stream = null;
    _chunks = [];
  }
  stopDomRecording();
  disarmMaskWatch();
  _active = false;
  _liveAt = 0;
  _comments = [];
  _capturesTaken = 0;
  _startedAt = 0;
  _mode = "rolling";
  _paused = false;
  _pausedAt = 0;
  _pausedMs = 0;
}

/** Trigger a browser download of the video blob. */
export function downloadVideoRecording(recording: VideoRecording, filename = "tracebug-recording.webm"): void {
  const a = document.createElement("a");
  a.href = recording.url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// ── Restore state on page load (extension mode only) ─────────────────────
// Called by the SDK init. Pings the offscreen for status; if a recording is
// active it bootstraps shadow state so the HUD can be re-mounted seamlessly.

export async function restoreFromOffscreenIfActive(): Promise<boolean> {
  if (!isExtensionContext()) return false;
  // With video paused there is never a recording to restore, and this RPC runs
  // on EVERY page load. Asking would wake a recorder host that 1.11 no longer
  // ships - see VIDEO_ENABLED_IN_EXTENSION.
  if (!isVideoOffered()) return false;
  const status = await rpcCall<OffscreenStatus | null>("tb:rec:status").catch(() => null);
  if (!status || !status.active) return false;

  _active = true;
  _mode = status.mode === "standard" ? "standard" : "rolling";
  _capturesTaken = status.capturesTaken || 0;
  _comments = Array.isArray(status.comments) ? status.comments.slice() : [];
  _mimeType = status.mimeType || "video/webm";
  _startedAt = status.startedAt || (Date.now() - (status.elapsedMs || 0));
  _setExtMicState(!!status.micIncluded, !!status.micMuted);
  // A page re-injected mid-recording missed the live broadcast if it came
  // while the page was navigating; the offscreen remembers it.
  _liveAt = typeof status.liveAt === "number" && status.liveAt > 0 ? status.liveAt : 0;
  // The limit carries over: counted from the recording's start, not this page.
  scheduleDurationCap();
  armMaskWatch();
  return true;
}

/**
 * Ask the offscreen document for its last-finalized recording. Used when the
 * page-side `_lastRecording` is null (e.g., lost to a page reload between
 * Stop and modal mount). Stashes the recording so getLastVideoRecording()
 * returns it for the rest of the page's lifetime.
 *
 * Returns the recovered recording, or null if the offscreen has no
 * recording to give (e.g., never started, already cleared, RPC failed).
 */
export async function restoreLastRecordingFromOffscreen(): Promise<VideoRecording | null> {
  // Same reason as above: called on every ticket open and every export.
  if (isExtensionContext() && !isVideoOffered()) return null;
  if (!isExtensionContext()) return null;
  if (isUsableRecording(_lastRecording)) return _lastRecording;
  try {
    const raw = await rpcCall<RawRecording | null>("tb:rec:last-recording").catch(() => null);
    if (!raw) return null;
    const recording = hydrateRecording(raw);
    if (isUsableRecording(recording)) {
      revokeAndStash(recording);
      return recording;
    }
    return null;
  } catch {
    return null;
  }
}

// ── Auto-stop subscription (extension mode only) ─────────────────────────
// Wired once at init. Listens for the content-script's auto-stop relay.

let _autoStopWired = false;
export function wireAutoStopListener(): void {
  if (_autoStopWired || typeof window === "undefined") return;
  _autoStopWired = true;
  window.addEventListener("tracebug-rec-auto-stopped", async (e: Event) => {
    const domEvents = stopDomRecording();
    const detail = (e as CustomEvent<{ recording?: RawRecording; reason?: unknown } | undefined>).detail;
    const recRaw = detail?.recording;
    // The recorder and the worker name the reason (recording-end.ts).
    const reason = isEndReason(detail?.reason) ? detail!.reason as RecordingEndReason : "share-ended";
    _lastEndReason = reason;
    let recording = recRaw ? hydrateRecording(recRaw) : null;
    // The broadcast can carry an empty stub if the offscreen finalized
    // before any chunks flushed, or if the IPC dropped the dataUrl. Fall
    // back to a direct RPC pull so the modal still gets the real video.
    if (!isUsableRecording(recording)) {
      try {
        const raw = await rpcCall<RawRecording | null>("tb:rec:last-recording").catch(() => null);
        const pulled = raw ? hydrateRecording(raw) : null;
        if (isUsableRecording(pulled)) recording = pulled;
      } catch {}
    }
    const startedAt = _startedAt;
    if (recording && isUsableRecording(recording)) { recording.rrwebEvents = domEvents; recording.endReason = reason; revokeAndStash(recording); }
    const masked = maskedDuringRecording();
    disarmMaskWatch();
    finalizeStop(recording);
    if (masked) recording = await dropMaskedVideo(recording, startedAt, domEvents);
    _onAutoStop?.(recording);
  });
}

// ── Recording-started subscription (extension mode only) ─────────────────
// Mirror of wireAutoStopListener: the offscreen broadcasts tb:rec:started the
// moment capture begins; the content-script relays it as `tracebug-rec-started`.
// We flip the page-side recording state (in case the start RPC reported
// cancelled by mistake) and let the SDK mount the HUD. Idempotent — the HUD
// guards double-mounts and we no-op if already active.

let _onStarted: (() => void) | null = null;
export function setStartedHandler(cb: (() => void) | null): void { _onStarted = cb; }

let _startedWired = false;
export function wireStartedListener(): void {
  if (_startedWired || typeof window === "undefined") return;
  _startedWired = true;
  // The offscreen's first non-empty chunk (see markVideoLive), relayed by the
  // worker and the content script like tb:rec:started.
  window.addEventListener("tracebug-rec-live", (e: Event) => {
    const d = ((e as CustomEvent).detail || {}) as { liveAt?: number };
    markVideoLive(typeof d.liveAt === "number" && d.liveAt > 0 ? d.liveAt : Date.now());
  });
  window.addEventListener("tracebug-rec-started", (e: Event) => {
    const d = ((e as CustomEvent).detail || {}) as {
      startedAt?: number; mode?: string; mimeType?: string;
      micRequested?: boolean; micIncluded?: boolean; audioIncluded?: boolean;
    };
    if (!_active) {
      _active = true;
      _startedAt = typeof d.startedAt === "number" ? d.startedAt : Date.now();
      _mode = d.mode === "standard" ? "standard" : "rolling";
      _mimeType = typeof d.mimeType === "string" && d.mimeType ? d.mimeType : "video/webm";
      // The start RPC's happy path didn't run (timed out or misreported
      // "cancelled" — likelier on Firefox, where the same 60s RPC window
      // covers the Share-screen gesture AND the native picker). Re-arm
      // everything that path would have armed: without these the recording
      // runs uncapped past the 2-min cloud limit and the export ships
      // without the rrweb DOM replay.
      void startDomRecording();
      scheduleDurationCap();
      armMaskWatch();
      _onStatus?.("recording");
    }
    _setExtMicState(!!d.micIncluded, false);
    // Mic was requested but the extension lacks microphone permission (an
    // offscreen document can't prompt). This is the one place that symptom
    // is visible at all — offscreen.js only logs a console.warn, which is
    // where "I turned the toggle on and there's still no audio" came from:
    // the toggle just means "I want this"; it is not proof the grant ever
    // happened, and nothing said otherwise until now. The message used to
    // say "turn on the microphone toggle" — wrong instruction when the
    // toggle was already on, which is exactly what triggers this branch.
    // The real fix is the grant, so the button goes straight to it.
    if (d.micRequested && d.micIncluded === false) {
      const root = document.getElementById("tracebug-root");
      if (root) {
        import("./ui/toast")
          .then((m) => m.showActionToast(
            "Recording without microphone — TraceBug doesn't have mic permission yet.",
            "Grant microphone access",
            () => { try { window.dispatchEvent(new CustomEvent("tracebug-open-mic-settings")); } catch {} },
            root,
            { autoDismissMs: null },
          ))
          .catch(() => {});
      }
    }
    // Desktop mode's "Share tab audio" toggle lives entirely inside Chrome's
    // native picker — nothing in this extension can see whether the user
    // ticked it, only whether the resulting stream actually came back with
    // an audio track. The mic-permission toast above only fires when
    // `withMicrophone` was requested; a recording with no mic requested AND
    // no tab/system audio either is silent with no indication anywhere, which
    // is exactly "I ticked every audio option I could find and it's still
    // silent" — this is the one place that can be told apart from "the user
    // never wanted audio" (this fires regardless of intent, but a toast on an
    // intentionally-silent recording costs far less than another report like
    // that one).
    if (!d.micRequested && d.audioIncluded === false) {
      const root = document.getElementById("tracebug-root");
      if (root) {
        import("./ui/toast")
          .then((m) => m.showToast("Recording has no audio — the browser didn't include tab/system audio for this capture.", root))
          .catch(() => {});
      }
    }
    _onStarted?.();
  });
}

// ── In-page transport (preserved unchanged) ──────────────────────────────

// Only name an audio codec when the stream has audio: Firefox's MediaRecorder
// given "…,opus" with no audio track emits no data and never fires `stop`
// (same fix as offscreen.js's pickMimeType).
function pickMimeType(hasAudio: boolean): string {
  const candidates = [
    ...(hasAudio ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"] : []),
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const MR = window.MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== "function") return "";
  for (const t of candidates) {
    if (MR.isTypeSupported(t)) return t;
  }
  return "";
}

async function startVideoRecordingInPage(
  requestedMode: "rolling" | "standard",
  options?: { withMicrophone?: boolean; surfaceMode?: "tab" | "desktop" }
): Promise<boolean> {
  if (!isVideoSupported()) {
    _onStatus?.("error", "Screen recording is not supported in this browser.");
    return false;
  }

  let displayStream: MediaStream;
  try {
    // For surfaceMode === "tab" we hint the browser to pre-select the
    // current tab. These constraints are best-effort — the spec only
    // recently added them and older Chromium silently ignores unknown
    // keys, so falling back to the standard picker is automatic.
    const constraints: MediaStreamConstraints & {
      preferCurrentTab?: boolean;
      selfBrowserSurface?: string;
      surfaceSwitching?: string;
      systemAudio?: string;
    } = {
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true,
    };
    if (options?.surfaceMode === "tab") {
      constraints.preferCurrentTab = true;
      constraints.selfBrowserSurface = "include";
      constraints.surfaceSwitching = "exclude";
      constraints.systemAudio = "exclude";
    }
    displayStream = await navigator.mediaDevices.getDisplayMedia(constraints as MediaStreamConstraints);
  } catch (err) {
    // Check the system denial FIRST: it also arrives as NotAllowedError, and
    // the cancel branch below would otherwise swallow it (see capture-errors.ts).
    if (isSystemPermissionDenial(err)) {
      _onStatus?.("blocked", explainCaptureFailure("system-permission")!);
      return false;
    }
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError" || name === "AbortError") {
      _onStatus?.("stopped", "cancelled");
      return false;
    }
    _onStatus?.("error", (err instanceof Error && err.message) || "Could not start screen capture.");
    return false;
  }

  if (options?.withMicrophone) {
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      micStream.getAudioTracks().forEach(t => displayStream.addTrack(t));
    } catch {}
  }

  _stream = displayStream;
  _chunks = [];
  _comments = [];
  _startedAt = Date.now();
  _mimeType = pickMimeType(displayStream.getAudioTracks().length > 0);
  _mode = requestedMode;
  _capturesTaken = 0;

  try {
    _recorder = _mimeType
      ? new MediaRecorder(displayStream, { mimeType: _mimeType })
      : new MediaRecorder(displayStream);
  } catch (err) {
    _stream.getTracks().forEach(t => t.stop());
    _stream = null;
    _onStatus?.("error", (err instanceof Error && err.message) || "MediaRecorder could not be created.");
    return false;
  }

  _recorder.ondataavailable = (e: BlobEvent) => {
    if (e.data && e.data.size > 0) {
      _chunks.push(e.data);
      markVideoLive();
    }
  };

  // Native "Stop sharing" → finalize the recording AND fire the auto-stop
  // callback so the SDK's host (toolbar) can reset its button state, hide
  // the recording HUD, and open the bug ticket modal. Without this, the
  // toolbar stays "recording…" forever from the user's POV.
  displayStream.getVideoTracks().forEach(track => {
    track.addEventListener("ended", async () => {
      // Ignore the `ended` we trigger ourselves by calling track.stop() during
      // a normal stop — only the user's native "Stop sharing" should auto-stop.
      if (!_active || _stopping) return;
      try {
        const recording = await stopVideoRecording();
        _onAutoStop?.(recording);
      } catch {
        _onAutoStop?.(null);
      }
    });
  });

  _recorder.start(1000);
  _active = true;
  _paused = false;
  _pausedMs = 0;
  _pausedAt = 0;

  // Capture the DOM replay stream alongside the video. Lazy + best-effort —
  // falls back silently to video-only if rrweb can't load.
  void startDomRecording();

  // Page-reload safety net: warn the user, and finalize chunks on pagehide.
  installInPageReloadGuards();

  // Schedule the 2-min cloud-share cap — warnings at 1:30 / 1:55, auto-stop
  // at 2:00. Cleared on any stop path so manual stops don't double-fire.
  scheduleDurationCap();
  armMaskWatch();

  _onStatus?.("recording");
  return true;
}

function stopVideoRecordingInPage(): Promise<VideoRecording | null> {
  return new Promise((resolve) => {
    if (!_recorder || _recorder.state === "inactive") {
      finalizeStop(null);
      resolve(null);
      return;
    }
    _stopping = true;
    const recorder = _recorder;
    const stream = _stream;
    const startedAt = _startedAt;
    const mimeType = _mimeType || "video/webm";
    const comments = _comments.slice();

    recorder.onstop = async () => {
      const blob = new Blob(_chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      // Encode to base64 dataUrl so revokeAndStash()'s isUsableRecording
      // check passes AND the HTML exporter has a stable string source that
      // survives modal close / re-open / page reload (blob URLs get revoked).
      let dataUrl: string | undefined;
      try { dataUrl = await blobToDataUrl(blob); } catch { dataUrl = undefined; }
      const recording: VideoRecording = {
        url, blob, dataUrl,
        durationMs: Date.now() - startedAt,
        mimeType,
        sizeBytes: blob.size,
        comments,
        startedAt,
        rrwebEvents: stopDomRecording(),
      };

      revokeAndStash(recording);
      stream?.getTracks().forEach(t => t.stop());
      _recorder = null;
      _stream = null;
      _chunks = [];
      finalizeStop(recording);
      _onStatus?.("stopped");
      resolve(recording);
    };

    try { recorder.stop(); } catch { resolve(null); }
  });
}

// FileReader-based blob → base64 dataUrl. Returns a Promise so the in-page
// recording path can await it before stashing.
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}

function captureRollingBufferInPage(): Promise<VideoRecording | null> {
  return new Promise((resolve) => {
    if (!_recorder || _recorder.state !== "recording") {
      resolve(null);
      return;
    }

    const recorder = _recorder;
    const startedAt = _startedAt;
    const mimeType = _mimeType || "video/webm";
    const commentsCopy = _comments.slice();
    const originalOnData = recorder.ondataavailable;

    const flushOnce = async (e: BlobEvent) => {
      if (originalOnData) originalOnData.call(recorder, e);
      recorder.ondataavailable = originalOnData;

      const blob = new Blob(_chunks.slice(), { type: mimeType });
      const url = URL.createObjectURL(blob);
      // Same rationale as stopVideoRecordingInPage — generate dataUrl so
      // revokeAndStash() accepts the recording and the exporter can embed it.
      let dataUrl: string | undefined;
      try { dataUrl = await blobToDataUrl(blob); } catch { dataUrl = undefined; }
      const recording: VideoRecording = {
        url, blob, dataUrl,
        durationMs: Date.now() - startedAt,
        mimeType,
        sizeBytes: blob.size,
        comments: commentsCopy,
        startedAt,
        rrwebEvents: snapshotDomEvents(),
      };

      revokeAndStash(recording);
      _capturesTaken += 1;
      _comments = [];
      resolve(recording);
    };
    recorder.ondataavailable = flushOnce;

    try { recorder.requestData(); }
    catch { recorder.ondataavailable = originalOnData; resolve(null); }
  });
}

// ── In-page reload guards (Option A — graceful fallback) ────────────────
// Browsers won't let us preserve a MediaStream across reload from page JS,
// so the best we can do is:
//   1. Warn before reload via beforeunload (browser shows native confirm).
//   2. On pagehide, finalize whatever's in the buffer + auto-download. The
//      user still has to re-pick the screen after reload, but they don't
//      silently lose the footage they captured before.
// Only installed in in-page mode; the extension transport doesn't need it.

let _reloadGuardsInstalled = false;
function installInPageReloadGuards(): void {
  if (_reloadGuardsInstalled) return;
  _reloadGuardsInstalled = true;

  window.addEventListener("beforeunload", (e) => {
    if (!_active || isExtensionContext()) return;
    e.preventDefault();
    // Modern browsers ignore custom strings; the prompt is a generic "Reload?"
    e.returnValue = "Recording in progress. Reload anyway? (Your video will be auto-saved.)";
  });

  window.addEventListener("pagehide", () => {
    if (!_active || isExtensionContext()) return;
    if (!_recorder || _recorder.state === "inactive") return;
    // Never save a video that may show a masked region (PRIV-7).
    if (maskedDuringRecording()) return;
    try { _recorder.requestData(); } catch {}
    // Synchronous-ish: assemble the chunks we already have and trigger a
    // download. The browser keeps the page alive long enough for the click().
    try {
      const blob = new Blob(_chunks.slice(), { type: _mimeType || "video/webm" });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tracebug-recording-interrupted-${stamp}.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {}
  });
}

// ── Shared finalization helpers ──────────────────────────────────────────

function finalizeStop(_recording: VideoRecording | null): void {
  _active = false;
  disarmMaskWatch();
  _liveAt = 0;
  _stopping = false;
  _comments = [];
  _capturesTaken = 0;
  _startedAt = 0;
  _mode = "rolling";
  // Safety net: guarantee the DOM recorder is torn down on every stop path,
  // even ones that didn't attach events (idempotent — returns [] if already
  // stopped). Prevents a leaked rrweb observer after an aborted/failed stop.
  stopDomRecording();
  // Clear duration-cap timers so a stop-then-restart sequence doesn't fire
  // stale warnings on the new recording.
  clearDurationCapTimers();
}

function isUsableRecording(rec: VideoRecording | null | undefined): rec is VideoRecording {
  // A recording is only useful if it carries real bytes. Empty dataUrl
  // means the offscreen flushed no chunks (broadcast race, recorder
  // started/stopped instantly, IPC drop). Treat as missing so the
  // recovery path can pull a better one from the offscreen.
  if (!rec) return false;
  if (typeof rec.dataUrl !== "string" || !rec.dataUrl.startsWith("data:")) return false;
  const comma = rec.dataUrl.indexOf(",");
  // "data:video/webm;base64," with no payload is ~30 chars. Real recordings
  // are tens of KB minimum even for a single frame.
  if (comma < 0 || rec.dataUrl.length - comma - 1 < 100) return false;
  return true;
}

function revokeAndStash(recording: VideoRecording): void {
  if (!isUsableRecording(recording)) return; // never let an empty stub overwrite a real one
  if (_lastRecording && _lastRecording.url !== recording.url) {
    try { URL.revokeObjectURL(_lastRecording.url); } catch {}
  }
  _lastRecording = recording;
}

/**
 * Reconstruct a VideoRecording from the offscreen document's wire format
 * (which uses base64 dataUrl since Blob doesn't survive chrome.runtime
 * messaging). Decodes back to a Blob + creates a fresh Blob URL.
 */
function hydrateRecording(raw: RawRecording): VideoRecording {
  const dataUrl: string = raw?.dataUrl || "";
  const mimeType: string = raw?.mimeType || "video/webm";
  const blob = dataUrlToBlob(dataUrl, mimeType);
  // If atob couldn't decode the body, blob is empty (0 bytes). The dataUrl
  // itself still works as a <video src=...> source, so fall back to using
  // it directly instead of producing a broken blob URL. The exporter
  // reads recording.dataUrl, not recording.url, so this only affects
  // in-modal playback.
  const url = blob.size > 0
    ? URL.createObjectURL(blob)
    : (dataUrl && dataUrl.startsWith("data:") ? dataUrl : URL.createObjectURL(blob));
  return {
    url,
    blob,
    dataUrl,
    durationMs: Number(raw?.durationMs) || 0,
    mimeType,
    sizeBytes: typeof raw?.sizeBytes === "number" ? raw.sizeBytes : blob.size,
    comments: Array.isArray(raw?.comments) ? raw.comments.slice() : [],
    startedAt: Number(raw?.startedAt) || Date.now(),
    ...(isEndReason(raw?.endReason) ? { endReason: raw.endReason } : {}),
  };
}

function dataUrlToBlob(dataUrl: string, fallbackMime: string): Blob {
  if (!dataUrl) return new Blob([], { type: fallbackMime });
  // Locate the `;base64,` marker — splitting on the FIRST `,` is wrong
  // because the mime type itself can contain commas (e.g.
  // `video/webm;codecs=vp9,opus`). The base64 body always starts right
  // after the literal `;base64,` separator.
  const marker = ";base64,";
  const markerIdx = dataUrl.indexOf(marker);
  let meta: string;
  let body: string;
  if (markerIdx >= 0) {
    meta = dataUrl.slice(0, markerIdx);
    body = dataUrl.slice(markerIdx + marker.length).replace(/\s+/g, "");
  } else {
    // URL-encoded data URL (not base64). We don't emit these for video,
    // but degrade gracefully — fallback to last-comma split.
    const comma = dataUrl.lastIndexOf(",");
    if (comma < 0) return new Blob([], { type: fallbackMime });
    meta = dataUrl.slice(0, comma);
    body = dataUrl.slice(comma + 1).replace(/\s+/g, "");
  }
  // mime type sits between `data:` and the first `;` or `,` after it.
  const mime = (meta.match(/^data:([^;,]+)/)?.[1]) || fallbackMime;
  try {
    const binary = atob(body);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch (err) {
    // atob fails on non-base64 input. We don't actually need the bytes
    // for the export (the dataUrl gets embedded as-is), and the dataUrl
    // still works as a media src for in-modal playback when the page's
    // CSP allows it. Log and return an empty blob so the caller's flow
    // doesn't throw.
    console.warn("[TraceBug] dataUrlToBlob: atob failed, falling back to empty blob. body len =", body.length, "err =", (err as Error)?.message);
    return new Blob([], { type: mime });
  }
}
