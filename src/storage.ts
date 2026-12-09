// ── localStorage-based storage engine ─────────────────────────────────────
// All session data lives in the browser. Nothing leaves the machine.

import { TraceBugEvent, StoredSession, Annotation, EnvironmentInfo, BugPriority } from "./types";

const SESSIONS_KEY = "tracebug_sessions";
const ACTIVE_SESSION_KEY = "tracebug_active_session";
// How the active session was armed. "events" = the toolbar's event-only
// tracking (no video); "video" = a screen recording. Persisted so a page
// navigation can tell them apart: an event-only session must RESUME capture
// on the next page, whereas a video session whose tab-share Chrome ended on
// navigation should finalize and open its ticket. See index.ts init/restore.
const ACTIVE_CAPTURE_MODE_KEY = "tracebug_active_capture_mode";
// Start time of a HUD-driven events-only capture — see
// getEventsCaptureStartedAt() for why this is a timestamp and not a boolean.
const EVENTS_CAPTURE_START_KEY = "tracebug_events_capture_started";
/** Set while a "Record test" capture runs, so a page load keeps it a test recording. */
const EVENTS_CAPTURE_AS_TEST_KEY = "tracebug_events_capture_as_test";
// The session the toolbar's ■ track button started — see getTrackedSessionId().
const TRACKED_SESSION_KEY = "tracebug_tracked_session";
export type ActiveCaptureMode = "events" | "video";

// ── Session ID — record-driven lifecycle ────────────────────────────────
// A session ID is persisted when the user clicks Record, kept across page
// reloads, and cleared when the user clicks Stop. Page loads no longer
// auto-create a session — the dashboard list stays clean until recording.

/** Generate a fresh, unique session ID. */
export function generateSessionId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : "bt_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** Read the persisted active session ID, or null if recording isn't armed. */
export function getActiveSessionId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SESSION_KEY);
  } catch {
    return null;
  }
}

export function setActiveSessionId(id: string): void {
  try { localStorage.setItem(ACTIVE_SESSION_KEY, id); } catch {}
}

export function clearActiveSessionId(): void {
  try { localStorage.removeItem(ACTIVE_SESSION_KEY); } catch {}
  // Mode is meaningless without an active session — clear the two together so
  // a stale "video"/"events" flag can't leak into the next session.
  try { localStorage.removeItem(ACTIVE_CAPTURE_MODE_KEY); } catch {}
  try { localStorage.removeItem(EVENTS_CAPTURE_START_KEY); } catch {}
  try { localStorage.removeItem(TRACKED_SESSION_KEY); } catch {}
}

/**
 * The session id the toolbar's ■ track button armed, or null. A screenshot
 * (toolbar, popup or Alt+B) also arms an "events" session, so the mode alone
 * can't say whether tracking is running — without this the toolbar came back
 * showing ■ after a screenshot ticket, and ✕ asked to end a "recording".
 */
export function getTrackedSessionId(): string | null {
  try { return localStorage.getItem(TRACKED_SESSION_KEY); } catch { return null; }
}

export function setTrackedSessionId(id: string | null): void {
  try {
    if (id) localStorage.setItem(TRACKED_SESSION_KEY, id);
    else localStorage.removeItem(TRACKED_SESSION_KEY);
  } catch {}
}

/**
 * When the HUD-driven events-only capture started (ms epoch), or null.
 *
 * This answers two questions at once, which is why it is a timestamp rather
 * than a boolean. An "events" session can be armed from two places and they
 * have different stop controls: the popup's Capture Bug mounts the recording
 * HUD, while the floating toolbar's ■ track button is its own stop control. So
 * after a navigation, only a session carrying this key re-mounts the HUD — a
 * toolbar-tracked one must not, or the page would show two stop buttons. And
 * because the value is the original start time, the HUD timer keeps counting
 * from the real beginning instead of restarting at 00:00 on every page.
 */
