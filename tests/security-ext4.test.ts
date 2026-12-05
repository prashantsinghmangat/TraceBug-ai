// EXT-4 (2026-12 security audit, docs-internal/security-audit/): Replay sends
// trusted input (real clicks, typed text including asked-at-run secrets, select
// and checkbox values) through CDP. The page must still be the test's own site
// at the moment each input goes out, not only when the step started: a page
// that redirects in between (open redirect, compromised script, login bounce)
// would otherwise receive the input on another origin.
// Every value below is synthetic.
import { describe, it, expect, beforeEach } from "vitest";
import { runTest, type Cdp } from "../src/replay/engine";
import type { SavedTest, TestStep } from "../src/test-steps";

const ORIGIN = "https://shop.example";
const EVIL = "https://evil.example";
const SECRET = "Synthetic-Pass-9931";

function layout() {
  const all = () => Array.from(document.body.querySelectorAll("*")) as HTMLElement[];
  (Element.prototype as any).getBoundingClientRect = function (this: HTMLElement) {
    const i = all().indexOf(this);
    const left = i * 20;
    return { left, top: 0, width: 10, height: 10, right: left + 10, bottom: 10, x: left, y: 0 };
  };
  (document as any).elementFromPoint = (x: number, y: number) => {
    const hits = all().filter((el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    return hits[hits.length - 1] || null;
  };
  (Element.prototype as any).scrollIntoView = () => {};
}

/** One input that went out: what it was and which origin the page was on. */
interface Sent { what: string; origin: string; text?: string }

/**
 * A page that can move under the engine. `redirect` runs at the first sleep
 * after the engine has confirmed the origin for the step under attack, which
 * is the window between the step-level check and the input.
 */
function page(opts: {
  attackStep: number;
  /** What the other site looks like after the redirect. */
  evilHtml: string;
  /** Emit Page.frameNavigated (a real browser does); false = only location changes. */
  emitNavigated?: boolean;
  /** Where the page goes: another site, or a same-site path. */
  to?: string;
  /** Leave the navigation in flight (no load event) when the step looks. */
  slowLoad?: boolean;
}) {
  const listeners: ((m: string, p: any) => void)[] = [];
  const emit = (m: string, p: any) => listeners.forEach((l) => l(m, p));
  const sent: Sent[] = [];
  let origin = ORIGIN;
  let pending = false;
  let armed = false;
  let moved = false;
  const to = opts.to || EVIL;
  const goAway = () => {
    moved = true;
    const u = new URL(to);
    origin = u.origin;
    document.body.innerHTML = opts.evilHtml;
    if (opts.emitNavigated !== false) {
      emit("Page.frameStartedLoading", { frameId: "main" });
      emit("Page.frameNavigated", { frame: { id: "main", url: to } });
      if (!opts.slowLoad) emit("Page.loadEventFired", {});
    }
  };
  let t = 1_000_000;
  const clock = {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
      if (armed && !moved) goAway();
      else if (moved && opts.slowLoad && t > 1_000_000 + 5_000) emit("Page.loadEventFired", {});
      await Promise.resolve();
    },
  };
  const cdp: Cdp = {
    onEvent(cb) { listeners.push(cb); return () => { listeners.splice(listeners.indexOf(cb), 1); }; },
    async send(method: string, params: any = {}) {
      switch (method) {
        case "Runtime.evaluate": {
          if (params.expression === "location.origin") {
            // The attacked step's own origin check passes; arm the redirect.
            if (pending) { pending = false; armed = true; }
            return { result: { value: origin } };
          }
          if (params.expression === "location.pathname") return { result: { value: "/" } };
          // A page script that carries a value (select, checkbox) is an input too.
          if (/chooseOption|toggleBox/.test(params.expression) || params.expression.includes(SECRET)) {
            sent.push({ what: "script", origin });
          }
          try {
            // eslint-disable-next-line no-eval
            const v = (0, eval)(params.expression);
            return { result: { value: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) } };
          } catch (e) {
            return { exceptionDetails: { text: String(e) } };
          }
        }
        case "Input.dispatchMouseEvent":
          if (params.type === "mouseReleased") {
            sent.push({ what: "click", origin });
            (document.elementFromPoint(params.x, params.y) as HTMLElement | null)?.click();
          }
          return {};
        case "Input.dispatchKeyEvent":
          if (params.type === "keyDown") {
            sent.push({ what: "key", origin });
            const a = document.activeElement as HTMLInputElement;
            if (params.key === "Backspace" && a && "value" in a) a.value = "";
          }
          return {};
        case "Input.insertText":
          sent.push({ what: "text", origin, text: params.text });
          { const a = document.activeElement as HTMLInputElement; if (a && "value" in a) a.value += params.text; }
          return {};
        case "Page.navigate":
          emit("Page.frameNavigated", { frame: { id: "main", url: params.url } });
          emit("Page.loadEventFired", {});
          return {};
        case "Page.getFrameTree": return { frameTree: { frame: { id: "main" } } };
        default: return {};
      }
    },
  };
  const onProgress = (p: { index: number }) => { if (p.index === opts.attackStep) pending = true; };
  return { cdp, clock, sent, onProgress, moved: () => moved };
}

