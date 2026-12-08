// ── Recording HUD ─────────────────────────────────────────────────────────
// Compact pill that appears while a capture is in progress. Layout:
//
//   [● stop]  [‖ pause]  00:08  [🎤 mic]  |  [📷 shot]  [✎ draw]  [💧 blur]  [✓ check]
//
// Check opens the check picker (./check-picker.ts): pick an element and say what
// it should show; the generated Playwright spec asserts it (Record & Replay).
//
// The draw button opens the annotate toolbar (./annotate-toolbar.ts) under
// the pill.
//
// Stop and Close both end the recording — Close is just visually paired with
// the rest of the controls. Pause / mic toggles state on the underlying
// MediaRecorder so the user can briefly mask sensitive UI without losing
// the recording context.
//
// A video recording shows "Starting…" in place of the timer until frames are
// really reaching the video (isVideoLive in video-recorder.ts): the browser's
// capturer holds its first picture for ~2–2.5 s, and anything the user does in
// that window is missing from the video. Events capture has no such delay.
//
// Two modes (Phase 4). "video" is the above. "events" is the same pill for an
// events-only capture — console, network, actions and DOM replay, no screen
// share — which is now the popup's default, so this HUD is the only Stop
// control the user has once the popup closes. Pause and mic are dropped there
// (nothing to pause, no audio track) and the timer runs off a wall clock
// instead of the MediaRecorder's. Stop / screenshot / draw / blur all still
// apply: blur masks the element's text in the rrweb replay (see blur-tool.ts),
// so it is not a video-only tool.

import {
  isVideoOffered,
  getVideoElapsedMs,
  isVideoRecording,
  pauseVideoRecording,
  resumeVideoRecording,
  isVideoPaused,
  setMicrophoneMuted,
  isMicrophoneMuted,
  hasMicrophoneTrack,
  isExtensionContext,
  isVideoLive,
  setVideoLiveListener,
} from "../video-recorder";
import { openAnnotateToolbar, closeAnnotateToolbar, isAnnotateToolbarOpen, setAnnotateTool } from "./annotate-toolbar";
import { activateBlurMode, deactivateBlurMode, isBlurModeActive, removeAllBlurBoxes } from "./blur-tool";
import { setInnerHTML, createStyleTag } from "./helpers";
import { captureScreenshot, lastActionEvent } from "../screenshot";
import { getActiveSessionId, getAllSessions } from "../storage";
import { activateCheckPicker, deactivateCheckPicker, isCheckPickerActive } from "./check-picker";

const HUD_ID = "tracebug-recording-hud";

let _root: HTMLElement | null = null;
let _hud: HTMLElement | null = null;
let _timerInterval: ReturnType<typeof setInterval> | null = null;
let _onStopRequested: (() => void) | null = null;
// "events" mode has no MediaRecorder to ask for elapsed time, so the HUD keeps
// the capture's start timestamp and counts from it.
let _eventsStartedAt: number | null = null;
let _getCounts: (() => { events: number; requests: number }) | null = null;

const STARTING_TEXT = "Starting…";
const STARTING_TITLE = "Your browser takes a couple of seconds to start sending video. Wait for the timer before you start reproducing the bug.";

function _formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60).toString().padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

/** Mount the recording HUD inside the TraceBug root. No-op if already mounted.
 *  In "video" mode (the default) it also no-ops when no recording is in
 *  progress — the guard that keeps a stale HUD from a dead offscreen document
 *  off the page. An events-only capture has no MediaRecorder to check, so it
 *  passes its own start timestamp instead. */
