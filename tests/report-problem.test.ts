// Home → Help → Report a problem: the prefilled issue and email, nothing sent by TraceBug.
import { describe, it, expect } from 'vitest';
import { problemIssueUrl, problemMailto, problemTitle, ISSUE_URL, SUPPORT_EMAIL } from '../src/home/report-problem';

describe('report a problem', () => {
  const p = { what: 'Save Ticket says Saved\nbut Home is empty', expected: 'The ticket in Home', diagnostics: 'TraceBug 2.0.0 · Chrome 131' };

  it('prefills a GitHub issue on the TraceBug repo: title, both answers, diagnostics folded', () => {
    const u = new URL(problemIssueUrl(p));
    expect(u.origin + u.pathname).toBe(ISSUE_URL);
    expect(u.searchParams.get('title')).toBe('Save Ticket says Saved but Home is empty');
    const body = u.searchParams.get('body')!;
    expect(body).toContain('**What happened?**\n\nSave Ticket says Saved\nbut Home is empty');
    expect(body).toContain('<details><summary>Diagnostics</summary>');
    expect(body).toContain('TraceBug 2.0.0 · Chrome 131');
  });

  it('stays within what GitHub and mail apps take', () => {
    const big = { what: 'x', expected: '', diagnostics: 'd'.repeat(20000) };
    expect(problemIssueUrl(big).length).toBeLessThan(8000 * 3);
    expect(decodeURIComponent(new URL(problemIssueUrl(big)).searchParams.get('body')!).length).toBeLessThanOrEqual(6000);
    const mail = problemMailto(big);
    expect(mail.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
    expect(decodeURIComponent(mail.split('&body=')[1]).length).toBeLessThanOrEqual(1700);
  });

  it('leaves diagnostics out when the user unticks them; a blank title has a default', () => {
    expect(new URL(problemIssueUrl({ ...p, diagnostics: '' })).searchParams.get('body')).not.toContain('Diagnostics');
    expect(problemTitle('   ')).toBe('Problem report');
  });
});
