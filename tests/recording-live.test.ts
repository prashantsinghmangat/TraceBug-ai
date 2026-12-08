// "Starting…" until the video is really recording (dev.to feedback, 2026-12-01).
//
// Measured with e2e/probe-first-frame.mjs: the browser's capturer delivers one
// frame and then usually nothing for 2.1–2.6 s, so anything the user does in
// that window is a still picture in the video. Frames resume just before the
// first non-empty MediaRecorder chunk, which is the "live" signal. The HUD
// shows "Starting…" until then, so the user knows when to begin.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  wireStartedListener, isVideoLive, isVideoRecording, stopVideoRecording, LIVE_FALLBACK_MS,
} from '../src/video-recorder';
import { showRecordingHUD, hideRecordingHUD } from '../src/ui/recording-hud';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ext = (f: string) => readFileSync(join(root, 'tracebug-extension', f), 'utf8');

// ── The offscreen recorder ──────────────────────────────────────────────────

function offscreen() {
  const sent: Array<Record<string, unknown>> = [];
  const sandbox: Record<string, unknown> = {
    location: { search: '' },
    document: { getElementById: () => null, querySelector: () => null, head: { appendChild: () => {} } },
    navigator: { mediaDevices: {} },
    chrome: {
      runtime: {
        onMessage: { addListener: () => {} },
        sendMessage: (m: Record<string, unknown>, cb?: (r: unknown) => void) => { sent.push(m); cb?.({ ok: true }); },
        lastError: undefined,
      },
    },
    URLSearchParams,
    console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {} },
    setTimeout,
    clearTimeout,
    MediaRecorder: class { static isTypeSupported() { return false; } },
  };
  const ctx = createContext(sandbox);
  runInContext(ext('offscreen.js'), ctx);
  return { sent, run: (code: string) => runInContext(code, ctx) };
}

describe('the offscreen recorder announces when frames flow', () => {
  it('broadcasts tb:rec:live once per recording', () => {
    const o = offscreen();
    o.run('_startedAt = Date.now();');
    o.run('markLive(); markLive();');
    const live = o.sent.filter((m) => m.type === 'tb:rec:live');
    expect(live).toHaveLength(1);
    expect(typeof live[0].liveAt).toBe('number');
    expect(o.run('getStatus().liveAt')).toBe(live[0].liveAt);
  });

  it('says nothing when no recording has started', () => {
    const o = offscreen();
    o.run('markLive();');
    expect(o.sent.filter((m) => m.type === 'tb:rec:live')).toHaveLength(0);
    expect(o.run('getStatus().liveAt')).toBe(0);
  });

  it('marks live on the first non-empty chunk, with a deadline as the fallback', () => {
    const src = ext('offscreen.js');
    expect(src).toMatch(/_chunksBytes \+= e\.data\.size;\s*markLive\(\);/);
    expect(src).toMatch(/_liveTimer = setTimeout\([^]*?markLive\(\)[^]*?FIRST_DATA_WAIT_MS\)/);
  });

  it('is relayed to the page like tb:rec:started', () => {
    expect(ext('background.js')).toContain('message.type === "tb:rec:started" || message.type === "tb:rec:live"');
    expect(ext('content-script.js')).toContain('dispatchToPage("tracebug-rec-live", message)');
  });
});

// ── The page: video-recorder state and the HUD ──────────────────────────────

function asExtension(on: boolean) {
  const w = window as Window & { __TRACEBUG_INITIALIZED__?: boolean };
  if (on) w.__TRACEBUG_INITIALIZED__ = true;
  else delete w.__TRACEBUG_INITIALIZED__;
}

const fire = (name: string, detail: Record<string, unknown>) =>
  window.dispatchEvent(new CustomEvent(name, { detail }));

describe('the page waits for live before showing the timer', () => {
  let hudRoot: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    asExtension(true);
    wireStartedListener();
    hudRoot = document.createElement('div');
    hudRoot.id = 'tracebug-root';
    document.body.appendChild(hudRoot);
    fire('tracebug-rec-started', { startedAt: Date.now(), mode: 'standard', mimeType: 'video/webm' });
  });

  afterEach(async () => {
    hideRecordingHUD();
    // Stop resets the page state; the RPC has nowhere to go and fails fast.
    const p = stopVideoRecording();
    await vi.runAllTimersAsync();
    await p;
    hudRoot.remove();
    asExtension(false);
    vi.useRealTimers();
  });

  const timer = () => hudRoot.querySelector('[data-tb-hud="timer"]') as HTMLElement;

  it('is not live when the recording has only just started', () => {
    expect(isVideoRecording()).toBe(true);
    expect(isVideoLive()).toBe(false);
  });

  it('shows "Starting…", then the elapsed time once frames flow', () => {
    showRecordingHUD(hudRoot, { onStop: () => {} });
    expect(timer().textContent).toBe('Starting…');
    expect(timer().getAttribute('data-tb-starting')).toBe('1');

    vi.advanceTimersByTime(2600);
    expect(timer().textContent).toBe('Starting…');

    fire('tracebug-rec-live', { liveAt: Date.now() });
    // Switched by the listener, not the next 500 ms poll.
    expect(isVideoLive()).toBe(true);
    expect(timer().textContent).toBe('00:02');
    expect(timer().hasAttribute('data-tb-starting')).toBe(false);
  });

  it('never says "Starting…" forever when the signal is lost', () => {
    showRecordingHUD(hudRoot, { onStop: () => {} });
    vi.advanceTimersByTime(LIVE_FALLBACK_MS + 500);
    expect(isVideoLive()).toBe(true);
    expect(timer().textContent).toBe('00:06');
  });

  it('leaves the events-only capture alone (no recorder, no delay)', () => {
    hideRecordingHUD();
    showRecordingHUD(hudRoot, { onStop: () => {}, mode: 'events', startedAt: Date.now() });
    expect(timer().textContent).toBe('00:00');
    expect(timer().hasAttribute('data-tb-starting')).toBe(false);
  });

  it('marks the root while the bar is up, so the side toolbar hides', () => {
    hideRecordingHUD();
    expect(hudRoot.hasAttribute('data-tb-recording')).toBe(false);
    showRecordingHUD(hudRoot, { onStop: () => {}, mode: 'events', startedAt: Date.now(), asTest: true });
    expect(hudRoot.hasAttribute('data-tb-recording')).toBe(true);
    hideRecordingHUD();
    expect(hudRoot.hasAttribute('data-tb-recording')).toBe(false);
  });
});