export function showRecordingHUD(
  root: HTMLElement,
  options: {
    onStop: () => void;
    mode?: "video" | "events";
    startedAt?: number;
    /** Live tally for the events HUD. A tester watching "Capturing" count up
     *  from 0 and STAY at 0 learns in three seconds what an empty ticket used
     *  to teach them after the fact. Polled with the timer. */
    getCounts?: () => { events: number; requests: number };
    /** Record a test: the bar says so, and Stop saves the steps as a test. */
    asTest?: boolean;
  }
): void {
  if (_hud) return;
  const eventsOnly = options.mode === "events";
  if (!eventsOnly && !isVideoRecording()) return;
  const asTest = eventsOnly && !!options.asTest;

  _root = root;
  _onStopRequested = options.onStop;
  _getCounts = eventsOnly ? (options.getCounts ?? null) : null;
  _eventsStartedAt = eventsOnly ? (options.startedAt ?? Date.now()) : null;

  const hud = document.createElement("div");
  hud.id = HUD_ID;
  hud.dataset.tracebug = "recording-hud";
  hud.setAttribute("role", "status");
  hud.setAttribute("aria-live", "polite");

  if (!document.getElementById("tracebug-hud-anim")) {
    const style = createStyleTag("tracebug-hud-anim");
    style.textContent = `
      @keyframes tracebug-hud-in { from { opacity:0; transform:translate(-50%, -8px); } to { opacity:1; transform:translate(-50%, 0); } }
      /* Docked top-center: Chrome pins its un-movable "… is sharing your screen /
         Stop sharing" bar to the BOTTOM-center, so anchoring the HUD there hid our
         controls behind it. Top-center keeps them clear (and is what Loom/Jam do).
         Still fully draggable via the grip. */
      #${HUD_ID} {
        position: fixed !important;
        top: 18px !important;
        left: 50% !important;
        transform: translateX(-50%) !important;
        width: max-content !important;
        max-width: calc(100vw - 32px) !important;
        background: #1b1d24 !important;
        border: 1px solid rgba(255,255,255,0.06) !important;
        border-radius: 999px !important;
        padding: 6px 10px 6px 6px !important;
        display: flex !important;
        align-items: center !important;
        flex-wrap: nowrap !important;
        gap: 4px !important;
        color: #e9eaee !important;
        font-family: var(--tb-font-family, system-ui, -apple-system, sans-serif) !important;
        font-size: 13px !important;
        line-height: 1 !important;
        box-shadow: 0 12px 40px rgba(0,0,0,0.55) !important;
        z-index: 2147483647 !important;
        pointer-events: auto !important;
        animation: tracebug-hud-in 0.2s ease !important;
        box-sizing: border-box !important;
        user-select: none !important;
      }
      #${HUD_ID} > * { flex-shrink: 0 !important; box-sizing: border-box !important; }
      #${HUD_ID}[data-tb-dragging="1"] { cursor: grabbing !important; }
      #${HUD_ID} [data-tb-hud="grip"] { cursor: grab !important; padding: 0 2px !important; color: rgba(255,255,255,0.35) !important; display: inline-flex !important; align-items: center !important; }
      #${HUD_ID} [data-tb-hud="grip"]:active { cursor: grabbing !important; }
      #${HUD_ID} button { font-family: inherit !important; }
      #${HUD_ID} .tb-hud-btn {
        width: 30px !important; height: 30px !important;
        background: transparent !important;
        color: rgba(255,255,255,0.85) !important;
        border: none !important; border-radius: 999px !important;
        padding: 0 !important; cursor: pointer !important;
        display: inline-flex !important; align-items: center !important; justify-content: center !important;
        transition: background 0.12s ease !important;
      }
      #${HUD_ID} .tb-hud-btn:hover { background: rgba(255,255,255,0.08) !important; }
      #${HUD_ID} .tb-hud-btn[data-active="1"] { background: rgba(255,92,108,0.22) !important; color: #FF8590 !important; }
      #${HUD_ID} .tb-hud-btn[data-muted="1"] { color: rgba(239,68,68,0.95) !important; }
      #${HUD_ID} .tb-hud-stop {
        background: #ef4444 !important; color: #fff !important;
        width: 30px !important; height: 30px !important;
        border: none !important; border-radius: 999px !important;
        padding: 0 !important; cursor: pointer !important;
        display: inline-flex !important; align-items: center !important; justify-content: center !important;
      }
      #${HUD_ID} .tb-hud-stop:hover { background: #f87171 !important; }
      #${HUD_ID} .tb-hud-sep { width: 1px !important; height: 18px !important; background: rgba(255,255,255,0.1) !important; margin: 0 2px !important; }
      #${HUD_ID} .tb-hud-timer { font-variant-numeric: tabular-nums !important; font-weight: 600 !important; min-width: 44px !important; text-align: center !important; padding: 0 4px !important; font-size: 13px !important; }
      #${HUD_ID} .tb-hud-timer[data-tb-starting="1"] { font-weight: 500 !important; color: rgba(255,255,255,0.6) !important; }
      /* Events-only capture: says what is being captured where the mic button
         sits in a video recording, so "no picker appeared" isn't read as
         "nothing is happening". */
      #${HUD_ID} .tb-hud-kind { font-size: 10px !important; font-weight: 600 !important; letter-spacing: 0.02em !important; color: rgba(255,255,255,0.45) !important; text-transform: uppercase !important; white-space: nowrap !important; }
      #${HUD_ID} .tb-hud-count { font-size: 11px !important; font-weight: 500 !important; color: rgba(255,255,255,0.72) !important; white-space: nowrap !important; font-variant-numeric: tabular-nums !important; }
      #${HUD_ID} .tb-hud-count[data-tb-empty="1"] { color: rgba(255,186,120,0.95) !important; }
      #${HUD_ID} .tb-hud-label { font-size: 12px !important; font-weight: 500 !important; color: rgba(255,255,255,0.62) !important; padding: 0 4px !important; white-space: nowrap !important; }
    `;
    document.head.appendChild(style);
  }

  // Also false in the extension: the stream lives in the offscreen document,
  // so the page cannot read or mute its tracks - the button could only ever be
  // dead there. See VIDEO_ENABLED_IN_EXTENSION in video-recorder.ts.
  let micAvailable = !eventsOnly && isVideoOffered() && hasMicrophoneTrack();
  // Pause is dropped entirely in extension mode rather than shown as a dead
  // button: pauseVideoRecording()/isVideoPaused() operate on `_active`/`_stream`,
  // which only the npm SDK's in-page transport ever sets — in the extension the
  // real MediaRecorder lives in the offscreen document, out of the page's
  // reach. Before this fix the button still rendered and toggled its own
  // pressed state on click, so it visibly LIED: it looked paused (icon
  // switched, dataset.active set) while the timer kept counting and the
  // recording kept running the whole time (found by e2e — see
  // e2e/ext-feature-matrix.e2e.mjs's pause case). Hiding it here matches the
  // mic button's existing pattern for the same underlying limitation.
  const pauseAvailable = !eventsOnly && !isExtensionContext();

  // A recording without a microphone shows the crossed-out mic, not a dimmed
  // normal one: on the dark pill a dimmed mic still read as "recording audio".
  const MIC_ON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>`;
  const MIC_OFF_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/></svg>`;
  const NO_MIC_TITLE = "No microphone in this recording (turn on \"Include microphone\" before you start)";

  setInnerHTML(hud, `
    <span data-tb-hud="grip" title="Drag to move" aria-label="Drag to move">
      <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor"><circle cx="2" cy="3" r="1.2"/><circle cx="6" cy="3" r="1.2"/><circle cx="2" cy="7" r="1.2"/><circle cx="6" cy="7" r="1.2"/><circle cx="2" cy="11" r="1.2"/><circle cx="6" cy="11" r="1.2"/></svg>
    </span>
    <button class="tb-hud-stop" data-tb-hud="stop" title="${asTest ? "Stop and save the test" : eventsOnly ? "Stop capturing & file a ticket" : "Stop recording"}" aria-label="${asTest ? "Stop and save the test" : eventsOnly ? "Stop capturing" : "Stop recording"}">
      <span style="width:10px;height:10px;background:#fff;border-radius:2px;display:inline-block"></span>
    </button>
    ${pauseAvailable ? `
    <button class="tb-hud-btn" data-tb-hud="pause" title="Pause" aria-label="Pause recording">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
    </button>` : ""}
    <span class="tb-hud-timer" data-tb-hud="timer">${eventsOnly || isVideoLive() ? "00:00" : STARTING_TEXT}</span>
    ${eventsOnly ? `
    <span class="tb-hud-label" data-tb-hud="label" title="Console, network, clicks and an interactive DOM replay are being captured. No screen recording — nothing is being shared with your browser's screen-share.">${asTest ? "Recording test" : "Capturing"}</span>
    <span class="tb-hud-kind" data-tb-hud="kind" title="This capture records the page's DOM, console and network and replays them. It is not a screen recording — your browser is not sharing your screen.">Replay, not video</span>
    <span class="tb-hud-count" data-tb-hud="count" title="What this capture has recorded so far. If these stay at zero, the page is not producing anything TraceBug can see — content inside embedded frames is the usual reason.">0 events</span>` : `
    <button class="tb-hud-btn" data-tb-hud="mic"
      title="${micAvailable ? "Mute / unmute microphone" : NO_MIC_TITLE}"
      aria-label="${micAvailable ? "Toggle microphone" : "No microphone in this recording"}"
      ${micAvailable ? "" : "disabled"}
      style="${micAvailable ? "" : "opacity:0.35;cursor:not-allowed"}"
    >
      ${micAvailable ? MIC_ON_SVG : MIC_OFF_SVG}
    </button>`}
    <span class="tb-hud-sep"></span>
    <button class="tb-hud-btn" data-tb-hud="shot" title="Take a screenshot now (adds to the ticket)" aria-label="Take a screenshot">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
    </button>
    <button class="tb-hud-btn" data-tb-hud="annotate" title="Draw on the page — pen, shapes, arrows, text" aria-label="Draw on the page" aria-pressed="false">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg>
    </button>
    <button class="tb-hud-btn" data-tb-hud="blur" title="Blur sensitive elements — click to blur, click again to unblur (${eventsOnly ? "a box in screenshots, masked in the replay" : "a video can't hide it, so blurring stops the video and leaves it out"})" aria-label="Blur sensitive elements">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/></svg>
    </button>
    <button class="tb-hud-btn" data-tb-hud="check" title="Add a check — pick an element and say what it should show. The Playwright test made from this ticket fails if it does not." aria-label="Add a check" aria-pressed="false">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
    </button>
  `);

  root.appendChild(hud);
  _hud = hud;
  root.setAttribute("data-tb-recording", ""); // hides the side toolbar (compact-toolbar.ts)

  const timerEl = hud.querySelector('[data-tb-hud="timer"]') as HTMLElement;
  const gripEl = hud.querySelector('[data-tb-hud="grip"]') as HTMLElement | null;
  const pauseBtn = hud.querySelector('[data-tb-hud="pause"]') as HTMLButtonElement | null;
  const micBtn = hud.querySelector('[data-tb-hud="mic"]') as HTMLButtonElement | null;
  const annotateBtn = hud.querySelector('[data-tb-hud="annotate"]') as HTMLButtonElement | null;
  const blurBtn = hud.querySelector('[data-tb-hud="blur"]') as HTMLButtonElement | null;
  const shotBtn = hud.querySelector('[data-tb-hud="shot"]') as HTMLButtonElement | null;
  const checkBtn = hud.querySelector('[data-tb-hud="check"]') as HTMLButtonElement | null;
  const stopBtn = hud.querySelector('[data-tb-hud="stop"]') as HTMLButtonElement;

  // Video only: "Starting…" until frames flow, then the timer. Called by the
  // poll and, so the switch isn't up to 0.5 s late, by the live listener.
  const renderVideoTimer = () => {
    if (eventsOnly || !isVideoRecording() || isVideoPaused()) return;
    if (isVideoLive()) {
      if (timerEl.getAttribute("data-tb-starting") === "1") {
        timerEl.removeAttribute("data-tb-starting");
        timerEl.removeAttribute("title");
      }
      timerEl.textContent = _formatElapsed(getVideoElapsedMs());
    } else {
      timerEl.setAttribute("data-tb-starting", "1");
      timerEl.title = STARTING_TITLE;
      timerEl.textContent = STARTING_TEXT;
    }
  };
  renderVideoTimer();
  if (!eventsOnly) setVideoLiveListener(renderVideoTimer);

  const countEl = hud.querySelector('[data-tb-hud="count"]') as HTMLElement | null;
  const renderCounts = () => {
    if (!countEl || !_getCounts) return;
    let counts: { events: number; requests: number };
    try { counts = _getCounts(); } catch { return; }
    const parts = [`${counts.events} event${counts.events === 1 ? "" : "s"}`];
    if (counts.requests > 0) parts.push(`${counts.requests} request${counts.requests === 1 ? "" : "s"}`);
    countEl.textContent = parts.join(" · ");
    // Zero after a few seconds is the signal worth seeing: it is what an
    // iframe-only page looks like while it is still fixable.
    const empty = counts.events === 0 && counts.requests === 0;
    if (empty) countEl.setAttribute("data-tb-empty", "1");
    else countEl.removeAttribute("data-tb-empty");
  };
  renderCounts();

  _timerInterval = setInterval(() => {
    if (_eventsStartedAt !== null) {
      timerEl.textContent = _formatElapsed(Date.now() - _eventsStartedAt);
      renderCounts();
      return;
    }
    if (!isVideoRecording()) return;
    renderVideoTimer();
    // The mic button's enabled/disabled state is baked into the markup at
    // mount time from hasMicrophoneTrack() — fine in page mode, where
    // `_stream` already holds the mic track synchronously by the time the
    // HUD mounts. In extension mode it's a real race: the HUD mounts the
    // instant the tb:rec:start RPC resolves `{ok:true}`, but the OFFSCREEN
    // document's separate tb:rec:started broadcast (which is what actually
    // flips hasMicrophoneTrack() to true via _setExtMicState) travels through
    // a different, slower path — querying every tab, then messaging each one
    // — with no ordering guarantee against the RPC response. Found by hand-
    // testing: a real recording with a working mic still showed the button
    // permanently disabled because the broadcast lost that race. Piggyback
    // the fix on this already-running poll rather than adding a new one.
    if (micBtn && micBtn.disabled && micAvailable !== hasMicrophoneTrack()) {
      micAvailable = hasMicrophoneTrack();
      micBtn.disabled = !micAvailable;
      micBtn.title = micAvailable ? "Mute / unmute microphone" : NO_MIC_TITLE;
      micBtn.setAttribute("aria-label", micAvailable ? "Toggle microphone" : "No microphone in this recording");
      micBtn.style.opacity = micAvailable ? "" : "0.35";
      micBtn.style.cursor = micAvailable ? "" : "not-allowed";
      setInnerHTML(micBtn, micAvailable ? MIC_ON_SVG : MIC_OFF_SVG);
    }
  }, 500);

  if (gripEl) {
    let startX = 0, startY = 0, hudX = 0, hudY = 0, dragging = false;
    const onDown = (e: PointerEvent) => {
      dragging = true;
      hud.setAttribute("data-tb-dragging", "1");
      gripEl.setPointerCapture(e.pointerId);
      const rect = hud.getBoundingClientRect();
      hudX = rect.left;
      hudY = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const nx = Math.max(4, Math.min(window.innerWidth - hud.offsetWidth - 4, hudX + (e.clientX - startX)));
      const ny = Math.max(4, Math.min(window.innerHeight - hud.offsetHeight - 4, hudY + (e.clientY - startY)));
      hud.style.setProperty("left", nx + "px", "important");
      hud.style.setProperty("top", ny + "px", "important");
      hud.style.setProperty("bottom", "auto", "important");
      hud.style.setProperty("transform", "none", "important");
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      hud.removeAttribute("data-tb-dragging");
      try { gripEl.releasePointerCapture(e.pointerId); } catch {}
    };
    gripEl.addEventListener("pointerdown", onDown);
    gripEl.addEventListener("pointermove", onMove);
    gripEl.addEventListener("pointerup", onUp);
    gripEl.addEventListener("pointercancel", onUp);
  }

  pauseBtn?.addEventListener("click", () => {
    if (isVideoPaused()) {
      resumeVideoRecording();
      pauseBtn.dataset.active = "";
      pauseBtn.title = "Pause";
      setInnerHTML(pauseBtn, `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`);
    } else {
      pauseVideoRecording();
      pauseBtn.dataset.active = "1";
      pauseBtn.title = "Resume";
      setInnerHTML(pauseBtn, `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 7 20 19 12 7 4"/></svg>`);
    }
  });

  micBtn?.addEventListener("click", () => {
    if (!hasMicrophoneTrack()) return;
    const nextMuted = !isMicrophoneMuted();
    setMicrophoneMuted(nextMuted);
    micBtn.dataset.muted = nextMuted ? "1" : "";
    micBtn.title = nextMuted ? "Microphone muted — click to unmute" : "Mute microphone";
    setInnerHTML(micBtn, nextMuted ? MIC_OFF_SVG : MIC_ON_SVG);
  });

  const setAnnotatePressed = (on: boolean) => {
    if (!annotateBtn) return;
    annotateBtn.dataset.active = on ? "1" : "";
    annotateBtn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  annotateBtn?.addEventListener("click", () => {
    const drawRoot = _root;
    if (!drawRoot) return;
    if (isAnnotateToolbarOpen()) { closeAnnotateToolbar(); return; }
    if (isBlurModeActive()) { deactivateBlurMode(); if (blurBtn) blurBtn.dataset.active = ""; }
    openAnnotateToolbar(drawRoot, { below: hud, onClose: () => setAnnotatePressed(false) });
    setAnnotatePressed(true);
  });

  shotBtn?.addEventListener("click", async () => {
    if (shotBtn.dataset.busy === "1") return;
    shotBtn.dataset.busy = "1";
    try {
      // Named after the tester's last action (02_click_Pay.png), and the
      // report lists it under that step (report-builder → generateReproSteps).
      let last = null;
      try {
        const sid = getActiveSessionId();
        last = lastActionEvent(sid ? getAllSessions().find((s) => s.sessionId === sid)?.events : null);
      } catch {}
      await captureScreenshot(last);
      flashRecordingHUD();
    } catch {}
    shotBtn.dataset.busy = "";
  });

  blurBtn?.addEventListener("click", () => {
    if (isBlurModeActive()) {
      deactivateBlurMode();
      blurBtn.dataset.active = "";
      return;
    }
    // Blur needs the page's clicks: put the pen down (hand tool) but keep the
    // drawings on screen.
    if (isAnnotateToolbarOpen()) setAnnotateTool("move");
    activateBlurMode(_root || document.body, () => { blurBtn.dataset.active = ""; });
    blurBtn.dataset.active = "1";
  });

  const setCheckPressed = (on: boolean) => {
    if (!checkBtn) return;
    checkBtn.dataset.active = on ? "1" : "";
    checkBtn.setAttribute("aria-pressed", on ? "true" : "false");
  };
  checkBtn?.addEventListener("click", () => {
    if (isCheckPickerActive()) { deactivateCheckPicker(false); return; }
    // Picking needs the page's clicks: put the pen down and leave blur mode.
    if (isAnnotateToolbarOpen()) setAnnotateTool("move");
    if (isBlurModeActive()) { deactivateBlurMode(); if (blurBtn) blurBtn.dataset.active = ""; }
    const started = activateCheckPicker({
      onDone: (added) => { setCheckPressed(false); if (added) flashRecordingHUD(); },
    });
    setCheckPressed(started);
  });

  const triggerStop = () => {
    deactivateCheckPicker(false);
    closeAnnotateToolbar();
    _onStopRequested?.();
  };
  stopBtn.addEventListener("click", triggerStop);
}

/** Briefly flash the HUD to confirm a capture was taken. */
export function flashRecordingHUD(): void {
  if (!_hud) return;
  const prev = _hud.style.boxShadow;
  _hud.style.transition = "box-shadow 0.3s";
  _hud.style.boxShadow = "0 0 0 4px rgba(255,92,108,0.4), 0 12px 40px rgba(0,0,0,0.55)";
  setTimeout(() => {
    if (_hud) _hud.style.boxShadow = prev;
  }, 400);
}

/** Remove the HUD from the DOM and stop the timer. */
export function hideRecordingHUD(): void {
  _getCounts = null;
  setVideoLiveListener(null);
  if (_timerInterval) {
    clearInterval(_timerInterval);
    _timerInterval = null;
  }
  closeAnnotateToolbar();
  deactivateCheckPicker(false);
  // Recording is done (a video with a blur in it was dropped: PRIV-7), so take them
  // off the live page (keep the timestamped events for the timeline/report).
  if (isBlurModeActive()) { try { deactivateBlurMode(); } catch {} }
  removeAllBlurBoxes();
  _hud?.remove();
  _hud = null;
  _root?.removeAttribute("data-tb-recording");
  _root = null;
  _onStopRequested = null;
  _eventsStartedAt = null;
}
