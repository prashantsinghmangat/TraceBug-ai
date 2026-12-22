// ── Saved tests: a recorded session as replayable steps (ADR 013) ──────────
// A saved test is the session's actions and checks, in order, in a form the
// Replay engine runs with real input and the user can read and edit. Same
// event rules as the Playwright export (src/exporters/playwright-test.ts):
// typing collapsed per field, a masked value never copied, checks located by
// structure rather than by the text they expect.

import type { TraceBugEvent, StoredSession } from "./types";
import type { CheckKind } from "./checks";
import { collapseTyping } from "./repro-generator";
import { DESTRUCTIVE_RE } from "./exporters/playwright-test";
import { looksGeneratedId } from "./stable-id";
import { routePattern } from "./route-pattern";

export type TestStepKind = "click" | "type" | "check" | "uncheck" | "select" | "assert" | "navigate" | "wait_url";

/** How to find an element again: what the collectors captured about it. */
export interface TestLocator {
  tag?: string;
  text?: string;
  id?: string;
  testId?: string;
  ariaLabel?: string;
  role?: string;
  name?: string;
  type?: string;
  selector?: string;
  label?: string;
}

export interface TestStep {
  kind: TestStepKind;
  /** What the review list shows: `Click "Pay"`, `Type in "Email"`. */
  label: string;
  target?: TestLocator;
  /** Typed text / option label. Absent when askAtRun. */
  value?: string;
  /** The value was masked at capture (password, token…): asked at each run, never stored. */
  askAtRun?: boolean;
  assert?: { kind: CheckKind; expected?: string };
  /** navigate: full URL on the test's site. wait_url: the path the page should reach. */
  url?: string;
  /** click: where in the element the tester clicked (px from its top-left). Replay clicks there, not the middle. */
  at?: { x: number; y: number };
}

export interface SavedTest {
  id: string;
  name: string;
  origin: string;
  startUrl: string;
  steps: TestStep[];
  fromSessionId?: string;
  /** Tickets the tester linked this test to in Home (set only from Home). */
  ticketIds?: string[];
  /** The bug the recording caught; a replay or the exported spec fails while it still happens. */
  failure?: { kind: "network" | "console"; needle: string; display: string };
  createdAt?: number;
  updatedAt?: number;
  lastRun?: { id: string; result: "passed" | "failed" | "stopped" | "error"; startedAt: number; durationMs: number; failedStep?: number };
}

const REDACTED = "[REDACTED]";
/** A page change this soon after a click or submit was caused by it: replay
 *  waits for it instead of navigating (navigating again would reload). */
const CAUSED_NAV_MS = 3000;
const LOCATOR_KEYS: (keyof TestLocator)[] = ["tag", "text", "id", "testId", "ariaLabel", "role", "name", "type", "selector", "label"];

function clean(s: string | undefined): string {
  return (s || "").replace(/\s+/g, " ").trim();
}

function firstLine(s: string | undefined): string {
  return clean((s || "").trim().split("\n")[0]).slice(0, 60);
}

function locatorOf(el: Record<string, unknown> | undefined): TestLocator | null {
  if (!el) return null;
  const out: TestLocator = {};
  for (const k of LOCATOR_KEYS) {
    const v = el[k];
    // An id the page makes up on each load would never find the element again.
    if (k === "id" && looksGeneratedId(v as string)) continue;
    if (typeof v === "string" && v) out[k] = v.slice(0, 300);
  }
  return Object.keys(out).length ? out : null;
}

/** What to call an element in a step label. */
export function nameOf(loc: TestLocator | undefined): string {
  if (!loc) return "element";
  return firstLine(loc.label || loc.ariaLabel || loc.text) || loc.name || (loc.id ? "#" + loc.id : "") || loc.tag || "element";
}

/** What the review list shows for a step; rebuilt after every edit. */
export function stepLabel(s: Omit<TestStep, "label">): string {
  const el = nameOf(s.target);
  const v = (s.value || "").slice(0, 40);
  switch (s.kind) {
    case "click": return `Click "${el}"`;
    case "type": return s.askAtRun ? `Type in "${el}" (asked at run)` : `Type "${v}" in "${el}"`;
    case "check": return `Check "${el}"`;
    case "uncheck": return `Uncheck "${el}"`;
    case "select": return s.askAtRun ? `Select in "${el}" (asked at run)` : `Select "${v}" in "${el}"`;
    case "navigate": { let p = s.url || "/"; try { p = new URL(p).pathname; } catch { /* path */ } return `Go to ${p}`; }
    case "wait_url": return `Wait for ${s.url || "/"}`;
    case "assert": {
      const e = s.assert?.expected;
      switch (s.assert?.kind) {
        case "contains": return `Check "${el}" contains "${e}"`;
        case "text": return `Check "${el}" is "${e}"`;
        case "value": return `Check "${el}" value is "${e}"`;
        case "url": return `Check the page is ${e}`;
        default: return `Check "${el}" is visible`;
      }
    }
  }
  return s.kind;
}

