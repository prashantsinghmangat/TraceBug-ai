// ADR 013: the Replay engine, driven through a fake DevTools connection that
// runs the engine's in-page code against jsdom. Covers what a tester sees:
// pass, fail at the right step with expected vs actual, values asked at run,
// the recorded bug happening again, Stop, leaving the site, a covered button.
import { describe, it, expect, beforeEach } from "vitest";
import { runTest, pageCall, otherExtensionFrameGuard, type Cdp } from "../src/replay/engine";
import { probe } from "../src/replay/page-fns";
import type { SavedTest, TestStep } from "../src/test-steps";

const ORIGIN = "https://shop.example";

/** Each element gets its own 10×10 box, in document order, so elementFromPoint works. */
function layout() {
  const all = () => Array.from(document.body.querySelectorAll("*")) as HTMLElement[];
  (Element.prototype as any).getBoundingClientRect = function (this: HTMLElement) {
    if (this.hasAttribute("data-hidden")) return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 };
    const i = all().indexOf(this);
    const left = i * 20;
    return { left, top: 0, width: 10, height: 10, right: left + 10, bottom: 10, x: left, y: 0 };
  };
  (document as any).elementFromPoint = (x: number, y: number) => {
    const cover = document.querySelector("[data-cover]") as HTMLElement | null;
    if (cover) return cover;
    const hits = all().filter((el) => { const r = el.getBoundingClientRect(); return r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    return hits[hits.length - 1] || null;
  };
  (Element.prototype as any).scrollIntoView = () => {};
}

interface FakeOpts { path?: string; origin?: string; onClick?: (el: Element, emit: (m: string, p: any) => void) => void }

function fakeCdp(o: FakeOpts = {}) {
  const listeners: ((m: string, p: any) => void)[] = [];
  const emit = (m: string, p: any) => listeners.forEach((l) => l(m, p));
  const sent: string[] = [];
  let path = o.path || "/cart";
  const cdp: Cdp & { sent: string[]; setPath(p: string): void } = {
    sent,
    setPath: (p) => { path = p; },
    onEvent(cb) { listeners.push(cb); return () => { listeners.splice(listeners.indexOf(cb), 1); }; },
    async send(method: string, params: any = {}) {
      sent.push(method);
      switch (method) {
        case "Runtime.evaluate": {
          if (params.expression === "location.origin") return { result: { value: o.origin || ORIGIN } };
          if (params.expression === "location.pathname") return { result: { value: path } };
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
            const el = document.elementFromPoint(params.x, params.y) as HTMLElement | null;
            if (el) { el.click(); o.onClick?.(el, emit); }
          }
          return {};
        case "Input.dispatchKeyEvent": {
          const a = document.activeElement as HTMLInputElement;
          if (params.type === "keyDown" && params.key === "Backspace" && a && "value" in a) a.value = "";
          return {};
        }
        case "Input.insertText": {
          const a = document.activeElement as HTMLInputElement;
          a.value = (a.value || "") + params.text;
          a.dispatchEvent(new Event("input", { bubbles: true }));
          return {};
        }
        case "Page.navigate":
          path = new URL(params.url).pathname;
          emit("Page.frameNavigated", { frame: { id: "main" } });
          emit("Page.loadEventFired", {});
          return {};
        case "Page.getFrameTree": return { frameTree: { frame: { id: "main" } } };
        default: return {};
      }
    },
  };
  return cdp;
}

function clock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => { t += ms; await Promise.resolve(); } };
}

const PAGE = `
  <input name="email" id="email">
  <input name="pw" type="password">
  <label><input type="checkbox" name="terms" id="terms"> I agree</label>
  <select name="country"><option value="">Pick</option><option value="in">India</option></select>
  <button id="add">Add to cart</button>
  <div data-testid="total">Total: $30.00</div>`;

