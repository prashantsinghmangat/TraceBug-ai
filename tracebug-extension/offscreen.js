// ── TraceBug Offscreen Document ─────────────────────────────────────────────
// Holds the MediaStream + MediaRecorder for screen recording. Lives in the
// extension's own document context, so host-page reloads / navigations don't
// kill the recording. Driven by chrome.runtime messages from background.js.
//
// Message contract (all in form `{ type: "tb:rec:*", data?: {...} }`):
//   tb:rec:start    { mode, withMicrophone, surfaceMode?, tabCaptureStreamId? } → { ok, error? }
//     surfaceMode "tab" + tabCaptureStreamId (resolved by background.js, which
//     alone has a real tab to target) skips getDisplayMedia's picker via
//     chrome.tabCapture.getMediaStreamId. Anything else uses getDisplayMedia.
//     A stream id that can't be opened falls back to the picker and answers
//     { ok, tabModeFallback: true, tabModeReason: "expired" }.
//   tb:rec:stop     {}                       → VideoRecording | null
//   tb:rec:capture  {}                       → VideoRecording | null
//   tb:rec:comment  { text }                 → { offsetMs?, ok }
//   tb:rec:status   {}                       → { active, mode, capturesTaken, elapsedMs, comments, mimeType, startedAt, micIncluded, micMuted }
//   tb:rec:mic-mute { muted }                → { ok, micIncluded, micMuted }
//
// VideoRecording shape (see src/video-recorder.ts):
//   { dataUrl, mimeType, durationMs, sizeBytes, comments, startedAt }
//   — The blob is base64-dataURL-encoded for transport over chrome.runtime
//     messaging (Blob is not structured-clonable across the messaging
//     boundary in MV3).
// ─────────────────────────────────────────────────────────────────────────────

// ── Host mode ───────────────────────────────────────────────────────────────
// Chrome hosts this page as an invisible offscreen document and getDisplayMedia
// works straight from the RPC handler. Firefox hosts it in a visible popup
// window (background appends ?host=window), where getDisplayMedia requires
// transient activation — a real click inside THIS document. In window mode the
// start flow shows a "Share screen" button and waits for the click before
// opening the picker.
const IS_WINDOW_HOST = new URLSearchParams(location.search).get("host") === "window";

/** Show one of the window-host panels ("gesture" | "recording" | "idle").
 *  No-op on Chrome, where the panels don't exist visibly anyway. */
function setHostPanel(state) {
  if (!IS_WINDOW_HOST) return;
  const gesture = document.getElementById("tb-gesture");
  const recording = document.getElementById("tb-recording");
  if (gesture) gesture.dataset.visible = String(state === "gesture");
  if (recording) recording.dataset.visible = String(state === "recording");
}

/** Wait for the user to click "Share screen" (true) or "Cancel" (false).
 *  The click IS the transient activation getDisplayMedia needs, so the caller
 *  must call getDisplayMedia immediately after this resolves — no timers or
 *  network awaits in between, or Firefox's activation window expires. */
function waitForShareGesture() {
  return new Promise((resolve) => {
    setHostPanel("gesture");
    try { window.focus(); } catch {}
    const share = document.getElementById("tb-share");
    const cancel = document.getElementById("tb-cancel");
    const done = (proceed) => {
      share?.removeEventListener("click", onShare);
      cancel?.removeEventListener("click", onCancel);
      resolve(proceed);
    };
    const onShare = () => done(true);
    const onCancel = () => { setHostPanel("idle"); done(false); };
    share?.addEventListener("click", onShare);
    cancel?.addEventListener("click", onCancel);
  });
}

/**
 * Did the OPERATING SYSTEM refuse screen capture, rather than the user closing
 * the picker? On macOS, a browser without Screen Recording in System Settings
 * gets a NotAllowedError — the same error name as a user cancel — and the only
 * thing separating them is the message. Chrome says "Permission denied by
 * system"; Firefox's wording differs, so match the idea rather than one string.
 *
 * Intentionally a small local copy: the canonical version (with the sentence
 * the user reads) is `isSystemPermissionDenial` in src/capture-errors.ts, but
 * this file is a plain extension page that cannot import SDK modules, and
 * standing up a tsup entry to share one predicate costs more than it saves.
 * If this check changes, change both — the test in tests/capture-errors.test.ts
 * runs THIS file's copy too, so a drift fails there.
 */
function isSystemPermissionDenial(err) {
  if (!err) return false;
  const name = err.name || "";
  const msg = String(err.message || "");
  if (name !== "NotAllowedError" && name !== "NotFoundError") return false;
  return /\bby system\b|system permission|not permitted by system|screen recording/i.test(msg);
}

