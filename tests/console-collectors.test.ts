import { describe, it, expect } from 'vitest';
import { collectConsoleErrors, collectConsoleWarnings, collectConsoleInfo, collectConsoleLogs, formatConsoleArgs, capMessage, CONSOLE_MSG_MAX, CONSOLE_ERROR_CAP } from '../src/collectors';
import type { EventType } from '../src/types';

type Emitted = { type: EventType; data: Record<string, unknown> };

function capture(collect: (emit: any) => () => void, method: 'warn' | 'info' | 'log') {
  // Stub the underlying method first so test runs don't spew 60 lines of
  // pass-through output — the wrapper's "ALWAYS call original" hits the stub.
  const real = console[method];
  console[method] = () => {};
  const emitted: Emitted[] = [];
  const inner = collect((type: EventType, data: Record<string, unknown>) => {
    emitted.push({ type, data });
  });
  const cleanup = () => { inner(); console[method] = real; };
  return { emitted, cleanup, call: (...args: unknown[]) => (console[method] as any)(...args) };
}

describe.each([
  ['warn', collectConsoleWarnings, 'console_warn'],
  ['info', collectConsoleInfo, 'console_info'],
  ['log', collectConsoleLogs, 'console_log'],
] as const)('console.%s collector', (method, collect, eventType) => {
  it(`emits ${eventType} with the joined message`, () => {
    const { emitted, cleanup, call } = capture(collect, method);
    try {
      call('cart state', { step: 2 });
    } finally { cleanup(); }
    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe(eventType);
    expect((emitted[0].data as any).error.message).toBe('cart state {"step":2}');
  });

  it('skips TraceBug\'s own "[TraceBug]" diagnostics', () => {
    const { emitted, cleanup, call } = capture(collect, method);
    try {
      call('[TraceBug] Session ended: abc');
      call('app message');
    } finally { cleanup(); }
    expect(emitted.length).toBe(1);
    expect((emitted[0].data as any).error.message).toBe('app message');
  });

  it('caps capture at 50 per session but keeps the console working', () => {
    const { emitted, cleanup, call } = capture(collect, method);
    try {
      for (let i = 0; i < 60; i++) call(`m${i}`);
    } finally { cleanup(); }
    expect(emitted.length).toBe(50);
    expect((emitted[0].data as any).error.message).toBe('m0');
    expect((emitted[49].data as any).error.message).toBe('m49');
  });

  it('masks token shapes at capture so the offline export never sees them', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
    const { emitted, cleanup, call } = capture(collect, method);
    try {
      call('auth header:', `Bearer ${jwt}`);
    } finally { cleanup(); }
    const msg = (emitted[0].data as any).error.message as string;
    expect(msg).toContain('[REDACTED]');
    expect(msg).not.toContain(jwt);
  });

  it('restores the original console method on cleanup', () => {
    const orig = console[method];
    const { cleanup } = capture(collect, method);
    expect(console[method]).not.toBe(orig);
    cleanup();
    expect(console[method]).toBe(orig);
  });

  it('caps a huge logged object so it cannot bloat the report', () => {
    const huge = { blob: 'x'.repeat(500_000) };
    const { emitted, cleanup, call } = capture(collect, method);
    try { call('payload', huge); } finally { cleanup(); }
    const msg = (emitted[0].data as any).error.message as string;
    expect(msg.length).toBeLessThanOrEqual(CONSOLE_MSG_MAX + 20);
    expect(msg).toContain('…[truncated]');
  });

  it('does not drop the event when a circular object is logged', () => {
    const circular: any = { name: 'node' };
    circular.self = circular;
    const { emitted, cleanup, call } = capture(collect, method);
    try { call('cycle', circular); } finally { cleanup(); }
    // Old bare JSON.stringify threw → outer catch dropped the whole event.
    expect(emitted.length).toBe(1);
    expect((emitted[0].data as any).error.message).toContain('[unserializable]');
  });
});