function test(steps: TestStep[], extra: Partial<SavedTest> = {}): SavedTest {
  return { id: "tst_1", name: "t", origin: ORIGIN, startUrl: ORIGIN + "/cart", steps, ...extra };
}
const S = {
  email: { kind: "type", label: "email", target: { tag: "input", name: "email" }, value: "a@b.c" } as TestStep,
  pw: { kind: "type", label: "pw", target: { tag: "input", name: "pw" }, askAtRun: true } as TestStep,
  terms: { kind: "check", label: "terms", target: { tag: "input", id: "terms", type: "checkbox" } } as TestStep,
  country: { kind: "select", label: "country", target: { tag: "select", name: "country" }, value: "India" } as TestStep,
  add: { kind: "click", label: "Add", target: { tag: "button", id: "add", text: "Add to cart" } } as TestStep,
  total: (expected: string) => ({ kind: "assert", label: "total", target: { tag: "div", testId: "total" }, assert: { kind: "contains", expected } }) as TestStep,
};

describe("replay engine", () => {
  beforeEach(() => {
    document.body.innerHTML = PAGE;
    layout();
    document.getElementById("add")!.addEventListener("click", () => {
      document.querySelector('[data-testid="total"]')!.textContent = "Total: $40.00";
    });
  });

  const run = (t: SavedTest, cdp = fakeCdp(), extra: Partial<Parameters<typeof runTest>[2]> = {}) =>
    runTest(t, cdp, { values: {}, shouldStop: () => false, stepTimeoutMs: 1000, checkTimeoutMs: 600, ...clock(), ...extra });

  it("runs every kind of step and passes", async () => {
    const r = await run(test([S.email, S.pw, S.terms, S.country, S.add, S.total("$40.00")]), fakeCdp(), { values: { 1: "s3cret" } });
    expect(r.result).toBe("passed");
    expect((document.getElementById("email") as HTMLInputElement).value).toBe("a@b.c");
    expect((document.querySelector('[name="pw"]') as HTMLInputElement).value).toBe("s3cret");
    expect((document.getElementById("terms") as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector("select") as HTMLSelectElement).value).toBe("in");
  });

  it("replaces what a field already holds", async () => {
    (document.getElementById("email") as HTMLInputElement).value = "old@x.y";
    await run(test([S.email]));
    expect((document.getElementById("email") as HTMLInputElement).value).toBe("a@b.c");
  });

  it("fails at the check that doesn't hold, with expected and actual", async () => {
    const r = await run(test([S.add, S.total("$50.00")]));
    expect(r).toMatchObject({ result: "failed", failedStep: 1, expected: 'contains "$50.00"', actual: "Total: $40.00" });
  });

  it("fails when the element is gone, naming the step", async () => {
    document.getElementById("add")!.remove();
    const r = await run(test([S.email, S.add]));
    expect(r).toMatchObject({ result: "failed", failedStep: 1, message: "The element wasn't found on the page." });
  });

  it("fails on a hidden or covered element instead of clicking something else", async () => {
    document.getElementById("add")!.setAttribute("data-hidden", "");
    expect((await run(test([S.add]))).message).toMatch(/^The element is on the page but hidden \(/);
    document.getElementById("add")!.removeAttribute("data-hidden");
    const cover = document.createElement("div");
    cover.id = "cookie-banner";
    cover.setAttribute("data-cover", "");
    document.body.appendChild(cover);
    const r = await run(test([S.add]));
    expect(r.message).toBe("The element is covered by another element (div#cookie-banner).");
    expect(document.querySelector('[data-testid="total"]')!.textContent).toBe("Total: $30.00");
  });

  it("an asked value that wasn't given fails that step", async () => {
    const r = await run(test([S.email, S.pw]));
    expect(r).toMatchObject({ result: "failed", failedStep: 1, message: "No value was given for this step." });
  });

  it("fails when the recorded bug happens again, passes when it doesn't", async () => {
    const failure = { kind: "console" as const, needle: "cart broke", display: "cart broke" };
    const broken = fakeCdp({ onClick: (_el, emit) => emit("Runtime.consoleAPICalled", { type: "error", args: [{ value: "cart broke: NaN" }] }) });
    const r = await run(test([S.add], { failure }), broken);
    expect(r).toMatchObject({ result: "failed", message: "The bug this test was recorded on happened again.", actual: "cart broke: NaN" });
    expect(r.consoleErrors).toEqual(["cart broke: NaN"]);
    expect((await run(test([S.add], { failure }))).result).toBe("passed");
  });

  it("collects failed requests and matches a network bug by path", async () => {
    const failure = { kind: "network" as const, needle: "/api/cart", display: "POST /api/cart → 500" };
    const cdp = fakeCdp({ onClick: (_el, emit) => {
      emit("Network.requestWillBeSent", { requestId: "1", request: { method: "POST", url: ORIGIN + "/api/cart" } });
      emit("Network.responseReceived", { requestId: "1", response: { status: 500, url: ORIGIN + "/api/cart" } });
      emit("Network.loadingFinished", { requestId: "1" });
    } });
    const r = await run(test([S.add], { failure }), cdp);
    expect(r.failedRequests).toEqual([`POST ${ORIGIN}/api/cart → 500`]);
    expect(r.result).toBe("failed");
  });

  it("scrubs tokens from failed request URLs and console errors (audit PRIV-3)", async () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c2lnbmF0dXJlc2lnbmF0dXJl";
    const cdp = fakeCdp({ onClick: (_el, emit) => {
      emit("Network.requestWillBeSent", { requestId: "9", request: { method: "GET", url: ORIGIN + "/api/me?access_token=SYNTHETIC123" } });
      emit("Network.responseReceived", { requestId: "9", response: { status: 401, url: ORIGIN + "/api/me?access_token=SYNTHETIC123" } });
      emit("Runtime.consoleAPICalled", { type: "error", args: [{ value: "auth failed for " + jwt }] });
    } });
    const r = await run(test([S.add]), cdp);
    expect(r.failedRequests.join(" ")).not.toContain("SYNTHETIC123");
    expect(r.failedRequests[0]).toContain("/api/me");
    expect(r.consoleErrors.join(" ")).not.toContain(jwt);
  });

  it("never reports an asked select value in a failure (audit PRIV-11)", async () => {
    const asked = { ...S.country, value: undefined, askAtRun: true } as TestStep;
    const r = await run(test([asked]), fakeCdp(), { values: { 0: "Atlantis-private" } });
    expect(r.result).toBe("failed");
    expect(JSON.stringify(r)).not.toContain("Atlantis-private");
  });

  it("never reports an asked value that a check or a request echoes back", async () => {
    const pw = { ...S.pw, target: { tag: "input", name: "email" } } as TestStep;
    const check = { kind: "assert", label: "email", target: { tag: "input", name: "email" }, assert: { kind: "value", expected: "x" } } as TestStep;
    const cdp = fakeCdp({
      onClick: (_el, emit) => emit("Network.responseReceived", { requestId: "1", response: { url: `${ORIGIN}/api?q=${encodeURIComponent("qa.tester@example.com SYNTHETIC")}`, status: 500 } }),
    });
    const r = await run(test([pw, S.add, check]), cdp, { values: { 0: "qa.tester@example.com SYNTHETIC" } });
    expect(r.result).toBe("failed");
    expect(r.actual).toBe("(asked value)");
    const all = JSON.stringify(r);
    expect(all).not.toContain("qa.tester@example.com SYNTHETIC");
    expect(all).not.toContain(encodeURIComponent("qa.tester@example.com SYNTHETIC"));
  });

  it("never clicks or types into an embedded frame (audit A-13)", async () => {
    document.body.insertAdjacentHTML("beforeend", '<iframe name="victim" src="about:blank"></iframe>');
    const intoFrame = { kind: "click", label: "frame", target: { tag: "iframe", name: "victim" } } as TestStep;
    const cdp = fakeCdp();
    const r = await run(test([intoFrame]), cdp);
    expect(r).toMatchObject({ result: "failed", failedStep: 0, actual: "iframe" });
    expect(cdp.sent).not.toContain("Input.dispatchMouseEvent");
    const typeIn = { kind: "type", label: "frame", target: { tag: "iframe", name: "victim" }, value: "SYNTHETIC" } as TestStep;
    const cdp2 = fakeCdp();
    const r2 = await run(test([typeIn]), cdp2);
    expect(r2).toMatchObject({ result: "failed", failedStep: 0, actual: "iframe" });
    expect(cdp2.sent).not.toContain("Input.insertText");
  });

  it("says the start page couldn't open when the network fails (audit A-21)", async () => {
    const cdp = fakeCdp();
    const send = cdp.send.bind(cdp);
    cdp.send = async (method: string, params?: any) => method === "Page.navigate" ? { errorText: "net::ERR_NAME_NOT_RESOLVED" } : send(method, params);
    const r = await run(test([S.add]), cdp);
    expect(r.result).toBe("failed");
    expect(r.message).toMatch(/Couldn't open .* \(net::ERR_NAME_NOT_RESOLVED\)/);
  });

  it("Stop ends the run as stopped", async () => {
    let n = 0;
    const r = await run(test([S.email, S.add]), fakeCdp(), { shouldStop: () => ++n > 3 });
    expect(r.result).toBe("stopped");
  });

  it("refuses to go on when the page left the test's site", async () => {
    const r = await run(test([S.add]), fakeCdp({ origin: "https://evil.example" }));
    expect(r).toMatchObject({ result: "failed", failedStep: 0, actual: "https://evil.example" });
  });

  it("waits for the URL a click leads to", async () => {
    const cdp = fakeCdp({ onClick: () => cdp.setPath("/done") });
    const ok = await run(test([S.add, { kind: "wait_url", label: "w", url: "/done" }]), cdp);
    expect(ok.result).toBe("passed");
    const r = await run(test([{ kind: "wait_url", label: "w", url: "/never" }]));
    expect(r).toMatchObject({ result: "failed", expected: "/never", actual: "/cart" });
  });

  it("a recorded redirect hop passes when the page went through it", async () => {
    const W = (url: string) => ({ kind: "wait_url", label: "w", url } as TestStep);
    const cdp = fakeCdp({ onClick: (_el, emit) => {
      emit("Page.navigatedWithinDocument", { frameId: "main", url: ORIGIN + "/configuration" });
      cdp.setPath("/configuration/general");
      emit("Page.navigatedWithinDocument", { frameId: "main", url: ORIGIN + "/configuration/general" });
    } });
    const r = await run(test([S.add, W("/configuration"), W("/configuration/general")]), cdp);
    expect(r.result).toBe("passed");
  });

  it("a hop the site now skips passes only because the next wait is met", async () => {
    const W = (url: string) => ({ kind: "wait_url", label: "w", url } as TestStep);
    const cdp = fakeCdp({ onClick: () => cdp.setPath("/configuration/general") });
    expect((await run(test([S.add, W("/configuration"), W("/configuration/general")]), cdp)).result).toBe("passed");
    // Without a following wait the hop is still a real check.
    const lone = fakeCdp({ onClick: () => lone.setPath("/configuration/general") });
    expect(await run(test([S.add, W("/configuration")]), lone)).toMatchObject({ result: "failed", expected: "/configuration", actual: "/configuration/general" });
    // A path seen before the step acted doesn't count.
    const early = fakeCdp({ onClick: () => early.setPath("/elsewhere") });
    expect((await run(test([W("/cart"), S.add, W("/cart")]), early)).result).toBe("failed");
  });

  it("opens the start page first and enables what it listens to", async () => {
    const cdp = fakeCdp();
    await run(test([S.add]), cdp);
    expect(cdp.sent.slice(0, 5)).toEqual(["Page.enable", "Runtime.enable", "Network.enable", "Page.getFrameTree", "Page.navigate"]);
  });

  it("page functions are self-contained (their source runs alone)", () => {
    const src = pageCall(probe, { id: "add" }, false);
    // eslint-disable-next-line no-new-func
    const v = new Function("return " + src)();
    expect(v).toMatchObject({ found: true, visible: true, hit: true });
  });
});

describe("otherExtensionFrameGuard", () => {
  it("is valid script that keeps our own frames and names the origin safely", () => {
    const src = otherExtensionFrameGuard("chrome-extension://abcdef/");
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain('"chrome-extension://abcdef/"');
    // A hostile origin string can't break out of the literal.
    expect(() => new Function(otherExtensionFrameGuard('x"};alert(1);//'))).not.toThrow();
  });
});
