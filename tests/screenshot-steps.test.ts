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
