// Screenshots taken during a capture are named on the step they followed, so
// an agent reading the steps knows which image shows which moment.
import { describe, it, expect } from 'vitest';
import { generateReproSteps } from '../src/repro-generator';
import { lastActionEvent } from '../src/screenshot';
import type { TraceBugEvent } from '../src/types';

let n = 0;
function ev(type: TraceBugEvent['type'], data: Record<string, any>, timestamp: number): TraceBugEvent {
  return { id: `e${n++}`, sessionId: 's', projectId: 'p', type, page: '/', timestamp, data };
}
const click = (text: string, t: number) => ev('click', { element: { tag: 'button', text } }, t);
const shot = (filename: string, timestamp: number) => ({ filename, timestamp });

describe('repro steps name the screenshot taken after each step', () => {
  const events = [click('Add', 1000), click('Pay', 2000), click('Close', 3000)];

  it('puts a shot on the last step at or before it', () => {
    const r = generateReproSteps(events, '', undefined, false, {
      screenshots: [shot('02_click_Pay.png', 2500)],
    });
    const lines = r.reproSteps.split('\n');
    expect(lines[1]).toBe('2. Click the "Pay" button → screenshot 02_click_Pay.png');
    expect(lines[0]).not.toContain('screenshot');
    expect(lines[2]).not.toContain('screenshot');
  });

  it('lists two shots after one step together, in time order', () => {
    const r = generateReproSteps(events, '', undefined, false, {
      screenshots: [shot('b.png', 3600), shot('a.png', 3100)],
    });
    expect(r.reproSteps.split('\n')[2]).toMatch(/→ screenshots a\.png, b\.png$/);
  });

  it('marks a shot taken before the first step as before it', () => {
    const r = generateReproSteps(events, '', undefined, false, { screenshots: [shot('01_manual_capture.png', 500)] });
    expect(r.reproSteps.split('\n')[0]).toContain('(screenshot 01_manual_capture.png taken before this step)');
  });

  it('a shot at the same moment as a step goes on that step', () => {
    const r = generateReproSteps(events, '', undefined, false, { screenshots: [shot('x.png', 1000)] });
    expect(r.reproSteps.split('\n')[0]).toMatch(/→ screenshot x\.png$/);
  });

  it('changes nothing without screenshots', () => {
    const plain = generateReproSteps(events, '', undefined, false).reproSteps;
    expect(generateReproSteps(events, '', undefined, false, { screenshots: [] }).reproSteps).toBe(plain);
    expect(plain).not.toContain('screenshot');
  });

  it('a shot after typing goes on the collapsed Type step', () => {
    const typing = [
      ev('input', { element: { tag: 'input', type: 'text', name: 'q', value: 'a', selector: '#q' } }, 1000),
      ev('input', { element: { tag: 'input', type: 'text', name: 'q', value: 'ab', selector: '#q' } }, 1100),
      click('Search', 2000),
    ];
    const r = generateReproSteps(typing, '', undefined, false, { screenshots: [shot('s.png', 1500)] });
    expect(r.reproSteps.split('\n')[0]).toMatch(/^1\. Type .*→ screenshot s\.png$/);
  });
});

describe('lastActionEvent', () => {
  it('skips network, logs and errors to find what the tester did', () => {
    const events = [
      click('Pay', 1000),
      ev('api_request', { request: { method: 'POST', statusCode: 500 } }, 1100),
      ev('console_error', { error: { message: 'x' } }, 1200),
    ];
    expect(lastActionEvent(events)?.data.element.text).toBe('Pay');
  });

  it('returns null with no actions', () => {
    expect(lastActionEvent([])).toBeNull();
    expect(lastActionEvent(null)).toBeNull();
    expect(lastActionEvent([ev('api_request', {}, 1)])).toBeNull();
  });
});