let _recorder = null;
let _stream = null;
let _chunks = [];
// Running size of the accumulated chunks + a one-shot warning past a soft
// ceiling. In "standard" mode (not the default rolling mode) chunks grow for
// the whole recording; a multi-hour session can reach hundreds of MB in the
// offscreen document. We don't hard-cap (that would truncate the video and
// possibly lose the bug) — we warn so a long standard recording is a choice,
// not a surprise. Rolling mode is bounded by its periodic captures.
let _chunksBytes = 0;
let _chunksWarned = false;
const CHUNKS_WARN_BYTES = 1024 * 1024 * 1024; // 1 GB
let _startedAt = 0;
// When the first real video data landed — "live". The capturer sends one frame
// and then usually nothing for 2–2.5 s (measured: e2e/probe-first-frame.mjs);
// the first non-empty chunk arrives just after frames resume, so the page's
// HUD says "Starting…" until tb:rec:live. 0 = not yet.
let _liveAt = 0;
let _liveTimer = null;
let _mimeType = "";
let _mode = "rolling";
let _comments = [];
// Why this recording stopped by itself ("share-ended", "tab-closed", "error";
// src/recording-end.ts). null for a Stop. Stamped into the built recording.
let _endReason = null;
let _capturesTaken = 0;
// Guards against double-finalization when both the video track's `ended`
// event AND the MediaRecorder's own `stop` event fire on native "Stop
// sharing". Reset at the start of every recording.
let _autoStopBroadcast = false;
// Coalesces concurrent tb:rec:start RPCs. Without this, two requests
// racing each other both pass the `isActive()` guard (the recorder
// doesn't exist yet — we're still awaiting getDisplayMedia), and we end
// up showing the share-picker twice.
let _startInFlight = null;
// chrome.tabCapture mutes a tab's own audio output once an audio track is
// captured from it, so Tab mode re-routes the captured audio back to the
// user's speakers via this AudioContext. Null outside Tab mode.
let _tabAudioCtx = null;
// Mixes tab/system audio and the microphone into the ONE audio track the
// MediaRecorder gets — see where it is built. Null when there is at most one
// audio source.
let _mixAudioCtx = null;
// The microphone track(s) mixed into _stream, kept separately from the
// tab/screen audio tracks so tb:rec:mic-mute can mute narration without
// touching the recorded page's own sound. Bug 4 (video-1.11.1.md): the page
// side's hasMicrophoneTrack()/setMicrophoneMuted() read a `_stream` that is
// always null in the extension, because the real stream lives here — this is
// the RPC side of forwarding those calls from src/video-recorder.ts.
let _micTracks = [];
// Keep the LAST finalized recording so the page can re-request it after
// page reloads or modal re-opens. Without this, if the page-side
// _lastRecording is lost (e.g., navigation between stop and export), the
// video is gone forever. Cleared when a new recording starts.
let _lastBuiltRecording = null;

// We persist the finalized recording to chrome.storage.local (NOT
// chrome.runtime IPC) because:
//   1. IPC sendMessage silently drops responses larger than ~10–20 MB.
//      A 30-second screen recording easily exceeds that.
//   2. chrome.storage.local has no per-message limit, and with the
//      `unlimitedStorage` manifest permission no aggregate limit either.
// Layout:
//   tb_rec_meta_v2  → { mimeType, durationMs, sizeBytes, comments, startedAt }
//   tb_rec_data_v2  → "data:video/webm;base64,..." (the big payload)
// The page-side reader pulls both via a content-script proxy so the
// dataUrl never has to travel through chrome.runtime.sendMessage.
const REC_META_KEY = "tb_rec_meta_v2";
const REC_DATA_KEY = "tb_rec_data_v2";

// Offscreen documents don't always have chrome.storage in MV3 (varies by
// Chrome build) — those route through the background service worker, which
// always has storage access. But when this document DOES have storage (always
// true for the Firefox window host, and most Chrome builds), write directly:
// the multi-MB base64 dataUrl then never rides chrome.runtime.sendMessage,
// which silently drops payloads past ~10-20 MB (see comment above).
function hasDirectStorage() {
  try { return !!(chrome.storage && chrome.storage.local); } catch { return false; }
}