export function getEventsCaptureStartedAt(): number | null {
  try {
    const v = Number(localStorage.getItem(EVENTS_CAPTURE_START_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function setEventsCaptureStartedAt(ts: number): void {
  try { localStorage.setItem(EVENTS_CAPTURE_START_KEY, String(ts)); } catch {}
}

export function clearEventsCaptureStartedAt(): void {
  try { localStorage.removeItem(EVENTS_CAPTURE_START_KEY); } catch {}
  try { localStorage.removeItem(EVENTS_CAPTURE_AS_TEST_KEY); } catch {}
}

/** Is the running events capture a "Record test" one (Stop saves a test)? */
export function getEventsCaptureAsTest(): boolean {
  try { return localStorage.getItem(EVENTS_CAPTURE_AS_TEST_KEY) === "1"; } catch { return false; }
}

export function setEventsCaptureAsTest(on: boolean): void {
  try { if (on) localStorage.setItem(EVENTS_CAPTURE_AS_TEST_KEY, "1"); else localStorage.removeItem(EVENTS_CAPTURE_AS_TEST_KEY); } catch {}
}

/** How the active session was armed. Defaults to "events" when a session is
 *  active but no explicit mode was written (older sessions, defensive). */
export function getActiveCaptureMode(): ActiveCaptureMode | null {
  try {
    const v = localStorage.getItem(ACTIVE_CAPTURE_MODE_KEY);
    return v === "events" || v === "video" ? v : null;
  } catch {
    return null;
  }
}

export function setActiveCaptureMode(mode: ActiveCaptureMode): void {
  try { localStorage.setItem(ACTIVE_CAPTURE_MODE_KEY, mode); } catch {}
}

/** Back-compat: returns the active session ID or null. */
export function getSessionId(): string | null {
  return getActiveSessionId();
}

// ── Read / write all sessions ─────────────────────────────────────────────

export function getAllSessions(): StoredSession[] {
  // Events are batched in memory and written ~1 s later. Reading storage in
  // that window gave callers (repro steps after an error, a report built right
  // after a click) a copy missing the newest events — often the click that
  // caused the bug. Unflushed changes win; a copy keeps callers that sort or
  // edit the result from touching the cache.
  if (_dirty && _cachedSessions) {
    try {
      return JSON.parse(JSON.stringify(_cachedSessions));
    } catch { /* fall through to the stored copy */ }
  }
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// ── Storage warnings ──────────────────────────────────────────────────────
// The storage engine has no UI access, so eviction / quota problems are
// broadcast as a DOM event. The toolbar listens and shows a toast — users
// must never lose data silently.

export interface StorageWarningDetail {
  code: "unsaved_evicted" | "events_trimmed" | "storage_full" | "near_full";
  message: string;
}

// Identical warnings are throttled per code: a full-storage state during an
// active recording would otherwise re-emit (and re-toast) on every ~1s flush
// retry. One event per code per window is enough — the stats count incidents,
// not retries. near_full additionally has its own 90/80% usage hysteresis.
const WARNING_THROTTLE_MS = 30_000;
const _lastWarnAt: Partial<Record<StorageWarningDetail["code"], number>> = {};

export function emitStorageWarning(detail: StorageWarningDetail): void {
  const now = Date.now();
  if (now - (_lastWarnAt[detail.code] ?? 0) < WARNING_THROTTLE_MS) return;
  _lastWarnAt[detail.code] = now;
  if (typeof console !== "undefined") console.warn(`[TraceBug] ${detail.message}`);
  recordStorageStat(detail.code);
  try {
    window.dispatchEvent(new CustomEvent<StorageWarningDetail>("tracebug:storage-warning", { detail }));
  } catch {}
}

/** Test hook: clears warning throttle + hysteresis + retry backoff so each
 *  test observes emissions independently. Not part of the public API. */
export function resetStorageWarningStateForTests(): void {
  for (const k of Object.keys(_lastWarnAt)) delete _lastWarnAt[k as StorageWarningDetail["code"]];
  _nearFullWarned = false;
  _refusedUntil = 0;
}

// ── Local storage-pressure stats ──────────────────────────────────────────
// Counts how often this browser hits storage pressure (near-full warnings,
// refused writes, evictions, screenshot-dropping saves). Local-only — nothing
// is ever transmitted. This is the decision gate for the v2.0 IndexedDB
// migration: `TraceBug.getStorageStats()` output pasted into a GitHub issue
// turns "is 5 MB enough?" from a guess into data.

const STATS_KEY = "tracebug_storage_stats";

export type StorageStatCode = StorageWarningDetail["code"] | "screenshots_dropped";

export interface StorageStats {
  counts: Partial<Record<StorageStatCode, number>>;
  firstAt: number | null;
  lastAt: number | null;
}

export function getStorageStats(): StorageStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { counts: {}, firstAt: null, lastAt: null };
}

export function recordStorageStat(code: StorageStatCode): void {
  // Best-effort: when storage is genuinely full this tiny write can fail too.
  // Acceptable — the near_full events leading up to it were already counted.
  try {
    const stats = getStorageStats();
    stats.counts[code] = (stats.counts[code] ?? 0) + 1;
    const now = Date.now();
    if (!stats.firstAt) stats.firstAt = now;
    stats.lastAt = now;
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {}
}

/** Typical per-origin localStorage quota. Browsers don't expose the real
 *  number for localStorage specifically, so the meter and the near-full
 *  warning both assume the common ~5 MB. */
export const QUOTA_ESTIMATE_BYTES = 5 * 1024 * 1024;

/** Approximate bytes the sessions blob occupies in localStorage
 *  (UTF-16 → 2 bytes per code unit). Used by the Saved Tickets meter. */
export function getStorageUsageBytes(): number {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    return raw ? raw.length * 2 : 0;
  } catch {
    return 0;
  }
}

// After a fully-refused write (storage full of saved tickets), scheduled
// flushes back off instead of re-running the whole eviction + serialization
// gauntlet every second. Explicit flushes (unload, delete, Save Ticket)
// bypass the backoff — they're the user's last/best chance to persist.
const REFUSAL_BACKOFF_MS = 10_000;
let _refusedUntil = 0;

// Warn BEFORE writes start failing, not at the moment of failure — users need
// time to delete or export old tickets. Fires once when usage crosses 90% of
// the assumed quota; re-arms only after usage drops back under 80% so a user
// hovering around the threshold isn't toasted on every flush. `used` is passed
// in by saveSessions (it already has the serialized payload in hand) so this
// per-flush check doesn't re-read the multi-MB blob from localStorage.
let _nearFullWarned = false;
function maybeWarnNearFull(used: number): void {
  if (used >= QUOTA_ESTIMATE_BYTES * 0.9) {
    if (!_nearFullWarned) {
      _nearFullWarned = true;
      emitStorageWarning({
        code: "near_full",
        message: "Browser storage is nearly full. New tickets may lose screenshots or fail to save — delete or export old saved tickets.",
      });
    }
  } else if (used < QUOTA_ESTIMATE_BYTES * 0.8) {
    _nearFullWarned = false;
  }
}

function saveSessions(sessions: StoredSession[]): boolean {
  try {
    const json = JSON.stringify(sessions);
    localStorage.setItem(SESSIONS_KEY, json);
    // Only the clean-write path checks the early warning — the fallback paths
    // below emit their own, stronger warnings when quota is already exceeded.
    maybeWarnNearFull(json.length * 2);
    return true;
  } catch {
    // localStorage full. Free space *progressively* — the old code dropped a
    // single session and gave up, which silently lost every pending event when
    // one large session exceeded quota on its own.
  }

  // Mutate `sessions` in place as we trim so the caller's array (and the shared
  // _cachedSessions, which is passed straight in on flush) stays in sync with
  // what actually persisted.
  const commit = (next: StoredSession[], json?: string): boolean => {
    try {
      localStorage.setItem(SESSIONS_KEY, json ?? JSON.stringify(next));
      sessions.length = 0;
      sessions.push(...next);
      return true;
    } catch {
      return false;
    }
  };

  // 1) Drop the fewest oldest UNSAVED sessions that fit. Sessions the user
  //    explicitly saved (saved === true) are never evicted — only their own
  //    Delete / Clear All removes them. The MOST-RECENTLY-UPDATED session is
  //    also protected: it's the one whose write triggered this flush. (The
  //    array is creation-ordered, so the tail is not necessarily it — e.g.
  //    the user may be annotating an older session opened from a list.)
  let working = sessions.slice();
  let active: StoredSession | undefined;
  for (const s of working) {
    if (!active || (s.updatedAt || 0) >= (active.updatedAt || 0)) active = s;
  }
  const evictable: number[] = [];
  working.forEach((s, i) => { if (!s.saved && s !== active) evictable.push(i); });
  if (evictable.length) {
    // Each session is serialised once; a trial only re-joins those pieces.
    // The drop count gallops (1, 2, 4…) then binary-searches down — fewer
    // sessions never take more room — so a full store costs O(log n) trial
    // writes, not one full re-serialisation per dropped session. Each success
    // lowers the count, so the last successful write is the smallest drop.
    let pieces: string[] | null = null;
    try { pieces = working.map((s) => JSON.stringify(s)); } catch {}
    const tryDrop = (k: number): boolean => {
      const gone = new Set(evictable.slice(0, k));
      const keep = (_: unknown, i: number) => !gone.has(i);
      return commit(working.filter(keep), pieces ? `[${pieces.filter(keep).join(",")}]` : undefined);
    };
    const n = evictable.length;
    let fails = 0; // largest count known not to fit (0 = the full write above)
    let fits = 0;  // smallest count known to fit (0 = none yet)
    for (let k = 1; ; k = Math.min(k * 2, n)) {
      if (tryDrop(k)) { fits = k; break; }
      fails = k;
      if (k === n) break;
    }
    if (fits) {
      while (fits - fails > 1) {
        const mid = (fails + fits) >> 1;
        if (tryDrop(mid)) fits = mid; else fails = mid;
      }
      emitStorageWarning({
        code: "unsaved_evicted",
        message: `Browser storage full — removed ${fits} old unsaved session${fits === 1 ? "" : "s"} to make room. Saved tickets were kept.`,
      });
      return true;
    }
    working = working.filter((s) => s.saved || s === active);
  }

  // 2) Only saved tickets + the active session remain — trial-halve the
  //    active session's oldest events (only if it isn't itself saved). The
  //    original events array is restored if no size fits: a refused write
  //    must leave the in-memory session exactly as the caller passed it.
  if (active && !active.saved && Array.isArray(active.events)) {
    const originalEvents = active.events;
    const originalDropped = active.droppedEvents;
    while (active.events.length > 1) {
      active.events = active.events.slice(Math.ceil(active.events.length / 2));
      active.droppedEvents = (originalDropped || 0) + (originalEvents.length - active.events.length);
      if (commit(working)) {
        emitStorageWarning({
          code: "events_trimmed",
          message: "Browser storage full — trimmed older events from the current session to fit. Saved tickets were kept.",
        });
        return true;
      }
    }
    active.events = originalEvents;
    active.droppedEvents = originalDropped;
  }

  // 3) Cannot persist without touching saved tickets — refuse and surface it.
  //    In-memory state is left exactly as passed in; whatever was last written
  //    to localStorage stays intact on disk. Back off scheduled retries so the
  //    (expensive) fallback above doesn't re-run every flush interval.
  _refusedUntil = Date.now() + REFUSAL_BACKOFF_MS;
  emitStorageWarning({
    code: "storage_full",
    message: "Browser storage is full of saved tickets — new data can't be saved. Delete old saved tickets to free space.",
  });
  return false;
}

// ── Batched writes — avoid blocking main thread on every event ────────────

let _cachedSessions: StoredSession[] | null = null;
let _pendingFlush: ReturnType<typeof setTimeout> | null = null;
// Only re-serialize when the cache actually changed since the last write.
// saveSessions() does a full JSON.stringify of every session; without this
// guard a burst of no-op flushes would repeat that whole cost for nothing.
let _dirty = false;
const FLUSH_INTERVAL_MS = 1000;

export function getCachedSessions(): StoredSession[] {
  if (!_cachedSessions) {
    _cachedSessions = getAllSessions();
  }
  return _cachedSessions;
}

export function scheduleFlush(): void {
  // Every mutation routes through here, so this is the authoritative
  // "something changed" signal — mark dirty before the early return.
  _dirty = true;
  if (_pendingFlush) return;
  _pendingFlush = setTimeout(() => {
    _pendingFlush = null;
    // Skip scheduled attempts while a refusal backoff is active — _dirty stays
    // set, so the next mutation reschedules and the check repeats cheaply.
    if (_cachedSessions && _dirty && Date.now() >= _refusedUntil) {
      // Keep _dirty on failure so the next mutation retries the write.
      if (saveSessions(_cachedSessions)) _dirty = false;
    }
  }, FLUSH_INTERVAL_MS);
}

/** Flush any pending writes immediately (called on beforeunload / destroy).
 *  Unconditional by design: several callers mutate the cache directly and
 *  then call this to persist NOW without going through scheduleFlush(), so it
 *  must always write when a cache exists. The dirty guard is only for the
 *  high-frequency scheduled path. */
export function flushPendingEvents(): boolean {
  if (_pendingFlush) {
    clearTimeout(_pendingFlush);
    _pendingFlush = null;
  }
  if (_cachedSessions) {
    const ok = saveSessions(_cachedSessions);
    if (ok) _dirty = false;
    return ok;
  }
  return true;
}

/**
 * Drop the in-memory cache + cancel any pending flush.
 * Used after destructive ops (clear, delete) so the next read re-hydrates
 * from localStorage and a stale pending flush can't overwrite the new state.
 */
function invalidateCache(): void {
  if (_pendingFlush) {
    clearTimeout(_pendingFlush);
    _pendingFlush = null;
  }
  _cachedSessions = null;
  _dirty = false;
}

// Flush on page unload so no events are lost. `beforeunload` alone is
// unreliable: browsers may skip it when a page enters the bfcache, and a link
// click can navigate that way. `pagehide` + `visibilitychange→hidden` are the
// recommended durable-write pair — all point at the synchronous flush, which
// is idempotent, so firing more than once is harmless.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", flushPendingEvents);
  window.addEventListener("pagehide", flushPendingEvents);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingEvents();
  });
}

// ── Append an event to a session ──────────────────────────────────────────

export function appendEvent(
  sessionId: string,
  event: TraceBugEvent,
  maxEvents: number,
  maxSessions: number
): void {
  let sessions = getCachedSessions();

  let session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) {
    session = {
      sessionId,
      projectId: event.projectId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      errorMessage: null,
      errorStack: null,
      reproSteps: null,
      errorSummary: null,
      events: [],
      annotations: [],
      environment: null,
    };
    sessions.push(session);
  }

  session.events.push(event);
  session.updatedAt = Date.now();

  // Trim events if over limit (keep most recent) — and count what went, so the
  // report can say the lead-up is incomplete instead of looking complete.
  if (session.events.length > maxEvents) {
    session.droppedEvents = (session.droppedEvents || 0) + (session.events.length - maxEvents);
    session.events = session.events.slice(-maxEvents);
  }

  // Trim old sessions if over limit. Saved tickets are exempt: they neither
  // count toward maxSessions nor get evicted — only unsaved sessions rotate.
  const unsavedCount = sessions.filter((s) => !s.saved).length;
  if (unsavedCount > maxSessions) {
    let toDrop = unsavedCount - maxSessions;
    sessions = sessions.filter((s) => {
      if (toDrop > 0 && !s.saved && s !== session) {
        toDrop--;
        return false;
      }
      return true;
    });
    _cachedSessions = sessions;
  }

  scheduleFlush();
}

