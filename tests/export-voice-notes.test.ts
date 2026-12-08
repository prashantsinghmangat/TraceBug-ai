// Voice Notes reach the agent (dev.to feedback, 2026-12-01: "Claude Code and
// Codex can't open an MP4 and only ever see what lands as text").
//
// The npm SDK's Voice Note already turned speech into text, and that text
// reached GitHub/Jira/PDF, but not the exported .html, so `npx tracebug mcp`
// never saw it. End to end here: real export → file on disk → get_bug_report.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildReplayBlob } from '../src/exporters/html-replay';
import { toolGetBugReport } from '../cli/mcp-server';
import type { BugReport } from '../src/types';

const AT = Date.UTC(2026, 11, 1, 10, 0, 0);

function report(voiceTranscripts: Array<{ id: string; timestamp: number; text: string; duration: number }>): BugReport {
  const env = {
    browser: 'Chrome', browserVersion: '150', os: 'Windows', viewport: '1440x900',
    screenResolution: '1440x900', language: 'en', timezone: 'UTC', userAgent: 'x',
    url: 'http://localhost/checkout', deviceType: 'desktop', connectionType: '4g', timestamp: 1,
  };
  return {
    title: 'Checkout fails', summary: '', steps: 'Click "Pay"', environment: env,
    consoleErrors: [], networkErrors: [], networkRequests: [], sessionSteps: [],
    actionChips: [], clickedElement: null, rootCause: null, severity: 'medium',
    priority: 'p2', annotations: [], screenshots: [], timeline: [],
    voiceTranscripts, context: {}, generatedAt: 1,
    session: { sessionId: 'sess-voice', projectId: 'p', createdAt: 0, updatedAt: 1, events: [], annotations: [], environment: env },
  } as unknown as BugReport;
}

async function exported(r: BugReport) {
  const html = await (await buildReplayBlob(r.session as never, r, {})).text();
  const json = /<script id="tb-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1];
  return { html, data: JSON.parse(json) };
}

let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-voice-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Voice Notes in the export', () => {
  it('embeds them structured, in order', async () => {
    const { data } = await exported(report([
      { id: 'v1', timestamp: AT, text: 'I clicked pay and nothing happened', duration: 4200 },
      { id: 'v2', timestamp: AT + 9000, text: 'expected the receipt page', duration: 2100 },
    ]));
    expect(data.voiceTranscripts).toEqual([
      { timestamp: AT, text: 'I clicked pay and nothing happened', durationMs: 4200 },
      { timestamp: AT + 9000, text: 'expected the receipt page', durationMs: 2100 },
    ]);
  });

  it('shows them to a person reading the file, under the description', async () => {
    const { data } = await exported(report([{ id: 'v1', timestamp: AT, text: ' nothing happened ', duration: 1000 }]));
    expect(data.description).toBe('Click "Pay"\n\n**Voice notes:**\n- "nothing happened"');
  });

  it('leaves a report without Voice Notes exactly as before', async () => {
    const { data } = await exported(report([]));
    expect(data.voiceTranscripts).toBeUndefined();
    expect(data.description).toBe('Click "Pay"');
  });
});

describe('Voice Notes over MCP', () => {
  it('get_bug_report returns them as untrusted voiceNotes and points the agent at them', async () => {
    const { html } = await exported(report([
      { id: 'v1', timestamp: AT, text: 'I clicked pay and nothing happened', duration: 4200 },
      { id: 'v2', timestamp: AT + 1, text: '   ', duration: 300 },
    ]));
    fs.writeFileSync(path.join(dir, 'voice.html'), html, 'utf8');
    const r = toolGetBugReport(dir, { file: 'voice.html' });
    expect(r.voiceNotes).toEqual([
      { at: '2026-12-01T10:00:00.000Z', durationMs: 4200, text: 'I clicked pay and nothing happened' },
    ]);
    expect(r.untrustedFields).toContain('voiceNotes');
    expect(r.investigationGuide.join(' ')).toContain('1 voice note in get_bug_report.voiceNotes');
  });

  it('returns an empty list, and no guide line, when there are none', async () => {
    const { html } = await exported(report([]));
    fs.writeFileSync(path.join(dir, 'silent.html'), html, 'utf8');
    const r = toolGetBugReport(dir, { file: 'silent.html' });
    expect(r.voiceNotes).toEqual([]);
    expect(r.investigationGuide.join(' ')).not.toContain('voice note');
  });
});