function step(s: Omit<TestStep, "label">): TestStep {
  return { ...s, label: stepLabel(s) };
}

/**
 * The session's events as test steps. `origin` is the test's site: a page
 * change the tester made themselves (typed a URL, followed a bookmark) becomes
 * a navigate step on it; one caused by a click becomes a wait.
 */
export function stepsFromEvents(events: TraceBugEvent[], origin: string): TestStep[] {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const steps: TestStep[] = [];
  const typed = new Map<string, string>();
  let lastActionAt = -Infinity;
  let page = sorted[0]?.page || "";
  const push = (s: TestStep) => {
    const prev = steps[steps.length - 1];
    if (prev && prev.kind === s.kind && prev.label === s.label && prev.value === s.value && s.kind === "click") return; // rage/double click
    steps.push(s);
  };

  const actions = collapseTyping(sorted);
  const sameEl = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) =>
    !!a && !!b && ((!!a.selector && a.selector === b.selector) || (!!a.id && a.id === b.id) || (!!a.name && a.name === b.name));
  // A click on a checkbox or radio is followed by its own input event, which
  // becomes the check / uncheck step: the click would toggle it a second time.
  const togglesBox = (i: number) => {
    const el = actions[i].data?.element as Record<string, unknown> | undefined;
    for (let j = i + 1; j < actions.length && actions[j].timestamp - actions[i].timestamp < 1000; j++) {
      const n = actions[j];
      const nel = n.data?.element as Record<string, unknown> | undefined;
      if (n.type === "input" && (nel?.type === "checkbox" || nel?.type === "radio")) return sameEl(el, nel) || el?.tag === "label";
      if (n.type === "click") return false;
    }
    return false;
  };

  for (let idx = 0; idx < actions.length; idx++) {
    const ev = actions[idx];
    // A page change: route_change (SPA) or a new page's first event (full load).
    if (ev.page && ev.page !== page) {
      const path = ev.page;
      // Back/Forward or a key (Escape) moved the page, not the last click:
      // replay goes there instead of waiting for a click that never leads there.
      const notByClick = ev.type === "route_change" && (ev.data?.via === "popstate" || ev.data?.via === "key");
      if (!notByClick && ev.timestamp - lastActionAt <= CAUSED_NAV_MS) {
        // Two page changes from one action is a redirect (/configuration ->
        // /configuration/general): wait for where it lands, not the hop.
        // A record id in the path (/orders/LS-24556) waits for the route
        // (/orders/*): the next run creates other records (testbed D9).
        const prev = steps[steps.length - 1];
        const route = routePattern(path);
        if (prev && prev.kind === "wait_url") steps[steps.length - 1] = step({ kind: "wait_url", url: route });
        else steps.push(step({ kind: "wait_url", url: route }));
      } else {
        steps.push(step({ kind: "navigate", url: origin + path }));
      }
      page = path;
    }
    const el = (ev.data?.element || undefined) as Record<string, unknown> | undefined;
    switch (ev.type) {
      case "click": {
        const target = locatorOf(el);
        // A click TraceBug can't name isn't replayed, so a page change after it
        // must not be pinned on the click before: that becomes a "Go to" step.
        if (!target) { lastActionAt = -Infinity; break; }
        if (togglesBox(idx)) break;
        // Fields the clicked button acts on, filled before the capture began.
        for (const f of (ev.data?.fields || []) as Array<{ name: string; value: string; selector?: string; label?: string }>) {
          // Already typed in a step: same name, same field (selector) or same label. A field with no
          // name attribute is named by its label here, so the name alone missed it (testbed D2/D12).
          if (!f?.name || [f.name, f.selector && "sel:" + f.selector, f.label && "label:" + f.label].some((k) => k && typed.get(k) === f.value)) continue;
          const fieldTarget: TestLocator = { name: f.name, ...(f.selector ? { selector: f.selector } : {}), ...(f.label ? { label: f.label.slice(0, 60) } : {}) };
          steps.push(f.value === REDACTED
            ? step({ kind: "type", target: fieldTarget, askAtRun: true })
            : step({ kind: "type", target: fieldTarget, value: f.value }));
          typed.set(f.name, f.value);
        }
        const at = el?.clickAt as { x?: unknown; y?: unknown } | undefined;
        const spot = at && typeof at.x === "number" && typeof at.y === "number" && isFinite(at.x) && isFinite(at.y)
          ? { at: { x: Math.max(0, Math.round(at.x)), y: Math.max(0, Math.round(at.y)) } } : {};
        push(step({ kind: "click", target, ...spot }));
        lastActionAt = ev.timestamp;
        break;
      }
      case "input": {
        const target = locatorOf(el);
        if (!target) break;
        const value = typeof el?.value === "string" ? el.value : "";
        if (target.type === "checkbox" || target.type === "radio") {
          steps.push(step({ kind: value !== "unchecked" ? "check" : "uncheck", target }));
        } else if (value === REDACTED) {
          steps.push(step({ kind: "type", target, askAtRun: true }));
        } else if (value) {
          steps.push(step({ kind: "type", target, value }));
          if (target.name) typed.set(target.name, value);
          if (target.selector) typed.set("sel:" + target.selector, value);
          if (target.label) typed.set("label:" + target.label, value);
        }
        lastActionAt = ev.timestamp;
        break;
      }
      case "select_change": {
        const target = locatorOf(el);
        const option = firstLine(typeof el?.selectedText === "string" ? el.selectedText : "");
        if (!target || !option) break;
        steps.push(step({ kind: "select", target, value: option }));
        lastActionAt = ev.timestamp;
        break;
      }
      case "form_submit":
        lastActionAt = ev.timestamp;
        break;
      case "assertion": {
        const target = locatorOf(el);
        const check = (ev.data?.check || {}) as { kind?: CheckKind; expected?: string };
        if (!target || !check.kind) break;
        if (check.kind !== "visible" && !check.expected) break;
        steps.push(step({
          kind: "assert",
          target,
          assert: check.kind === "visible" ? { kind: "visible" } : { kind: check.kind, expected: check.expected },
        }));
        break;
      }
    }
  }
  // A trailing wait with nothing after it proves nothing on its own.
  while (steps.length && steps[steps.length - 1].kind === "wait_url" && steps.length > 1) steps.pop();
  return steps;
}

