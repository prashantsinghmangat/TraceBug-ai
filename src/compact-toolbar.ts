// ── Compact Toolbar ───────────────────────────────────────────────────────
// Minimal vertical rail on the right edge of the screen.
// Replaces the old 48px floating bug button.
// Primary actions as small icons, settings in a pop-out card.

import { deactivateElementAnnotateMode } from "./element-annotate";
import { isExtensionMode } from "./ext-transport";
import { deactivateDrawMode } from "./draw-mode";
import { captureScreenshot, lastActionEvent } from "./screenshot";
import { captureRegionScreenshot } from "./region-screenshot";
import { getAllSessions, deleteSession, adoptStoredSession, getActiveSessionId, getActiveCaptureMode, setActiveCaptureMode, clearActiveSessionId, getTrackedSessionId, setTrackedSessionId, getStorageUsageBytes, QUOTA_ESTIMATE_BYTES } from "./storage";
import { buildReport } from "./report-builder";
import { generateBugTitle } from "./title-generator";
import { exportSessionAsHtml } from "./exporters/html-replay";
import { showToast as toast, showActionToast, showCaptureBlockedNotice } from "./ui/toast";
import type { StoredSession } from "./types";
import {
  usesTicketStore, listStoredTickets, cachedStoredTickets, getStoredTicket, deleteStoredTicket,
  type TicketMeta,
} from "./ticket-store-client";
import { migrateSavedTicketsToStore } from "./ticket-migration";
import { showQuickBugCapture, isQuickBugOpen, refreshQuickBugCapture } from "./ui/quick-bug";
// issues-panel imports were removed when the Scan button left the floating bar.
// Scan stays reachable via TraceBug.scanPage() API for plugins / shortcuts.
import { matchesShortcut, setInnerHTML, createStyleTag, setInlineStyle } from "./ui/helpers";
import { startVideoRecording, stopVideoRecording, isVideoRecording, isVideoSupported, getCaptureCount, isVideoOffered } from "./video-recorder";
import { showRecordingHUD, hideRecordingHUD } from "./ui/recording-hud";
import { announceCaptureStopped } from "./capture-ownership";

const TOOLBAR_ID = "tracebug-compact-toolbar";
const SETTINGS_ID = "tracebug-settings-card";
const DRAG_POS_KEY = "tracebug_toolbar_pos";
const TOOLBAR_BASE_STYLE_ID = "tracebug-toolbar-base-style";
const TOOLBAR_POS_STYLE_ID = "tracebug-toolbar-pos-style";

export type ToolbarPosition = "right" | "left" | "bottom-right" | "bottom-left";

let _onSessionStart: (() => void) | null = null;
let _onSessionEnd: (() => void) | null = null;
let _onNewCapture: (() => void) | null = null;
let _panelEl: HTMLElement | null = null;
const _panelOpen = false;
let _toolbar: HTMLElement | null = null;
let _position: ToolbarPosition = "right";
let _isMobile = false;
const _fabExpanded = false;

// ── Wiring from SDK ───────────────────────────────────────────────────────

export function setToolbarRecordingState(_isRecording: boolean, _onToggle: () => void): void {
  // Recording state now lives on the SDK; the toolbar only mirrors it via
  // updateToolbarRecordingState(). Kept for API compatibility with dashboard.ts.
}

/**
 * Wire the SDK's session-lifecycle hooks. Called once at SDK init so the
 * Record button on the toolbar can arm a TraceBug session (events, env,
 * screenshots) when video recording starts and finalize it when video stops.
 * Without this, video recording and session capture would be independent —
 * which is what caused page reloads to look like "new sessions" (the video
 * survived but no session was ever active).
 */
export function setSessionLifecycleHandlers(
  onStart: () => void,
  onEnd: () => void
): void {
  _onSessionStart = onStart;
  _onSessionEnd = onEnd;
}

/** The SDK's events capture (TraceBug.startEventsCapture / stopEventsCapture):
 *  the popup's "Events only". With it set, the track button runs that same
 *  capture, with the floating recording bar (screenshot, draw, blur, check),
 *  the DOM replay and the worker's REC badge, instead of a bare session. */
let _eventsCapture: { start: () => Promise<boolean>; stop: () => Promise<void> } | null = null;
export function setEventsCaptureHandlers(start: () => Promise<boolean>, stop: () => Promise<void>): void {
  _eventsCapture = { start, stop };
}

/** Keep the track button in step with an events capture started or stopped
 *  elsewhere (the recording bar's Stop, the popup, a resume after a page load). */
export function syncTrackButton(active: boolean): void {
  _isTracking = active;
  const btn = _trackBtn;
  if (!btn) return;
  setInnerHTML(btn, _trackIconSvg(active));
  btn.classList.toggle("tb-active", active);
  btn.style.color = active ? "var(--tb-success, #22c55e)" : "var(--tb-btn-text, #aaa)";
  btn.title = active ? "Stop capturing & file a ticket" : "Track session (events only, no video)";
}

/** Called by the SDK so every screenshot/capture button starts a fresh session. */
export function setNewCaptureHandler(fn: () => void): void {
  _onNewCapture = fn;
}

export function updateToolbarRecordingState(isRecording: boolean): void {
  const dot = document.getElementById("tracebug-toolbar-rec-dot");
  if (dot) {
    dot.style.background = isRecording ? "var(--tb-success, #22c55e)" : "var(--tb-error, #ef4444)";
    dot.style.animation = isRecording ? "bt-pulse 2s infinite" : "none";
  }
}

export function setRenderPanel(_fn: (panel: HTMLElement) => void): void {
  // The floating panel was removed; nothing renders into it anymore.
  // Kept for API compatibility with dashboard.ts.
}

// ── Mount ─────────────────────────────────────────────────────────────────

