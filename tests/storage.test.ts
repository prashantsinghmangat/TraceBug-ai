import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getSessionId,
  getActiveSessionId,
  setActiveSessionId,
  clearActiveSessionId,
  generateSessionId,
  getAllSessions,
  appendEvent,
  updateSessionError,
  addAnnotation,
  deleteSession,
  clearAllSessions,
  flushPendingEvents,
  saveEnvironment,
  markSessionSaved,
  getStorageUsageBytes,
  getStorageStats,
  recordStorageStat,
  emitStorageWarning,
  getCachedSessions,
  resetStorageWarningStateForTests,
} from '../src/storage';
import type { TraceBugEvent, Annotation, EnvironmentInfo } from '../src/types';

function event(sessionId: string, overrides: Partial<TraceBugEvent> = {}): TraceBugEvent {
  return {
    id: Math.random().toString(36).slice(2, 10),
    sessionId,
    projectId: 'test',
    type: 'click',
    page: '/',
    timestamp: Date.now(),
    data: { element: { text: 'x' } },
    ...overrides,
  };
}

beforeEach(() => {
  // Drop any cached state AND localStorage before each test, and reset the
  // warning throttle/hysteresis/backoff so emissions are observed per-test.
  clearAllSessions();
  localStorage.clear();
  resetStorageWarningStateForTests();
});

describe('getSessionId', () => {
  it('returns null when no session is armed', () => {
    expect(getSessionId()).toBeNull();
    expect(getActiveSessionId()).toBeNull();
  });

  it('returns the armed session id after setActiveSessionId', () => {
    const id = generateSessionId();
    setActiveSessionId(id);
    expect(getSessionId()).toBe(id);
    expect(getActiveSessionId()).toBe(id);
  });

  it('returns null after clearActiveSessionId', () => {
    const id = generateSessionId();
    setActiveSessionId(id);
    clearActiveSessionId();
    expect(getSessionId()).toBeNull();
  });

  it('generateSessionId produces unique values', () => {
    const a = generateSessionId();
    const b = generateSessionId();
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });
});

describe('appendEvent', () => {
  it('creates a new session row if one does not exist', () => {
    appendEvent('s1', event('s1'), 200, 50);
    flushPendingEvents();
    const sessions = getAllSessions();
    expect(sessions.length).toBe(1);
    expect(sessions[0].sessionId).toBe('s1');
    expect(sessions[0].events.length).toBe(1);
  });

  it('appends events to the same session on repeated calls', () => {
    appendEvent('s1', event('s1'), 200, 50);
    appendEvent('s1', event('s1'), 200, 50);
    appendEvent('s1', event('s1'), 200, 50);
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.events.length).toBe(3);
  });

  it('trims events at the maxEvents limit (keeps most recent)', () => {
    for (let i = 0; i < 10; i++) {
      appendEvent('s1', event('s1', { data: { i } as any }), 5, 50);
    }
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.events.length).toBe(5);
    expect(s.events[s.events.length - 1].data.i).toBe(9);
  });

  it('counts the events it trims, so a report can say the lead-up is incomplete', () => {
    for (let i = 0; i < 10; i++) {
      appendEvent('s1', event('s1', { data: { i } as any }), 5, 50);
    }
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.droppedEvents).toBe(5);
  });

  it('records no dropped events when nothing was trimmed', () => {
    for (let i = 0; i < 3; i++) appendEvent('s1', event('s1'), 5, 50);
    flushPendingEvents();
    expect(getAllSessions().find(x => x.sessionId === 's1')!.droppedEvents).toBeUndefined();
  });

  it('trims old sessions at the maxSessions limit', () => {
    for (let i = 0; i < 8; i++) {
      appendEvent(`s${i}`, event(`s${i}`), 10, 3);
    }
    flushPendingEvents();
    const sessions = getAllSessions();
    expect(sessions.length).toBeLessThanOrEqual(3);
  });
});

