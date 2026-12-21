// ── Replay engine (ADR 013) ────────────────────────────────────────────────
// Runs a saved test's steps in a real tab through the Chrome DevTools Protocol:
// trusted mouse clicks (Input.dispatchMouseEvent), real typing
// (Input.insertText), checks evaluated in the page. The worker owns the tab
// and the debugger attachment and hands this module a `Cdp`; tests hand it a
// fake. Nothing here touches the DOM or chrome.* directly.
//
// A step waits up to STEP_TIMEOUT_MS for its element (found, visible, enabled,
// not covered), like Playwright's auto-waiting; a check is retried for
// CHECK_TIMEOUT_MS. After every action the page gets to finish loading and go
// quiet on the network. A run fails at the first step that can't be done or
// check that doesn't hold, and at the end if the bug the test was recorded on
// happens again.
//
// One site per test (test-store.js keeps the start page and every navigate
// step on test.origin). The origin is checked before each step AND right
// before every click, keystroke and value-carrying page script (guardInput):
// a page that left the site in between gets nothing and the step fails
// (audit EXT-4). Multi-site flows (sign-in through another site) are not
// supported.

import type { SavedTest, TestStep } from "../test-steps";
import { resolveTarget } from "../locator";
import { redactUrl, redactUrlsInText } from "../url-hygiene";
import { sanitizeLogText } from "../sanitize/cloud-upload";
import { pathMatches, routePattern } from "../route-pattern";
import { probe, focusField, fieldValue, chooseOption, toggleBox, checkElement, type Probe, type AssertResult } from "./page-fns";

export interface Cdp {
  send<T = any>(method: string, params?: Record<string, unknown>): Promise<T>;
  onEvent(cb: (method: string, params: any) => void): () => void;
}

export interface RunOptions {
  /** Values for steps asked at run, by step index. Never stored. */
  values: Record<number, string>;
  shouldStop(): boolean;
  onProgress?(p: { index: number; total: number; label: string }): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  stepTimeoutMs?: number;
  checkTimeoutMs?: number;
  /** This extension's own origin (chrome-extension://<id>). When set, frames that other extensions put into the
   *  tested page are removed before they load: Chrome takes the debugger away from a tab that shows another
   *  extension's frame ("Cannot access a chrome-extension:// URL of different extension"). */
  ownOrigin?: string;
}

/** Runs in the tested page before its own scripts: drop iframes that point at another extension. Frames inside a
 *  closed shadow root can't be seen from here; those still end the run, and the worker says why. */
export function otherExtensionFrameGuard(ownOrigin: string): string {
  return `(() => {
  const own = ${JSON.stringify(ownOrigin.toLowerCase().replace(/\/$/, "") + "/")};
  const bad = (f) => {
    if (!f || (f.tagName !== "IFRAME" && f.tagName !== "FRAME")) return false;
    const s = (f.getAttribute("src") || "").trim().toLowerCase();
    return (s.startsWith("chrome-extension:") || s.startsWith("moz-extension:")) && !s.startsWith(own);
  };
  const sweep = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (bad(n)) { n.remove(); return; }
    if (n.querySelectorAll) n.querySelectorAll("iframe,frame").forEach((f) => { if (bad(f)) f.remove(); });
  };
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "attributes") { if (bad(m.target)) m.target.remove(); continue; }
      m.addedNodes.forEach(sweep);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  sweep(document.documentElement);
})();`;
}

export type RunResultKind = "passed" | "failed" | "stopped" | "error";

export interface RunResult {
  result: RunResultKind;
  startedAt: number;
  durationMs: number;
  /** 0-based index of the step that failed. */
  failedStep?: number;
  expected?: string;
  actual?: string;
  message?: string;
  consoleErrors: string[];
  failedRequests: string[];
}

/** Elements that hold another document: trusted input never goes into one. */
const FRAME_TAGS = ["IFRAME", "FRAME", "OBJECT", "EMBED", "PORTAL", "FENCEDFRAME"];

export const STEP_TIMEOUT_MS = 10000;
export const CHECK_TIMEOUT_MS = 5000;
const LOAD_TIMEOUT_MS = 15000;
const QUIET_MS = 500;
const QUIET_CAP_MS = 5000;
const MAX_LIST = 20;

