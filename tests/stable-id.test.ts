// Ids a page makes up on every load are left out of saved selectors, and old
// selectors that hold one still find their element (src/locator.ts fallback).
import { describe, it, expect } from "vitest";
import { looksGeneratedId } from "../src/stable-id";
import { buildSelector, svgName } from "../src/collectors";
import { resolveTarget } from "../src/locator";
import { stepsFromEvents, manualStep, insertStep, looksLikeSelector } from "../src/test-steps";
import type { TraceBugEvent } from "../src/types";

// jsdom has no CSS.escape; ids here need none.
if (!(globalThis as any).CSS) (globalThis as any).CSS = { escape: (x: string) => x };

describe("looksGeneratedId", () => {
  it("flags ids that change per load", () => {
    for (const id of ["highcharts-q0az17f-0", ":r3:", "ember412", "item-1690000000", "a1b2c3d4", "react-select-2", "3f2a9c1e-77b0-4c1d-9a2e-1b2c3d4e5f60"]) {
      expect(looksGeneratedId(id), id).toBe(true);
    }
  });
  it("keeps real ids", () => {
    for (const id of ["Hex1", "Lig1", "email", "uibox", "section2", "main-nav", "step-3", "checkout_form"]) {
      expect(looksGeneratedId(id), id).toBe(false);
    }
  });
});

describe("buildSelector and SVG names", () => {
  it("skips a made-up id and walks up instead; reads SVG classes", () => {
    document.body.innerHTML = `<div id="chart-box"><div id="highcharts-q0az17f-0"><svg><rect class="highcharts-background"></rect><rect class="highcharts-plot-background"></rect></svg></div></div>`;
    const rect = document.querySelectorAll("rect")[1] as unknown as HTMLElement;
    const sel = buildSelector(rect);
    expect(sel).not.toContain("q0az17f");
    expect(sel).toContain("rect.highcharts-plot-background");
    expect(document.querySelector(sel)).toBe(rect);
  });
  it("names chart parts by aria-label, <title>, text, or the one text in their group", () => {
    document.body.innerHTML = `<svg>
      <g aria-label="Revenue, series 1 of 2"><path id="p1"></path></g>
      <g><path id="p2"><title>Q3: 120</title></path></g>
      <g class="legend-item"><rect id="sw"></rect><text id="t">Profit</text></g>
    </svg>`;
    expect(svgName(document.getElementById("p1") as unknown as SVGElement)).toBe("Revenue, series 1 of 2");
    expect(svgName(document.getElementById("p2") as unknown as SVGElement)).toBe("Q3: 120");
    expect(svgName(document.getElementById("t") as unknown as SVGElement)).toBe("Profit");
    expect(svgName(document.getElementById("sw") as unknown as SVGElement)).toBe("Profit");
  });
  it("names an icon inside a button or link after the control, not 'svg'", () => {
    document.body.innerHTML = `
      <button aria-label="Copy branch name"><svg id="i1"><path id="i1p"></path></svg></button>
      <span id="tip">Notifications</span><a href="#" aria-labelledby="tip"><svg><path id="i2"></path></svg></a>
      <button><svg id="i3"></svg> Merge</button>
      <div><svg><path id="i4"></path></svg></div>`;
    expect(svgName(document.getElementById("i1p") as unknown as SVGElement)).toBe("Copy branch name");
    expect(svgName(document.getElementById("i1") as unknown as SVGElement)).toBe("Copy branch name");
    expect(svgName(document.getElementById("i2") as unknown as SVGElement)).toBe("Notifications");
    expect(svgName(document.getElementById("i3") as unknown as SVGElement)).toBe("Merge");
    expect(svgName(document.getElementById("i4") as unknown as SVGElement)).toBe("");
  });
});

describe("resolveTarget with a stale made-up id", () => {
  it("keeps the id's fixed parts and finds the element on the new load", () => {
    document.body.innerHTML = `<div id="highcharts-zz91xk2-0"><svg><rect></rect><rect id="hit"></rect></svg></div>`;
    expect(resolveTarget({ tag: "rect", selector: "#highcharts-q0az17f-0 > svg > rect:nth-of-type(2)" }, document)?.id).toBe("hit");
  });
  it("leaves a real id alone (no loose match)", () => {
    document.body.innerHTML = `<div id="cart-2"><button id="b">x</button></div>`;
    expect(resolveTarget({ tag: "button", selector: "#cart-1 > button" }, document)).toBe(null);
  });
});