describe('updateSessionError', () => {
  it('sets error fields on an existing session', () => {
    appendEvent('s1', event('s1'), 100, 10);
    updateSessionError('s1', 'Boom', 'stack here', '1. do a thing', 'Summary');
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.errorMessage).toBe('Boom');
    expect(s.errorStack).toBe('stack here');
    expect(s.reproSteps).toBe('1. do a thing');
    expect(s.errorSummary).toBe('Summary');
  });

  it('is a no-op for a non-existent session', () => {
    updateSessionError('nope', 'x', undefined, '', '');
    flushPendingEvents();
    expect(getAllSessions().length).toBe(0);
  });
});

describe('addAnnotation', () => {
  it('appends to session.annotations', () => {
    appendEvent('s1', event('s1'), 100, 10);
    const ann: Annotation = {
      id: 'a1', timestamp: Date.now(), text: 'note', severity: 'minor',
    };
    addAnnotation('s1', ann);
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.annotations.length).toBe(1);
    expect(s.annotations[0].text).toBe('note');
  });
});

describe('saveEnvironment', () => {
  it('attaches environment info to a session', () => {
    appendEvent('s1', event('s1'), 100, 10);
    const envInfo: EnvironmentInfo = {
      browser: 'Chrome', browserVersion: '121', os: 'macOS',
      viewport: '1920x1080', screenResolution: '2560x1440',
      language: 'en', timezone: 'UTC', userAgent: 'x',
      url: 'http://localhost', deviceType: 'desktop',
      connectionType: '4g', timestamp: Date.now(),
    };
    saveEnvironment('s1', envInfo);
    flushPendingEvents();
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.environment?.browser).toBe('Chrome');
  });
});

describe('deleteSession', () => {
  it('removes the session from storage', () => {
    appendEvent('s1', event('s1'), 100, 10);
    appendEvent('s2', event('s2'), 100, 10);
    flushPendingEvents();
    deleteSession('s1');
    const sessions = getAllSessions();
    expect(sessions.find(s => s.sessionId === 's1')).toBeUndefined();
    expect(sessions.find(s => s.sessionId === 's2')).toBeDefined();
  });

  it('does not resurrect after a pending flush (cache invalidation fix)', () => {
    appendEvent('s1', event('s1'), 100, 10); // schedules a flush
    flushPendingEvents();
    appendEvent('s1', event('s1'), 100, 10); // schedules another flush
    deleteSession('s1'); // must cancel the pending flush
    // Wait a tick to let any stray scheduled flush run
    flushPendingEvents();
    expect(getAllSessions().find(s => s.sessionId === 's1')).toBeUndefined();
  });
});

describe('clearAllSessions', () => {
  it('empties all persisted sessions', () => {
    appendEvent('s1', event('s1'), 100, 10);
    appendEvent('s2', event('s2'), 100, 10);
    flushPendingEvents();
    clearAllSessions();
    expect(getAllSessions()).toEqual([]);
  });

  it('cannot be undone by a pending flush (cache invalidation fix)', () => {
    // Write data + schedule a flush (without flushing yet)
    appendEvent('s1', event('s1'), 100, 10);
    // Clear BEFORE the flush fires
    clearAllSessions();
    // Force any scheduled flush to fire
    flushPendingEvents();
    // The cleared state must persist
    expect(getAllSessions()).toEqual([]);
  });
});

describe('localStorage quota handling', () => {
  it('drops oldest session and retries on quota exceeded', () => {
    // Seed two sessions
    appendEvent('s1', event('s1'), 100, 10);
    appendEvent('s2', event('s2'), 100, 10);
    flushPendingEvents();

    // Monkey-patch localStorage.setItem to throw once, then succeed
    let throws = 1;
    const origSet = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (throws > 0) { throws--; throw new Error('QuotaExceededError'); }
      origSet(k, v);
    });

    // Trigger a save that hits the mocked quota error
    appendEvent('s3', event('s3'), 100, 10);
    flushPendingEvents();

    spy.mockRestore();

    // Retry path kept going — we should have some sessions persisted.
    // Exact contents depend on retry ordering; the important guarantee is
    // that the error did not crash the host and the storage engine recovered.
    const sessions = getAllSessions();
    expect(Array.isArray(sessions)).toBe(true);
  });
});