class StepFailure extends Error {
  constructor(message: string, public expected?: string, public actual?: string) { super(message); }
}
class Stopped extends Error {}

/** Source text calling a page function with resolveTarget as its first argument. */
export function pageCall(fn: (...a: any[]) => unknown, ...args: unknown[]): string {
  return `(${fn.toString()})(${resolveTarget.toString()}, ${args.map((a) => JSON.stringify(a === undefined ? null : a)).join(", ")})`;
}

/** A CDP frame's web origin, or "" for about:blank and other non-web documents. */
function frameOrigin(frame: { url?: string; securityOrigin?: string } | undefined): string {
  const raw = frame?.url || "";
  try {
    const o = new URL(raw).origin;
    if (/^https?:/.test(o)) return o;
  } catch { /* fall through */ }
  const so = frame?.securityOrigin || "";
  return /^https?:\/\//.test(so) ? so : "";
}

export async function runTest(test: SavedTest, cdp: Cdp, opts: RunOptions): Promise<RunResult> {
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now || (() => Date.now());
  const stepTimeout = opts.stepTimeoutMs ?? STEP_TIMEOUT_MS;
  const checkTimeout = opts.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const startedAt = now();
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const methods = new Map<string, string>();
  const urls = new Map<string, string>();
  const inflight = new Set<string>();
  let lastNetAt = now();
  let mainFrame = "";
  let loading = false;
  /** Main-frame paths the page has been on since the last step that acted.
   *  A redirect (/configuration -> /configuration/general) can pass through
   *  a recorded path faster than a 200 ms poll sees it. */
  let seenPaths: string[] = [];
  const notePath = (url: unknown) => {
    try {
      const u = new URL(String(url || ""));
      if (seenPaths[seenPaths.length - 1] !== u.pathname) seenPaths.push(u.pathname);
      if (seenPaths.length > 50) seenPaths = seenPaths.slice(-50);
    } catch { /* about:blank and the like */ }
  };
  /** Origin of the main frame as last reported by CDP ("" until known). */
  let mainOrigin = "";
  // Run results are stored and can be exported or sent to AI: scrub them like
  // every capture path does (query tokens, JWTs, keys), straight from CDP.
  const push = (list: string[], s: string) => {
    if (list.length < MAX_LIST && s) list.push(sanitizeLogText(redactUrlsInText(s.slice(0, 2000))).slice(0, 500));
  };

  const off = cdp.onEvent((method, p) => {
    switch (method) {
      case "Network.requestWillBeSent":
        if (p.type === "WebSocket" || p.type === "EventSource") return;
        inflight.add(p.requestId);
        methods.set(p.requestId, p.request?.method || "GET");
        urls.set(p.requestId, p.request?.url || "");
        lastNetAt = now();
        break;
      case "Network.responseReceived":
        if (p.response?.status >= 400) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${redactUrl(p.response.url || "")} → ${p.response.status}`);
        break;
      case "Network.loadingFinished":
        inflight.delete(p.requestId); lastNetAt = now();
        break;
      case "Network.loadingFailed":
        inflight.delete(p.requestId); lastNetAt = now();
        if (!p.canceled) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${redactUrl(urls.get(p.requestId) || "")} → ${p.errorText || "FAILED"}`);
        break;
      case "Runtime.exceptionThrown": {
        const d = p.exceptionDetails || {};
        push(consoleErrors, String(d.exception?.description || d.exception?.value || d.text || "Uncaught error").split("\n")[0]);
        break;
      }
      case "Runtime.consoleAPICalled":
        if (p.type === "error" || p.type === "assert") {
          push(consoleErrors, (p.args || []).map((a: any) => a.value ?? a.description ?? "").join(" "));
        }
        break;
      case "Page.frameStartedLoading":
        if (!mainFrame || p.frameId === mainFrame) loading = true;
        break;
      case "Page.frameNavigated":
        if (!p.frame?.parentId) {
          mainFrame = p.frame.id; inflight.clear();
          mainOrigin = frameOrigin(p.frame);
          notePath(p.frame.url);
        }
        break;
      case "Page.navigatedWithinDocument":
        if (!mainFrame || p.frameId === mainFrame) notePath(p.url);
        break;
      case "Page.loadEventFired":
      case "Page.frameStoppedLoading":
        if (method === "Page.loadEventFired" || p.frameId === mainFrame) loading = false;
        break;
    }
  });

  const stopCheck = () => { if (opts.shouldStop()) throw new Stopped("stopped"); };
  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await cdp.send<{ result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
      "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: false });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "Page script failed");
    return r.result?.value as T;
  };
  /** Let a navigation finish, then the network go quiet. */
  const settle = async () => {
    await sleep(120);
    const t0 = now();
    while (loading && now() - t0 < LOAD_TIMEOUT_MS) { stopCheck(); await sleep(100); }
    const q0 = now();
    while (now() - q0 < QUIET_CAP_MS) {
      stopCheck();
      if (inflight.size === 0 && now() - lastNetAt >= QUIET_MS) break;
      await sleep(100);
    }
  };
  /** Right before every trusted input event: the page must still be the
   *  test's own site. A step-level check is not enough: the page can redirect
   *  between that check and the click or the typing (audit EXT-4), and trusted
   *  input carries the user's cookies to wherever it lands. */
  const guardInput = async () => {
    // A navigation in flight may commit to another site under the input:
    // let it land first, then look at where we are.
    if (loading) await settle();
    if (mainOrigin && mainOrigin !== test.origin) {
      throw new StepFailure(`The page left ${test.origin}.`, test.origin, mainOrigin);
    }
    await checkOrigin();
  };
  /** Run an expression where the page's own scripts can't reach: an isolated
   *  world of the main frame (a page can redefine elementFromPoint or
   *  activeElement in its own world). Falls back to the page world when CDP
   *  has no isolated world to give. */
  const isolated = async <T>(expression: string): Promise<T> => {
    let contextId: number | undefined;
    try {
      const w = await cdp.send<{ executionContextId?: number }>("Page.createIsolatedWorld", { frameId: mainFrame, worldName: "tracebug-replay-guard" });
      contextId = w?.executionContextId;
    } catch { /* no frame id yet: the page world */ }
    if (contextId === undefined) return evaluate<T>(expression);
    const r = await cdp.send<{ result?: { value?: T } }>("Runtime.evaluate", { expression, contextId, returnByValue: true });
    return r?.result?.value as T;
  };
  /** Trusted input never goes into an embedded frame: a page can't use the
   *  user's cookies on a site it framed (audit 2026-12-09, A-13). */
  const refuseFrame = (tag: unknown) => {
    if (typeof tag === "string" && FRAME_TAGS.includes(tag.toUpperCase())) {
      throw new StepFailure("The step would act inside an embedded frame (another page in this one); Replay never does.", "an element of the page itself", tag.toLowerCase());
    }
  };
  const click = async (x: number, y: number) => {
    await guardInput();
    refuseFrame(await isolated<string>(`(() => { const e = document.elementFromPoint(${Number(x)}, ${Number(y)}); return e ? e.tagName : ""; })()`));
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  };
  /** Wait for the element to be clickable; returns its probe. */
  const waitFor = async (step: TestStep, needHit: boolean): Promise<Probe> => {
    const t0 = now();
    let last: Probe = { found: false };
    while (now() - t0 < stepTimeout) {
      stopCheck();
      last = await evaluate<Probe>(pageCall(probe, step.target, false, step.kind === "click" ? step.at : null)) || { found: false };
      if (last.found && last.visible && !last.disabled && (!needHit || last.hit)) return last;
      await sleep(200);
    }
    if (!last.found) throw new StepFailure("The element wasn't found on the page.", "the element is on the page", "not found");
    if (!last.visible) throw new StepFailure(`The element is on the page but hidden${last.hiddenWhy ? ` (${last.hiddenWhy})` : ""}.`, "visible", last.hiddenWhy ? `hidden: ${last.hiddenWhy}` : "hidden");
    if (last.disabled) throw new StepFailure("The element is disabled.", "enabled", "disabled");
    throw new StepFailure(`The element is covered by another element${last.cover ? ` (${last.cover})` : ""}.`, "nothing on top of it", last.cover || "covered");
  };
  /** Open a page; a network error (offline, DNS) says so instead of looking like the page left the site. */
  const navigate = async (url: string) => {
    const r = await cdp.send<{ errorText?: string }>("Page.navigate", { url });
    // ERR_ABORTED: the load was replaced (a download, a 204, an instant redirect) — not a failure to reach the site.
    if (r?.errorText && !/ERR_ABORTED/.test(r.errorText)) {
      throw new StepFailure(`Couldn't open ${redactUrl(url)} (${r.errorText}).`, "the page opens", r.errorText);
    }
  };
  const checkOrigin = async () => {
    const at = await evaluate<string>("location.origin");
    if (at && at !== test.origin) throw new StepFailure(`The page left ${test.origin}.`, test.origin, at);
  };

  const runStep = async (step: TestStep, i: number) => {
    switch (step.kind) {
      case "navigate":
        await navigate(step.url!);
        loading = true;
        await settle();
        return;
      case "wait_url": {
        const t0 = now();
        let path = "";
        // A redirect hop: when the next step waits for the page the site
        // redirects on to, being there already means this hop happened (or the
        // site now links straight past it). The next step still checks it.
        const next = test.steps[i + 1];
        const onTo = next && next.kind === "wait_url" && next.url ? routePattern(next.url) : null;
        // A record id in the path waits for the route (/orders/*): tests saved before
        // 2.1 recorded the exact row, which a new run never reaches again (testbed D9).
        const want = routePattern(step.url || "/");
        while (now() - t0 < stepTimeout) {
          stopCheck();
          path = await evaluate<string>("location.pathname");
          if (pathMatches(want, path) || seenPaths.some((p) => pathMatches(want, p)) || (onTo && pathMatches(onTo, path))) {
            seenPaths = path ? [path] : [];
            return;
          }
          await sleep(200);
        }
        throw new StepFailure(`The page didn't reach ${step.url}.`, step.url, path);
      }
      case "click": {
        const p = await waitFor(step, true);
        await click(p.x!, p.y!);
        await settle();
        return;
      }
      case "check":
      case "uncheck": {
        const want = step.kind === "check";
        const p = await waitFor(step, false);
        if (p.checked === want) return;
        if (p.hit) await click(p.x!, p.y!);
        else { await guardInput(); await evaluate(pageCall(toggleBox, step.target)); }
        await settle();
        const after = await evaluate<Probe>(pageCall(probe, step.target, false));
        if (after?.checked !== undefined && after.checked !== want) {
          throw new StepFailure(`The box didn't become ${want ? "checked" : "unchecked"}.`, want ? "checked" : "unchecked", after.checked ? "checked" : "unchecked");
        }
        return;
      }
      case "type": {
        const value = step.askAtRun ? opts.values[i] : step.value ?? "";
        if (value === undefined) throw new StepFailure("No value was given for this step.", "a value", "none");
        await waitFor(step, false);
        await guardInput();
        const f = await evaluate<{ ok: boolean; hadText: boolean }>(pageCall(focusField, step.target));
        if (!f?.ok) throw new StepFailure("The field wasn't found on the page.", "the field is on the page", "not found");
        await guardInput();
        refuseFrame(await isolated<string>(`(() => { const a = document.activeElement; return a ? a.tagName : ""; })()`));
        if (f.hadText) {
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        }
        if (value) {
          await guardInput();
          refuseFrame(await isolated<string>(`(() => { const a = document.activeElement; return a ? a.tagName : ""; })()`));
          await cdp.send("Input.insertText", { text: value });
        }
        await settle();
        const got = await evaluate<string | null>(pageCall(fieldValue, step.target));
        // Masked or formatted fields (phone, card) may show it differently: only an empty field is a failure.
        if (value && got === "") throw new StepFailure("The typed text didn't stay in the field.", step.askAtRun ? "(asked value)" : value, "");
        return;
      }
      case "select": {
        const value = step.askAtRun ? opts.values[i] : step.value ?? "";
        if (value === undefined) throw new StepFailure("No value was given for this step.", "a value", "none");
        await waitFor(step, false);
        // The value travels inside the page script: same guard as typing.
        await guardInput();
        const r = await evaluate<{ ok: boolean; options?: string[] }>(pageCall(chooseOption, step.target, value));
        if (!r?.ok) throw new StepFailure("That option isn't in the list.", step.askAtRun ? "(asked value)" : value, (r?.options || []).join(", ") || "no options");
        await settle();
        return;
      }
      case "assert": {
        const kind = step.assert?.kind || "visible";
        const expected = step.assert?.expected || "";
        const t0 = now();
        if (kind === "url") {
          // The page the flow should end on: its path, not the query or hash.
          let path = "";
          while (now() - t0 < checkTimeout) {
            stopCheck();
            path = await evaluate<string>("location.pathname");
            // `*` in a check matches one path segment (/orders/*); a literal path must match exactly.
            if (pathMatches(expected, path)) return;
            await sleep(200);
          }
          throw new StepFailure("The page isn't at the expected address.", `page is ${expected}`, path || "unknown");
        }
        let last: AssertResult = { found: false, ok: false, actual: "" };
        while (now() - t0 < checkTimeout) {
          stopCheck();
          last = await evaluate<AssertResult>(pageCall(checkElement, step.target, kind, expected)) || last;
          if (last.ok) return;
          await sleep(200);
        }
        const want = kind === "contains" ? `contains "${expected}"` : kind === "text" ? `is "${expected}"` : kind === "value" ? `value is "${expected}"` : "visible";
        if (!last.found) throw new StepFailure("The element to check wasn't found.", want, "not found");
        throw new StepFailure("The check didn't hold.", want, last.actual);
      }
    }
  };

  let current = -1;
  // Values asked at run are never stored, but a check on the field they were typed into, a console line or a
  // request URL can echo one back: every copy in the result becomes "(asked value)". Under 3 characters is left,
  // or every message would be shredded.
  const asked = Object.values(opts.values || {})
    .filter((v): v is string => typeof v === "string" && v.length >= 3)
    // A check's "actual" is cut at 300 characters (page-fns `shown`): hide that cut too.
    .flatMap((v) => [v, encodeURIComponent(v), ...(v.length > 300 ? [v.slice(0, 300)] : [])])
    .sort((a, b) => b.length - a.length);
  const hide = (s: string): string => asked.reduce((out, v) => out.split(v).join("(asked value)"), s);
  const done = (r: Omit<RunResult, "startedAt" | "durationMs" | "consoleErrors" | "failedRequests">): RunResult => {
    off();
    const out: RunResult = { ...r, startedAt, durationMs: now() - startedAt, consoleErrors: consoleErrors.map(hide), failedRequests: failedRequests.map(hide) };
    for (const k of ["message", "expected", "actual"] as const) {
      const v = out[k];
      if (typeof v === "string") out[k] = hide(v);
    }
    return out;
  };
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    if (opts.ownOrigin) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: otherExtensionFrameGuard(opts.ownOrigin) });
    try {
      const tree = await cdp.send<{ frameTree?: { frame?: { id?: string } } }>("Page.getFrameTree");
      mainFrame = tree?.frameTree?.frame?.id || "";
    } catch { /* events will tell */ }
    opts.onProgress?.({ index: -1, total: test.steps.length, label: `Opening ${test.startUrl}` });
    await navigate(test.startUrl);
    loading = true;
    await settle();
    for (let i = 0; i < test.steps.length; i++) {
      current = i;
      stopCheck();
      const step = test.steps[i];
      opts.onProgress?.({ index: i, total: test.steps.length, label: step.label });
      if (step.kind !== "navigate") await checkOrigin();
      // Only paths reached after this step acts can satisfy the waits that follow it.
      if (step.kind !== "wait_url") seenPaths = [];
      await runStep(step, i);
    }
    current = -1;
    await settle();
    if (test.failure) {
      const list = test.failure.kind === "network" ? failedRequests : consoleErrors;
      const again = list.find((s) => s.includes(test.failure!.needle));
      if (again) {
        return done({ result: "failed", message: "The bug this test was recorded on happened again.", expected: `no ${test.failure.display}`, actual: again });
      }
    }
    return done({ result: "passed" });
  } catch (e) {
    if (e instanceof Stopped) return done({ result: "stopped", ...(current >= 0 ? { failedStep: current } : {}), message: "Stopped before the end." });
    if (e instanceof StepFailure) {
      return done({ result: "failed", failedStep: current >= 0 ? current : undefined, message: e.message, expected: e.expected, actual: e.actual });
    }
    return done({ result: "error", ...(current >= 0 ? { failedStep: current } : {}), message: String((e as Error)?.message || e).slice(0, 300) });
  }
}