async function persistLastRecording(recording) {
  if (!recording) return;
  const meta = {
    mimeType: recording.mimeType,
    durationMs: recording.durationMs,
    sizeBytes: recording.sizeBytes,
    comments: recording.comments || [],
    startedAt: recording.startedAt,
  };
  try {
    if (hasDirectStorage()) {
      await chrome.storage.local.set({
        [REC_META_KEY]: meta,
        [REC_DATA_KEY]: recording.dataUrl || "",
      });
      return;
    }
    const res = await chrome.runtime.sendMessage({
      type: "tb:rec:persist",
      _toBackground: true,
      meta,
      dataUrl: recording.dataUrl || "",
    });
    if (!res || !res.ok) {
      console.warn("[TraceBug] persist failed:", res && res.error);
    }
  } catch (err) {
    console.warn("[TraceBug] persist threw:", err && err.message);
  }
}

async function clearPersistedRecording() {
  try {
    if (hasDirectStorage()) {
      await chrome.storage.local.remove([REC_DATA_KEY, REC_META_KEY]);
      return;
    }
    await chrome.runtime.sendMessage({ type: "tb:rec:persist-clear", _toBackground: true });
  } catch {}
}

async function hydratePersistedRecording() {
  try {
    let dataUrl = null;
    let meta = null;
    if (hasDirectStorage()) {
      const data = await chrome.storage.local.get([REC_DATA_KEY, REC_META_KEY]);
      dataUrl = data && data[REC_DATA_KEY];
      meta = data && data[REC_META_KEY];
    } else {
      const res = await chrome.runtime.sendMessage({ type: "tb:rec:persist-read", _toBackground: true });
      dataUrl = res && res.dataUrl;
      meta = res && res.meta;
    }
    if (dataUrl && typeof dataUrl === "string" && dataUrl.startsWith("data:")) {
      _lastBuiltRecording = {
        dataUrl,
        mimeType: meta?.mimeType,
        durationMs: meta?.durationMs,
        sizeBytes: meta?.sizeBytes,
        comments: meta?.comments || [],
        startedAt: meta?.startedAt,
      };
    }
  } catch {}
}

// Restore on offscreen document load — covers the case where the doc was
// torn down (background reset, browser crash) between recording finalization
// and the page asking for it. We keep the promise around so the
// last-recording RPC can await it instead of racing the hydration.
const _hydratePromise = hydratePersistedRecording();

// ── Helpers ────────────────────────────────────────────────────────────────

/** How long a stop waits for MediaRecorder's `stop` event before finishing anyway. */
const STOP_FALLBACK_MS = 5000;

// MediaRecorder writes nothing for the first ~2–3 s of a recording: measured
// in Chromium 149, the first dataavailable came ~2.1 s after start() and was
// 1 byte, real data ~3.1 s — VP8 or VP9, static or animated page, timeslice
// notwithstanding. A stop() before then finalized an EMPTY video. So an early
// stop keeps recording until the first real data lands, bounded.
const FIRST_DATA_MIN_BYTES = 1024;
const FIRST_DATA_WAIT_MS = 6000;

/** Once per recording: tell the page frames are flowing. Called on the first
 *  non-empty chunk, or after FIRST_DATA_WAIT_MS so the HUD never waits forever. */