/** A new saved test from a captured session, or null when it has nothing to replay. */
export function testFromSession(session: StoredSession, now = Date.now(), failure?: { kind: string; needle: string; display: string }): SavedTest | null {
  const events = session.events || [];
  let origin = "";
  try { origin = new URL(session.environment?.url || "").origin; } catch { /* no URL */ }
  if (!origin || origin === "null") return null;
  const steps = stepsFromEvents(events, origin);
  if (!steps.some((s) => s.kind !== "wait_url" && s.kind !== "navigate")) return null;
  const firstPage = events.slice().sort((a, b) => a.timestamp - b.timestamp)[0]?.page || "/";
  const firstClick = steps.find((s) => s.kind === "click");
  // Keep the page's query (?wcmmode=disabled, ?lang=fr): the same path without it can be a different page.
  // Not when a value was masked at capture: "[REDACTED]" would load something else.
  let startUrl = origin + firstPage;
  try {
    const env = new URL(session.environment?.url || "");
    if (env.origin === origin && env.pathname === firstPage && env.search && !/REDACTED/i.test(env.search)) startUrl = origin + firstPage + env.search;
  } catch { /* keep the path */ }
  return {
    id: "tst_" + now.toString(36) + Math.random().toString(36).slice(2, 8),
    name: firstClick ? `${firstClick.label} on ${firstPage}` : `Test on ${firstPage}`,
    origin,
    startUrl,
    steps,
    fromSessionId: session.sessionId,
    ...(failure && (failure.kind === "network" || failure.kind === "console") && failure.needle
      ? { failure: { kind: failure.kind, needle: failure.needle, display: failure.display } } : {}),
  };
}

/** How many steps are checks, and how many values are asked at each run. */
export function testCounts(steps: TestStep[]): { steps: number; checks: number; asked: number } {
  return {
    steps: steps.length,
    checks: steps.filter((s) => s.kind === "assert").length,
    asked: steps.filter((s) => s.askAtRun).length,
  };
}

/** True when the steps still do something a replay can run (not only waits). */
export function hasActions(steps: TestStep[]): boolean {
  return steps.some((s) => s.kind !== "wait_url" && s.kind !== "navigate" && s.kind !== "assert");
}

/** The steps without step `i`. */
export function removeStep(steps: TestStep[], i: number): TestStep[] {
  return steps.filter((_, j) => j !== i);
}

