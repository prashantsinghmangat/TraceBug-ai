// Record & Replay, Phase A + B: expected-result checks (src/checks.ts), their
// expect() lines in the generated spec, the ticket's add/remove helpers, the
// Actions/repro/timeline text, and the MCP hand-off (count, rules, prompt).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { generatePlaywrightTest } from '../src/exporters/playwright-test';
import {
  buildCheckEvent, describeCheckTarget, kindsFor, isSensitiveCheckTarget,
  suggestedExpected, addCheckForElement, setCheckEmitter, canAddChecks, describeCheck,
} from '../src/checks';
import { buildActionChips } from '../src/action-chips';
import { generateReproSteps } from '../src/repro-generator';
import { addSessionCheck, removeSessionCheck, appendEvent, getCachedSessions, clearAllSessions } from '../src/storage';
import { countSpecChecks, buildVerifyPrompt, PROMPT_DEFINITIONS, SPEC_RULES } from '../cli/mcp-server';
import type { BugReport, TraceBugEvent } from '../src/types';

function ev(type: TraceBugEvent['type'], data: Record<string, any>, ts: number, page = '/cart'): TraceBugEvent {
  return { id: 'e' + ts, sessionId: 's', projectId: 'p', type, page, timestamp: ts, data };
}

function report(events: TraceBugEvent[], overrides: Partial<BugReport> = {}): BugReport {
  return {
    title: 'Cart total wrong', summary: '', steps: '',
    environment: { url: 'https://shop.example.com/cart' },
    consoleErrors: [], networkErrors: [], networkRequests: [], sessionSteps: [],
    actionChips: [], clickedElement: null, rootCause: null, severity: 'high',
    priority: 'p1', annotations: [], screenshots: [], timeline: [],
    voiceTranscripts: [], context: {}, generatedAt: 1751790000000,
    session: { sessionId: 'sess-abc-123', projectId: 'p', createdAt: 0, updatedAt: 1, events, annotations: [] },
    ...overrides,
  } as unknown as BugReport;
}

const check = (kind: string, element: Record<string, any>, expected?: string) =>
  ({ element: { tag: 'div', label: 'Total', ...element }, check: expected === undefined ? { kind } : { kind, expected } });

