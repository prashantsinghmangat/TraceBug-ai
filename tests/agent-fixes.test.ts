// ADR 012: the file a coding agent's mark_fixed writes, and how Home applies it.
import { describe, it, expect } from 'vitest';
import { mergeFix, parseFixes, cleanFix, withFixNote, fixStamp, latestPerTicket, FIXES_FORMAT } from '../src/agent-fixes';

const fix = (o: Record<string, unknown> = {}) => ({ id: 'sess_1', summary: 'Fixed it.', files: ['src/a.ts'], title: 'Cart breaks', at: 1_700_000_000_000, ...o });

describe('agent fixes file', () => {
  it('round-trips, appending to what was there', () => {
    const one = mergeFix(null, fix());
    const two = mergeFix(one, fix({ id: 'sess_2', at: 1_700_000_100_000 }));
    expect(JSON.parse(two).format).toBe(FIXES_FORMAT);
    expect(parseFixes(two).map((f) => f.id)).toEqual(['sess_1', 'sess_2']);
  });

  it('treats the file as data: bad ids, missing summary or time, junk paths are dropped; text capped', () => {
    expect(cleanFix(fix({ id: '../../etc' }))).toBeNull();
    expect(cleanFix(fix({ summary: '' }))).toBeNull();
    expect(cleanFix(fix({ at: 'yesterday' }))).toBeNull();
    expect(cleanFix(fix({ files: ['ok.ts', '<img>', 'a\nb', 7] }))!.files).toEqual(['ok.ts']);
    expect(cleanFix(fix({ summary: 'x'.repeat(5000) }))!.summary).toHaveLength(2000);
    expect(parseFixes('not json')).toEqual([]);
    expect(parseFixes(JSON.stringify({ format: 'other', fixes: [fix()] }))).toEqual([]);
    expect(() => mergeFix(null, fix({ summary: '' }) as never)).toThrow();
  });

  it('applies the newest fix per ticket, once', () => {
    const latest = latestPerTicket([fix(), fix({ summary: 'Newer.', at: 1_700_000_200_000 }), fix({ id: 'sess_2' })]);
    expect(latest.map((f) => [f.id, f.summary])).toEqual([['sess_1', 'Newer.'], ['sess_2', 'Fixed it.']]);
    const f = cleanFix(fix())!;
    const once = withFixNote('The cart breaks on Pay.', f)!;
    expect(once).toMatch(/^The cart breaks on Pay\.\n\n---\n\n\*\*Fixed by your coding agent\*\*/);
    expect(once).toContain(fixStamp(f));
    expect(once).toContain('- `src/a.ts`');
    expect(withFixNote(once, f)).toBeNull();
    expect(withFixNote('', f)!.startsWith('**Fixed by your coding agent**')).toBe(true);
  });
});