function markLive() {
  if (_liveAt || !_startedAt) return;
  _liveAt = Date.now();
  if (_liveTimer) { clearTimeout(_liveTimer); _liveTimer = null; }
  try { broadcast({ type: "tb:rec:live", liveAt: _liveAt, startedAt: _startedAt }); } catch (e) {}
}
function waitForFirstData() {
  const deadline = Date.now() + FIRST_DATA_WAIT_MS;
  return new Promise((resolve) => {
    const check = () => {
      if (_chunksBytes >= FIRST_DATA_MIN_BYTES || !_recorder || _recorder.state === "inactive" || Date.now() >= deadline) {
        resolve();
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
}

// Only name an audio codec when the stream really has audio. Firefox's
// MediaRecorder given "…,opus" and a stream with NO audio track (Firefox's
// getDisplayMedia never delivers tab audio, so: any recording without the mic)
// emits no data and never fires `stop` — the recording was lost and the
// recorder window stayed on "Recording". Measured in Firefox 158; Chrome
// tolerates the mismatch.
function pickMimeType(hasAudio) {
  const candidates = [
    ...(hasAudio ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"] : []),
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  if (!self.MediaRecorder || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function buildRecording(chunks) {
  const safeChunks = Array.isArray(chunks) ? chunks.filter(c => c && c.size > 0) : [];
  const blob = new Blob(safeChunks, { type: _mimeType || "video/webm" });
  const dataUrl = await blobToDataUrl(blob);
  const rec = {
    dataUrl,
    mimeType: _mimeType || "video/webm",
    durationMs: Date.now() - _startedAt,
    sizeBytes: blob.size,
    comments: _comments.slice(),
    startedAt: _startedAt,
  };
  if (_endReason) rec.endReason = _endReason;
  // Keep the "empty recording" warning — it tells QA whether the recorder
  // failed to capture anything when they report a missing video.
  if (blob.size === 0) {
    console.warn("[TraceBug] recording captured zero bytes (chunks =", safeChunks.length, ")");
  }
  return rec;
}

function teardown() {
  setHostPanel("idle");
  if (_recorder && _recorder.state !== "inactive") {
    try { _recorder.stop(); } catch {}
  }
  if (_stream) {
    _stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
  }
  if (_mixAudioCtx) {
    try { _mixAudioCtx.close(); } catch {}
    _mixAudioCtx = null;
  }
  if (_tabAudioCtx) {
    try { _tabAudioCtx.close(); } catch {}
    _tabAudioCtx = null;
  }
  _micTracks = [];
  _recorder = null;
  _stream = null;
  _chunks = [];
  _chunksBytes = 0;
  _chunksWarned = false;
  _startedAt = 0;
  _liveAt = 0;
  if (_liveTimer) { clearTimeout(_liveTimer); _liveTimer = null; }
  _mimeType = "";
  _mode = "rolling";
  _comments = [];
  _endReason = null;
  _capturesTaken = 0;
}

function isActive() {
  return _recorder !== null && _recorder.state === "recording";
}

// ── Recording lifecycle ──────────────────────────────────────────────────

async function startRecording(options) {
  if (isActive()) return { ok: true };
  // If a previous start is mid-flight (getDisplayMedia picker open), don't
  // open a second picker — return the same in-flight promise so the
  // duplicate caller resolves once the user picks (or cancels).
  if (_startInFlight) return _startInFlight;
  _startInFlight = (async () => {
    try {
      return await _startRecordingImpl(options);
    } finally {
      _startInFlight = null;
    }
  })();
  return _startInFlight;
}

async function _startRecordingImpl(options) {
  // Fresh recording — clear the previous one so the next "give me the last
  // recording" RPC doesn't return stale data from the previous session.
  _lastBuiltRecording = null;
  _autoStopBroadcast = false;
  clearPersistedRecording();
  if (typeof navigator === "undefined" || !navigator.mediaDevices) {
    return { ok: false, error: "MediaDevices not supported in this browser." };
  }
  // Always use getDisplayMedia. Chrome's native "Choose what to share" picker
  // appears so the user can record a tab, a window, or the whole screen.
  //
  // The popup's "Capture" choice does NOT change this call - see the note at
  // the constraints below for why preferCurrentTab cannot work from an
  // offscreen document. The setting still does what it says in the npm SDK,
  // where the caller really is the user's tab.
  //
  // surfaceSwitching: "include" lets Chrome keep the recording alive when
  // the captured tab navigates (e.g., link click, reload) instead of
  // ending the stream — critical for QA flows that span page transitions.
  if (!navigator.mediaDevices.getDisplayMedia) {
    return { ok: false, error: "getDisplayMedia not supported in this browser." };
  }
  // Firefox window host: getDisplayMedia needs transient activation, which an
  // RPC-triggered call doesn't have. Wait for a real click on "Share screen"
  // in this window, then call the picker immediately while the activation is
  // still fresh. The page-side RPC timeout is 60s — ample for the click.
  if (IS_WINDOW_HOST) {
    const proceed = await waitForShareGesture();
    if (!proceed) return { ok: false, error: "cancelled" };
  }
  const wantsTabMode = options?.surfaceMode === "tab" && !!options?.tabCaptureStreamId;
  let displayStream;
  // Set when Tab mode was asked for but its stream id could not be opened.
  // The recording then falls back to the picker below, and the page says why.
  let tabModeReason = null;
  if (wantsTabMode) {
    // Tab mode: background.js already resolved chrome.tabCapture.getMediaStreamId
    // into a stream id before forwarding this message — only background has a
    // real tab to target (an offscreen document has none). The id is consumed
    // via getUserMedia's legacy `chromeMediaSource` constraint; there is no
    // modern MediaDevices equivalent for this Chrome-only API. No picker opens.
    try {
      displayStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: options.tabCaptureStreamId,
          },
        },
        video: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: options.tabCaptureStreamId,
            maxFrameRate: 60,
          },
        },
      });
    } catch (err) {
      // The id is single-use and expires a few seconds after it was issued
      // (chrome.tabCapture docs), so a slow hand-off is the usual cause. Fall
      // back to the picker rather than failing the recording.
      console.warn("[TraceBug offscreen] tab capture failed, using the picker:", (err && err.message) || err);
      tabModeReason = "expired";
    }
  }
  if (displayStream) {
    // chrome.tabCapture mutes the tab's own audio output once an audio track
    // is captured from it (so the user doesn't hear it twice if the caller
    // pipes it elsewhere) — re-route it back to the speakers or the user's
    // tab goes silent for the whole recording.
    try {
      _tabAudioCtx = new AudioContext();
      _tabAudioCtx.createMediaStreamSource(displayStream).connect(_tabAudioCtx.destination);
    } catch (err) {
      console.warn("[TraceBug offscreen] could not replay tab audio to the user:", (err && err.name) || err);
    }
  } else {
    try {
      const constraints = {
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: true,
        surfaceSwitching: "include",
        // Keep TraceBug's own extension surfaces out of the picker when the user
        // is choosing one. Overridden below for the current-tab case.
        selfBrowserSurface: "exclude",
      };
      // Mirrors src/video-recorder.ts's in-page path, so both transports behave
      // the same way for the same choice.
      // NOTE: no preferCurrentTab here, deliberately.
      //
      // It cannot work from this document. `preferCurrentTab` hints the browser
      // to offer "the current tab" - the tab of the CALLING document. This is an
      // offscreen document: a hidden page with no tab at all, so there is no
      // current tab to prefer, and the hint is meaningless at best. Phase 4
      // Step B added it here believing it mirrored the in-page SDK path, where
      // the caller really is the user's tab and it really does work.
      //
      // It also made things actively worse twice: paired with the
      // `selfBrowserSurface: "exclude"` above, Chrome rejected the whole call as
      // self-contradictory ("Recording cancelled", no recording); and once that
      // was fixed, the capture it negotiated was not the user's page.
      //
      // "This tab" with no picker is now Tab mode above (`chrome.tabCapture`,
      // optional `tabCapture` permission, see docs/audit/capture-flow-1.11.3.md).
      // This branch is Desktop mode: the normal picker, current tab included.
      displayStream = await navigator.mediaDevices.getDisplayMedia(constraints);
    } catch (err) {
      setHostPanel("idle");
      // A macOS Screen-Recording denial arrives as NotAllowedError — the same
      // name as "the user closed the picker". Collapsing both into "cancelled"
      // is how a blocked browser came to look like a change of mind, with no
      // hint that the fix is in System Settings. Chrome distinguishes them in
      // the MESSAGE ("Permission denied by system"), so branch on that. Not on
      // the platform or the user agent: the error is the signal, and macOS is
      // the only OS that gates screen capture this way.
      if (isSystemPermissionDenial(err)) {
        return { ok: false, error: "system-permission" };
      }
      if (err && (err.name === "NotAllowedError" || err.name === "AbortError")) {
        return { ok: false, error: "cancelled" };
      }
      return { ok: false, error: (err && err.message) || "Could not start screen capture." };
    }
  }

  let micIncluded = false;
  if (options?.withMicrophone) {
    // Same chrome-extension:// origin as options.html, which is the only
    // place a device can actually be picked (Options' device <select>, Phase
    // B) — read straight out of localStorage rather than threading a value
    // through background.js's message relay for a setting this page can read
    // on its own.
    let micDeviceId = "";
    try { micDeviceId = localStorage.getItem("tracebug_mic_device_id") || ""; } catch {}
    try {
      // `ideal`, not `exact`: if the chosen microphone is gone (unplugged,
      // driver changed) the browser picks the system default instead of
      // throwing, so a stale device id never costs the narration.
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: micDeviceId ? { deviceId: { ideal: micDeviceId } } : true,
        video: false,
      });
      _micTracks = mic.getAudioTracks();
      _micTracks.forEach(t => displayStream.addTrack(t));
      micIncluded = _micTracks.length > 0;
    } catch (err) {
      // Mic permission not granted to the extension. Neither this document
      // nor the popup can prompt for it: an offscreen document has no UI,
      // and a popup is dismissed the moment Chrome's prompt takes focus,
      // which cancels the request. It has to be granted from TraceBug
      // settings, which is a real tab that survives the prompt.
      // The recording continues (screen + tab audio) so the user still
      // gets a video rather than losing the capture over missing narration.
      console.warn("[TraceBug offscreen] microphone unavailable — grant it in TraceBug settings (right-click the toolbar icon → Options):", (err && err.name) || err);
    }
  }

  // Firefox can't capture tab/system audio via getDisplayMedia — the stream
  // simply arrives with zero audio tracks, no error (Chrome delivers tab
  // audio). Surface it on the recorder panel so a silent recording is a
  // choice, not a surprise.
  const audioIncluded = displayStream.getAudioTracks().length > 0;
  if (IS_WINDOW_HOST && !audioIncluded) {
    const sub = document.querySelector("#tb-recording .tb-sub");
    if (sub) {
      sub.innerHTML = 'Keep this window open (you can minimize it).<br>Closing it ends the recording.<br>' +
        '<span style="color:#f59e0b">No tab audio in Firefox — turn on the microphone toggle to narrate.</span>';
    }
  }

  _stream = displayStream;
  _chunks = [];
  _chunksBytes = 0;
  _chunksWarned = false;
  _comments = [];
  _endReason = null;
  _startedAt = Date.now();
  _capturesTaken = 0;
  _mode = options?.mode === "standard" ? "standard" : "rolling";
  // MediaRecorder records only the FIRST audio track of its stream. With tab
  // (or shared system) audio first and the mic second, the narration was
  // silently dropped — measured: disabling the tab track left a silent file
  // while the mic was live. So with more than one audio source, record one
  // track mixed from all of them. Muting the mic still works: a disabled
  // track feeds silence into the mix.
  let recordStream = displayStream;
  const audioSources = displayStream.getAudioTracks();
  if (audioSources.length > 1) {
    try {
      _mixAudioCtx = new AudioContext();
      const mixed = _mixAudioCtx.createMediaStreamDestination();
      audioSources.forEach((t) => _mixAudioCtx.createMediaStreamSource(new MediaStream([t])).connect(mixed));
      recordStream = new MediaStream([...displayStream.getVideoTracks(), ...mixed.stream.getAudioTracks()]);
    } catch (err) {
      console.warn("[TraceBug offscreen] could not mix audio — only the first source will be recorded:", (err && err.name) || err);
    }
  }
  _mimeType = pickMimeType(recordStream.getAudioTracks().length > 0);

  try {
    _recorder = _mimeType
      ? new MediaRecorder(recordStream, { mimeType: _mimeType })
      : new MediaRecorder(recordStream);
  } catch (err) {
    teardown();
    return { ok: false, error: (err && err.message) || "MediaRecorder failed to construct." };
  }

  _recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      _chunks.push(e.data);
      _chunksBytes += e.data.size;
      markLive();
      if (!_chunksWarned && _mode !== "rolling" && _chunksBytes > CHUNKS_WARN_BYTES) {
        _chunksWarned = true;
        console.warn(
          "[TraceBug offscreen] recording buffer > 1 GB (" +
            Math.round(_chunksBytes / 1048576) +
            " MB) — a very long standard recording holds it all in memory. " +
            "Stop soon, or use rolling mode (the default) for long sessions."
        );
      }
    }
  };

  // ── Auto-stop finalize ─────────────────────────────────────────────────
  // Two events can signal a native "Stop sharing":
  //   1. The video track fires `ended` (this is the documented signal).
  //   2. The MediaRecorder fires `stop` because all source tracks ended.
  // We listen to both and de-dup with `_autoStopBroadcast`. The recorder's
  // state may already be "inactive" by the time our handler runs, so we
  // never bail on isActive() — we just build from whatever chunks we have.
  // `why`: "error" from the recorder; a track's `ended` Event otherwise.
  const finalizeAndBroadcast = async (why) => {
    if (_autoStopBroadcast) return;
    _autoStopBroadcast = true;
    _endReason = typeof why === "string" ? why : "share-ended";
    const reason = _endReason;
    let recording = null;
    try {
      if (_recorder && _recorder.state !== "inactive") {
        // Recorder still running — flush, then call stop() and wait for
        // onstop to handle the final chunk before we build the recording.
        try { _recorder.requestData(); } catch {}
        recording = await new Promise((resolve) => {
          const r = _recorder;
          let done = false;
          const finish = async () => {
            if (done) return;
            done = true;
            try {
              const rec = await buildRecording(_chunks);
              _lastBuiltRecording = rec;
              await persistLastRecording(rec);
              resolve(rec);
            } catch {
              resolve(_lastBuiltRecording);
            }
          };
          r.onstop = finish;
          setTimeout(finish, STOP_FALLBACK_MS); // same guard as stopAndBuildRecording
          try { r.stop(); } catch { done = true; resolve(_lastBuiltRecording); }
        });
      } else if (_chunks.length > 0) {
        // Recorder already inactive but we still have buffered chunks.
        recording = await buildRecording(_chunks);
        _lastBuiltRecording = recording;
        await persistLastRecording(recording);
      } else {
        recording = _lastBuiltRecording;
      }
    } catch {}
    teardown();
    // Strip the dataUrl from the broadcast — IPC can't carry the full
    // 17 MB+ payload reliably. Page reads it from chrome.storage.local
    // via the content-script.
    broadcast({ type: "tb:rec:auto-stopped", recording: stripDataUrlForIpc(recording), reason });
  };

  displayStream.getVideoTracks().forEach(track => {
    track.addEventListener("ended", finalizeAndBroadcast);
  });
  // Backup: some Chrome versions transition the recorder to "inactive"
  // when its source tracks all end, firing `stop` before our track.ended
  // handler runs. We still want the broadcast in that case.
  _recorder.addEventListener("stop", () => {
    // Only auto-broadcast if this stop wasn't triggered by an explicit
    // tb:rec:stop RPC (which sets its own onstop handler and broadcasts
    // nothing — the RPC response carries the recording instead).
    if (_autoStopBroadcast) return;
    if (_stream && _stream.getVideoTracks().some(t => t.readyState === "ended")) {
      finalizeAndBroadcast();
    }
  });

  // The recorder itself failing ends it too, and says so.
  _recorder.addEventListener("error", () => { finalizeAndBroadcast("error"); });

  _recorder.start(1000);
  _liveAt = 0;
  if (_liveTimer) clearTimeout(_liveTimer);
  _liveTimer = setTimeout(() => { _liveTimer = null; if (isActive()) markLive(); }, FIRST_DATA_WAIT_MS);
  // Tell every tab the recording REALLY started. The page mounts its HUD on
  // this (not on the start-RPC return) because in some Chrome builds the
  // offscreen getDisplayMedia surfaces an AbortError on the RPC channel even
  // though capture began — which used to leave the page showing "Recording
  // cancelled" with no controls while the screen was actually being recorded.
  try { broadcast({ type: "tb:rec:started", startedAt: _startedAt, mode: _mode, mimeType: _mimeType, micRequested: !!options?.withMicrophone, micIncluded, audioIncluded }); } catch (e) {}
  setHostPanel("recording");
  return tabModeReason ? { ok: true, tabModeFallback: true, tabModeReason } : { ok: true };
}