describe("resolveTarget when positions shifted", () => {
  it("drops nth-of-type when one element still fits (a tooltip group was added before it)", () => {
    document.body.innerHTML = `<div class="c"><svg class="r"><g class="tip"></g><g class="a"></g><g class="lbl"><path></path><path class="trk" id="hit"></path></g></svg></div>`;
    expect(resolveTarget({ tag: "path", selector: "div.c > svg.r > g.lbl:nth-of-type(2) > path.trk:nth-of-type(2)" }, document)?.id).toBe("hit");
  });
  it("does not guess when several elements fit", () => {
    document.body.innerHTML = `<svg><g class="x"><path class="p"></path></g><g class="x"><path class="p"></path></g></svg>`;
    expect(resolveTarget({ tag: "path", selector: "svg > g.x:nth-of-type(5) > path.p" }, document)).toBe(null);
  });
  it("prefers the match with the recorded words when a selector fits several", () => {
    document.body.innerHTML = `<svg><g class="li"><text>Sales</text></g></svg><svg><g class="li"><text id="hit">Revenue</text></g></svg>`;
    expect(resolveTarget({ tag: "text", text: "Revenue", selector: "g.li > text" }, document)?.id).toBe("hit");
  });
});

describe("click point", () => {
  it("keeps where in the element the click landed", () => {
    const e = (data: any): TraceBugEvent => ({ id: "e1", sessionId: "s", projectId: "p", type: "click" as any, page: "/", timestamp: 1, data });
    const steps = stepsFromEvents([e({ element: { tag: "div", id: "maincontainer", selector: "#maincontainer", clickAt: { x: 40.4, y: 12 } } })], "https://a.example");
    expect(steps[0].at).toEqual({ x: 40, y: 12 });
  });
});

describe("Add a step (Home)", () => {
  const O = "https://a.example";
  it("tells a selector from words", () => {
    expect(looksLikeSelector("#save")).toBe(true);
    expect(looksLikeSelector("button.primary")).toBe(true);
    expect(looksLikeSelector("form > button")).toBe(true);
    expect(looksLikeSelector("Save")).toBe(false);
    expect(looksLikeSelector("Total.")).toBe(false);
    expect(looksLikeSelector("Add to cart")).toBe(false);
  });
  it("builds clicks, typing, checks and pages, and refuses what can't run", () => {
    expect(manualStep("click", "Add to cart", "", O)).toMatchObject({ kind: "click", target: { text: "Add to cart" }, label: 'Click "Add to cart"' });
    expect(manualStep("type", "#email", "qa@x.io", O)).toMatchObject({ kind: "type", target: { selector: "#email" }, value: "qa@x.io" });
    expect(manualStep("contains", "#total", "$40.00", O)).toMatchObject({ kind: "assert", assert: { kind: "contains", expected: "$40.00" } });
    expect(manualStep("navigate", "", "/checkout", O)).toMatchObject({ kind: "navigate", url: O + "/checkout" });
    expect(manualStep("wait_url", "", O + "/done?x=1", O)).toMatchObject({ kind: "wait_url", url: "/done" });
    expect(manualStep("navigate", "", "https://evil.example/", O)).toHaveProperty("error");
    expect(manualStep("click", "", "", O)).toHaveProperty("error");
    expect(manualStep("contains", "#t", "", O)).toHaveProperty("error");
  });
  it("inserts where asked", () => {
    const a = manualStep("click", "A", "", O) as any, b = manualStep("click", "B", "", O) as any, c = manualStep("click", "C", "", O) as any;
    expect(insertStep([a, b], c, 1).map((s) => s.target.text)).toEqual(["A", "B", "C"]);
    expect(insertStep([a, b], c, -1).map((s) => s.target.text)).toEqual(["C", "A", "B"]);
    expect(insertStep([a, b], c, 0).map((s) => s.target.text)).toEqual(["A", "C", "B"]);
  });
});
