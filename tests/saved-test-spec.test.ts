// ADR 013: a saved test exports as the same kind of Playwright spec a capture
// does: same locators, same check matchers, masked values never written out.
import { describe, it, expect } from "vitest";
import { playwrightFromTest, savedTestFilename } from "../src/exporters/playwright-test";
import type { SavedTest } from "../src/test-steps";

const base: SavedTest = {
  id: "tst_1",
  name: "Checkout shows the total",
  origin: "https://shop.example",
  startUrl: "https://shop.example/cart?promo=1",
  steps: [
    { kind: "type", label: "t", target: { name: "email", selector: "#email" }, value: "a@b.c" },
    { kind: "type", label: "t", target: { name: "pw", type: "password" }, askAtRun: true },
    { kind: "check", label: "c", target: { name: "terms", tag: "input", type: "checkbox" } },
    { kind: "select", label: "s", target: { name: "country", tag: "select" }, value: "India" },
    { kind: "click", label: "c", target: { tag: "button", text: "Pay now" } },
    { kind: "wait_url", label: "w", url: "/done" },
    { kind: "navigate", label: "n", url: "https://shop.example/orders" },
    { kind: "assert", label: "a", target: { id: "total", text: "$10" }, assert: { kind: "contains", expected: "$10" } },
  ],
};

describe("playwrightFromTest", () => {
  const spec = playwrightFromTest(base)!;

  it("starts on the start page and runs every step in order", () => {
    expect(spec).toContain("const BASE_URL = process.env.BASE_URL || 'https://shop.example';");
    expect(spec).toContain("await page.goto(BASE_URL + '/cart?promo=1');");
    const order = [
      "page.locator('#email').fill('a@b.c')",
      "fill('TODO-asked-at-run'); // asked at each run",
      ".check();",
      "selectOption({ label: 'India' })",
      "page.getByRole('button', { name: 'Pay now' }).click()",
      "waitForURL((u) => u.pathname === '/done')",
      "await page.goto(BASE_URL + '/orders');",
      "await expect(page.locator('#total'), ",
    ].map((s) => spec.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("warns on a destructive click and counts checks", () => {
    expect(spec).toContain("WARNING: this flow clicks 'Pay now'");
    expect(spec).toContain("// Checks: 1.");
  });

  it("asserts the recorded bug is gone when the test has one", () => {
    const withBug = playwrightFromTest({ ...base, failure: { kind: "network", needle: "/api/pay", display: "POST /api/pay → 500" } })!;
    expect(withBug).toContain("failedRequests.filter((f) => f.includes('/api/pay'))");
    expect(spec).toContain("expect(pageErrors, 'The captured flow should complete without page errors')");
  });

  it("returns null with only checks and waits", () => {
    expect(playwrightFromTest({ ...base, steps: base.steps.filter((s) => s.kind === "assert" || s.kind === "wait_url") })).toBeNull();
  });

  it("names the file after the test", () => {
    expect(savedTestFilename(base)).toBe("checkout-shows-the-total.spec.ts");
    expect(savedTestFilename({ name: "!!!" })).toBe("tracebug-test.spec.ts");
  });
});