async function stopAndBuildRecording() {
  if (!_recorder || _recorder.state === "inactive") {
    // Allow re-stops to return whatever we last built so the page can
    // still recover after a reload between stop and modal mount.
    return _lastBuiltRecording;
  }

  // Mark "explicit stop" so the auto-stop watcher we wired in startRecording
  // doesn't also fire a tb:rec:auto-stopped broadcast — the RPC response
  // already carries the recording back to the page.
  _autoStopBroadcast = true;

  await waitForFirstData();
  // The recorder can end during that wait (the recorded tab closed, sharing
  // stopped). Keep what it captured rather than returning an older recording.
  if (!_recorder || _recorder.state === "inactive") {
    if (_chunks.length === 0) return _lastBuiltRecording;
    const recording = await buildRecording(_chunks);
    _lastBuiltRecording = recording;
    await persistLastRecording(recording);
    teardown();
    return recording;
  }

  // Flush any buffered data BEFORE stop() so very short recordings (under
  // one timeslice / 1000ms) still have a chunk. MediaRecorder.stop() does
  // emit a final dataavailable, but on some Chrome versions that emission
  // races our teardown — calling requestData() first is cheap insurance.
  try { _recorder.requestData(); } catch {}

  return await new Promise((resolve) => {
    const recorder = _recorder;
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      try {
        // Read _chunks AT onstop time — we want the final dataavailable
        // that stop() emits BEFORE this event to have already pushed.
        const recording = await buildRecording(_chunks);
        _lastBuiltRecording = recording;
        await persistLastRecording(recording);
        teardown();
        resolve(recording);
      } catch {
        teardown();
        resolve(null);
      }
    };
    recorder.onstop = finish;
    // If `stop` never fires (the Firefox codec stall pickMimeType now avoids,
    // or anything like it), don't leave the page's RPC hanging and the screen
    // still shared: finish with whatever was recorded.
    setTimeout(finish, STOP_FALLBACK_MS);
    try { recorder.stop(); } catch { done = true; teardown(); resolve(null); }
  });
}