describe('screenshot names match the step', () => {
  it('a click on a multi-line card uses its first line, as the step does', async () => {
    const { buildEventLabel } = await import('../src/screenshot');
    const card = click('Bigg Boss\nS20 E88 BBHin Day 87 Much needed reunions', 1);
    expect(buildEventLabel(card)).toBe('click_Bigg Boss');
    expect(generateReproSteps([card], '', undefined, false).reproSteps).toContain('"Bigg Boss"');
  });
});

describe('a blocked analytics call is not the bug', () => {
  const api = (t: number) => ev('api_request', {
    request: { method: 'POST', url: `https://chatgpt.com/ces/v1/rgstr?k=x&t=${t}`, statusCode: 0, durationMs: 5 },
  }, t);
  const appApi = (t: number) => ev('api_request', {
    request: { method: 'POST', url: `https://app.test/api/save?t=${t}`, statusCode: 0, durationMs: 5 },
  }, t);

  it('Statsig proxied through the site itself counts as noise', async () => {
    const { isNoiseRequest } = await import('../src/url-hygiene');
    expect(isNoiseRequest('https://chatgpt.com/ces/v1/rgstr?k=client-x')).toBe(true);
    expect(isNoiseRequest('/ces/v1/rgstr')).toBe(true);
    expect(isNoiseRequest('https://app.test/api/register')).toBe(false);
  });

  it('a failure repeated with no action between is one step with a count', () => {
    const r = generateReproSteps([appApi(1), appApi(2), appApi(3), click('Retry', 4), appApi(5)], '', undefined, false);
    const lines = r.reproSteps.split('\n');
    expect(lines[0]).toBe('1. API call fails: POST /api/save... → Network Error (×3)');
    expect(lines[1]).toContain('Click the "Retry"');
    expect(lines[2]).toBe('3. API call fails: POST /api/save... → Network Error');
  });

  it('noise failures are left out of the steps entirely', () => {
    const r = generateReproSteps([api(1), api(2)], '', undefined, false);
    expect(r.reproSteps).not.toContain('rgstr');
  });
});

describe('page names skip IDs', () => {
  it('a UUID, a long number and a hash are dropped; a slug is kept', async () => {
    const { isIdSegment } = await import('../src/url-hygiene');
    expect(isIdSegment('6b1107e7-ad44-83ee-9bf4-fbc17acd3e68')).toBe(true);
    expect(isIdSegment('1271702387')).toBe(true);
    expect(isIdSegment('4f47dce07a1b2c')).toBe(true);
    expect(isIdSegment('bbhin-day-87-much-needed-reunions')).toBe(false);
    expect(isIdSegment('settings')).toBe(false);
    expect(isIdSegment('v2')).toBe(false);
  });

  it('a navigation step names the page without the ID', () => {
    const nav = ev('route_change', { from: '/', to: '/c/6b1107e7-ad44-83ee-9bf4-fbc17acd3e68' }, 1);
    expect(generateReproSteps([nav], '', undefined, false).reproSteps)
      .toBe('1. Navigate to C page (/c/6b1107e7-ad44-83ee-9bf4-fbc17acd3e68)');
  });
});

describe('root cause for a request that never completed', () => {
  it('status 0 is medium, and says what usually causes it', async () => {
    const { generateRootCauseHint } = await import('../src/report-builder');
    const rc = generateRootCauseHint({
      networkErrors: [{ method: 'POST', url: 'https://app.test/api/save', status: 0, duration: 1, timestamp: 1 }],
    } as never);
    expect(rc.confidence).toBe('medium');
    expect(rc.hint).toMatch(/ad blocker|offline|CORS/);
  });

  it('a server status stays high', async () => {
    const { generateRootCauseHint } = await import('../src/report-builder');
    const rc = generateRootCauseHint({
      networkErrors: [{ method: 'POST', url: 'https://app.test/api/save', status: 500, duration: 1, timestamp: 1 }],
    } as never);
    expect(rc.confidence).toBe('high');
  });
});
