import { describe, it, expect } from 'vitest';
import { trimEventBuffer, pushBoundedEvent, type RrwebEvent } from '../src/rrweb-recorder';

const FULL = 2, INCR = 3, META = 4;
const ev = (type: number, i: number): RrwebEvent => ({ type, timestamp: i, data: {} });

// Build: [meta, full, N incrementals, full, M incrementals]
function stream(before: number, after: number): RrwebEvent[] {
  const out: RrwebEvent[] = [ev(META, 0), ev(FULL, 1)];
  for (let i = 0; i < before; i++) out.push(ev(INCR, 100 + i));
  out.push(ev(FULL, 5000)); // second checkpoint
  for (let i = 0; i < after; i++) out.push(ev(INCR, 6000 + i));
  return out;
}

describe('trimEventBuffer', () => {
  it('is a no-op below the soft cap', () => {
    const e = stream(3, 3);
    const before = e.length;
    expect(trimEventBuffer(e, 100, 200)).toBe(false);
    expect(e.length).toBe(before);
  });

  it('drops the segment before the most recent full snapshot', () => {
    // soft cap 10 → over it; keep from the 2nd full snapshot onward
    const e = stream(20, 5); // length = 2 + 20 + 1 + 5 = 28
    expect(trimEventBuffer(e, 10, 1000)).toBe(true);
    // First retained event must be a full snapshot (self-contained replay).
    expect((e[0] as any).type).toBe(FULL);
    // The retained tail is the 2nd checkpoint + its 5 incrementals.
    expect(e.length).toBe(6);
  });

  it('never drops the full snapshot — replay stays valid', () => {
    const e = stream(50, 10);
    trimEventBuffer(e, 15, 1000);
    expect(e.some((x) => (x as any).type === FULL)).toBe(true);
    expect((e[0] as any).type).toBe(FULL);
  });

  it('enforces the hard ceiling even within one huge checkpoint interval', () => {
    // One full snapshot then a massive incremental burst, no second checkpoint.
    const e: RrwebEvent[] = [ev(META, 0), ev(FULL, 1)];
    for (let i = 0; i < 500; i++) e.push(ev(INCR, 10 + i));
    expect(trimEventBuffer(e, 100, 200)).toBe(true);
    expect(e.length).toBeLessThanOrEqual(200);
  });

  it('handles a buffer with no full snapshot without throwing', () => {
    const e: RrwebEvent[] = [];
    for (let i = 0; i < 300; i++) e.push(ev(INCR, i));
    expect(() => trimEventBuffer(e, 100, 200)).not.toThrow();
    expect(e.length).toBeLessThanOrEqual(200);
  });
});

describe('pushBoundedEvent (live path)', () => {
  function feed(src: RrwebEvent[], softMax: number, hardMax: number, slack: number) {
    const buf: RrwebEvent[] = [];
    let lastFull = -1;
    let maxLen = 0;
    for (const x of src) {
      lastFull = pushBoundedEvent(buf, x, lastFull, softMax, hardMax, slack);
      maxLen = Math.max(maxLen, buf.length);
      // The tracked index always points at the newest full snapshot.
      let scan = -1;
      for (let i = buf.length - 1; i >= 0; i--) if ((buf[i] as any).type === FULL) { scan = i; break; }
      expect(lastFull).toBe(scan);
    }
    return { buf, maxLen };
  }

  it('drops the segment before the newest full snapshot, like trimEventBuffer', () => {
    const { buf } = feed(stream(20, 5), 10, 1000, 50);
    expect((buf[0] as any).type).toBe(FULL);
    expect(buf.length).toBe(6);
    expect((buf[0] as any).timestamp).toBe(5000);
  });

  it('enforces the hard ceiling in batches, never past hardMax + slack', () => {
    // One full snapshot at index 1, then a long interval with no checkpoint:
    // the old per-event path scanned and shifted the whole buffer every event.
    const src: RrwebEvent[] = [ev(META, 0), ev(FULL, 1)];
    for (let i = 0; i < 1000; i++) src.push(ev(INCR, 10 + i));
    const { buf, maxLen } = feed(src, 100, 200, 50);
    expect(maxLen).toBeLessThanOrEqual(250);
    expect(buf.length).toBeGreaterThanOrEqual(200);
    expect(buf.length).toBeLessThanOrEqual(250);
    // Newest events are the ones kept.
    expect((buf[buf.length - 1] as any).timestamp).toBe(1009);
  });

  it('picks up a checkpoint that arrives after a hard trim dropped the first', () => {
    const src: RrwebEvent[] = [ev(FULL, 0)];
    for (let i = 0; i < 400; i++) src.push(ev(INCR, 10 + i));
    src.push(ev(FULL, 9000));
    for (let i = 0; i < 3; i++) src.push(ev(INCR, 9100 + i));
    const { buf } = feed(src, 100, 200, 50);
    expect((buf[0] as any).timestamp).toBe(9000);
    expect(buf.length).toBe(4);
  });

  it('treats a stale index (buffer reset) as no snapshot', () => {
    const buf: RrwebEvent[] = [];
    expect(pushBoundedEvent(buf, ev(INCR, 1), 5, 100, 200, 50)).toBe(-1);
    expect(pushBoundedEvent(buf, ev(FULL, 2), -1, 100, 200, 50)).toBe(1);
  });
});