export function mountCompactToolbar(
  root: HTMLElement,
  panel: HTMLElement,
  showToast: (msg: string, root: HTMLElement) => void,
  renderAnnotationList: (panel: HTMLElement) => void,
  position: ToolbarPosition = "right",
  shortcuts?: { annotate?: string; draw?: string; screenshot?: string }
): () => void {
  _panelEl = panel;
  _position = position;
  _isMobile = window.innerWidth < 768;

  const toolbar = document.createElement("div");
  toolbar.id = TOOLBAR_ID;
  toolbar.dataset.tracebug = "compact-toolbar";
  _toolbar = toolbar;

  // Apply position-dependent styles
  _applyToolbarPosition(toolbar, position);

  // Drag handle support (returns a teardown for its document-level listeners)
  const dragCleanup = _initDrag(toolbar);

  // (The hexagon panel-toggle + divider were removed — the floating
  // "TraceBug AI" panel duplicated the bug ticket modal and the cloud
  // dashboard at /dashboard, so we cut it. The panel container in the
  // DOM is now orphaned but harmless; left in for any plugin that might
  // still reach for `_renderPanel`.)
  void panel;

  // Quick Bug Capture and Scan buttons were removed from the floating bar.
  // The Quick Bug shortcut (Ctrl+Shift+B) still works and the modal auto-opens
  // after every screenshot / stopped recording — the dedicated button gave
  // no unique value and was easily confused with the screenshot button.
  // Scan stays available via TraceBug.scanPage() API.

  // Annotate + Draw modes were cut from the v1 toolbar — they overlap with
  // the screenshot annotation editor and confused users with two paradigms.
  // The underlying APIs still exist (TraceBug.activateAnnotateMode / activateDrawMode).

  // Screenshots are local capture — never plan-gated (pricing boundary:
  // local free forever, cloud collaboration paid).
  const _checkLimit = (): boolean => true;

  // Drag handle — drag already works from any non-button area, but the grip
  // makes it discoverable so users know the bar can be moved anywhere.
  const dragHandle = document.createElement("div");
  dragHandle.dataset.tracebug = "toolbar-handle";
  dragHandle.title = "Drag to move TraceBug";
  dragHandle.setAttribute("aria-label", "Drag to move TraceBug");
  // Themed, NOT hardcoded white. The toolbar renders light on a light host
  // page, where white dots at 45% are invisible - the grip read as a blank gap
  // at the top of the bar, which is exactly how it was reported. `--tb-btn-text`
  // is what the buttons beside it use, so the grip now matches them.
  setInlineStyle(dragHandle, "display:flex;align-items:center;justify-content:center;cursor:grab;padding:2px 0 4px;opacity:0.55;color:var(--tb-btn-text,#aaa);transition:opacity 0.12s;");
  dragHandle.addEventListener("mouseenter", () => { dragHandle.style.opacity = "1"; });
  dragHandle.addEventListener("mouseleave", () => { dragHandle.style.opacity = "0.55"; });
  setInnerHTML(dragHandle, `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.4"/><circle cx="15" cy="5" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="19" r="1.4"/><circle cx="15" cy="19" r="1.4"/></svg>`);
  toolbar.appendChild(dragHandle);

  // Screenshot button — each click starts a fresh ticket.
  toolbar.appendChild(_createToolbarBtn(
    "Screenshot (Ctrl+Shift+S) — new ticket",
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="3"/></svg>`,
    async () => {
      if (!_checkLimit()) return;
      showToast("Capturing…", root);
      try {
        // While session tracking is on, screenshots join the tracked session
        // instead of resetting to a fresh ticket, and the modal stays closed
        // until the user stops tracking.
        if (!_isTracking) { try { _onNewCapture?.(); } catch {} }
        // While tracking, name the shot after the last action, so the report
        // lists it under that step; a lone screenshot has no step to follow.
        let last = null;
        if (_isTracking) {
          const sid = getActiveSessionId();
          last = lastActionEvent(sid ? getAllSessions().find((s) => s.sessionId === sid)?.events : null);
        }
        await captureScreenshot(last);
        if (_isTracking) {
          showToast("✓ Screenshot added to tracked session", root);
        } else {
          showToast("✓ Screenshot captured — review your ticket", root);
          await _openOrRefreshTicket(root);
        }
      } catch {
        showToast("Screenshot failed", root);
      }
    },
    "tracebug-toolbar-screenshot-btn"
  ));

  // Region (snipping-tool) screenshot — each click starts a fresh ticket.
  toolbar.appendChild(_createToolbarBtn(
    "Region Screenshot — drag to select, new ticket",
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3"/><path d="M16 4h3a1 1 0 0 1 1 1v3"/><path d="M20 16v3a1 1 0 0 1-1 1h-3"/><path d="M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M9 9h6v6H9z"/></svg>`,
    async () => {
      if (!_checkLimit()) return;
      try {
        if (!_isTracking) { try { _onNewCapture?.(); } catch {} }
        const ss = await captureRegionScreenshot();
        if (!ss) { showToast("Region capture cancelled", root); return; }
        if (_isTracking) {
          showToast("✓ Region added to tracked session", root);
        } else {
          showToast("✓ Region captured — review your ticket", root);
          await _openOrRefreshTicket(root);
        }
      } catch {
        showToast("Region screenshot failed", root);
      }
    },
    "tracebug-toolbar-region-btn"
  ));

  // Divider between capture group (screenshots) and recording group.
  toolbar.appendChild(_divider());

  // Record — one button. A small preflight asks "this tab vs screen / window"
  // and whether to include the mic; the native picker then confirms the
  // surface. (Replaced the old separate tab/desktop buttons — two entry points
  // for the same action just confused people, and the picker already chooses.)
  // Not rendered at all where video is paused - a disabled button invites
  // clicking and explaining; an absent one asks nothing. See
  // VIDEO_ENABLED_IN_EXTENSION in video-recorder.ts.
  if (isVideoOffered()) {
    const recordBtn = _createToolbarBtn(
      "Record (video + session)",
      _recordIconSvg(false),
      () => _toggleRecording(root, recordBtn, showToast),
      "tracebug-toolbar-record-btn"
    );
    if (!isVideoSupported()) {
      recordBtn.style.opacity = "0.4";
      recordBtn.style.cursor = "not-allowed";
      recordBtn.title = "Screen recording not supported in this browser";
    }
    toolbar.appendChild(recordBtn);
  }

  // Track session — event-only capture (no video, no screenshots required).
  // Click to arm a session; every click/input/navigation/API call/console
  // line flows into it. Click again to stop and open the ticket modal, where
  // media can be added optionally. Tickets file fine with events alone.
  const trackBtn = _createToolbarBtn(
    "Track session (events only, no video)",
    _trackIconSvg(false),
    () => { _toggleSessionTracking(root, trackBtn, showToast).catch(() => {}); },
    "tracebug-toolbar-track-btn"
  );
  _trackBtn = trackBtn;
  toolbar.appendChild(trackBtn);

  // Resume the tracking UI after a page navigation: if an event-only session
  // is still armed (the SDK keeps capturing across the load), show the green
  // stop-square so the button reflects reality and a click stops correctly.
  // Video sessions are excluded — the record button owns those.
  try {
    const activeId = getActiveSessionId();
    // An events capture resumed before the toolbar mounted has already set
    // _isTracking (syncTrackButton), with no button to draw on yet.
    if (_isTracking || (activeId && getActiveCaptureMode() === "events" && getTrackedSessionId() === activeId)) {
      _isTracking = true;
      setInnerHTML(trackBtn, _trackIconSvg(true));
      trackBtn.classList.add("tb-active");
      trackBtn.style.color = "var(--tb-success, #22c55e)";
      trackBtn.title = "Stop tracking & file ticket";
    }
  } catch {}

  // Site Audit — opens the docked audit panel (or closes it). The panel stays
  // open while the user locates findings on the page, so the list is never
  // more than a glance away. Loaded on demand.
  toolbar.appendChild(_divider());
  const auditBtn = _createToolbarBtn(
    "Site audit — accessibility, layout, performance, SEO",
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`,
    () => {
      // The panel keeps this button's pressed state in step (audit-panel.ts syncToolbarButton).
      void import("./ui/audit-panel").then((m) => m.toggleAuditPanel(root))
        .catch(() => showToast("The audit could not start on this page", root));
    },
    "tracebug-toolbar-audit-btn"
  );
  auditBtn.setAttribute("aria-pressed", "false");
  toolbar.appendChild(auditBtn);

  // View saved tickets. Extension: opens Home, which lists every site's
  // tickets (owner, 2026-12-01). npm SDK: the offline Saved Tickets popover.
  toolbar.appendChild(_createToolbarBtn(
    usesTicketStore() ? "Saved tickets: open Home" : "Saved tickets (and your last unsaved one)",
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
    () => { _openSavedTickets(root); },
    "tracebug-toolbar-tickets-btn"
  ));

  // Saved-count badge + save pulse — this is what makes "it's in the Saved
  // Tickets list" findable. Updates on the storage engine's change broadcast
  // instead of polling.
  const ticketsBtn = toolbar.querySelector<HTMLElement>("#tracebug-toolbar-tickets-btn");
  const updateTicketsBadge = (pulse = false) => {
    if (!ticketsBtn) return;
    const count = _savedTicketCount();
    let badge = ticketsBtn.querySelector<HTMLElement>(".tb-tickets-badge");
    if (count === 0) { badge?.remove(); return; }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "tb-tickets-badge";
      badge.setAttribute("aria-hidden", "true");
      setInlineStyle(badge, "position:absolute;top:-3px;right:-3px;min-width:14px;height:14px;border-radius:999px;background:var(--tb-accent,#FF5C6C);color:var(--tb-on-accent, #0B0D14);font:700 9px/14px system-ui,sans-serif;text-align:center;padding:0 3px;pointer-events:none");
      ticketsBtn.style.position = "relative";
      ticketsBtn.appendChild(badge);
    }
    badge.textContent = count > 99 ? "99+" : String(count);
    if (pulse) {
      try {
        badge.animate(
          [{ transform: "scale(1)" }, { transform: "scale(1.5)" }, { transform: "scale(1)" }],
          { duration: 450, easing: "ease-out" },
        );
      } catch {}
    }
  };
  updateTicketsBadge();
  // Extension mode: the saved tickets are in the extension's store. Load this
  // site's list once so the badge is right before the popover is ever opened.
  // Tickets saved on this page earlier (before 2.0, or while the extension was
  // unreachable) move into the store first; the list then shows the result.
  if (usesTicketStore()) {
    migrateSavedTicketsToStore()
      .catch(() => undefined)
      .then(() => listStoredTickets())
      .then(() => updateTicketsBadge())
      .catch(() => {});
  }
  const ticketsChangedHandler = () => updateTicketsBadge(true);
  window.addEventListener("tracebug:tickets-changed", ticketsChangedHandler);

  // Close — turn TraceBug off on this page. Re-open from the extension popup.
  toolbar.appendChild(_divider());
  toolbar.appendChild(_createToolbarBtn(
    "Turn off TraceBug on this page",
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    () => {
      // A live recording or tracked session dies with the toolbar. The most
      // destructive action on the rail shouldn't be the cheapest to trigger —
      // arm-confirm it (same pattern as deleting a saved ticket). Plain
      // idle close stays one click.
      const closeBtn = toolbar.querySelector<HTMLElement>("#tracebug-toolbar-close-btn");
      const busy = isVideoRecording() || _isTracking;
      if (busy && closeBtn && closeBtn.dataset.armed !== "true") {
        closeBtn.dataset.armed = "true";
        closeBtn.style.color = "var(--tb-error, #ef4444)";
        closeBtn.title = "Click again to turn off TraceBug and end the recording";
        showToast("Recording in progress — click ✕ again to turn off TraceBug", root);
        setTimeout(() => {
          if (!closeBtn.isConnected) return;
          closeBtn.dataset.armed = "false";
          closeBtn.style.color = "";
          closeBtn.title = "Turn off TraceBug on this page";
        }, 3000);
        return;
      }
      // Tell the extension background to stop re-injecting on navigation for
      // this tab, then tear down the SDK on the page.
      try { window.dispatchEvent(new CustomEvent("tracebug-disable-tab")); } catch {}
      try {
        const tb = (window as unknown as { TraceBug?: { destroy?: () => void } }).TraceBug;
        if (tb?.destroy) tb.destroy();
        else {
          // No SDK destroy() available (bare toolbar mount) — clear the active
          // session ourselves so an event-only session doesn't silently resume
          // on the next page load after the user turned TraceBug off.
          try { clearActiveSessionId(); } catch {}
          _resetTrackingState();
          _toolbar?.remove(); _panelEl?.remove();
        }
      } catch {
        _toolbar?.remove();
      }
    },
    "tracebug-toolbar-close-btn"
  ));

  // Annotation list, Settings card, and Help button were cut from the v1
  // toolbar — they're configurable via init() and accessible via plugins.

  root.appendChild(toolbar);

  // Mobile: wrap toolbar in FAB on small screens
  if (_isMobile) {
    _convertToFab(toolbar, root, panel, showToast);
  }

  // Responsive: watch for resize
  const resizeHandler = () => {
    const wasMobile = _isMobile;
    _isMobile = window.innerWidth < 768;
    if (wasMobile !== _isMobile) {
      if (_isMobile) {
        _convertToFab(toolbar, root, panel, showToast);
      } else {
        _restoreToolbar(toolbar);
      }
    }
    // Re-clamp a dragged toolbar into view when the window shrinks.
    if (!_isMobile && toolbar.style.left) {
      const x = parseInt(toolbar.style.left, 10);
      const y = parseInt(toolbar.style.top, 10);
      if (!isNaN(x)) toolbar.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, x))}px`;
      if (!isNaN(y)) toolbar.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, y))}px`;
    }
  };
  window.addEventListener("resize", resizeHandler);

  // Keyboard shortcuts — user-configurable via config.shortcuts.
  // Cross-platform: Ctrl on Windows/Linux, Cmd on macOS (both match).
  // The old annotate/draw bindings are GONE: their toolbar buttons were cut
  // in v1, so the handlers preventDefault()'d Chrome's own Ctrl+Shift+A
  // ("Search tabs") and Ctrl+Shift+D ("Bookmark all tabs") and then did
  // nothing — silently stealing browser shortcuts on every enabled page.
  // What remains is the shortcut the screenshot button's tooltip advertises.
  const screenshotShortcut = shortcuts?.screenshot || "ctrl+shift+s";

  const keyHandler = (e: KeyboardEvent) => {
    if (matchesShortcut(e, screenshotShortcut)) {
      e.preventDefault();
      (toolbar.querySelector("#tracebug-toolbar-screenshot-btn") as HTMLElement)?.click();
    }
  };
  document.addEventListener("keydown", keyHandler);

  // Storage-engine warnings (eviction, quota full) surface here — the engine
  // itself has no UI access. These are the messages users must ACT on, so
  // they get the 8s action toast with a direct route to the Saved Tickets
  // list (where Delete/Export live) instead of a 2.8s transient.
  const storageWarningHandler = (e: Event) => {
    const detail = (e as CustomEvent<{ message?: string }>).detail;
    if (!detail?.message) return;
    showActionToast(`⚠ ${detail.message}`, "Manage tickets", () => _openSavedTickets(root), root);
  };
  window.addEventListener("tracebug:storage-warning", storageWarningHandler);

  return () => {
    toolbar.remove();
    dragCleanup();
    document.removeEventListener("keydown", keyHandler);
    window.removeEventListener("tracebug:storage-warning", storageWarningHandler);
    window.removeEventListener("tracebug:tickets-changed", ticketsChangedHandler);
    window.removeEventListener("resize", resizeHandler);
    deactivateElementAnnotateMode();
    deactivateDrawMode();
    const settingsCard = document.getElementById(SETTINGS_ID);
    settingsCard?.remove();
    _toolbar = null;
    _isTracking = false;
    _trackBtn = null;
  };
}

// ── Internal helpers ──────────────────────────────────────────────────────

function _createToolbarBtn(
  title: string,
  iconHtml: string,
  onClick: (e: MouseEvent) => void,
  id?: string
): HTMLElement {
  const btn = document.createElement("button");
  if (id) btn.id = id;
  btn.dataset.tracebug = "toolbar-btn";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  setInnerHTML(btn, iconHtml);
  setInlineStyle(btn, `
    width: 34px; height: 34px; border-radius: var(--tb-radius-md, 8px); border: none;
    background: transparent; color: var(--tb-btn-text, #aaa); cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    padding: 0; transition: all 0.15s;
  `);
  btn.addEventListener("mouseenter", () => {
    if (!btn.classList.contains("tb-active")) {
      btn.style.background = "var(--tb-btn-hover, #ffffff15)";
      btn.style.color = "var(--tb-btn-text-hover, #fff)";
    }
  });
  btn.addEventListener("mouseleave", () => {
    if (!btn.classList.contains("tb-active")) {
      btn.style.background = "transparent";
      btn.style.color = "var(--tb-btn-text, #aaa)";
    }
  });
  btn.addEventListener("click", onClick);
  return btn;
}

function _divider(): HTMLElement {
  const d = document.createElement("div");
  d.dataset.tracebug = "toolbar-divider";
  setInlineStyle(d, "width:20px;height:1px;background:var(--tb-border, #2a2a3e);margin:2px 0");
  return d;
}

// ── Session tracking (events only, no video) ────────────────────────────

let _isTracking = false;
let _trackBtn: HTMLElement | null = null;

// Activity-pulse icon (idle) / green stop square (tracking).
function _trackIconSvg(active: boolean): string {
  if (active) {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="var(--tb-success, #22c55e)" stroke="var(--tb-success, #22c55e)" stroke-width="1.5" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
  }
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`;
}