// ── Update session with error + repro steps ───────────────────────────────
// Cache-aware: reads through the cache so pending in-memory events aren't lost,
// and schedules a flush instead of a direct write to avoid race with pending flushes.

export function updateSessionError(
  sessionId: string,
  errorMessage: string,
  errorStack: string | undefined,
  reproSteps: string,
  errorSummary: string
): void {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return;

  session.errorMessage = errorMessage;
  session.errorStack = errorStack || null;
  session.reproSteps = reproSteps;
  session.errorSummary = errorSummary;
  session.updatedAt = Date.now();

  scheduleFlush();
}

// ── Delete a single session ───────────────────────────────────────────────

/** Returns false when the write was refused: the session is then still
 *  stored, and the cache (with any unflushed edits) is left as it was. */
export function deleteSession(sessionId: string): boolean {
  // Best-effort flush of pending mutations — this can be REFUSED when storage
  // is full, which is exactly when users delete tickets to free space. So the
  // survivor list is built from the CACHE, not from disk: the cache holds any
  // un-flushed mutations that a stale disk read would silently drop.
  flushPendingEvents();
  const remaining = getCachedSessions().filter((s) => s.sessionId !== sessionId);
  if (!saveSessions(remaining)) return false;
  // Invalidate only after the write landed (flushPendingEvents above already
  // cancelled any pending flush, and nothing runs in between), so the next
  // read re-hydrates the new state and a failure keeps the cache intact.
  invalidateCache();
  emitTicketsChanged();
  return true;
}

