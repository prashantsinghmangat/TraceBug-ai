// ADR 013: a captured session becomes a saved test's steps. Same rules as the
// Playwright export: typing collapsed per field, masked values asked at run,
// a page change caused by a click is waited for (not navigated to again).
import { describe, it, expect } from "vitest";
import { stepsFromEvents, testFromSession, destructiveStep, resolveTarget, nameOf, stepLabel, editStepValue, removeStep, hasActions, testCounts, startUrlOnSite } from "../src/test-steps";
import { askedSig, runHeadline } from "../src/home/replay-ui";
import type { TraceBugEvent, StoredSession } from "../src/types";

const O = "https://shop.example";
let n = 0;
function ev(type: string, timestamp: number, data: Record<string, any> = {}, page = "/cart"): TraceBugEvent {
  return { id: "e" + ++n, sessionId: "s1", projectId: "p", type: type as any, page, timestamp, data };
}
const email = { tag: "input", name: "email", type: "email", selector: "#email" };

describe("stepsFromEvents", () => {
  it("collapses typing and keeps the final value", () => {
    const steps = stepsFromEvents([
      ev("input", 1, { element: { ...email, value: "a" } }),
      ev("input", 2, { element: { ...email, value: "ab@x.io" } }),
      ev("click", 3, { element: { tag: "button", text: "Continue" } }),
    ], O);
    expect(steps.map((s) => s.kind)).toEqual(["type", "click"]);
    expect(steps[0].value).toBe("ab@x.io");
    expect(steps[1].label).toBe('Click "Continue"');
  });

  it("turns a masked value into a step asked at run, with no value", () => {
    const [s] = stepsFromEvents([ev("input", 1, { element: { tag: "input", name: "pw", type: "password", value: "[REDACTED]" } })], O);
    expect(s).toMatchObject({ kind: "type", askAtRun: true });
    expect(s.value).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain("REDACTED");
  });

  it("checkboxes become check / uncheck, selects use the option label", () => {
    const steps = stepsFromEvents([
      ev("input", 1, { element: { tag: "input", type: "checkbox", name: "terms", label: "I agree", value: "checked" } }),
      ev("input", 2, { element: { tag: "input", type: "checkbox", name: "news", value: "unchecked" } }),
      ev("select_change", 3, { element: { tag: "select", name: "country", selectedText: "India" } }),
    ], O);
    expect(steps.map((s) => [s.kind, s.label])).toEqual([
      ["check", 'Check "I agree"'],
      ["uncheck", 'Uncheck "news"'],
      ["select", 'Select "India" in "country"'],
    ]);
    expect(steps[2].value).toBe("India");
  });

  it("fills a clicked form's fields first, once, and never copies a masked value", () => {
    const steps = stepsFromEvents([
      ev("input", 1, { element: { ...email, value: "a@b.c" } }),
      ev("click", 2, { element: { tag: "button", text: "Sign in" }, fields: [
        { name: "email", value: "a@b.c" },
        { name: "code", value: "1234", selector: "#code" },
        { name: "pw", value: "[REDACTED]" },
      ] }),
    ], O);
    expect(steps.map((s) => s.label)).toEqual([
      'Type "a@b.c" in "email"',
      'Type "1234" in "code"',
      'Type in "pw" (asked at run)',
      'Click "Sign in"',
    ]);
    expect(steps[1].target).toEqual({ name: "code", selector: "#code" });
    expect(steps[2].value).toBeUndefined();
  });

  it("waits for a page change a click caused; navigates for one the tester made", () => {
    const steps = stepsFromEvents([
      ev("click", 1000, { element: { tag: "button", text: "Checkout" } }, "/cart"),
      ev("route_change", 1500, { from: "/cart", to: "/pay" }, "/pay"),
      ev("click", 2000, { element: { tag: "button", text: "Back" } }, "/pay"),
      ev("route_change", 60000, { from: "/pay", to: "/help" }, "/help"),
      ev("click", 61000, { element: { tag: "a", text: "Contact" } }, "/help"),
    ], O);
    expect(steps.map((s) => [s.kind, s.url])).toEqual([
      ["click", undefined],
      ["wait_url", "/pay"],
      ["click", undefined],
      ["navigate", O + "/help"],
      ["click", undefined],
    ]);
  });

  it("goes to a page reached by Back, Escape or an unnamed click instead of waiting for it", () => {
    const steps = stepsFromEvents([
      ev("click", 1000, { element: { tag: "div", text: "Bug 42" } }, "/list"),
      ev("route_change", 1200, { from: "/list", to: "/c/42" }, "/c/42"),
      ev("click", 2000, { element: { tag: "button", text: "Info" } }, "/c/42"),
      ev("route_change", 2500, { from: "/c/42", to: "/list", via: "popstate" }, "/list"),
      ev("click", 4000, { element: { tag: "button", text: "Filter" } }, "/list"),
      ev("route_change", 4300, { from: "/list", to: "/c/7", via: "key", key: "Escape" }, "/c/7"),
      ev("click", 5000, { element: { tag: "button", text: "Info" } }, "/c/7"),
      ev("click", 6000, {}, "/c/7"),
      ev("route_change", 6200, { from: "/c/7", to: "/list" }, "/list"),
      ev("click", 7000, { element: { tag: "a", text: "All" } }, "/list"),
    ], O);
    expect(steps.map((s) => [s.kind, s.url])).toEqual([
      ["click", undefined],
      // A record id in the path waits for the route (testbed D9): the next run's row has another id.
      ["wait_url", "/c/*"],
      ["click", undefined],
      ["navigate", O + "/list"],
      ["click", undefined],
      ["navigate", O + "/c/7"],
      ["click", undefined],
      ["navigate", O + "/list"],
      ["click", undefined],
    ]);
  });

  it("records a redirect as one wait for where it lands", () => {
    const steps = stepsFromEvents([
      ev("click", 1000, { element: { tag: "a", text: "Project configuration" } }, "/overview"),
      ev("route_change", 1200, { to: "/configuration" }, "/configuration"),
      ev("route_change", 1300, { to: "/configuration/general" }, "/configuration/general"),
      ev("click", 2000, { element: { tag: "a", text: "Emails" } }, "/configuration/general"),
    ], O);
    expect(steps.map((s) => [s.kind, s.url, s.label])).toEqual([
      ["click", undefined, 'Click "Project configuration"'],
      ["wait_url", "/configuration/general", "Wait for /configuration/general"],
      ["click", undefined, 'Click "Emails"'],
    ]);
  });

  it("drops a double click and a trailing wait", () => {
    const steps = stepsFromEvents([
      ev("click", 1, { element: { tag: "button", text: "Save" } }),
      ev("click", 2, { element: { tag: "button", text: "Save" } }),
      ev("route_change", 3, {}, "/saved"),
    ], O);
    expect(steps.map((s) => s.kind)).toEqual(["click"]);
  });

  it("keeps checks, skips a text check with nothing expected", () => {
    const steps = stepsFromEvents([
      ev("assertion", 1, { element: { tag: "div", id: "total", text: "$10" }, check: { kind: "contains", expected: "$10" } }),
      ev("assertion", 2, { element: { tag: "div", id: "toast" }, check: { kind: "visible" } }),
      ev("assertion", 3, { element: { tag: "div", id: "x" }, check: { kind: "text" } }),
    ], O);
    expect(steps.map((s) => s.label)).toEqual(['Check "$10" contains "$10"', 'Check "#toast" is visible']);
    expect(steps[0].assert).toEqual({ kind: "contains", expected: "$10" });
    expect(steps[1].assert).toEqual({ kind: "visible" });
  });

  it("ignores network, console and elementless events", () => {
    const steps = stepsFromEvents([
      ev("api_request", 1, { request: { url: "/api" } }),
      ev("console_error", 2, { message: "x" }),
      ev("click", 3, {}),
    ], O);
    expect(steps).toEqual([]);
  });
});