/** Reset the track button to idle — used when video recording takes over the
 *  session (its start flow ends any armed session, tracked ones included). */
function _resetTrackingState(): void {
  if (!_isTracking) return;
  _isTracking = false;
  if (_trackBtn) {
    setInnerHTML(_trackBtn, _trackIconSvg(false));
    _trackBtn.classList.remove("tb-active");
    _trackBtn.style.color = "var(--tb-btn-text, #aaa)";
    _trackBtn.title = "Track session (events only, no video)";
  }
}

async function _toggleSessionTracking(
  root: HTMLElement,
  btn: HTMLElement,
  showToast: (msg: string, root: HTMLElement) => void,
): Promise<void> {
  if (_isTracking && _eventsCapture) {
    syncTrackButton(false);
    await _eventsCapture.stop();
    return;
  }
  if (_isTracking) {
    // Stop → finalize the session, then open the ticket for review. The
    // ticket is valid with events alone; screenshots can be added from the
    // modal ("Add page shot") if wanted.
    _isTracking = false;
    setTrackedSessionId(null);
    setInnerHTML(btn, _trackIconSvg(false));
    btn.classList.remove("tb-active");
    btn.style.color = "var(--tb-btn-text, #aaa)";
    btn.title = "Track session (events only, no video)";
    try { _onSessionEnd?.(); } catch (err) { console.warn("[TraceBug] Session end hook failed:", err); }
    try {
      if (!isQuickBugOpen()) await showQuickBugCapture(root);
    } catch (err) {
      console.warn("[TraceBug] Failed to open ticket after session tracking:", err);
    }
    return;
  }

  if (isVideoRecording()) {
    showToast("Recording already tracks the session — hit Stop to file its ticket", root);
    return;
  }

  // The same capture as the popup's Events only: it shows the recording bar,
  // and the bar's Stop (or this button) files the ticket.
  if (_eventsCapture) {
    if (await _eventsCapture.start()) syncTrackButton(true);
    return;
  }

  _isTracking = true;
  try { _onSessionStart?.(); } catch (err) { console.warn("[TraceBug] Session start hook failed:", err); }
  setTrackedSessionId(getActiveSessionId());
  setInnerHTML(btn, _trackIconSvg(true));
  btn.classList.add("tb-active");
  btn.style.color = "var(--tb-success, #22c55e)";
  btn.title = "Stop tracking & file ticket";
  showToast("Tracking session — click ■ again to stop & file a ticket", root);
}

// ── Record icon + toggle ────────────────────────────────────────────────

// Unified record icon — a video camera (idle) / red stop square (active).
function _recordIconSvg(active: boolean): string {
  if (active) {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="var(--tb-error, #ef4444)" stroke="var(--tb-error, #ef4444)" stroke-width="1.5" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
  }
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 9.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-2.5l5 3.5V6z"/></svg>`;
}

