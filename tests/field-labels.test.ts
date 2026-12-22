// Testbed D2/D8/D12 (2026-12-20): forms whose inputs have no name or id were all reported as
// `Type in "field" field`, a placeholder ("e.g. SAVE10") read as the field's name, and a field typed
// before a click was typed again in the saved test. The page's own label names the field now.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { collectInputs, collectClicks, fieldLabelText, fieldLabel } from "../src/collectors";
import { generateReproSteps } from "../src/repro-generator";
import { stepsFromEvents } from "../src/test-steps";
import { fieldName } from "../src/field-name";
import type { TraceBugEvent } from "../src/types";

const FORM = `
<form>
  <label class="field"><span>Work email</span><input type="email" placeholder="you@company.com"></label>
  <div class="coupon"><label class="field"><span>Coupon code</span>
    <div class="row"><input data-k="coupon" placeholder="e.g. SAVE10"><button type="button" id="apply">Apply</button></div>
  </label></div>
  <label for="full">Full name <abbr aria-hidden="true">*</abbr></label><input id="full">
  <span id="cityLbl">City</span><input aria-labelledby="cityLbl">
  <label><span>Password</span><input type="text" data-k="pw"></label>
  <div data-tb-mask><label><span>Account 12-3456</span><input data-k="acct"></label></div>
  <input name="plain">
</form>`;

const q = (sel: string) => document.querySelector(sel) as HTMLInputElement;
let emitted: Array<{ type: string; data: any }>;
let stopInputs: () => void;
let stopClicks: () => void;
function typeInto(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = FORM;
  emitted = [];
  const emit = (type: any, data: any) => emitted.push({ type, data });
  stopInputs = collectInputs(emit);
  stopClicks = collectClicks(emit);
});
afterEach(() => { stopClicks(); stopInputs(); vi.useRealTimers(); });

describe("fieldLabelText", () => {
  it("reads a wrapping label, without the controls inside it", () => {
    expect(fieldLabelText(q('input[type="email"]'))).toBe("Work email");
    expect(fieldLabelText(q('[data-k="coupon"]'))).toBe("Coupon code");
  });
  it("reads label for=, aria-labelledby and aria-label; skips aria-hidden marks", () => {
    expect(fieldLabelText(q("#full"))).toBe("Full name");
    expect(fieldLabelText(q("[aria-labelledby]"))).toBe("City");
    document.body.insertAdjacentHTML("beforeend", '<input id="s" aria-label="Search orders">');
    expect(fieldLabelText(q("#s"))).toBe("Search orders");
  });
  it("is empty with no label, and in a masked region", () => {
    expect(fieldLabelText(q('[name="plain"]'))).toBe("");
    expect(fieldLabelText(q('[data-k="acct"]'))).toBe("");
  });
  it("comes before the placeholder in fieldLabel (D8), never before the name attribute", () => {
    expect(fieldLabel(q('[data-k="coupon"]'))).toBe("Coupon code");
    expect(fieldLabel(q('[name="plain"]'))).toBe("plain");
  });
});

describe("capture", () => {
  it("an input event carries the label; name stays the attribute", () => {
    typeInto(q('[data-k="coupon"]'), "SAVE10");
    vi.advanceTimersByTime(400);
    const el = emitted.find((e) => e.type === "input")!.data.element;
    expect(el).toMatchObject({ name: "", label: "Coupon code", value: "SAVE10" });
  });
  it("a field labelled Password is redacted even as type=text", () => {
    typeInto(q('[data-k="pw"]'), "hunter2-secret");
    vi.advanceTimersByTime(400);
    const el = emitted.find((e) => e.type === "input")!.data.element;
    expect(el.value).toBe("[REDACTED]");
    expect(JSON.stringify(emitted)).not.toContain("hunter2");
  });
  it("a masked field's label isn't captured", () => {
    typeInto(q('[data-k="acct"]'), "x");
    vi.advanceTimersByTime(400);
    expect(JSON.stringify(emitted)).not.toContain("12-3456");
  });
  it("a click's field context names the field by its label, not its placeholder", () => {
    q('[data-k="coupon"]').value = "asd"; // typed before the capture: no input event
    (document.getElementById("apply") as HTMLButtonElement).click();
    const fields = emitted.find((e) => e.type === "click")!.data.fields;
    expect(fields).toEqual([expect.objectContaining({ name: "Coupon code", value: "asd" })]);
  });
});

describe("steps", () => {
  const ev = (type: string, data: any, t: number): TraceBugEvent =>
    ({ id: `e${t}`, sessionId: "s", projectId: "p", type, page: "/cart", timestamp: t, data } as TraceBugEvent);

  it("say the label: Type ... in \"Work email\" field", () => {
    const { reproSteps } = generateReproSteps([
      ev("input", { element: { tag: "input", name: "", label: "Work email", type: "email", value: "pat@company.test", valueLength: 16 } }, 1),
    ], "", undefined, false) as any;
    const text = Array.isArray(reproSteps) ? reproSteps.join("\n") : String(reproSteps ?? "");
    expect(text).toContain('Type "pat@company.test" in "Work email" field');
    expect(text).not.toContain('"field" field');
  });

  it("a typed value isn't repeated in the click (repro) or typed twice (saved test, D12)", () => {
    const sel = ".coupon input";
    const events = [
      ev("input", { element: { tag: "input", name: "", label: "Coupon code", type: "text", value: "asd", valueLength: 3, selector: sel } }, 1),
      ev("click", { element: { tag: "button", text: "Apply", id: "apply" }, fields: [{ name: "Coupon code", label: "Coupon code", value: "asd", selector: sel }] }, 2),
    ];
    const r = generateReproSteps(events, "", undefined, false) as any;
    const text = JSON.stringify(r);
    expect(text).not.toContain('Coupon code = \\"asd\\"');
    const steps = stepsFromEvents(events, "https://shop.test");
    expect(steps.filter((s) => s.kind === "type")).toHaveLength(1);
    expect(steps[0].label).toContain("Coupon code");
  });

  it("fieldName falls back label → name → id → field", () => {
    expect(fieldName({ label: "City", name: "c" })).toBe("City");
    expect(fieldName({ name: "c", id: "x" })).toBe("c");
    expect(fieldName({ id: "x" })).toBe("x");
    expect(fieldName(undefined)).toBe("field");
    expect(fieldName({}, "dropdown")).toBe("dropdown");
  });
});