async function captureRollingBuffer() {
  if (!_recorder || _recorder.state !== "recording") return null;

  return await new Promise((resolve) => {
    const recorder = _recorder;
    const originalOnData = recorder.ondataavailable;
    const flushOnce = async (e) => {
      if (originalOnData) originalOnData.call(recorder, e);
      recorder.ondataavailable = originalOnData;

      const recording = await buildRecording(_chunks);
      _capturesTaken += 1;
      // Reset comments — next capture from this session starts fresh.
      _comments = [];
      _endReason = null;
      // The RPC response strips the dataUrl (_viaStorage marker) and the
      // content script reattaches it FROM STORAGE — persist this capture
      // first, or the page stitches on a stale/missing payload.
      _lastBuiltRecording = recording;
      await persistLastRecording(recording);
      resolve(recording);
    };
    recorder.ondataavailable = flushOnce;
    try {
      recorder.requestData();
    } catch {
      recorder.ondataavailable = originalOnData;
      resolve(null);
    }
  });
}

function addComment(text) {
  if (!isActive()) return null;
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  const offsetMs = Date.now() - _startedAt;
  _comments.push({ offsetMs, text: trimmed.slice(0, 500) });
  return offsetMs;
}

function getStatus() {
  return {
    active: isActive(),
    mode: _mode,
    capturesTaken: _capturesTaken,
    elapsedMs: isActive() ? Date.now() - _startedAt : 0,
    comments: _comments.slice(),
    mimeType: _mimeType,
    startedAt: _startedAt,
    micIncluded: _micTracks.length > 0,
    micMuted: _micTracks.length > 0 && _micTracks.every(t => !t.enabled),
    liveAt: _liveAt,
  };
}

