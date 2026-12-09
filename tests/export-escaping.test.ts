// Audit 2026-12-09: page text in the exported .html must never end the data
// block early ("</script >" is an end tag too) or break out of a quoted
// attribute in the viewer (console rows put it in data-search="…").
import { describe, it, expect } from 'vitest';
import { buildReplayBlob } from '../src/exporters/html-replay';
import type { BugReport } from '../src/types';

const env = {
  browser: 'Chrome', browserVersion: '157', os: 'Windows', viewport: '1600x732',
  screenResolution: '1600x732', language: 'en', timezone: 'UTC', userAgent: 'x',
  url: 'http://localhost/r/x', deviceType: 'desktop', connectionType: '4g', timestamp: 1,
};
const nasty = ['</script ><img src=x onerror=alert(1)>', '</SCRIPT\t>', '<!--<script>', 'x" onmouseover="alert(2)'];
const report = {
  title: nasty[0], summary: '', steps: '', environment: env,
  consoleErrors: nasty.map((message, i) => ({ message, timestamp: i + 1 })), networkErrors: [],
  networkRequests: [], sessionSteps: [], actionChips: [], clickedElement: null, rootCause: null,
  severity: 'medium', priority: 'p2', annotations: [], screenshots: [], timeline: [],
  voiceTranscripts: [], context: {}, generatedAt: 1,
  session: { sessionId: 'sess-1234', projectId: 'p', createdAt: 0, updatedAt: 1, events: [], annotations: [], environment: env },
} as unknown as BugReport;

describe('exported .html escaping', () => {
  it('keeps every "<" of page text out of the data block, and reads it back unchanged', async () => {
    const html = await (await buildReplayBlob(report.session as never, report, {})).text();
    const start = html.indexOf('<script id="tb-data" type="application/json">');
    const body = html.slice(start + '<script id="tb-data" type="application/json">'.length);
    const json = body.slice(0, body.indexOf('</script>'));
    expect(json).not.toContain('<');
    const data = JSON.parse(json);
    expect(data.meta.title).toBe(nasty[0]);
  });

  it('ships a CSP that blocks every remote load when the file is opened (A-14)', async () => {
    const html = await (await buildReplayBlob(report.session as never, report, {})).text();
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] || '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("img-src data: blob:");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toMatch(/https?:|\*/);
  });

  it('the viewer escapes quotes in what it puts into attributes', async () => {
    const html = await (await buildReplayBlob(report.session as never, report, {})).text();
    expect(html).toContain('.replace(/"/g, "&quot;").replace(/\'/g, "&#39;")');
  });
});
