// Why a recording ended (PLAN-qa-workflow P0, owner's H14): the reason travels
// from the recorder to the ticket, the issue text and the agent.
import { describe, it, expect } from 'vitest';
import { endReasonText, isEndReason } from '../src/recording-end';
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
    expect(endReasonText('time-limit')).toBe("The recording stopped at TraceBug's 2-minute limit.");
    expect(endReasonText('time-limit', 10)).toMatch(/10-minute/);
  });

  it('goes into the GitHub and Jira text with the recording', () => {
    const report = {
      title: 'T', severity: 'low', summary: '', steps: '', sessionSteps: [], annotations: [], consoleErrors: [], networkErrors: [],
      timeline: [], screenshots: [], environment: { browser: 'Chrome', browserVersion: '131', os: 'Win', viewport: '1x1', deviceType: 'desktop', url: 'https://a.test/' },
      session: { sessionId: 'sess_1234567890' }, rootCause: { hint: '', confidence: 'low' },
      video: { url: 'blob:x', durationMs: 120000, mimeType: 'video/webm', sizeBytes: 1000, comments: [], startedAt: 1, endReason: 'time-limit' },
    } as unknown as BugReport;
    expect(generateGitHubIssue(report)).toContain("2-minute limit");
    expect(generateJiraTicket(report).description).toContain("2-minute limit");
  });
});
