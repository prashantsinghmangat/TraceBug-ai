import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { drainEarlyCapture, takeEarlyBuffer } from '../src/early-capture';
import type { EventType } from '../src/types';

// The stub the worker injects while a captured page loads
// (tracebug-extension/early-capture.js), run here as the page would.
const STUB = readFileSync('tracebug-extension/early-capture.js', 'utf8');
const runStub = (): string => (0, eval)(STUB);

const w = window as unknown as Record<string, unknown>;

afterEach(() => {
  try { takeEarlyBuffer(); } catch {}
  delete w.__TraceBugExtension;
});

function drain() {
  const out: Array<{ type: EventType; data: any }> = [];
  const n = drainEarlyCapture((type, data) => { out.push({ type, data }); });
  return { n, out };
}

describe('early capture stub', () => {
  it('says "old" and hooks nothing in a page that still has the SDK', () => {
    w.__TraceBugExtension = {};
    const before = console.error;
    expect(runStub()).toBe('old');
    expect(console.error).toBe(before);
    expect(w.__tbEarly).toBeUndefined();
  });

  it('buffers console errors/warnings and uncaught errors, then the SDK drains them as events', () => {
    const realErr = console.error, realWarn = console.warn;
    console.error = () => {}; console.warn = () => {};
    try {
      expect(runStub()).toBe('new');
      expect(runStub()).toBe('new'); // a second copy is a no-op
      console.error('cart failed', { id: 7 });
      console.warn('slow');
      console.error('[TraceBug] own line');
      window.dispatchEvent(new ErrorEvent('error', { message: 'boom', filename: 'https://shop.test/app.js?token=abc', lineno: 3, colno: 9 }));
      const { n, out } = drain();
      expect(n).toBe(3);
      expect(out.map((e) => e.type)).toEqual(['console_error', 'console_warn', 'error']);
      expect(out[0].data.error.message).toBe('cart failed {"id":7}');
      expect(out[0].data.early).toBe(true);
      expect(typeof out[0].data._ts).toBe('number');
      expect(out[2].data.error.line).toBe(3);
      expect(out[2].data.error.source).not.toContain('abc');
      // Hooks are gone after the drain: nothing more is buffered or emitted.
      console.error('after');
      expect(drain().n).toBe(0);
    } finally { console.error = realErr; console.warn = realWarn; }
  });

  it('puts back the original console methods when drained', () => {
    const realErr = console.error;
    const stubbed = () => {};
    console.error = stubbed;
    try {
      runStub();
      expect(console.error).not.toBe(stubbed);
      drain();
      expect(console.error).toBe(stubbed);
    } finally { console.error = realErr; }
  });

  it('scrubs token shapes at drain', () => {
    const realErr = console.error;
    console.error = () => {};
    try {
      runStub();
      console.error('auth failed Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijklmnop');
      const { out } = drain();
      expect(out[0].data.error.message).not.toContain('eyJzdWIiOiIxIn0');
    } finally { console.error = realErr; }
  });

  it('stops buffering at the cap', () => {
    const realErr = console.error;
    console.error = () => {};
    try {
      runStub();
      for (let i = 0; i < 250; i++) console.error('e' + i);
      const { entries, capped } = takeEarlyBuffer();
      expect(entries.length).toBe(200);
      expect(capped).toBe(true);
    } finally { console.error = realErr; }
  });

  it('drains nothing when no stub ran', () => {
    expect(drain().n).toBe(0);
  });
});