/** tb:rec:mic-mute — mute/unmute the microphone track(s) only, leaving the
 *  recorded tab/screen's own audio untouched. No-op if no mic was included. */
function setMicMuted(muted) {
  _micTracks.forEach(t => { t.enabled = !muted; });
  return { ok: true, micIncluded: _micTracks.length > 0, micMuted: !!muted };
}

// ── Broadcast (offscreen → background → all tabs) ───────────────────────
// Used when the recording auto-stops because the user clicked the browser's
// native "Stop sharing" button. Background fans this out so any tab with
// the HUD mounted can dismiss it and open the ticket modal.

function broadcast(message) {
  try { chrome.runtime.sendMessage(message); } catch {}
}

// ── Message handler ─────────────────────────────────────────────────────

// Strip the dataUrl from a recording before sending through IPC. The
// caller can re-attach it by reading chrome.storage.local directly (the
// content-script handles that on the page side). IPC stays small.
function stripDataUrlForIpc(rec) {
  if (!rec) return rec;
  return {
    mimeType: rec.mimeType,
    durationMs: rec.durationMs,
    sizeBytes: rec.sizeBytes,
    comments: rec.comments || [],
    startedAt: rec.startedAt,
    // Marker so the page-side handler knows to pull the dataUrl from storage.
    _viaStorage: true,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only handle messages explicitly forwarded by background. The page's
  // content-script ALSO broadcasts these messages via chrome.runtime
  // (since broadcasts hit every extension context, including this offscreen
  // doc) — without this guard we'd receive the same message twice and call
  // getDisplayMedia twice → two screen-pickers. Background re-sends with
  // `_toOffscreen: true` after running its own routing logic.
  if (!message || message._toOffscreen !== true) return false;
  if (typeof message.type !== "string" || !message.type.startsWith("tb:rec:")) return false;
  if (message.type === "tb:rec:auto-stopped") return false;

  const handle = async () => {
    switch (message.type) {
      case "tb:rec:start":
        return await startRecording(message.data || {});
      case "tb:rec:stop":
        // The worker stops it when the recorded tab closes: say so in the recording.
        if (message.reason === "tab-closed") _endReason = "tab-closed";
        return stripDataUrlForIpc(await stopAndBuildRecording());
      case "tb:rec:capture":
        return stripDataUrlForIpc(await captureRollingBuffer());
      case "tb:rec:comment":
        return { offsetMs: addComment(message.data?.text), ok: true };
      case "tb:rec:status":
        return getStatus();
      case "tb:rec:mic-mute":
        return setMicMuted(!!message.data?.muted);
      case "tb:rec:discard":
        // PRIV-7: the page dropped this video (part of the page was masked while
        // it recorded). Forget it here and in storage, so no ticket restores it.
        try { await _hydratePromise; } catch {}
        _lastBuiltRecording = null;
        await clearPersistedRecording();
        return { ok: true };
      case "tb:rec:last-recording":
        // Returns the most-recent finalized recording metadata. The dataUrl
        // is fetched separately via chrome.storage.local so IPC limits
        // don't truncate large recordings.
        try { await _hydratePromise; } catch {}
        return stripDataUrlForIpc(_lastBuiltRecording);
      default:
        return { error: "unknown_type" };
    }
  };

  handle()
    .then(result => sendResponse(result))
    .catch(err => sendResponse({ error: (err && err.message) || String(err) }));
  return true; // async response
});
