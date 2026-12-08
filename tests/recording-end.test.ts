// Why a recording ended (PLAN-qa-workflow P0, owner's H14): the reason travels
// from the recorder to the ticket, the issue text and the agent.
import { describe, it, expect } from 'vitest';
import { endReasonText, isEndReason, RECORDING_LIMIT_S } from '../src/recording-end';
import { msLeftInRecording } from '../src/video-recorder';
import { generateGitHubIssue } from '../src/github-issue';
import { generateJiraTicket } from '../src/jira-issue';
import type { BugReport } from '../src/types';

describe('recording end reasons', () => {
  it('knows its reasons and nothing else', () => {
    for (const r of ['share-ended', 'tab-closed', 'recorder-closed', 'time-limit', 'error']) expect(isEndReason(r)).toBe(true);
    expect(isEndReason('stopped')).toBe(false);
    expect(isEndReason(undefined)).toBe(false);
  });

  it('says it in words a tester understands', () => {
    expect(endReasonText('share-ended')).toMatch(/Stop sharing/);
    expect(endReasonText('tab-closed')).toMatch(/tab was closed/);
    expect(RECORDING_LIMIT_S).toBe(600);
    expect(endReasonText('time-limit')).toBe("The recording stopped at TraceBug's 10-minute limit.");
    expect(endReasonText('time-limit', 2)).toMatch(/2-minute/);
  });

  it('counts the limit from when the recording started, not from this page (H14)', () => {
    const start = 1_000_000;
    expect(msLeftInRecording(start, start)).toBe(600_000);
    // A page loaded 7 minutes into the recording gets 3 minutes, not a fresh 10.
    expect(msLeftInRecording(start, start + 7 * 60_000)).toBe(3 * 60_000);
    expect(msLeftInRecording(start, start + 11 * 60_000)).toBe(0);
    // No start known (or a clock that went backwards): the full limit, never negative.
    expect(msLeftInRecording(0, start)).toBe(600_000);
    expect(msLeftInRecording(start + 5000, start)).toBe(600_000);
  });

  it('goes into the GitHub and Jira text with the recording', () => {
    const report = {
      title: 'T', severity: 'low', summary: '', steps: '', sessionSteps: [], annotations: [], consoleErrors: [], networkErrors: [],
      timeline: [], screenshots: [], environment: { browser: 'Chrome', browserVersion: '131', os: 'Win', viewport: '1x1', deviceType: 'desktop', url: 'https://a.test/' },
      session: { sessionId: 'sess_1234567890' }, rootCause: { hint: '', confidence: 'low' },
      video: { url: 'blob:x', durationMs: 600000, mimeType: 'video/webm', sizeBytes: 1000, comments: [], startedAt: 1, endReason: 'time-limit' },
    } as unknown as BugReport;
    expect(generateGitHubIssue(report)).toContain("10-minute limit");
    expect(generateJiraTicket(report).description).toContain("10-minute limit");
  });
});