// ── Add annotation to session ────────────────────────────────────────────

export function addAnnotation(sessionId: string, annotation: Annotation): void {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return;

  if (!session.annotations) session.annotations = [];
  session.annotations.push(annotation);
  session.updatedAt = Date.now();
  scheduleFlush();
}

// ── Save environment info to session ─────────────────────────────────────

export function saveEnvironment(sessionId: string, env: EnvironmentInfo): void {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return;

  session.environment = env;
  scheduleFlush();
}

/** Record which console levels this capture recorded (`captureConsole`), so a
 *  report can say "console output not captured" instead of implying none. */
export function saveConsoleLevel(sessionId: string, level: "errors" | "warnings" | "all" | "none"): void {
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session) return;
  session.consoleLevel = level;
  scheduleFlush();
}

/** Keep the first Web Storage snapshot taken for a session (first error,
 *  else stop); later calls are no-ops so the closest-to-the-bug state wins. */
export function saveStorageSnapshot(sessionId: string, snapshot: import("./types").StorageSnapshot): void {
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session || session.storageSnapshot) return;
  session.storageSnapshot = snapshot;
  scheduleFlush();
}

/** Persist a failed request's response snippet on its stored `api_request`
 *  event (newest unfilled match by method + url + status within 5 s), so it
 *  survives a reload and is in saved tickets — the collectors' failure buffer
 *  is memory only. Returns whether an event was updated. */