const T = (steps: TestStep[]): SavedTest => ({ id: "tst_x", name: "x", origin: ORIGIN, startUrl: ORIGIN + "/login", steps });
const run = (t: SavedTest, p: ReturnType<typeof page>, values: Record<number, string> = {}) =>
  runTest(t, p.cdp, { values, shouldStop: () => false, stepTimeoutMs: 2000, checkTimeoutMs: 600, onProgress: p.onProgress, ...p.clock });

const STEP = {
  pw: { kind: "type", label: "pw", target: { tag: "input", name: "pw" }, askAtRun: true } as TestStep,
  user: { kind: "type", label: "user", target: { tag: "input", name: "user" }, value: "synthetic-user" } as TestStep,
  pay: { kind: "click", label: "Pay", target: { tag: "button", id: "pay", text: "Pay" } } as TestStep,
  plan: { kind: "select", label: "plan", target: { tag: "select", name: "plan" }, value: "Pro" } as TestStep,
  terms: { kind: "check", label: "terms", target: { tag: "input", id: "terms", type: "checkbox" } } as TestStep,
};
// The other site shows look-alike fields, so the engine's selector matches there.
const LOOKALIKE = `
  <input name="user"><input name="pw" type="password">
  <button id="pay">Pay</button>
  <select name="plan"><option value="">-</option><option value="pro">Pro</option></select>
  <input type="checkbox" id="terms">`;

const offSite = (sent: Sent[]) => sent.filter((s) => s.origin !== ORIGIN);

describe("Replay sends no input to a page that left the test's site (EXT-4)", () => {
  beforeEach(() => { document.body.innerHTML = ""; layout(); });

  it("an asked-at-run password is not typed into a page that redirected mid-step", async () => {
    // The field is missing on the real page, so the engine waits; the page redirects meanwhile.
    const p = page({ attackStep: 0, evilHtml: LOOKALIKE });
    const r = await run(T([STEP.pw]), p, { 0: SECRET });
    expect(p.moved()).toBe(true);
    expect(offSite(p.sent)).toEqual([]);
    expect(JSON.stringify(p.sent)).not.toContain(SECRET);
    expect(r.result).toBe("failed");
    expect(r.message).toContain("left");
  });

  it("a recorded value is not typed after a redirect between two steps' checks", async () => {
    document.body.innerHTML = `<input name="pw" type="password">`;
    const p = page({ attackStep: 1, evilHtml: LOOKALIKE });
    const r = await run(T([STEP.pw, STEP.user]), p, { 0: SECRET });
    expect(r.result).toBe("failed");
    expect(r.failedStep).toBe(1);
    expect(offSite(p.sent)).toEqual([]);
    // The first step, on the real site, did get its value.
    expect(p.sent.some((s) => s.what === "text" && s.origin === ORIGIN && s.text === SECRET)).toBe(true);
  });

  it("no click lands on another site", async () => {
    const p = page({ attackStep: 0, evilHtml: LOOKALIKE });
    const r = await run(T([STEP.pay]), p);
    expect(r.result).toBe("failed");
    expect(offSite(p.sent)).toEqual([]);
  });

  it("no select or checkbox value is sent to another site", async () => {
    for (const step of [STEP.plan, STEP.terms]) {
      document.body.innerHTML = "";
      const p = page({ attackStep: 0, evilHtml: LOOKALIKE });
      const r = await run(T([step]), p);
      expect(r.result).toBe("failed");
      expect(offSite(p.sent)).toEqual([]);
    }
  });

  it("caught even when no navigation event arrives (location alone changed)", async () => {
    const p = page({ attackStep: 0, evilHtml: LOOKALIKE, emitNavigated: false });
    const r = await run(T([STEP.pw]), p, { 0: SECRET });
    expect(r.result).toBe("failed");
    expect(offSite(p.sent)).toEqual([]);
  });

  it("a navigation still loading when the input is due is waited out, then refused", async () => {
    const p = page({ attackStep: 0, evilHtml: LOOKALIKE, slowLoad: true });
    const r = await run(T([STEP.pw]), p, { 0: SECRET });
    expect(r.result).toBe("failed");
    expect(offSite(p.sent)).toEqual([]);
  });

  it("a same-site navigation mid-step is fine: the input goes through", async () => {
    const p = page({ attackStep: 0, evilHtml: LOOKALIKE, to: ORIGIN + "/login/step-2" });
    const r = await run(T([STEP.pw]), p, { 0: SECRET });
    expect(r, JSON.stringify(r)).toMatchObject({ result: "passed" });
    expect(offSite(p.sent)).toEqual([]);
    expect(p.sent.some((s) => s.what === "text" && s.text === SECRET)).toBe(true);
  });

  it("an ordinary run on the test's own site is unchanged", async () => {
    document.body.innerHTML = LOOKALIKE;
    const p = page({ attackStep: 99, evilHtml: "" });
    const r = await run(T([STEP.user, STEP.pw, STEP.plan, STEP.terms, STEP.pay]), p, { 1: SECRET });
    expect(r, JSON.stringify(r)).toMatchObject({ result: "passed" });
    expect(p.moved()).toBe(false);
    expect(p.sent.filter((s) => s.what === "click").length).toBeGreaterThan(0);
  });
});