/** Shared stop-and-finalize path used by both record buttons. */
async function _finishRecording(
  root: HTMLElement,
  btn: HTMLElement,
  iconFn: (active: boolean) => string,
  showToast: (msg: string, root: HTMLElement) => void,
): Promise<void> {
  const captures = getCaptureCount();
  showToast("Stopping recording...", root);
  await stopVideoRecording();
  // This calls video-recorder.ts's stop directly, not index.ts's
  // TraceBug.stopVideoRecording() wrapper (that path is for the HUD's Stop
  // button) — so the worker never otherwise learns this tab's capture ended,
  // and the REC badge sticks forever. Same bug, same fix as the comment in
  // index.ts's stopVideoRecording().
  void announceCaptureStopped();
  hideRecordingHUD();
  setInnerHTML(btn, iconFn(false));
  btn.classList.remove("tb-active");
  btn.style.color = "var(--tb-btn-text, #aaa)";
  try { _onSessionEnd?.(); } catch (err) { console.warn("[TraceBug] Session end hook failed:", err); }
  if (captures > 0) {
    showToast(`Recording stopped · ${captures} bug${captures === 1 ? "" : "s"} captured`, root);
  }
  try {
    if (!isQuickBugOpen()) await showQuickBugCapture(root);
  } catch (err) {
    console.warn("[TraceBug] Failed to open ticket review after recording:", err);
  }
}

async function _toggleRecording(
  root: HTMLElement,
  btn: HTMLElement,
  showToast: (msg: string, root: HTMLElement) => void
): Promise<void> {
  if (!isVideoSupported()) {
    showToast("Screen recording not supported in this browser", root);
    return;
  }

  if (isVideoRecording()) {
    return _finishRecording(root, btn, _recordIconSvg, showToast);
  }

  // One preflight for both modes: pick "this tab" vs "screen / window" and
  // whether to record the mic. The native picker then confirms the surface.
  // (Replaces the old two separate record buttons.)
  const choice = await _showRecordPreflight(root, btn);
  if (!choice) return; // dismissed — don't surface a scary "cancelled" toast

  // Recording owns the session from here — flip the track button back to
  // idle so it doesn't show a stale "tracking" state over the new session.
  _resetTrackingState();

  // Arm the session BEFORE capture starts. The offscreen document stamps the
  // recording's startedAt the moment capture begins — with the old order
  // (session armed after the start RPC resolved) createdAt landed later than
  // startedAt, and the ticket modal's "video belongs to this session" check
  // suppressed the video the user just recorded.
  try { _onSessionStart?.(); } catch (err) { console.warn("[TraceBug] Session start hook failed:", err); }
  // Mark this as a VIDEO session up front — BEFORE awaiting the screen picker,
  // which can sit open for seconds. If the page navigates during the picker,
  // the SDK's restore logic must not mistake this for an event-only session and
  // silently resume it. On cancel below, _onSessionEnd() clears the session
  // (and with it this mode), so a downgrade isn't needed.
  try { setActiveCaptureMode("video"); } catch {}

  const ok = await startVideoRecording({
    mode: "rolling",
    surfaceMode: choice.surface,
    withMicrophone: choice.withMicrophone,
    onStatus: (status, message) => {
      if (status === "blocked" && message) {
        // The OS refused — a 2.5s toast prefixed "Recording error:" is the
        // wrong shape for a four-step instruction, and the fix is not in the
        // browser at all. Show it as an actionable notice whose button is the
        // thing the user actually wanted: a capture, just without the video —
        // which on the toolbar is exactly what the ■ track button already does.
        showCaptureBlockedNotice(message, root, () => {
          if (_trackBtn) void _toggleSessionTracking(root, _trackBtn, showToast);
        });
      }
      else if (status === "error" && message) {
        // Internal transport errors ("Extension context invalidated",
        // "RPC timeout: tb:rec:start", "Receiving end does not exist") mean
        // nothing to a tester — translate to the one recovery that fixes all
        // of them. Raw detail stays in the console for bug reports.
        const internal = /extension context|rpc timeout|receiving end|establish connection/i.test(message);
        console.warn("[TraceBug] recording error:", message);
        showToast(internal
          ? "Couldn't start the recording — reload this tab and try again"
          : `Recording error: ${message}`, root);
      }
      else if (status === "warning" && message) showToast(message, root);
    },
  });
  if (!ok) {
    // The start RPC can report "cancelled" even when the offscreen document
    // actually began capturing (a Chrome AbortError quirk). Give the
    // tb:rec:started broadcast a beat to flip our state before declaring
    // failure — if it really started, the SDK's started-handler already
    // mounted the HUD, so bail quietly instead of showing a false toast.
    await new Promise((r) => setTimeout(r, 400));
    if (isVideoRecording()) return;
    // Cancelled — release the session armed above so the dashboard doesn't
    // accumulate an empty ticket.
    try { _onSessionEnd?.(); } catch {}
    showToast("Recording cancelled", root);
    return;
  }

  setInnerHTML(btn, _recordIconSvg(true));
  btn.classList.add("tb-active");
  btn.style.color = "var(--tb-error, #ef4444)";
  showRecordingHUD(root, {
    onStop: () => { _toggleRecording(root, btn, showToast).catch(() => {}); },
  });
  showToast(choice.surface === "tab" ? "Recording this tab — hit Stop to file a ticket" : "Recording — hit Stop to file a ticket", root);
}

/**
 * Compact popover anchored under the Record button. Picks the capture surface
 * ("this tab" vs "screen / window") and whether to record the mic, before the
 * native share-picker takes over. Resolves to the choice, or null if dismissed.
 */
function _showRecordPreflight(
  root: HTMLElement,
  anchor: HTMLElement,
): Promise<{ surface: "tab" | "desktop" | "auto"; withMicrophone: boolean } | null> {
  return new Promise((resolve) => {
    const prior = root.querySelector('[data-tracebug="record-preflight"]');
    if (prior) prior.remove();

    const rect = anchor.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.dataset.tracebug = "record-preflight";
    pop.setAttribute("role", "dialog");
    setInlineStyle(pop, `
      position:fixed;
      top:${Math.round(rect.bottom + 8)}px;
      left:${Math.round(Math.min(rect.left, window.innerWidth - 290))}px;
      width:262px;
      background:var(--tb-bg-secondary, #1a1a2e);
      border:1px solid var(--tb-border, #2a2a3e);
      border-radius:12px;
      padding:14px;
      box-shadow:0 12px 40px rgba(0,0,0,0.5);
      z-index:2147483647;
      font-family:var(--tb-font-family, system-ui, -apple-system, sans-serif);
      color:var(--tb-text-primary, #e0e0e0);
      font-size:12px;
      animation:tracebug-preflight-in 0.15s ease;
    `);
    if (!document.getElementById("tracebug-preflight-anim")) {
      const st = createStyleTag("tracebug-preflight-anim");
      st.textContent = `@keyframes tracebug-preflight-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}`;
      document.head.appendChild(st);
    }
    // Use a theme-agnostic translucent fill (not --tb-bg-tertiary, whose dark
    // fallback rendered as an unreadable black block on light pages).
    const segBase = "flex:1;display:flex;flex-direction:column;align-items:center;gap:5px;padding:10px 6px;border-radius:9px;cursor:pointer;font-size:11px;font-weight:600;font-family:inherit;transition:all 0.12s;border:1px solid var(--tb-border, #2a2a3e);background:rgba(127,127,140,0.14);color:var(--tb-text-secondary, #9aa0aa)";
    // The surface choice is shown ONLY where it can do something.
    //
    // In the npm SDK the caller is the user's own tab, so `preferCurrentTab`
    // works and "This tab" collapses the picker to a one-click confirm. In the
    // EXTENSION the choice already lives in the popup's Record options (Tab
    // mode via chrome.tabCapture, no picker), so the toolbar asks for "auto"
    // and background.js applies that stored choice — no second control.
    const showSurfaceChoice = !isExtensionMode();
    setInnerHTML(pop, `
      <div style="font-weight:600;margin-bottom:10px;font-size:12.5px">Start recording</div>
      ${showSurfaceChoice ? `
      <div style="display:flex;gap:7px;margin-bottom:10px">
        <button data-tb-pre="surface-tab" style="${segBase}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18"/></svg>
          This tab
        </button>
        <button data-tb-pre="surface-desktop" style="${segBase}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="14" height="10" rx="1.5"/><rect x="8" y="10" width="14" height="10" rx="1.5"/></svg>
          Screen / window
        </button>
      </div>` : `
      <div style="margin-bottom:10px;font-size:11px;line-height:1.45;color:var(--tb-text-secondary, #9aa0aa)">
        Your browser will ask what to share — pick this tab unless you need a window or the whole screen.
      </div>`}
      <label style="display:flex;align-items:center;gap:8px;padding:8px;border-radius:8px;cursor:pointer;background:rgba(127,127,140,0.14);user-select:none;margin-bottom:10px">
        <input type="checkbox" data-tb-pre="mic" style="margin:0;cursor:pointer" />
        <span style="display:flex;align-items:center;gap:6px;flex:1">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
          <span>Include microphone</span>
        </span>
      </label>
      <div style="display:flex;gap:6px">
        <button data-tb-pre="cancel" style="flex:1;background:transparent;color:var(--tb-text-muted, #888);border:1px solid var(--tb-border, #2a2a3e);border-radius:8px;padding:8px 10px;cursor:pointer;font-size:11px;font-family:inherit">Cancel</button>
        <button data-tb-pre="start" style="flex:1.6;background:var(--tb-error, #ef4444);color:#fff;border:none;border-radius:8px;padding:8px 10px;cursor:pointer;font-size:11px;font-weight:600;font-family:inherit">● Start recording</button>
      </div>
    `);

    root.appendChild(pop);

    // "auto" in the extension: follow the popup's Tab/Desktop choice.
    let surface: "tab" | "desktop" | "auto" = showSurfaceChoice ? "tab" : "auto";
    const tabBtn = pop.querySelector('[data-tb-pre="surface-tab"]') as HTMLButtonElement | null;
    const deskBtn = pop.querySelector('[data-tb-pre="surface-desktop"]') as HTMLButtonElement | null;
    const micEl = pop.querySelector('[data-tb-pre="mic"]') as HTMLInputElement;
    const cancelEl = pop.querySelector('[data-tb-pre="cancel"]') as HTMLButtonElement;
    const startEl = pop.querySelector('[data-tb-pre="start"]') as HTMLButtonElement;

    if (tabBtn && deskBtn) {
      const paintSurface = () => {
        const on = ";border-color:var(--tb-accent, #FF5C6C);background:var(--tb-accent-subtle, rgba(255,92,108,0.15));color:var(--tb-text-primary, #fff)";
        setInlineStyle(tabBtn, segBase + (surface === "tab" ? on : ""));
        setInlineStyle(deskBtn, segBase + (surface === "desktop" ? on : ""));
      };
      paintSurface();
      tabBtn.addEventListener("click", () => { surface = "tab"; paintSurface(); });
      deskBtn.addEventListener("click", () => { surface = "desktop"; paintSurface(); });
    }

    let settled = false;
    const finish = (value: { surface: "tab" | "desktop" | "auto"; withMicrophone: boolean } | null) => {
      if (settled) return;
      settled = true;
      pop.remove();
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onOutside, true);
      resolve(value);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); finish(null); }
      if (e.key === "Enter") { e.preventDefault(); finish({ surface, withMicrophone: micEl.checked }); }
    };
    const onOutside = (e: MouseEvent) => {
      if (!pop.contains(e.target as Node)) finish(null);
    };

    cancelEl.addEventListener("click", () => finish(null));
    startEl.addEventListener("click", () => finish({ surface, withMicrophone: micEl.checked }));
    document.addEventListener("keydown", onKey, true);
    // Slight delay so the toolbar click that opened the popover doesn't
    // immediately register as an outside click.
    setTimeout(() => document.addEventListener("mousedown", onOutside, true), 0);
    setTimeout(() => startEl.focus(), 0);
  });
}