describe('spec generator: expected-result checks', () => {
  it('emits one expect per check kind, in step order, before the original-bug assertion', () => {
    const spec = generatePlaywrightTest(report([
      ev('click', { element: { id: 'add' } }, 1),
      ev('assertion', check('contains', { id: 'total' }, '$40.00'), 2),
      ev('assertion', check('text', { testId: 'status' }, 'Paid'), 3),
      ev('assertion', check('value', { tag: 'input', name: 'qty', label: 'Qty' }, '2'), 4),
      ev('assertion', check('visible', { ariaLabel: 'Order placed' }), 5),
    ]))!;
    expect(spec).toContain(`await expect(page.locator('#total'), 'Check on "Total": text should contain "$40.00"').toContainText('$40.00');`);
    expect(spec).toContain(`await expect(page.getByTestId('status'), 'Check on "Total": text should be "Paid"').toHaveText('Paid');`);
    expect(spec).toContain(`await expect(page.locator('[name="qty"]').first(), 'Check on "Qty": value should be "2"').toHaveValue('2');`);
    expect(spec).toContain(`await expect(page.getByLabel('Order placed'), 'Check on "Total": should be visible').toBeVisible();`);
    expect(spec.indexOf("locator('#add').click()")).toBeLessThan(spec.indexOf("toContainText('$40.00')"));
    expect(spec.indexOf('toBeVisible()')).toBeLessThan(spec.indexOf('// Original bug is gone'));
    expect(countSpecChecks(spec)).toBe(4);
    expect(spec).toContain('// Expected-result checks: 4. Green means the original bug is gone AND');
  });

  it('says green only proves the original bug is gone when there are no checks', () => {
    const spec = generatePlaywrightTest(report([ev('click', { element: { id: 'go' } }, 1)]))!;
    expect(spec).toContain('// Expected-result checks: 0. Green only proves the original bug is gone');
    expect(countSpecChecks(spec)).toBe(0);
  });

  it('never locates a check by its own expected text; flags CSS-only locators', () => {
    const spec = generatePlaywrightTest(report([
      ev('click', { element: { id: 'go' } }, 1),
      ev('assertion', check('contains', { text: '$40.00', selector: 'main > div.total' }, '$40.00'), 2),
    ]))!;
    expect(spec).toContain("page.locator('main > div.total').first()");
    expect(spec).not.toContain("getByText('$40.00'");
    expect(spec).toContain('// CSS selector: may break if the page structure changes');
  });

  it('escapes quotes and newlines in expected values and labels', () => {
    const spec = generatePlaywrightTest(report([
      ev('click', { element: { id: 'go' } }, 1),
      ev('assertion', check('contains', { id: 'msg', label: "It's\ndone" }, "Don't stop"), 2),
    ]))!;
    expect(spec).toContain("toContainText('Don\\'t stop')");
    expect(spec).toContain(`// Expected behaviour (checked by the tester): "It's done" text should contain "Don't stop"`);
    expect(spec).toContain(`'Check on "It\\'s done": text should contain "Don\\'t stop"'`);
  });

  it('builds a spec from checks alone (open the page, check it)', () => {
    const spec = generatePlaywrightTest(report([ev('assertion', check('visible', { id: 'banner' }), 1)]));
    expect(spec).toContain("expect(page.locator('#banner')");
  });

  it('skips malformed checks (unknown kind, missing value, no locator)', () => {
    const spec = generatePlaywrightTest(report([
      ev('click', { element: { id: 'go' } }, 1),
      ev('assertion', check('bogus', { id: 'a' }, 'x'), 2),
      ev('assertion', check('contains', { id: 'b' }), 3),
      ev('assertion', { element: {}, check: { kind: 'visible' } }, 4),
    ]))!;
    expect(countSpecChecks(spec)).toBe(0);
  });

  it('warns when the flow clicks something destructive', () => {
    const spec = generatePlaywrightTest(report([ev('click', { element: { tag: 'button', text: 'Delete account' } }, 1)]))!;
    expect(spec).toContain("WARNING: this flow clicks 'Delete account'");
    const safe = generatePlaywrightTest(report([ev('click', { element: { tag: 'button', text: 'Payment history' } }, 1)]))!;
    expect(safe).not.toContain('WARNING');
  });
});

