// Suggested checks (PLAN-suggested-checks.md, Phase 0): what the page shows
// now becomes at most three proposed checks. Nothing masked, sensitive,
// hidden or TraceBug's own is ever proposed, and an existing check isn't repeated.
import { describe, it, expect, beforeEach } from "vitest";
import { suggestChecks, MAX_SUGGESTIONS } from "../src/suggest-checks";
import type { TestStep } from "../src/test-steps";

// jsdom has no layout: treat everything not hidden by an attribute or inline style as visible.
const visible = (el: Element) => {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if ((e as HTMLElement).hidden || (e as HTMLElement).style?.display === "none") return false;
  }
  return true;
};
const suggest = (steps: TestStep[] = [], max?: number) => suggestChecks(document, steps, { isVisible: visible, max });

beforeEach(() => { document.body.innerHTML = ""; });

describe("messages", () => {
  it("suggests a showing alert, status and toast, as contains checks", () => {
    document.body.innerHTML = `
      <div role="alert">Payment failed. Try another card.</div>
      <div role="status">Saved</div>
      <div class="toast toast-success"><span>Profile updated</span></div>`;
    const got = suggest();
    expect(got.map((s) => s.expected)).toEqual(["Payment failed. Try another card.", "Saved", "Profile updated"]);
    expect(got.every((s) => s.kind === "contains" && s.reason === "message")).toBe(true);
    expect(got[1].label).toBe('Message shows "Saved"');
  });

  it("counts a toast and its inner text once", () => {
    document.body.innerHTML = `<div class="notification"><p class="message">Order placed</p></div>`;
    expect(suggest().map((s) => s.expected)).toEqual(["Order placed"]);
  });

  it("a button styled as success is not a message", () => {
    document.body.innerHTML = `<button class="btn btn-success">Save changes</button><a class="alert-link" href="#">More</a>`;
    expect(suggest()).toEqual([]);
  });

  it("aria-live regions count, aria-live=off doesn't", () => {
    document.body.innerHTML = `<div aria-live="polite">3 items in your cart</div><div aria-live="off">Ignored text</div>`;
    expect(suggest().map((s) => s.expected)).toEqual(["3 items in your cart"]);
  });
});

describe("heading", () => {
  it("suggests the first h1 in main", () => {
    document.body.innerHTML = `<header><h1>Shop</h1></header><main><h1>Dashboard</h1><h1>Second</h1></main>`;
    const got = suggest();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ reason: "heading", expected: "Dashboard", label: 'Heading shows "Dashboard"' });
  });
  it("falls back to h2 when there is no h1", () => {
    document.body.innerHTML = `<h2>Your orders</h2>`;
    expect(suggest()[0]?.expected).toBe("Your orders");
  });
  it("messages come before the heading", () => {
    document.body.innerHTML = `<h1>Checkout</h1><div role="alert">Card declined</div>`;
    expect(suggest().map((s) => s.reason)).toEqual(["message", "heading"]);
  });
});

describe("never suggested", () => {
  it("masked regions", () => {
    document.body.innerHTML = `<div class="tb-mask"><div role="alert">Your SSN 123 is wrong</div></div><h1 class="tb-block">Secret</h1>`;
    expect(suggest()).toEqual([]);
  });
  it("TraceBug's own UI", () => {
    document.body.innerHTML = `<div id="tracebug-root"><div role="status">Saved as test</div><h1>TraceBug</h1></div>`;
    expect(suggest()).toEqual([]);
  });
  it("hidden elements", () => {
    document.body.innerHTML = `<div role="alert" hidden>Old error</div><div class="toast" style="display:none">Gone</div><h1 hidden>Nope</h1>`;
    expect(suggest()).toEqual([]);
  });
  it("text with no letters, too short or too long", () => {
    document.body.innerHTML = `<div role="status">42</div><div role="alert">!</div><div role="alert">${"x".repeat(130)}</div>`;
    expect(suggest()).toEqual([]);
  });
  it("text that looks like a token", () => {
    document.body.innerHTML = `<div role="status">Key ghp_abcdefghijklmnopqrstuvwxyz0123456789 created</div>`;
    expect(suggest()).toEqual([]);
  });
  it("text an existing check already covers", () => {
    document.body.innerHTML = `<div role="status">Saved</div><h1>Dashboard</h1>`;
    const steps: TestStep[] = [{ kind: "assert", label: 'Check "Saved"', target: { tag: "div", text: "Saved" }, assert: { kind: "contains", expected: "Saved" } }];
    expect(suggest(steps).map((s) => s.expected)).toEqual(["Dashboard"]);
  });
  it("the same text twice", () => {
    document.body.innerHTML = `<div role="status">Saved</div><div class="toast">Saved</div>`;
    expect(suggest().map((s) => s.expected)).toEqual(["Saved"]);
  });
});

describe("limits and shape", () => {
  it(`at most ${MAX_SUGGESTIONS}, or max`, () => {
    document.body.innerHTML = [1, 2, 3, 4, 5].map((n) => `<div role="status">Message number ${n}</div>`).join("") + "<h1>Title</h1>";
    expect(suggest()).toHaveLength(MAX_SUGGESTIONS);
    expect(suggest([], 1)).toHaveLength(1);
  });
  it("uses the first line, cut to 80 chars", () => {
    const long = "A".repeat(50) + " " + "B".repeat(50);
    document.body.innerHTML = `<div role="alert">${long}</div>`;
    expect(suggest()[0].expected.length).toBeLessThanOrEqual(80);
    expect(suggest()[0].label.length).toBeLessThan(60);
  });
  it("carries a locator the spec can use", () => {
    document.body.innerHTML = `<div role="status" data-testid="save-msg">Saved</div>`;
    expect(suggest()[0].element).toMatchObject({ tag: "div", testId: "save-msg", role: "status", text: "Saved" });
  });
  it("an empty page suggests nothing", () => {
    expect(suggest()).toEqual([]);
  });
});