/** Step `i` with a new typed value, or marked asked at run (the value is then dropped). */
export function editStepValue(steps: TestStep[], i: number, patch: { value?: string; askAtRun?: boolean }): TestStep[] {
  return steps.map((s, j) => {
    if (j !== i || (s.kind !== "type" && s.kind !== "select")) return s;
    const next: Omit<TestStep, "label"> = { kind: s.kind, target: s.target };
    const ask = patch.askAtRun ?? s.askAtRun ?? false;
    if (ask) next.askAtRun = true;
    else next.value = patch.value ?? s.value ?? "";
    return step(next);
  });
}

/** The first step label that changes real data (Pay, Delete, Send…), or null:
 *  Replay asks before running such a test (ADR 013 rule 4). */
export function destructiveStep(steps: TestStep[]): string | null {
  for (const s of steps) {
    if (s.kind === "click" && DESTRUCTIVE_RE.test(nameOf(s.target))) return s.label;
  }
  return null;
}

// The locator resolver lives on its own so the Replay worker bundle can use it
// without the report code (src/replay/engine.ts).
export { resolveTarget } from "./locator";

/** A start page typed by the tester, as a full URL on the test's site, or null.
 *  A path ("/cart") is read against the site. Replay and the store refuse
 *  anything else, so the review says so before saving. */
export function startUrlOnSite(input: string, origin: string): string | null {
  const v = input.trim();
  if (!v) return null;
  try {
    const u = new URL(v, origin + "/");
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin === origin ? u.href : null;
  } catch {
    return null;
  }
}

// ── A step added by hand in Home ────────────────────────────────────────────
export type ManualKind = "click" | "type" | "select" | "check" | "uncheck" | "contains" | "visible" | "url" | "navigate" | "wait_url";

/** Does the tester's "element" text look like a CSS selector rather than the words on the element? */
export function looksLikeSelector(s: string): boolean {
  const t = s.trim();
  // #id, .class, [attr], a > b, or tag.class / tag:pseudo with no spaces ("Total." stays words).
  return /^[#.[][\w-]/.test(t) || /\S\s*>\s*\S/.test(t) || (!/\s/.test(t) && /^[a-z][a-z0-9-]*[.:][\w-]/i.test(t));
}

/**
 * A step from Home's "Add a step" form, or an error to show. `element` is a CSS selector (`#save`, `button.primary`)
 * or the words on the element (its text, or a field's label or name); `value` is the text to type, option, the text a
 * check expects, or the page for navigate / wait.
 */
export function manualStep(kind: ManualKind, element: string, value: string, origin: string): TestStep | { error: string } {
  const el = element.trim();
  const v = value.trim();
  if (kind === "navigate" || kind === "wait_url" || kind === "url") {
    if (!v) return { error: "Enter the page, such as /checkout." };
    let u: URL;
    try { u = new URL(v, origin + "/"); } catch { return { error: "That isn't a page address." }; }
    if (u.origin !== origin) return { error: `The page must be on ${origin}.` };
    if (kind === "url") return step({ kind: "assert", assert: { kind: "url", expected: u.pathname } });
    return kind === "navigate" ? step({ kind: "navigate", url: u.href }) : step({ kind: "wait_url", url: u.pathname });
  }
  if (!el) return { error: "Say which element: a CSS selector such as #save, or the words on it." };
  const field = kind === "type" || kind === "select";
  const target: TestLocator = looksLikeSelector(el) ? { selector: el.slice(0, 300), label: el.slice(0, 60) }
    : field ? { ariaLabel: el.slice(0, 300), name: el.slice(0, 300) } : { text: el.slice(0, 300) };
  switch (kind) {
    case "click": case "check": case "uncheck": return step({ kind, target });
    case "type": return step({ kind: "type", target, value: value.slice(0, 2000) });
    case "select":
      if (!v) return { error: "Enter the option to pick." };
      return step({ kind: "select", target, value: v.slice(0, 2000) });
    case "contains":
      if (!v) return { error: "Enter the text the element should contain." };
      return step({ kind: "assert", target, assert: { kind: "contains", expected: v.slice(0, 2000) } });
    case "visible": return step({ kind: "assert", target, assert: { kind: "visible" } });
  }
  return { error: "Pick what the step does." };
}

/** `steps` with `s` inserted after index `after` (-1: first; past the end: last). */
export function insertStep(steps: TestStep[], s: TestStep, after: number): TestStep[] {
  const at = Math.max(0, Math.min(steps.length, after + 1));
  return [...steps.slice(0, at), s, ...steps.slice(at)];
}