describe("testFromSession", () => {
  const session = (events: TraceBugEvent[], url = O + "/cart?x=1") =>
    ({ sessionId: "s1", events, environment: { url } } as unknown as StoredSession);
  const pay = () => ev("click", 1, { element: { tag: "button", text: "Pay" } });

  it("builds a test on the session's origin", () => {
    const t = testFromSession(session([pay()]), 1)!;
    expect(t.id).toMatch(/^tst_/);
    expect(t.origin).toBe(O);
    expect(t.startUrl).toBe(O + "/cart?x=1"); // the query can pick a different page (?wcmmode=disabled)
    expect(t.fromSessionId).toBe("s1");
    expect(t.name).toBe('Click "Pay" on /cart');
  });

  it("drops the query when a value in it was masked at capture", () => {
    expect(testFromSession(session([pay()], O + "/cart?token=[REDACTED]"), 1)!.startUrl).toBe(O + "/cart");
  });

  it("returns null with nothing to replay or no web origin", () => {
    expect(testFromSession(session([ev("console_error", 1, {})]))).toBeNull();
    expect(testFromSession(session([pay()], "file:///x.html"))).toBeNull();
    expect(testFromSession(session([pay()], ""))).toBeNull();
  });
});

describe("destructiveStep / nameOf", () => {
  it("finds a step that pays, deletes or sends", () => {
    expect(destructiveStep([{ kind: "click", label: 'Click "Delete account"', target: { text: "Delete account" } }])).toBe('Click "Delete account"');
    expect(destructiveStep([{ kind: "click", label: 'Click "Next"', target: { text: "Next" } }])).toBeNull();
  });
  it("names an element by label, aria-label, text, name, id, tag", () => {
    expect(nameOf({ label: "Email", name: "e" })).toBe("Email");
    expect(nameOf({ text: "Line one\nline two" })).toBe("Line one");
    expect(nameOf({ id: "go" })).toBe("#go");
    expect(nameOf(undefined)).toBe("element");
  });
});