/**
 * Open the bug-ticket modal if it isn't already, otherwise re-render it so
 * the freshly captured screenshot/video shows up. Single entry point that
 * the screenshot / region / stop-record handlers funnel through, so the
 * user always sees their draft after a capture.
 */
async function _openOrRefreshTicket(root: HTMLElement): Promise<void> {
  try {
    if (isQuickBugOpen()) {
      await refreshQuickBugCapture(root);
    } else {
      await showQuickBugCapture(root);
    }
  } catch (err) {
    console.warn("[TraceBug] Failed to open ticket after capture:", err);
  }
}

// ── Saved-ticket cards: this page's saved sessions + the extension's store ──

let _ticketListLoading = false;
let _ticketStoreUnreachable = false;

interface _TicketCard {
  id: string;
  title: string;
  time: number;
  eventsCount: number;
  shotsCount: number;
  size: number;
  thumbnail: string;
  screenshotsDropped: boolean;
  /** Set when the full ticket is already on this page. */
  session?: StoredSession;
  /** Saved in the extension's store (ADR 011). */
  stored: boolean;
}

function _sessionBytes(s: StoredSession): number {
  try { return JSON.stringify(s).length * 2; } catch { return 0; }
}

function _localCard(s: StoredSession): _TicketCard {
  let title = s.title || s.errorSummary || "";
  if (!title) { try { title = generateBugTitle(s); } catch {} }
  const shots = s.screenshots || [];
  return {
    id: s.sessionId, title, time: s.updatedAt || s.createdAt || 0,
    eventsCount: (s.events || []).length, shotsCount: shots.length,
    size: _sessionBytes(s), thumbnail: shots[0]?.dataUrl || "",
    screenshotsDropped: !!s.screenshotsDropped, session: s, stored: false,
  };
}

function _storeCard(m: TicketMeta): _TicketCard {
  return {
    id: m.id, title: m.title || m.errorSummary || "", time: m.updatedAt || m.createdAt || 0,
    eventsCount: m.eventsCount, shotsCount: m.shotsCount, size: m.size,
    thumbnail: m.thumbnail || "", screenshotsDropped: m.screenshotsDropped, stored: true,
  };
}

/** Every saved ticket for this site, newest first. In extension mode the
 *  store's list (last fetched) wins over a same-id copy on this page; tickets
 *  still saved on the page (before migration, or a fallback save) are added. */
function _savedTicketCards(): _TicketCard[] {
  const local = getAllSessions().filter((s) => s.saved);
  const stored = usesTicketStore() ? (cachedStoredTickets() || []) : [];
  const ids = new Set(stored.map((m) => m.id));
  return [...stored.map(_storeCard), ...local.filter((s) => !ids.has(s.sessionId)).map(_localCard)]
    .sort((a, b) => b.time - a.time);
}

function _savedTicketCount(): number {
  if (!usesTicketStore()) return getAllSessions().filter((s) => s.saved).length;
  return _savedTicketCards().length;
}

/**
 * Offline "Saved Tickets" popover. Lists sessions the user explicitly saved
 * (session.saved === true) with a thumbnail, event/shot counts, and Open /
 * Delete actions. Purely offline — reads from localStorage via getAllSessions.
 */
/**
 * The Saved tickets button. Extension: Home, in a new tab (the worker opens
 * it). Tickets saved on this page first move into TraceBug's store, so Home
 * lists them. If some can't move, or the store can't be reached, Home can't
 * list them, so the popover (this page's tickets plus the store's) shows instead.
 */
let _openingHome = false;
function _openSavedTickets(root: HTMLElement): void {
  if (!usesTicketStore()) { _showOfflineTicketList(root); return; }
  if (_openingHome) return;
  _openingHome = true;
  void (async () => {
    let home = false;
    try {
      const mig = await migrateSavedTicketsToStore();
      if (!mig.kept && !mig.stopped) {
        const res = await listStoredTickets();
        _ticketStoreUnreachable = !res.ok;
        home = res.ok;
      } else {
        _ticketStoreUnreachable = mig.stopped === "transport" || mig.stopped === "unavailable";
      }
    } catch {
      _ticketStoreUnreachable = true;
    }
    if (home) window.dispatchEvent(new CustomEvent("tracebug-open-home"));
    else _showOfflineTicketList(root, { storeLoaded: true });
  })().finally(() => { _openingHome = false; });
}