export function attachResponseSnippet(
  sessionId: string,
  f: { url: string; method: string; status: number; response: string; timestamp: number },
): boolean {
  if (!f.response) return false;
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session) return false;
  for (let i = session.events.length - 1; i >= 0; i--) {
    const e = session.events[i];
    const r = e.type === "api_request" ? (e.data?.request as Record<string, unknown> | undefined) : undefined;
    if (!r || r.response || r.source) continue;
    if (Math.abs(e.timestamp - f.timestamp) >= 5000) continue;
    if (r.url === f.url && String(r.method).toUpperCase() === f.method && (r.statusCode || 0) === f.status) {
      r.response = f.response;
      scheduleFlush();
      return true;
    }
  }
  return false;
}

// ── Save tester-assigned priority to session ─────────────────────────────

export function setSessionPriority(sessionId: string, priority: BugPriority): void {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return;

  session.priority = priority;
  session.updatedAt = Date.now();
  scheduleFlush();
}

// ── Expected-result checks added or removed from the ticket (Record & Replay) ──
// A check made while capturing arrives through appendEvent like any event.
// These two serve the ticket's Actions tab: a check added after the capture
// stopped goes after the last recorded event (the spec asserts it at the end),
// and a check can be taken out before export. Only `assertion` events can be
// removed here: the recorded steps themselves are evidence and stay.