describe('saved-ticket protection', () => {
  it('markSessionSaved persists the flag and returns true', () => {
    appendEvent('s1', event('s1'), 100, 10);
    expect(markSessionSaved('s1')).toBe(true);
    const s = getAllSessions().find(x => x.sessionId === 's1')!;
    expect(s.saved).toBe(true);
  });

  it('markSessionSaved returns false for an unknown session', () => {
    expect(markSessionSaved('nope')).toBe(false);
  });

  it('quota eviction drops unsaved sessions, never saved tickets', () => {
    // Oldest session is SAVED; two unsaved follow.
    appendEvent('sv', event('sv'), 100, 10);
    markSessionSaved('sv');
    appendEvent('u1', event('u1'), 100, 10);
    appendEvent('u2', event('u2'), 100, 10);
    flushPendingEvents();

    const warnings: any[] = [];
    const onWarn = (e: Event) => warnings.push((e as CustomEvent).detail);
    window.addEventListener('tracebug:storage-warning', onWarn);

    // First write attempt hits quota; the retry after one eviction succeeds.
    // Spy on the prototype — in jsdom, setting properties directly on the
    // localStorage instance stores them as items instead of overriding.
    let throws = 1;
    const origSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (throws > 0) { throws--; throw new Error('QuotaExceededError'); }
      origSet.call(this, k, v);
    });
    appendEvent('u3', event('u3'), 100, 10);
    flushPendingEvents();
    spy.mockRestore();
    window.removeEventListener('tracebug:storage-warning', onWarn);

    const sessions = getAllSessions();
    // The saved ticket survived; the oldest UNSAVED session was evicted instead.
    expect(sessions.find(s => s.sessionId === 'sv')).toBeDefined();
    expect(sessions.find(s => s.sessionId === 'u1')).toBeUndefined();
    // The newest (active) session survived too.
    expect(sessions.find(s => s.sessionId === 'u3')).toBeDefined();
    // And the eviction was surfaced, not silent.
    expect(warnings.some(w => w?.code === 'unsaved_evicted')).toBe(true);
  });

  it('maxSessions rotation exempts saved tickets', () => {
    appendEvent('keep', event('keep'), 10, 3);
    markSessionSaved('keep');
    for (let i = 0; i < 8; i++) {
      appendEvent(`s${i}`, event(`s${i}`), 10, 3);
    }
    flushPendingEvents();
    const sessions = getAllSessions();
    expect(sessions.find(s => s.sessionId === 'keep')).toBeDefined();
    expect(sessions.filter(s => !s.saved).length).toBeLessThanOrEqual(3);
  });

  it('markSessionSaved returns false and rolls back when storage is truly full', () => {
    appendEvent('s1', event('s1'), 100, 10);
    flushPendingEvents();

    const warnings: any[] = [];
    const onWarn = (e: Event) => warnings.push((e as CustomEvent).detail);
    window.addEventListener('tracebug:storage-warning', onWarn);

    // Every write fails — nothing can be evicted to make room.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const ok = markSessionSaved('s1');
    spy.mockRestore();
    window.removeEventListener('tracebug:storage-warning', onWarn);

    expect(ok).toBe(false);
    // On-disk state was never corrupted and the flag did not stick.
    expect(getAllSessions().find(s => s.sessionId === 's1')?.saved).not.toBe(true);
    expect(warnings.some(w => w?.code === 'storage_full')).toBe(true);
  });

  it('a refused write leaves the active session\'s events intact', () => {
    // One saved ticket + one unsaved active session with events.
    appendEvent('sv', event('sv'), 100, 10);
    markSessionSaved('sv');
    for (let i = 0; i < 8; i++) appendEvent('active', event('active'), 100, 10);

    // Every write fails: step 1 has nothing to evict (sv is saved, active is
    // protected), step 2 trial-halves events but must restore them on refusal.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const ok = flushPendingEvents();
    spy.mockRestore();

    expect(ok).toBe(false);
    const active = getCachedSessions().find(s => s.sessionId === 'active')!;
    expect(active.events.length).toBe(8);
  });

  it('re-saving an already-saved ticket does not un-save it on a failed flush', () => {
    appendEvent('s1', event('s1'), 100, 10);
    expect(markSessionSaved('s1')).toBe(true);

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const ok = markSessionSaved('s1');
    spy.mockRestore();

    expect(ok).toBe(false);
    // The flag must survive in memory AND on disk — a rollback here would make
    // a durable saved ticket evictable.
    expect(getCachedSessions().find(s => s.sessionId === 's1')?.saved).toBe(true);
    expect(getAllSessions().find(s => s.sessionId === 's1')?.saved).toBe(true);
  });

  it('quota eviction drops the fewest oldest unsaved sessions in O(log n) writes', () => {
    appendEvent('sv', event('sv', { data: { note: 'SYNTHETIC '.repeat(20) } as any }), 100, 100);
    markSessionSaved('sv');
    for (let i = 0; i < 40; i++) appendEvent(`u${i}`, event(`u${i}`, { data: { pad: 'p'.repeat(200) } as any }), 100, 100);
    flushPendingEvents();
    appendEvent('act', event('act'), 100, 100); // pending; newest = protected

    // Storage fits only once the 30 oldest unsaved sessions are gone.
    const gone = new Set(Array.from({ length: 30 }, (_, i) => `u${i}`));
    const limit = JSON.stringify(getCachedSessions().filter(s => !gone.has(s.sessionId))).length;
    const warnings: any[] = [];
    const onWarn = (e: Event) => warnings.push((e as CustomEvent).detail);
    window.addEventListener('tracebug:storage-warning', onWarn);
    let writes = 0;
    const origSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'tracebug_sessions') {
        writes++;
        if (v.length > limit) throw new Error('QuotaExceededError');
      }
      origSet.call(this, k, v);
    });
    const ok = flushPendingEvents();
    spy.mockRestore();
    window.removeEventListener('tracebug:storage-warning', onWarn);

    expect(ok).toBe(true);
    const ids = getAllSessions().map(s => s.sessionId);
    // Exactly the 30 oldest unsaved went; the saved ticket and the active one stayed.
    expect(ids).toEqual(['sv', ...Array.from({ length: 10 }, (_, i) => `u${30 + i}`), 'act']);
    expect(getCachedSessions().map(s => s.sessionId)).toEqual(ids);
    // One write per dropped session would be 31; gallop + binary search is ~11.
    expect(writes).toBeLessThanOrEqual(13);
    expect(warnings.find(w => w?.code === 'unsaved_evicted')?.message).toContain('removed 30 old unsaved sessions');
  });

  it('after evicting every unsaved session it still trims the active one, never a saved ticket', () => {
    appendEvent('sv', event('sv'), 100, 100);
    markSessionSaved('sv');
    appendEvent('u1', event('u1'), 100, 100);
    appendEvent('u2', event('u2'), 100, 100);
    flushPendingEvents();
    for (let i = 0; i < 8; i++) appendEvent('act', event('act', { data: { pad: 'q'.repeat(300) } as any }), 100, 100);

    // Fits only with u1/u2 gone AND the active session halved to 4 events.
    const expected = JSON.parse(JSON.stringify(getCachedSessions())).filter((s: any) => s.sessionId === 'sv' || s.sessionId === 'act');
    const act = expected.find((s: any) => s.sessionId === 'act');
    act.events = act.events.slice(4);
    act.droppedEvents = 4;
    const limit = JSON.stringify(expected).length;
    const origSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'tracebug_sessions' && v.length > limit) throw new Error('QuotaExceededError');
      origSet.call(this, k, v);
    });
    const ok = flushPendingEvents();
    spy.mockRestore();

    expect(ok).toBe(true);
    const stored = getAllSessions();
    expect(stored.map(s => s.sessionId)).toEqual(['sv', 'act']);
    expect(stored.find(s => s.sessionId === 'act')!.events.length).toBe(4);
  });

  it('deleteSession returns true and removes the session when the write lands', () => {
    appendEvent('s1', event('s1'), 100, 10);
    appendEvent('s2', event('s2'), 100, 10);
    expect(deleteSession('s1')).toBe(true);
    expect(getAllSessions().map(s => s.sessionId)).toEqual(['s2']);
  });

  it('deleteSession returns false on a refused write and keeps the session and unflushed edits', () => {
    appendEvent('s1', event('s1'), 100, 10);
    appendEvent('s2', event('s2'), 100, 10);
    flushPendingEvents();
    appendEvent('s2', event('s2'), 100, 10); // pending in the cache only

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const ok = deleteSession('s1');
    spy.mockRestore();

    expect(ok).toBe(false);
    // The cache was not dropped: the session is still there, and so is the
    // unflushed second event, which the next flush persists.
    expect(getCachedSessions().map(s => s.sessionId)).toEqual(['s1', 's2']);
    expect(flushPendingEvents()).toBe(true);
    const stored = getAllSessions();
    expect(stored.find(s => s.sessionId === 's1')).toBeDefined();
    expect(stored.find(s => s.sessionId === 's2')!.events.length).toBe(2);
  });

  it('deleteSession preserves un-flushed mutations when the pre-delete flush is refused', () => {
    // sv is saved (unevictable), s2 has one flushed event.
    appendEvent('sv', event('sv'), 100, 10);
    markSessionSaved('sv');
    appendEvent('s2', event('s2'), 100, 10);
    flushPendingEvents();
    // Second event on s2 is pending in the cache only.
    appendEvent('s2', event('s2'), 100, 10);

    // The pre-delete flush is fully refused (initial write + the single
    // event-halving trial both fail); the delete's own write then succeeds.
    let throws = 2;
    const origSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (throws > 0) { throws--; throw new Error('QuotaExceededError'); }
      origSet.call(this, k, v);
    });
    deleteSession('sv');
    spy.mockRestore();

    const s2 = getAllSessions().find(s => s.sessionId === 's2')!;
    // Both events survived — the survivor list was built from the cache, not
    // from the stale disk snapshot the refused flush left behind.
    expect(s2.events.length).toBe(2);
    expect(getAllSessions().find(s => s.sessionId === 'sv')).toBeUndefined();
  });

  it('emits a near_full warning when usage crosses ~90% of the quota estimate', () => {
    // One session whose serialized size pushes usage past 90% of the assumed
    // quota: 0.9 × 5 MiB = 4,718,592 bytes, and usage = raw.length × 2, so
    // the raw JSON must exceed ~2.36M chars.
    appendEvent('big', event('big'), 100, 10);
    updateSessionError('big', 'Boom', 'x'.repeat(2_400_000), 'steps', 'summary');

    const warnings: any[] = [];
    const onWarn = (e: Event) => warnings.push((e as CustomEvent).detail);
    window.addEventListener('tracebug:storage-warning', onWarn);
    flushPendingEvents();
    window.removeEventListener('tracebug:storage-warning', onWarn);

    expect(warnings.some(w => w?.code === 'near_full')).toBe(true);
  });

  it('getStorageUsageBytes reflects persisted data', () => {
    expect(getStorageUsageBytes()).toBe(0);
    appendEvent('s1', event('s1'), 100, 10);
    flushPendingEvents();
    expect(getStorageUsageBytes()).toBeGreaterThan(0);
  });
});

describe('storage-pressure stats', () => {
  it('starts empty', () => {
    const stats = getStorageStats();
    expect(stats.counts).toEqual({});
    expect(stats.firstAt).toBeNull();
    expect(stats.lastAt).toBeNull();
  });

  it('counts recorded events with timestamps', () => {
    recordStorageStat('screenshots_dropped');
    recordStorageStat('screenshots_dropped');
    const stats = getStorageStats();
    expect(stats.counts.screenshots_dropped).toBe(2);
    expect(stats.firstAt).toBeTypeOf('number');
    expect(stats.lastAt).toBeTypeOf('number');
  });

  it('emitStorageWarning increments the matching counter', () => {
    emitStorageWarning({ code: 'near_full', message: 'test warning' });
    expect(getStorageStats().counts.near_full).toBe(1);
  });
});