function _showOfflineTicketList(root: HTMLElement, opts?: { storeLoaded?: boolean }): void {
  const existing = root.querySelector('[data-tracebug="offline-tickets-pop"]');
  if (existing) {
    // Use the popover's own closer so its document-level outside-click
    // listener is removed with it — plain .remove() would leak the listener.
    const closer = (existing as HTMLElement & { _tbClose?: () => void })._tbClose;
    if (closer) closer(); else existing.remove();
    return;
  }

  // Extension mode (ADR 011): fetch this site's tickets from the extension's
  // store first, then render. A failed fetch still renders: the list falls
  // back to what's on this page, and says the store couldn't be reached.
  const storeMode = usesTicketStore();
  if (storeMode && !opts?.storeLoaded) {
    if (_ticketListLoading) return;
    _ticketListLoading = true;
    listStoredTickets()
      .then((res) => { _ticketStoreUnreachable = !res.ok; })
      .catch(() => { _ticketStoreUnreachable = true; })
      .finally(() => {
        _ticketListLoading = false;
        _showOfflineTicketList(root, { storeLoaded: true });
      });
    return;
  }

  // Only tickets the user explicitly saved appear here. No cap — saved
  // tickets live until the user deletes them; the list scrolls instead.
  const cards = _savedTicketCards();

  const pop = document.createElement("div");
  pop.dataset.tracebug = "offline-tickets-pop";
  setInlineStyle(pop, [
    "position:fixed", "right:16px", "top:80px", "width:290px",
    "background:var(--tb-bg-secondary,#1a1a2e)",
    "border:1px solid var(--tb-border-hover,#3a3a5e)",
    "border-radius:12px", "padding:14px", "z-index:2147483646",
    "font-family:var(--tb-font-family,system-ui,sans-serif)",
    "font-size:12px", "color:var(--tb-text-primary,#e0e0e0)",
    "box-shadow:0 12px 40px rgba(0,0,0,0.5)",
  ].join(";"));

  // Single owner for closing: every close path must remove BOTH the popover
  // and its document-level outside-click listener, or the listener (holding
  // the detached DOM tree, incl. base64 thumbnails) leaks until the next
  // unrelated outside click. Exposed on the element for the toggle path.
  const closeOnOutside = (e: MouseEvent) => {
    if (!pop.contains(e.target as Node) && (e.target as HTMLElement)?.id !== "tracebug-toolbar-tickets-btn") {
      closePop();
    }
  };
  const closePop = () => {
    pop.remove();
    document.removeEventListener("mousedown", closeOnOutside);
  };
  (pop as HTMLElement & { _tbClose?: () => void })._tbClose = closePop;

  const _fmtTime = (ts: number): string => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + " · " +
           d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  const _fmtSize = (bytes: number): string =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  const hdr = document.createElement("div");
  setInlineStyle(hdr, "font-weight:600;font-size:13px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center");
  const hdrTitle = document.createElement("span");
  hdrTitle.textContent = `Saved Tickets (${cards.length})`;
  const closeX = document.createElement("button");
  closeX.textContent = "×";
  closeX.setAttribute("aria-label", "Close");
  setInlineStyle(closeX, "background:none;border:none;color:var(--tb-text-muted,#666);cursor:pointer;font-size:16px;line-height:1;padding:0");
  closeX.addEventListener("click", closePop);
  hdr.appendChild(hdrTitle);
  hdr.appendChild(closeX);
  pop.appendChild(hdr);

  // The last capture, if it was never saved: closing its ticket (✕, Esc, or a
  // reload) used to leave no way back to it. It is the session the ticket
  // modal opens by default, so "Reopen" lands on the same ticket, video and
  // typed draft included. Only one is ever offered: the next capture starts a
  // new session and takes its place. Never during a recording.
  const latest = getAllSessions().slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  if (latest && !latest.saved && !latest.inStore && !isVideoRecording() && !_isTracking &&
      ((latest.events || []).length > 0 || (latest.screenshots || []).length > 0)) {
    const un = document.createElement("div");
    un.dataset.tracebug = "unsaved-ticket";
    setInlineStyle(un, "display:flex;gap:8px;align-items:center;padding:8px;border-radius:8px;border:1px dashed var(--tb-accent,#FF5C6C);margin-bottom:10px;background:var(--tb-bg-primary,#12121f)");
    const unInfo = document.createElement("div");
    setInlineStyle(unInfo, "flex:1;min-width:0");
    const unTitle = document.createElement("div");
    setInlineStyle(unTitle, "font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
    let t = latest.title || latest.errorSummary || "";
    if (!t) { try { t = generateBugTitle(latest); } catch {} }
    unTitle.textContent = t || "Untitled ticket";
    unTitle.title = t;
    const unSub = document.createElement("div");
    setInlineStyle(unSub, "font-size:10px;color:var(--tb-text-secondary,#aaa);margin-top:2px");
    unSub.textContent = `Unsaved · ${_fmtTime(latest.updatedAt || latest.createdAt || 0)} · kept until your next capture`;
    unInfo.appendChild(unTitle);
    unInfo.appendChild(unSub);
    const reopen = document.createElement("button");
    reopen.textContent = "Reopen";
    setInlineStyle(reopen, "background:var(--tb-accent,#FF5C6C);color:var(--tb-on-accent, #0B0D14);border:none;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:10px;font-weight:600;font-family:inherit;white-space:nowrap;flex-shrink:0");
    reopen.addEventListener("click", () => {
      closePop();
      if (!isQuickBugOpen()) showQuickBugCapture(root).catch(() => {});
    });
    un.appendChild(unInfo);
    un.appendChild(reopen);
    pop.appendChild(un);
  }

  if (cards.length === 0) {
    const empty = document.createElement("div");
    setInlineStyle(empty, "text-align:center;padding:16px 0;color:var(--tb-text-muted,#666);font-size:11px;line-height:1.6");
    setInnerHTML(empty, "No saved tickets yet.<br>Open a ticket and click <strong>Save Ticket</strong> to add it here.");
    pop.appendChild(empty);
  } else {
    // Scrollable card list — the popover stays a fixed height no matter how
    // many tickets the user has saved.
    const list = document.createElement("div");
    setInlineStyle(list, "max-height:320px;overflow-y:auto;overscroll-behavior:contain;margin-right:-6px;padding-right:6px");
    cards.forEach((c) => {
      const card = document.createElement("div");
      setInlineStyle(card, "display:flex;gap:8px;padding:8px;border-radius:8px;border:1px solid var(--tb-border,#2a2a3e);margin-bottom:8px;background:var(--tb-bg-primary,#12121f);align-items:center");

      const thumb = document.createElement("div");
      setInlineStyle(thumb, "width:54px;height:38px;border-radius:4px;overflow:hidden;flex-shrink:0;border:1px solid var(--tb-border,#2a2a3e);background:var(--tb-bg-primary,#0d0d1a);display:flex;align-items:center;justify-content:center");
      if (c.thumbnail) {
        const img = document.createElement("img");
        img.src = c.thumbnail;
        setInlineStyle(img, "width:100%;height:100%;object-fit:cover");
        thumb.appendChild(img);
      } else {
        thumb.style.fontSize = "20px";
        thumb.textContent = "📋";
      }
      card.appendChild(thumb);

      const info = document.createElement("div");
      setInlineStyle(info, "flex:1;min-width:0");
      // Title line — without it, eight saved tickets are eight identical
      // timestamps and the confident-wrong-delete becomes the likely error.
      const cardTitle = document.createElement("div");
      setInlineStyle(cardTitle, "font-size:11px;font-weight:600;color:var(--tb-text-primary,#e0e0e0);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2px");
      cardTitle.textContent = c.title || "Untitled ticket";
      cardTitle.title = c.title;
      info.appendChild(cardTitle);
      const timeEl = document.createElement("div");
      setInlineStyle(timeEl, "font-size:10px;color:var(--tb-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
      timeEl.textContent = _fmtTime(c.time);
      const statsEl = document.createElement("div");
      setInlineStyle(statsEl, "font-size:11px;margin-top:3px;color:var(--tb-text-primary,#e0e0e0)");
      const parts: string[] = [];
      if (c.eventsCount > 0) parts.push(`${c.eventsCount} event${c.eventsCount !== 1 ? "s" : ""}`);
      if (c.shotsCount > 0) parts.push(`${c.shotsCount} shot${c.shotsCount !== 1 ? "s" : ""}`);
      if (c.size > 0) parts.push(_fmtSize(c.size));
      statsEl.textContent = parts.length > 0 ? parts.join(" · ") : "No events or screenshots";
      info.appendChild(timeEl);
      info.appendChild(statsEl);
      if (c.screenshotsDropped) {
        const dropWarn = document.createElement("div");
        setInlineStyle(dropWarn, "font-size:10px;margin-top:2px;color:#f59e0b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
        dropWarn.textContent = "⚠ Saved without screenshots (storage was full)";
        dropWarn.title = "Storage was full when this ticket was saved, so its screenshots were dropped to preserve the rest of the ticket.";
        info.appendChild(dropWarn);
      }
      card.appendChild(info);

      // The full ticket: on this page already, or read from the store.
      const loadTicket = async (): Promise<StoredSession | null> => {
        if (c.session) return c.session;
        const got = await getStoredTicket(c.id);
        return got.ok ? got.ticket : null;
      };

      const actions = document.createElement("div");
      setInlineStyle(actions, "display:flex;flex-direction:column;gap:4px;flex-shrink:0");
      const openBtn = document.createElement("button");
      openBtn.textContent = "Open";
      setInlineStyle(openBtn, "background:var(--tb-accent,#FF5C6C);color:var(--tb-on-accent, #0B0D14);border:none;border-radius:6px;padding:3px 8px;cursor:pointer;font-size:10px;font-weight:600;font-family:inherit;white-space:nowrap");
      openBtn.addEventListener("click", async () => {
        let ticket: StoredSession | null = null;
        if (!c.session) {
          openBtn.disabled = true;
          ticket = await loadTicket();
          openBtn.disabled = false;
          if (!ticket) { toast("Couldn't open this ticket", root); return; }
          // The modal opens sessions by id, so the stored ticket joins them.
          adoptStoredSession(ticket);
        }
        closePop();
        // Close any open modal first so the _isOpen guard doesn't block reopening.
        const tbModal = document.getElementById("tracebug-quick-bug-modal");
        if (tbModal) {
          const tbClose = tbModal.querySelector('[data-action="close"]') as HTMLButtonElement | null;
          if (tbClose) tbClose.click();
        }
        showQuickBugCapture(root, { sessionId: c.id }).catch(() => {});
      });
      // Export — downloads the same self-contained .html replay the ticket
      // modal produces, straight from the list. Backup / hand-off without a
      // backend; also the escape hatch when storage runs full. Video is never
      // persisted locally, so historical exports are always video-free.
      const exportBtn = document.createElement("button");
      exportBtn.textContent = "Export";
      setInlineStyle(exportBtn, "background:transparent;color:var(--tb-text-secondary,#aaa);border:1px solid var(--tb-border-hover,#3a3a5e);border-radius:6px;padding:3px 6px;cursor:pointer;font-size:10px;font-family:inherit;white-space:nowrap");
      exportBtn.addEventListener("click", async () => {
        exportBtn.disabled = true;
        exportBtn.textContent = "…";
        try {
          const ticket = await loadTicket();
          if (!ticket) throw new Error("not found");
          const report = buildReport(ticket);
          report.video = undefined;
          await exportSessionAsHtml(ticket, report, { includeVideo: false });
          toast("✓ Replay exported (.html)", root);
        } catch {
          toast("Export failed", root);
        }
        exportBtn.disabled = false;
        exportBtn.textContent = "Export";
      });

      const delBtn = document.createElement("button");
      delBtn.textContent = "Delete";
      setInlineStyle(delBtn, "background:transparent;color:var(--tb-error,#ef4444);border:1px solid rgba(239,68,68,0.3);border-radius:6px;padding:3px 6px;cursor:pointer;font-size:10px;font-family:inherit;white-space:nowrap");
      // Two-click confirm — saved tickets are the user's durable data, so a
      // single misclick must not destroy one. First click arms, second deletes.
      delBtn.addEventListener("click", async () => {
        if (delBtn.dataset.armed !== "true") {
          delBtn.dataset.armed = "true";
          delBtn.textContent = "Sure?";
          delBtn.style.background = "var(--tb-error,#ef4444)";
          delBtn.style.color = "#fff";
          setTimeout(() => {
            if (!delBtn.isConnected) return;
            delBtn.dataset.armed = "false";
            delBtn.textContent = "Delete";
            delBtn.style.background = "transparent";
            delBtn.style.color = "var(--tb-error,#ef4444)";
          }, 3000);
          return;
        }
        if (c.stored) {
          delBtn.disabled = true;
          const res = await deleteStoredTicket(c.id);
          if (!res.ok && res.code !== "not_found") {
            delBtn.disabled = false;
            toast("Couldn't delete this ticket", root);
            return;
          }
        }
        // Also drop any copy on this page (a working copy, or a ticket saved
        // here before 2.0) so it can't reappear in the list.
        const localKept = getAllSessions().some((s) => s.sessionId === c.id) && !deleteSession(c.id);
        // Re-render in place so the user sees the list update, not a close.
        closePop();
        _showOfflineTicketList(root);
        // A refused local write keeps that copy in the list — say why.
        if (localKept) toast("Couldn't delete this ticket — storage write failed", root);
      });
      actions.appendChild(openBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);
      list.appendChild(card);
    });
    pop.appendChild(list);
  }

  // Storage meter — saved tickets share the origin's localStorage budget
  // (~5 MB in most browsers). Shows usage so users hit "full" with warning,
  // never by surprise.
  const usedBytes = getStorageUsageBytes();
  if (storeMode) {
    // The extension's store has no 5 MB cap and no meter to fill: say how much
    // is saved, and that it isn't sharing this site's storage.
    const total = cards.reduce((n, c) => n + (c.size || 0), 0);
    if (cards.length > 0 || _ticketStoreUnreachable) {
      const label = document.createElement("div");
      setInlineStyle(label, "margin-top:10px;padding-top:10px;border-top:1px solid var(--tb-border,#2a2a3e);font-size:10px;color:var(--tb-text-muted,#666)");
      label.textContent = _ticketStoreUnreachable
        ? "Couldn't reach TraceBug's storage — showing tickets saved on this page only."
        : `${_fmtSize(total)} in TraceBug's storage`;
      pop.appendChild(label);
    }
  } else if (usedBytes > 0) {
    const pct = Math.min(100, Math.round((usedBytes / QUOTA_ESTIMATE_BYTES) * 100));
    const freeBytes = Math.max(0, QUOTA_ESTIMATE_BYTES - usedBytes);
    const meter = document.createElement("div");
    setInlineStyle(meter, "margin-top:10px;padding-top:10px;border-top:1px solid var(--tb-border,#2a2a3e)");
    const barColor = pct >= 90 ? "var(--tb-error,#ef4444)" : pct >= 70 ? "#f59e0b" : "var(--tb-accent,#FF5C6C)";
    const bar = document.createElement("div");
    setInlineStyle(bar, "height:4px;border-radius:2px;background:var(--tb-bg-primary,#12121f);overflow:hidden;margin-bottom:5px");
    const fill = document.createElement("div");
    setInlineStyle(fill, `height:100%;width:${pct}%;border-radius:2px;background:${barColor}`);
    bar.appendChild(fill);

    // "Room for ≈N more" — estimated from the median size of the user's own
    // saved tickets, which is far more actionable than raw megabytes. Skipped
    // when nothing is saved yet (no basis for an estimate).
    let roomHint = "";
    const sizes = cards.map((c) => c.size).filter((n) => n > 0).sort((a, b) => a - b);
    if (sizes.length > 0) {
      const median = sizes[Math.floor(sizes.length / 2)];
      const more = Math.floor(freeBytes / median);
      roomHint = ` · room for ≈${more} more ticket${more === 1 ? "" : "s"}`;
    }
    const label = document.createElement("div");
    setInlineStyle(label, "font-size:10px;color:var(--tb-text-muted,#666)");
    label.textContent = `~${(usedBytes / (1024 * 1024)).toFixed(1)} MB used · ~${(freeBytes / (1024 * 1024)).toFixed(1)} MB free${roomHint}`;

    meter.appendChild(bar);
    meter.appendChild(label);
    pop.appendChild(meter);
  }

  // Locality note — ALWAYS visible, including for brand-new users with zero
  // bytes stored: "this lives in this browser only" is the single most
  // surprising property of local-first storage, and the empty-state user is
  // exactly who needs to learn it before they rely on it.
  const note = document.createElement("div");
  setInlineStyle(note, `font-size:10px;color:var(--tb-text-muted,#666);opacity:0.8;${cards.length === 0 ? "margin-top:10px;padding-top:10px;border-top:1px solid var(--tb-border,#2a2a3e)" : "margin-top:4px"}`);
  note.textContent = storeMode
    ? "Saved by TraceBug in this browser only — tickets stay until you delete them. Removing the extension removes them."
    : "Saved in this browser only — tickets stay until you delete them. Clearing site data removes them.";
  pop.appendChild(note);

  // Extension mode: Home lists every site's tickets; this list is one site's.
  if (storeMode) {
    const home = document.createElement("button");
    home.dataset.tracebug = "open-home";
    home.textContent = "See all in Home →";
    setInlineStyle(home, "display:block;width:100%;margin-top:10px;padding:6px 8px;border-radius:6px;border:1px solid var(--tb-border-hover,#3a3a5e);background:transparent;color:var(--tb-text-primary,#e0e0e0);font-size:11px;font-weight:600;font-family:inherit;cursor:pointer");
    home.addEventListener("click", () => {
      closePop();
      try { window.dispatchEvent(new CustomEvent("tracebug-open-home")); } catch {}
    });
    pop.appendChild(home);
  }

  root.appendChild(pop);
  // Close when clicking anywhere outside the popover (but not the toolbar
  // button). Deferred a tick so the click that opened the popover doesn't
  // immediately close it. closePop owns the listener's removal.
  setTimeout(() => {
    if (pop.isConnected) document.addEventListener("mousedown", closeOnOutside);
  }, 0);
}

// ── Position & Layout ────────────────────────────────────────────────────

// The toolbar's own position used to go through setInlineStyle()/el.style.x =
// y, same as everything else documented at the top of this file's CSP note
// (see blur-tool.ts for the full reasoning) — a strict page CSP blocks that
// outright, and this is the single most foundational instance of it: if the
// rail itself never gets position:fixed, nothing about TraceBug renders
// correctly on that page, Record/Stop included. The parts of its look that
// never change (flex layout, padding, background, border, shadow, z-index)
// go in one static <style> tag made once; only left/top/right/bottom/
// transform/transition/cursor — genuinely different per mount and while
// dragging — get written into a second tag that's rewritten in place
// (CSP-safe no matter how often, since it's the <style> element's own text,
// not an element's style attribute).
function _ensureToolbarBaseStyles(): void {
  if (document.getElementById(TOOLBAR_BASE_STYLE_ID)) return;
  const style = createStyleTag(TOOLBAR_BASE_STYLE_ID);
  style.textContent = `
    #${TOOLBAR_ID} {
      position: fixed; z-index: 2147483647;
      display: flex; align-items: center; gap: 3px;
      background: var(--tb-toolbar-bg, #0f0f1aee); border: 1px solid var(--tb-border, #2a2a3e);
      border-radius: 14px; box-shadow: var(--tb-shadow-md, 0 4px 24px rgba(0,0,0,0.5));
    }
    /* While the recording bar is up it carries the tools and the Stop; one set of controls, not two. */
    [data-tb-recording] > #${TOOLBAR_ID} { display: none !important; }
  `;
  document.head.appendChild(style);
}

function _setToolbarPositionRule(cssDecls: string): void {
  let style = document.getElementById(TOOLBAR_POS_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = createStyleTag(TOOLBAR_POS_STYLE_ID);
    document.head.appendChild(style);
  }
  style.textContent = `#${TOOLBAR_ID} { ${cssDecls} }`;
}

function _applyToolbarPosition(toolbar: HTMLElement, position: ToolbarPosition): void {
  _ensureToolbarBaseStyles();

  // Check for saved drag position
  let savedPos: { x: number; y: number; dir?: string } | null = null;
  try {
    const raw = localStorage.getItem(DRAG_POS_KEY);
    if (raw) savedPos = JSON.parse(raw);
  } catch {}

  // Clamp the restored position to the CURRENT viewport. Dragging clamps
  // live, but a position saved on a 2560px monitor and restored on a 1366px
  // laptop used to mount the toolbar fully off-screen with no way to recover.
  if (savedPos) {
    savedPos.x = Math.max(0, Math.min(window.innerWidth - 60, savedPos.x));
    savedPos.y = Math.max(0, Math.min(window.innerHeight - 60, savedPos.y));
  }

  const isBottom = position === "bottom-right" || position === "bottom-left";
  const isLeft = position === "left" || position === "bottom-left";

  if (savedPos) {
    _setToolbarPositionRule(`
      left: ${savedPos.x}px; top: ${savedPos.y}px;
      ${_orientationDecls(savedPos.dir === "row" ? "row" : "column")}
      transition: none; cursor: grab;
    `);
  } else if (isBottom) {
    _setToolbarPositionRule(`
      ${isLeft ? "left" : "right"}: 12px; bottom: 12px;
      flex-direction: row; padding: 6px 8px;
      transition: all 0.3s ease;
    `);
  } else {
    _setToolbarPositionRule(`
      ${isLeft ? "left" : "right"}: 12px; top: 50%; transform: translateY(-50%);
      flex-direction: column; padding: 8px 6px;
      transition: ${isLeft ? "left" : "right"} 0.3s ease;
    `);
  }
}

function _orientationDecls(dir: "row" | "column"): string {
  return dir === "row" ? "flex-direction: row; padding: 6px 8px;" : "flex-direction: column; padding: 8px 6px;";
}

function _initDrag(toolbar: HTMLElement): () => void {
  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;
  let hasMoved = false;

  // Tracks where the rail currently sits while a drag is in progress — reads
  // back from these instead of toolbar.style.left/top (see the CSP note on
  // _applyToolbarPosition: nothing here may write toolbar.style directly).
  let curLeft = 0;
  let curTop = 0;
  // The rail keeps the orientation it had when the drag began. The drag rule
  // REPLACES the position rule, so leaving flex-direction out of it used to
  // flip a vertical rail into a clipped horizontal strip mid-drag.
  let orient = "";
  let dir: "row" | "column" = "column";
  const beginDrag = () => {
    dir = getComputedStyle(toolbar).flexDirection === "row" ? "row" : "column";
    orient = _orientationDecls(dir);
  };
  const clampTo = (left: number, top: number) => {
    curLeft = Math.max(0, Math.min(window.innerWidth - toolbar.offsetWidth, left));
    curTop = Math.max(0, Math.min(window.innerHeight - toolbar.offsetHeight, top));
  };
  const save = () => {
    try { localStorage.setItem(DRAG_POS_KEY, JSON.stringify({ x: curLeft, y: curTop, dir })); } catch {}
  };

  const onMouseDown = (e: MouseEvent) => {
    // Only drag from the toolbar itself (not buttons)
    if ((e.target as HTMLElement).tagName === "BUTTON" || (e.target as HTMLElement).closest("button")) return;
    isDragging = true;
    hasMoved = false;
    startX = e.clientX;
    startY = e.clientY;
    const rect = toolbar.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    curLeft = startLeft;
    curTop = startTop;
    beginDrag();
    _setToolbarPositionRule(`left: ${startLeft}px; top: ${startTop}px; right: auto; bottom: auto; transform: none; ${orient} cursor: grabbing; transition: none;`);
    e.preventDefault();
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) hasMoved = true;
    if (!hasMoved) return;

    clampTo(startLeft + dx, startTop + dy);
    _setToolbarPositionRule(`left: ${curLeft}px; top: ${curTop}px; right: auto; bottom: auto; transform: none; ${orient} cursor: grabbing; transition: none;`);
  };

  const onMouseUp = () => {
    if (!isDragging) return;
    isDragging = false;
    _setToolbarPositionRule(`left: ${curLeft}px; top: ${curTop}px; right: auto; bottom: auto; transform: none; ${orient} cursor: grab; transition: none;`);
    if (hasMoved) save();
  };

  // Touch support for mobile drag (named so we can detach on unmount)
  const onTouchStart = (e: TouchEvent) => {
    if ((e.target as HTMLElement).tagName === "BUTTON" || (e.target as HTMLElement).closest("button")) return;
    const touch = e.touches[0];
    isDragging = true;
    hasMoved = false;
    startX = touch.clientX;
    startY = touch.clientY;
    const rect = toolbar.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    curLeft = startLeft;
    curTop = startTop;
    beginDrag();
    _setToolbarPositionRule(`left: ${startLeft}px; top: ${startTop}px; right: auto; bottom: auto; transform: none; ${orient} transition: none;`);
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!isDragging) return;
    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) hasMoved = true;
    if (!hasMoved) return;

    clampTo(startLeft + dx, startTop + dy);
    _setToolbarPositionRule(`left: ${curLeft}px; top: ${curTop}px; right: auto; bottom: auto; transform: none; ${orient} transition: none;`);
  };
  const onTouchEnd = () => {
    if (!isDragging) return;
    isDragging = false;
    if (hasMoved) save();
  };

  toolbar.addEventListener("mousedown", onMouseDown);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
  toolbar.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchmove", onTouchMove, { passive: true });
  document.addEventListener("touchend", onTouchEnd);

  // Teardown: the toolbar element's own listeners die with it, but the
  // document-level ones must be removed explicitly or they leak (+ keep the
  // toolbar closure alive) on every re-mount.
  return () => {
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("touchend", onTouchEnd);
  };
}