export function addSessionCheck(sessionId: string, data: TraceBugEvent["data"]): TraceBugEvent | null {
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session) return null;
  const last = session.events.reduce((m, e) => Math.max(m, e.timestamp), 0);
  const ev: TraceBugEvent = {
    id: "chk_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    sessionId,
    projectId: session.projectId,
    type: "assertion",
    page: session.events[session.events.length - 1]?.page || (typeof location !== "undefined" ? location.pathname : "/"),
    timestamp: Math.max(Date.now(), last + 1),
    data,
  };
  session.events.push(ev);
  session.updatedAt = Date.now();
  scheduleFlush();
  return ev;
}

export function removeSessionCheck(sessionId: string, eventId: string): boolean {
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session) return false;
  const before = session.events.length;
  session.events = session.events.filter((e) => !(e.id === eventId && e.type === "assertion"));
  if (session.events.length === before) return false;
  session.updatedAt = Date.now();
  scheduleFlush();
  return true;
}

// ── Attach an earlier recording to this ticket (owner, 2026-12-01) ───────

export function setSessionAttachedVideo(sessionId: string, startedAt: number): void {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return;
  session.attachedVideoAt = startedAt;
  session.updatedAt = Date.now();
  scheduleFlush();
}

// ── Mark session as explicitly saved by the user ─────────────────────────