describe("resolveTarget", () => {
  function page(html: string) {
    document.body.innerHTML = html;
    return document;
  }

  it("ranks test id, id, aria-label, field name, role + text, selector, text", () => {
    const d = page(`
      <button data-testid="pay-btn">Pay now</button>
      <button id="go">Go</button>
      <button aria-label="Close dialog">x</button>
      <input name="email">
      <a href="/h">Help center</a>
      <div class="card"><span>Total</span></div>
      <p><b>Deep text</b></p>`);
    expect(resolveTarget({ testId: "pay-btn", text: "Other" }, d)?.textContent).toBe("Pay now");
    expect(resolveTarget({ id: "go" }, d)?.id).toBe("go");
    expect(resolveTarget({ ariaLabel: "Close dialog" }, d)?.textContent).toBe("x");
    expect(resolveTarget({ tag: "input", name: "email" }, d)?.getAttribute("name")).toBe("email");
    expect(resolveTarget({ tag: "a", text: "Help center" }, d)?.getAttribute("href")).toBe("/h");
    expect(resolveTarget({ selector: ".card span" }, d)?.textContent).toBe("Total");
    expect(resolveTarget({ text: "Deep text" }, d)?.tagName).toBe("B");
  });

  it("falls through a stale id to the next locator", () => {
    const d = page(`<button>Save</button>`);
    expect(resolveTarget({ id: "gone", tag: "button", text: "Save" }, d)?.textContent).toBe("Save");
  });

  it("for a check, never locates by text", () => {
    const d = page(`<div id="total">$12</div><span>$10</span>`);
    expect(resolveTarget({ tag: "span", text: "$10" }, d, true)).toBeNull();
    expect(resolveTarget({ id: "total", text: "$10" }, d, true)?.id).toBe("total");
  });

  it("survives a broken selector and quotes in names", () => {
    const d = page(`<input name='a"b'>`);
    expect(resolveTarget({ selector: "##bad" }, d)).toBeNull();
    expect(resolveTarget({ tag: "input", name: 'a"b' }, d)).not.toBeNull();
  });

  it("is self-contained: its source runs on its own", () => {
    const fn = new Function("return (" + resolveTarget.toString() + ")")();
    const d = page(`<button id="x">X</button>`);
    expect(fn({ id: "x" }, d)?.id).toBe("x");
  });
});