describe('formatConsoleArgs / capMessage', () => {
  it('joins mixed args and caps the result', () => {
    const out = formatConsoleArgs(['status', 500, { ok: false }]);
    expect(out).toBe('status 500 {"ok":false}');
  });

  it('capMessage appends the marker only past the limit', () => {
    expect(capMessage('short', 10)).toBe('short');
    expect(capMessage('x'.repeat(20), 10)).toBe('x'.repeat(10) + '…[truncated]');
  });

  it('degrades a circular arg without throwing', () => {
    const c: any = {}; c.self = c;
    expect(() => formatConsoleArgs([c])).not.toThrow();
    expect(formatConsoleArgs([c])).toBe('[unserializable]');
  });

  it('matches JSON.stringify for ordinary values', () => {
    const vals: unknown[] = [
      { a: 1, b: [1, 'two', null, undefined, () => 0], c: { d: undefined, e: NaN, f: -0, g: 1e21 } },
      [undefined, Symbol('s'), { toJSON: () => 'tj' }],
      new Date(0),
      { s: new String('boxed'), n: new Number(3), t: true, q: 'quote " and \\ and \n' },
      [], {}, 0, false, null,
      { user: 'qa.tester@example.com', nested: [[{ deep: ['x'] }]] },
    ];
    for (const v of vals) expect(formatConsoleArgs([v])).toBe(JSON.stringify(v));
  });

  it('stops serialising a huge arg just past the cap', () => {
    // Every element's getter counts reads: a full stringify would read all 100k.
    let reads = 0;
    const big = Array.from({ length: 100_000 }, () => ({ get v() { reads++; return 'SYNTHETIC'; } }));
    const out = formatConsoleArgs(['payload', big]);
    expect(out.length).toBeLessThanOrEqual(CONSOLE_MSG_MAX + 20);
    expect(out).toContain('…[truncated]');
    expect(out.startsWith('payload [{"v":"SYNTHETIC"}')).toBe(true);
    expect(reads).toBeLessThan(2_000);
  });

  it('keeps the same capped prefix as a full stringify', () => {
    const huge = { token: 'SYNTHETIC', rows: Array.from({ length: 5_000 }, (_, i) => ({ i, who: 'qa.tester@example.com' })) };
    expect(formatConsoleArgs(['rows', huge])).toBe(capMessage('rows ' + JSON.stringify(huge)));
    const longStr = 'y'.repeat(50_000);
    expect(formatConsoleArgs([longStr, { longStr }])).toBe(capMessage(longStr + ' ' + JSON.stringify({ longStr })));
  });

  it('formats an Error as name: message instead of "{}"', () => {
    const err = new TypeError("Cannot read properties of undefined (reading 'discount')");
    expect(formatConsoleArgs([err])).toBe("TypeError: Cannot read properties of undefined (reading 'discount')");
    expect(formatConsoleArgs(['Coupon failed:', err])).toBe("Coupon failed: TypeError: Cannot read properties of undefined (reading 'discount')");
  });
});

// Real-site pass (2026-12): an ad script put the native console.error back
// seconds into a capture, and every later error went unrecorded.
describe('console hook survives the page replacing the method', () => {
  function start() {
    const real = console.error;
    const pageCalls: string[] = [];
    console.error = () => {};
    const emitted: string[] = [];
    const stop = collectConsoleErrors((_t: EventType, d: any) => { emitted.push(d.error.message); });
    return { real, pageCalls, emitted, stop };
  }

  it('keeps recording after the page assigns its own console.error, and still calls it', () => {
    const { real, pageCalls, emitted, stop } = start();
    try {
      console.error = (...a: unknown[]) => { pageCalls.push(String(a[0])); };
      console.error('after the swap');
    } finally { stop(); }
    const left = console.error;
    console.error = real;
    expect(emitted).toEqual(['after the swap']);
    expect(pageCalls).toEqual(['after the swap']);
    // Stopping puts back what the page last assigned, not the pre-capture one.
    expect(left).not.toBe(real);
    left('after stop');
    expect(pageCalls).toEqual(['after the swap', 'after stop']);
  });

  it('does not loop when the page wraps the method it read', () => {
    const { real, pageCalls, emitted, stop } = start();
    try {
      const prev = console.error;
      console.error = (...a: unknown[]) => { pageCalls.push('page'); prev(...a); };
      console.error('wrapped');
    } finally { stop(); console.error = real; }
    expect(emitted).toEqual(['wrapped']);
    expect(pageCalls).toEqual(['page']);
  });

  it('caps console.error capture at CONSOLE_ERROR_CAP per capture but keeps calling the page', () => {
    const { real, pageCalls, emitted, stop } = start();
    try {
      console.error = (...a: unknown[]) => { pageCalls.push(String(a[0])); };
      for (let i = 0; i < CONSOLE_ERROR_CAP + 25; i++) console.error(`e${i}`);
    } finally { stop(); console.error = real; }
    expect(emitted.length).toBe(CONSOLE_ERROR_CAP);
    expect(emitted[CONSOLE_ERROR_CAP - 1]).toBe(`e${CONSOLE_ERROR_CAP - 1}`);
    expect(pageCalls.length).toBe(CONSOLE_ERROR_CAP + 25);
    // A fresh install (next capture) starts counting again.
    const again = start();
    try { console.error('next capture'); } finally { again.stop(); console.error = again.real; }
    expect(again.emitted).toEqual(['next capture']);
  });

  it('records once per call for warn/info/log too', () => {
    const real = console.warn;
    console.warn = () => {};
    const emitted: string[] = [];
    const stop = collectConsoleWarnings((_t: EventType, d: any) => { emitted.push(d.error.message); });
    try {
      console.warn = () => {};
      console.warn('w1');
    } finally { stop(); console.warn = real; }
    expect(emitted).toEqual(['w1']);
  });
});