export function markSessionSaved(sessionId: string): boolean {
  const sessions = getCachedSessions();
  const session = sessions.find((s) => s.sessionId === sessionId);
  if (!session) return false;

  // Remember the prior state: on a failed flush we roll back ONLY a
  // fresh save. A ticket that was already saved before this call must keep
  // its flag — flipping it to false would make a durable saved ticket
  // evictable, breaking the "saved tickets never disappear" invariant.
  const wasSaved = session.saved === true;
  session.saved = true;
  session.updatedAt = Date.now();

  // Ask the browser to make this origin's storage durable so saved tickets
  // aren't evicted under disk pressure. Fire-and-forget; browsers may deny.
  try {
    navigator.storage?.persist?.().catch(() => {});
  } catch {}

  // Flush immediately so the saved state survives page reloads. saveSessions
  // never evicts saved tickets, so `false` here means storage is truly full —
  // the caller should tell the user instead of pretending the save worked.
  const ok = flushPendingEvents();
  if (!ok && !wasSaved) session.saved = false;
  if (ok) emitTicketsChanged();
  return ok;
}

/**
 * Extension mode (ADR 011): the ticket was saved, and verified, in the
 * extension's store. The local session becomes a working copy: `inStore`, and
 * no longer `saved`, so it never counts against the page's saved tickets and
 * may be trimmed later. Its ticket is safe in the store either way.
 */
export function markSessionInStore(sessionId: string): void {
  const session = getCachedSessions().find((s) => s.sessionId === sessionId);
  if (!session) return;
  session.inStore = true;
  session.saved = false;
  session.updatedAt = Date.now();
  // Best effort: if this write fails the ticket is still in the store, and the
  // local copy just keeps its old flags until the next flush.
  flushPendingEvents();
  emitTicketsChanged();
}

/**
 * Put a ticket read back from the extension's store into the page's sessions
 * so the ticket modal can open it (by id, like any session). Replaces a stale
 * local copy with the same id.
 */
export function adoptStoredSession(ticket: StoredSession): void {
  if (!ticket || typeof ticket.sessionId !== "string") return;
  const sessions = getCachedSessions();
  const copy: StoredSession = { ...ticket, saved: false, inStore: true };
  const i = sessions.findIndex((s) => s.sessionId === ticket.sessionId);
  if (i === -1) sessions.push(copy); else sessions[i] = copy;
  scheduleFlush();
}

/** UI hook: fired when the saved-tickets set changes (save/delete) so the
 *  toolbar's count badge can update and pulse without polling. */
function emitTicketsChanged(): void {
  try { window.dispatchEvent(new CustomEvent("tracebug:tickets-changed")); } catch {}
}

// ── Clear everything ──────────────────────────────────────────────────────

export function clearAllSessions(): void {
  // Cancel any pending flush AND drop the cache before wiping storage,
  // otherwise a stale cache would be re-flushed and undo the clear.
  invalidateCache();
  try { localStorage.removeItem(SESSIONS_KEY); } catch {}
}
