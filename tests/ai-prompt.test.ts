import { describe, it, expect } from 'vitest';
import { generateAIPrompt } from '../src/exporters/ai-prompt';
import type { BugReport } from '../src/types';

const report = (networkErrors: Array<Record<string, unknown>>) =>
  ({ title: 'Checkout fails', networkErrors, networkRequests: [] }) as unknown as BugReport;

describe('generateAIPrompt network failures', () => {
  it('leaves failed page assets out and says how many were omitted', () => {
    const prompt = generateAIPrompt(report([
      { method: '', url: 'http://localhost:3000/favicon.ico', status: 404 },
      { method: 'POST', url: 'http://localhost:3000/api/orders', status: 500 },
    ]));
    expect(prompt).toContain('POST http://localhost:3000/api/orders → 500');
    expect(prompt).not.toContain('favicon.ico');
    expect(prompt).toContain('1 failed page-asset or analytics request, e.g. favicon, images or telemetry, omitted');
  });

  it("includes the reporter's edited description when given, and nothing when not", () => {
    const withNotes = generateAIPrompt(report([]), { reporterNotes: 'Expected 20% off with SAVE20 from the banner.' });
    expect(withNotes).toContain("## Reporter's description\nExpected 20% off with SAVE20 from the banner.");
    expect(generateAIPrompt(report([]))).not.toContain("Reporter's description");
  });

  it('adds no omission note when every failure is real', () => {
    const prompt = generateAIPrompt(report([{ method: 'GET', url: '/api/cart', status: 503 }]));
    expect(prompt).toContain('GET /api/cart → 503');
    expect(prompt).not.toContain('omitted');
  });
});

describe('network rows with no method', () => {
  it('say the method is unknown instead of a bare dash, and never guess GET', () => {
    const report = {
      title: 'x', networkErrors: [],
      networkRequests: [{ method: '', url: 'https://app.test/api/widgets/1', status: 200, duration: 5, timestamp: 1 }],
    } as unknown as BugReport;
    const md = generateAIPrompt(report);
    expect(md).toContain('- https://app.test/api/widgets/1 → 200 (method unknown)');
    expect(md).not.toMatch(/- — https/);
    expect(md).not.toContain('GET https://app.test/api/widgets/1');
  });

  it('a known method still leads the line', () => {
    const report = {
      title: 'x', networkErrors: [],
      networkRequests: [{ method: 'POST', url: 'https://app.test/api/save', status: 201, duration: 5, timestamp: 1 }],
    } as unknown as BugReport;
    expect(generateAIPrompt(report)).toContain('- POST https://app.test/api/save → 201\n');
  });
});

describe('repeated failures', () => {
  it('one endpoint retried is one line with a count', () => {
    const fail = (t: number) => ({ method: 'POST', url: `https://app.test/api/save?t=${t}`, status: 0, duration: 1, timestamp: t, response: 'Failed to fetch' });
    const report = { title: 'x', networkErrors: [fail(1), fail(2), fail(3)], networkRequests: [] } as unknown as BugReport;
    const md = generateAIPrompt(report);
    expect(md.match(/api\/save/g)?.length).toBe(1);
    expect(md).toContain('→ 0 (×3) — Failed to fetch');
  });
});
