// "Write it for me" (src/ai/ticket-writer.ts): the prompt from a capture, the
// model's answer back into the ticket's fields.
import { describe, it, expect } from 'vitest';
import { buildWriterPrompt, inlineWriterPrompt, parseWriterAnswer, writtenDescription, WRITER_SYSTEM_PROMPT } from '../src/ai/ticket-writer';
import type { BugReport } from '../src/types';

const report = {
  environment: { url: 'https://shop.test/checkout?token=abc' },
  sessionSteps: ['Typed "SAVE20" in Coupon', 'Clicked "Apply coupon"'],
  consoleErrors: [{ message: "TypeError: Cannot read properties of undefined (reading 'discount')" }],
  networkErrors: [{ method: 'POST', url: 'https://shop.test/api/orders?x=1', status: 404 }],
  annotations: [{ text: 'Total never changes', expected: 'Total drops 20%' }],
  voiceTranscripts: [{ text: 'the coupon does nothing' }],
} as unknown as BugReport;

describe('ticket writer', () => {
  it('builds a compact session: page path (no query), steps, errors, failed requests, notes', () => {
    const p = buildWriterPrompt(report);
    expect(p).toContain('Page: shop.test/checkout');
    expect(p).not.toContain('token=abc');
    expect(p).toContain('2. Clicked "Apply coupon"');
    expect(p).toContain("TypeError: Cannot read properties of undefined (reading 'discount')");
    expect(p).toContain('- POST /api/orders → 404');
    expect(p).toContain('Total never changes (expected: Total drops 20%)');
    expect(p).toContain('Tester said: the coupon does nothing');
    expect(inlineWriterPrompt(report).startsWith(WRITER_SYSTEM_PROMPT)).toBe(true);
  });

  it('reads the JSON answer, even wrapped in prose or a code fence; caps and cleans it', () => {
    const w = parseWriterAnswer('Sure!\n```json\n{"title":"Coupon SAVE20 throws and the total never changes","steps":["1. Open checkout","Type SAVE20","Click Apply coupon"],"expected":"Total drops 20%.","actual":"TypeError reading discount; total unchanged."}\n```');
    expect(w).toEqual({
      title: 'Coupon SAVE20 throws and the total never changes',
      steps: ['Open checkout', 'Type SAVE20', 'Click Apply coupon'],
      expected: 'Total drops 20%.',
      actual: 'TypeError reading discount; total unchanged.',
    });
    expect(parseWriterAnswer('{"title":"x".repeat}')).toBeNull();
    expect(parseWriterAnswer('no json here')).toBeNull();
    expect(parseWriterAnswer('{"title":"","steps":["a"]}')).toBeNull();
    expect(parseWriterAnswer(`{"title":"${'t'.repeat(500)}","actual":"a"}`)!.title).toHaveLength(120);
  });

  it('writes the description as Markdown: numbered steps, expected, actual', () => {
    expect(writtenDescription({ title: 't', steps: ['A', 'B'], expected: 'E', actual: 'X' }))
      .toBe('**Steps to reproduce**\n\n1. A\n2. B\n\n**Expected:** E\n\n**Actual:** X');
  });
});
