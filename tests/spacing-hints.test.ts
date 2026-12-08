import { describe, it, expect } from 'vitest';
import { computeSpacingHints, spacingHints, type BoxInfo } from '../src/spacing-hints';

const zero = { top: 0, right: 0, bottom: 0, left: 0 };
const sides = (t: number, r = t, b = t, l = r) => ({ top: t, right: r, bottom: b, left: l });
const box = (label: string, rect: [number, number, number, number], over: Partial<BoxInfo> = {}): BoxInfo => ({
  label, rect: { top: rect[0], right: rect[1], bottom: rect[2], left: rect[3] },
  padding: zero, margin: zero, border: zero, overflowX: 'visible', overflowY: 'visible', ...over,
});

describe('computeSpacingHints: stacked spacing', () => {
  // .profile (padding 16) sits flush inside .card (padding 24): left gap 40px.
  const profile = box('div.profile', [124, 876, 476, 124], { padding: sides(16) });
  const card = box('div.card', [100, 900, 500, 100], { padding: sides(24) });

  it('names each contributor and merges identical sides', () => {
    expect(computeSpacingHints([profile, card])).toEqual([
      'stacked spacing on top + right + bottom + left: 40px = 16px padding (div.profile) + 24px padding (div.card)',
    ]);
  });

  it('counts the child margin and walks up while boxes stay flush', () => {
    const child = box('p', [148, 852, 452, 148], { margin: sides(8) });
    const inner = box('div.inner', [140, 860, 460, 140], { padding: sides(0) });
    const outer = box('section', [100, 900, 500, 100], { padding: sides(40) });
    const [hint] = computeSpacingHints([child, inner, outer]);
    expect(hint).toBe('stacked spacing on top + right + bottom + left: 48px = 8px margin (p) + 40px padding (section)');
  });

  it('stops at a box that is not flush with its parent', () => {
    const el = box('span', [150, 300, 170, 150], { padding: sides(16) });
    const parent = box('div', [100, 900, 500, 100], { padding: sides(24) }); // el sits 26px inside the content box
    expect(computeSpacingHints([el, parent])).toEqual([]);
  });

  it('stays quiet below 24px, or with only one box contributing', () => {
    const el = box('a', [108, 892, 492, 108], { padding: sides(4) });
    const parent = box('li', [100, 900, 500, 100], { padding: sides(8) });
    expect(computeSpacingHints([el, parent])).toEqual([]); // 12px total
    const lone = box('div', [100, 900, 500, 100], { padding: sides(40) });
    expect(computeSpacingHints([lone])).toEqual([]);
  });

  it('ignores contributors under 4px (a button\'s 1px padding is not stacking)', () => {
    const button = box('button', [100, 200, 476, 100], { padding: { top: 1, right: 6, bottom: 1, left: 6 } });
    const card = box('div.card', [76, 900, 500, 76], { padding: sides(24) });
    expect(computeSpacingHints([button, card])).toEqual([
      'stacked spacing on left: 30px = 6px padding (button) + 24px padding (div.card)',
    ]);
  });

  it('leaves out equal left/right margins (margin: auto centring), keeps vertical margins', () => {
    // A centred container: 130px auto margins each side, inside a padded wrapper.
    const centred = box('div.mx-auto', [100, 1162, 554, 194], { margin: { top: 8, right: 130, bottom: 0, left: 130 }, padding: sides(32) });
    const wrap = box('div.wrap', [60, 1356, 554, 32], { padding: { top: 32, right: 32, bottom: 0, left: 32 } });
    const hints = computeSpacingHints([centred, wrap]);
    expect(hints.join(' ')).not.toMatch(/130px margin/);
    expect(hints).toEqual(['stacked spacing on top: 72px = 32px padding (div.mx-auto) + 8px margin (div.mx-auto) + 32px padding (div.wrap)']);
  });

  it('treats two boxes with the same label as two boxes', () => {
    const a = box('div', [124, 876, 476, 124], { padding: sides(16) });
    const b = box('div', [100, 900, 500, 100], { padding: sides(24) });
    expect(computeSpacingHints([a, b])).toHaveLength(1);
  });

  it('accounts for the parent border when checking flushness', () => {
    const el = box('div.x', [126, 874, 474, 126], { padding: sides(16) });
    const parent = box('div.y', [100, 900, 500, 100], { padding: sides(24), border: sides(2) });
    expect(computeSpacingHints([el, parent])[0]).toContain('40px = 16px padding (div.x) + 24px padding (div.y)');
  });
});

describe('computeSpacingHints: clipped content', () => {
  it('reports the worst side cut by the nearest hiding ancestor', () => {
    const el = box('img', [100, 1012, 300, 100]);
    const wrap = box('div.wrap', [100, 1000, 500, 100], { overflowX: 'hidden', overflowY: 'hidden' });
    expect(computeSpacingHints([el, wrap])).toEqual(['cut off: extends 12px past the right edge of div.wrap (overflow: hidden)']);
  });

  it('ignores visible, auto and scroll overflow, and the axis that is not clipped', () => {
    const el = box('img', [80, 1012, 300, 100]);
    expect(computeSpacingHints([el, box('div', [100, 1000, 500, 100], { overflowX: 'auto', overflowY: 'scroll' })])).toEqual([]);
    expect(computeSpacingHints([el, box('div', [100, 1000, 500, 100], { overflowX: 'visible', overflowY: 'clip' })]))
      .toEqual(['cut off: extends 20px past the top edge of div (overflow: clip)']);
  });
});

describe('spacingHints (live DOM)', () => {
  it('never throws and returns [] for a detached element', () => {
    expect(spacingHints(document.createElement('div'))).toEqual([]);
  });
});