describe('checks: building and privacy', () => {
  it('refuses a value check on a sensitive field and an empty expected value', () => {
    const el = { tag: 'input', label: 'Password' };
    expect(buildCheckEvent(el, 'value', 'hunter2', true)).toBeNull();
    expect(buildCheckEvent(el, 'visible', '', true)).not.toBeNull();
    expect(buildCheckEvent({ tag: 'div', label: 'x' }, 'contains', '   ')).toBeNull();
    expect(buildCheckEvent({ tag: 'div', label: 'x' }, 'bogus' as any, 'y')).toBeNull();
  });

  it('drops the expected value for "visible" and caps long values', () => {
    expect(buildCheckEvent({ tag: 'div', label: 'x' }, 'visible', 'ignored')!.check).toEqual({ kind: 'visible' });
    const long = buildCheckEvent({ tag: 'div', label: 'x' }, 'contains', 'a'.repeat(500))!;
    expect((long.check as any).expected.length).toBe(200);
  });

  it('scrubs token shapes out of expected text', () => {
    const data = buildCheckEvent({ tag: 'div', label: 'Key' }, 'contains', 'key ghp_abcdefghijklmnopqrstuvwxyz0123456789')!;
    expect((data.check as any).expected).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  });

  it('offers kinds by element; a password field offers only "visible"', () => {
    document.body.innerHTML = `
      <label for="pw">Password</label><input id="pw" type="password" value="hunter2">
      <input id="qty" name="qty" value="2"><p id="t" data-testid="total">Total: $40.00</p>`;
    const pw = document.getElementById('pw')!;
    expect(isSensitiveCheckTarget(pw)).toBe(true);
    expect(kindsFor(pw)).toEqual(['visible']);
    expect(suggestedExpected(pw, 'value')).toBe('');
    expect(kindsFor(document.getElementById('qty')!)).toEqual(['value', 'visible']);
    expect(kindsFor(document.getElementById('t')!)).toEqual(['contains', 'text', 'visible']);
    const d = describeCheckTarget(document.getElementById('t')!);
    expect(d).toMatchObject({ tag: 'p', id: 't', testId: 'total', text: 'Total: $40.00', label: 'Total: $40.00' });
    expect(describeCheckTarget(pw).label).toBe('Password');
  });

  it('adds to the live capture only while an emitter is wired', () => {
    document.body.innerHTML = `<p id="t">Total: $40.00</p>`;
    const got: Array<[string, any]> = [];
    setCheckEmitter(null);
    expect(canAddChecks()).toBe(false);
    expect(addCheckForElement(document.getElementById('t')!, 'contains')).toBe(false);
    setCheckEmitter((type, data) => got.push([type, data]));
    expect(addCheckForElement(document.getElementById('t')!, 'contains')).toBe(true);
    setCheckEmitter(null);
    expect(got).toHaveLength(1);
    expect(got[0][0]).toBe('assertion');
    expect(got[0][1].check).toEqual({ kind: 'contains', expected: 'Total: $40.00' });
  });
});

describe('checks in the ticket, repro steps and Actions tab', () => {
  beforeEach(() => { localStorage.clear(); clearAllSessions(); });
  afterEach(() => { localStorage.clear(); clearAllSessions(); });

  it('adds a check after the last event and removes only assertion events', () => {
    appendEvent('s1', ev('click', { element: { id: 'go' } }, 1000), 500, 50);
    const added = addSessionCheck('s1', check('contains', { id: 'total' }, '$40'))!;
    expect(added.type).toBe('assertion');
    expect(added.timestamp).toBeGreaterThan(1000);
    expect(removeSessionCheck('s1', 'e1000')).toBe(false); // a recorded step is evidence
    expect(removeSessionCheck('s1', added.id)).toBe(true);
    expect(getCachedSessions().find((s) => s.sessionId === 's1')!.events.map((e) => e.type)).toEqual(['click']);
    expect(addSessionCheck('missing', check('visible', { id: 'x' }))).toBeNull();
  });

  it('shows a removable Check chip and an "Expected:" repro step', () => {
    const events = [ev('click', { element: { id: 'go', text: 'Go' } }, 1), ev('assertion', check('contains', { id: 'total' }, '$40'), 2)];
    const chip = buildActionChips(events).find((c) => c.kind === 'check')!;
    expect(chip).toMatchObject({ verb: 'Check', target: 'Total', detail: 'text contains "$40"', eventId: 'e2' });
    const { reproSteps } = generateReproSteps(events, '', undefined, false) as any;
    expect(String(reproSteps)).toContain('Expected: "Total" text contains "$40"');
    expect(describeCheck(check('visible', { label: 'Toast' }))).toBe('"Toast" is visible');
  });
});

describe('MCP hand-off (Phase B)', () => {
  it('lists the verify_with_test prompt with the rules', () => {
    expect(PROMPT_DEFINITIONS.map((p) => p.name)).toContain('verify_with_test');
    const text = buildVerifyPrompt('cart-total.html');
    expect(text).toContain('cart-total.html');
    expect(text).toContain('get_playwright_test');
    for (const r of SPEC_RULES) expect(text).toContain(r);
    expect(text).toMatch(/Never weaken, skip or delete an assertion/);
  });
});