describe("editing a saved test", () => {
  const steps = stepsFromEvents([
    ev("input", 1, { element: { ...email, value: "a@b.c" } }),
    ev("click", 2, { element: { tag: "button", text: "Go" } }),
    ev("assertion", 3, { element: { tag: "div", id: "msg" }, check: { kind: "visible" } }),
  ], O);

  it("changing a value rebuilds the label", () => {
    const next = editStepValue(steps, 0, { value: "x@y.z" });
    expect(next[0]).toMatchObject({ value: "x@y.z", label: 'Type "x@y.z" in "email"' });
    expect(steps[0].value).toBe("a@b.c");
  });

  it("asked at run drops the value; turning it off starts empty", () => {
    const asked = editStepValue(steps, 0, { askAtRun: true });
    expect(asked[0].askAtRun).toBe(true);
    expect(asked[0].value).toBeUndefined();
    expect(asked[0].label).toBe('Type in "email" (asked at run)');
    const back = editStepValue(asked, 0, { askAtRun: false, value: "" });
    expect(back[0].askAtRun).toBeUndefined();
    expect(back[0].value).toBe("");
  });

  it("only type and select steps take a value", () => {
    expect(editStepValue(steps, 1, { value: "nope" })[1]).toBe(steps[1]);
  });

  it("counts, removes, and knows when only checks are left", () => {
    expect(testCounts(steps)).toEqual({ steps: 3, checks: 1, asked: 0 });
    expect(hasActions(steps)).toBe(true);
    expect(hasActions(removeStep(removeStep(steps, 0), 0))).toBe(false);
  });

  it("testFromSession keeps a network or console failure only", () => {
    const s = { sessionId: "s1", events: [ev("click", 1, { element: { tag: "button", text: "Pay" } })], environment: { url: O + "/" } } as unknown as StoredSession;
    expect(testFromSession(s, 1, { kind: "network", needle: "/api", display: "POST /api 500" })!.failure).toEqual({ kind: "network", needle: "/api", display: "POST /api 500" });
    expect(testFromSession(s, 1, { kind: "none", needle: "", display: "" })!.failure).toBeUndefined();
  });

  it("labels every kind", () => {
    expect(stepLabel({ kind: "navigate", url: O + "/a?b=1" })).toBe("Go to /a");
    expect(stepLabel({ kind: "wait_url", url: "/done" })).toBe("Wait for /done");
    expect(stepLabel({ kind: "select", target: { name: "c" }, askAtRun: true })).toBe('Select in "c" (asked at run)');
    expect(stepLabel({ kind: "assert", target: { id: "t" }, assert: { kind: "value", expected: "5" } })).toBe('Check "#t" value is "5"');
  });
});

describe("checkbox clicks", () => {
  it("a click on a checkbox or its label is not a second toggle", () => {
    const box = { tag: "input", type: "checkbox", id: "news", name: "news", selector: "#news" };
    const steps = stepsFromEvents([
      ev("click", 1, { element: box }),
      ev("input", 2, { element: { ...box, value: "checked" } }),
      ev("click", 3, { element: { tag: "label", text: "Terms" } }),
      ev("input", 4, { element: { tag: "input", type: "checkbox", name: "terms", value: "checked" } }),
      ev("click", 5, { element: { tag: "button", text: "Go" } }),
    ], O);
    expect(steps.map((s) => s.label)).toEqual(['Check "news"', 'Check "terms"', 'Click "Go"']);
  });
});

describe("start page and asked values", () => {
  it("accepts a start page only on the test's site", () => {
    const o = "https://shop.test";
    expect(startUrlOnSite("https://shop.test/cart?x=1", o)).toBe("https://shop.test/cart?x=1");
    expect(startUrlOnSite("/login", o)).toBe("https://shop.test/login");
    expect(startUrlOnSite("  https://shop.test  ", o)).toBe("https://shop.test/");
    expect(startUrlOnSite("https://evil.test/", o)).toBeNull();
    expect(startUrlOnSite("http://shop.test/", o)).toBeNull();
    expect(startUrlOnSite("javascript:alert(1)", o)).toBeNull();
    expect(startUrlOnSite("//evil.test/x", o)).toBeNull();
    expect(startUrlOnSite("", o)).toBeNull();
  });

  it("remembered values only fit the same asked steps", () => {
    const a = { steps: [
      { kind: "type" as const, label: 'Type "a" in "email"', value: "a" },
      { kind: "type" as const, label: 'Type in "pw" (asked at run)', askAtRun: true },
    ] };
    const moved = { steps: [a.steps[1], a.steps[0]] };
    const another = { steps: [a.steps[0], { ...a.steps[1], label: 'Type in "pin" (asked at run)' }] };
    expect(askedSig(a)).toBe(askedSig({ steps: [...a.steps] }));
    expect(askedSig(moved)).not.toBe(askedSig(a));
    expect(askedSig(another)).not.toBe(askedSig(a));
    expect(askedSig(a)).not.toContain('"a"');
  });
});

describe("runHeadline", () => {
  const click = { kind: "click", label: 'Click "Pay"' } as never;
  const check = { kind: "assert", label: 'Check "Total" contains "$10"', assert: { kind: "contains", expected: "$10" } } as never;
  it("says when a pass checked nothing on the page", () => {
    expect(runHeadline({ result: "passed" }, [click])).toBe("Passed (no checks)");
    expect(runHeadline({ result: "passed" }, [click, check])).toBe("Passed");
    expect(runHeadline({ result: "failed", failedStep: 0 }, [click])).toBe('Failed at step 1: Click "Pay"');
  });
});