// ── Mobile FAB ──────────────────────────────────────────────────────────

function _convertToFab(
  toolbar: HTMLElement,
  root: HTMLElement,
  panel: HTMLElement,
  _showToast: (msg: string, root: HTMLElement) => void
): void {
  // Save all children except the logo button
  const buttons = Array.from(toolbar.children);
  buttons.forEach(b => {
    const el = b as HTMLElement;
    if (el.id !== "tracebug-toolbar-panel-btn" &&
        el.id !== "tracebug-toolbar-rec-dot") {
      el.style.display = _fabExpanded ? "" : "none";
    }
  });

  setInlineStyle(toolbar, `
    position: fixed; right: 12px; bottom: 12px;
    z-index: 2147483647; display: flex; flex-direction: column;
    align-items: center; gap: 3px; padding: ${_fabExpanded ? "8px 6px" : "6px"};
    background: var(--tb-toolbar-bg, #0f0f1aee); border: 1px solid var(--tb-border, #2a2a3e);
    border-radius: ${_fabExpanded ? "14px" : "50%"};
    box-shadow: var(--tb-shadow-md, 0 4px 24px rgba(0,0,0,0.5));
    min-width: 44px; min-height: 44px;
    transition: all 0.2s ease;
  `);

  // Override panel for mobile: full width slide-up
  panel.style.width = "100vw";
  panel.style.height = "80vh";
  panel.style.bottom = _panelOpen ? "0" : "-85vh";
  panel.style.right = "0";
  panel.style.top = "auto";
  panel.style.borderRadius = "16px 16px 0 0";
}

function _restoreToolbar(toolbar: HTMLElement): void {
  const buttons = Array.from(toolbar.children);
  buttons.forEach(b => (b as HTMLElement).style.display = "");
  _applyToolbarPosition(toolbar, _position);

  // Restore panel to desktop layout
  if (_panelEl) {
    _panelEl.style.width = "";
    _panelEl.style.height = "";
    _panelEl.style.bottom = "";
    _panelEl.style.top = "";
    _panelEl.style.borderRadius = "";
    _panelEl.style.right = _panelOpen ? "0" : "-480px";
  }
}
