// @vitest-environment jsdom
// PRIV-7 (2026-12 security audit, docs-internal/security-audit/PRIV-7-MASKING.md):
// what a masked region shows (`.tb-mask`, `.tb-block`, `[data-tb-mask]`, the
// blur tool) never reaches captured evidence: click text, checks, the DOM
// replay, Replay results, screenshots — nor anything built from them (report,
// repro steps, AI prompt, Playwright spec, saved test, .html export, MCP).
// Pixels are checked in a real browser by e2e/mask-capture.e2e.mjs.
// Every value below is synthetic.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import {
  MASK_SELECTOR, MASKED_TEXT, MASK_CAPTURE_CSS, isInMaskedRegion, unmaskedText,
  installCaptureMask, maskForCapture, captureMaskOnExpression, CAPTURE_MASK_OFF_EXPRESSION,
} from "../src/mask-regions";
import { collectClicks, collectSelectChanges, isSensitiveElement } from "../src/collectors";
import { describeCheckTarget, suggestedExpected, kindsFor, addCheckForElement, buildCheckEvent, setCheckEmitter } from "../src/checks";
import { maskReplayText } from "../src/replay-masking";
import { MASKED_MEDIA_SELECTOR, scrubHiddenInputs } from "../src/rrweb-recorder";
import { checkElement, chooseOption } from "../src/replay/page-fns";
import { appendEvent, clearAllSessions, getAllSessions } from "../src/storage";
import { buildReport } from "../src/report-builder";
import { generateAIPrompt } from "../src/exporters/ai-prompt";
import { buildAnalysisPrompt } from "../src/ai/llm-client";
import { generatePlaywrightTest } from "../src/exporters/playwright-test";
import { stepsFromEvents } from "../src/test-steps";
import { buildReplayBlob } from "../src/exporters/html-replay";
import { toolGetBugReport, toolGetReproSteps, toolGetPlaywrightTest } from "../cli/mcp-server";
import type { TraceBugEvent } from "../src/types";

// Synthetic, sensitive-looking values. None is real.
const CARD = "4111 1111 1111 1111"; // the published Visa test number
const SSN = "000-12-3456"; // never issued (area 000)
const ACCT = "ACCT-SYN-55501";
const NAME = "Zed Synthetic-Patient";
const SECRETS = [CARD, SSN, ACCT, NAME];
const expectClean = (text: string) => {
  for (const s of SECRETS) expect(text, `leaked ${s}`).not.toContain(s);
};

type Captured = { type: string; data: Record<string, unknown> };
let captured: Captured[] = [];
let stops: Array<() => void> = [];
const emit = (type: string, data: Record<string, unknown>) => { captured.push({ type, data }); };
const clickOn = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const lastClick = () => captured.filter((c) => c.type === "click").pop()!.data.element as Record<string, unknown>;

// jsdom has no layout, so innerText is undefined there: give it the text a browser would.
beforeEach(() => {
  if (!("innerText" in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get(this: HTMLElement) { return this.textContent || ""; },
    });
  }
  const g = globalThis as unknown as { CSS?: { escape?: (s: string) => string } };
  if (!g.CSS?.escape) g.CSS = { ...(g.CSS || {}), escape: (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c}`) };
  captured = [];
  stops = [collectClicks(emit as never), collectSelectChanges(emit as never)];
  document.body.innerHTML = `
    <main>
      <section id="card-panel" class="card">
        <h2 id="card-title">Payment</h2>
        <p id="card-line">Card <span id="card-no" class="tb-mask">${CARD}</span> on file</p>
        <a id="acct-link" class="tb-mask" href="/accounts/${ACCT}" aria-label="Open ${ACCT}">${ACCT}</a>
        <div id="ssn-box" data-tb-mask><b><i id="ssn-deep">${SSN}</i></b></div>
        <div id="blocked" class="tb-block"><button id="blocked-btn" aria-label="Pay ${NAME}">Pay ${NAME}</button></div>
        <div id="outer" class="tb-mask"><div id="inner" class="tb-block"><span id="both">${NAME}</span></div></div>
        <select id="plan" class="tb-mask"><option>Basic</option><option>${NAME}</option></select>
        <button id="save">Save changes</button>
      </section>
    </main>`;
});
afterEach(() => {
  for (const s of stops) s();
  setCheckEmitter(null);
});

describe("isInMaskedRegion / unmaskedText", () => {
  it("every marker, nested descendants, text nodes; not unmasked elements", () => {
    for (const id of ["card-no", "acct-link", "ssn-box", "ssn-deep", "blocked-btn", "both"]) {
      expect(isInMaskedRegion(document.getElementById(id)), id).toBe(true);
    }
    expect(isInMaskedRegion(document.getElementById("ssn-deep")!.firstChild)).toBe(true);
    for (const id of ["card-panel", "card-line", "card-title", "save"]) {
      expect(isInMaskedRegion(document.getElementById(id)), id).toBe(false);
    }
    expect(isInMaskedRegion(null)).toBe(false);
  });

  it("walks out of shadow roots to a masked host", () => {
    const host = document.createElement("div");
    host.className = "tb-mask";
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<span id="in-shadow">${SSN}</span>`;
    expect(isInMaskedRegion(root.getElementById("in-shadow"))).toBe(true);
    expect(isSensitiveElement(root.getElementById("in-shadow"))).toBe(true);
    expect(unmaskedText(root.getElementById("in-shadow"))).toBe("");
  });

  it("masked element: no text; parent: masked parts swapped for [masked]", () => {
    expect(unmaskedText(document.getElementById("card-no"))).toBe("");
    expect(unmaskedText(document.getElementById("card-line"))).toBe(`Card ${MASKED_TEXT} on file`);
    const panel = unmaskedText(document.getElementById("card-panel"));
    expectClean(panel);
    expect(panel).toContain("Payment");
    expect(panel).toContain("Save changes");
    expect(unmaskedText(document.getElementById("save"))).toBe("Save changes");
  });

  it("overlapping (nested) masked regions count once and leak nothing", () => {
    const outer = document.getElementById("outer")!.parentElement!;
    const t = unmaskedText(outer);
    expectClean(t);
    expect(t.split(MASKED_TEXT).length - 1).toBeGreaterThan(0);
  });
});

describe("click capture (collectClicks)", () => {
  it("a masked element: no text, name, link or label; marked masked; selector kept", () => {
    clickOn(document.getElementById("card-no")!);
    let el = lastClick();
    expect(el.text).toBe("");
    expect(el.masked).toBe(true);
    expect(el.selector).toBeTruthy();
    clickOn(document.getElementById("acct-link")!);
    el = lastClick();
    expect(el.text).toBe("");
    expect(el.ariaLabel).toBeUndefined();
    expect(el.href).toBeUndefined();
    expectClean(JSON.stringify(captured));
  });

  it("a descendant of a masked element (attribute marker, deep nesting) and tb-block", () => {
    clickOn(document.getElementById("ssn-deep")!);
    expect(lastClick().masked).toBe(true);
    clickOn(document.getElementById("blocked-btn")!);
    expect(lastClick().masked).toBe(true);
    expect(lastClick().ariaLabel).toBeUndefined();
    clickOn(document.getElementById("both")!);
    expectClean(JSON.stringify(captured));
  });

  it("an unmasked parent of a masked part keeps its own words only", () => {
    clickOn(document.getElementById("card-line")!);
    expect(lastClick().text).toBe(`Card ${MASKED_TEXT} on file`);
    expect(lastClick().masked).toBeUndefined();
    clickOn(document.getElementById("card-panel")!);
    expectClean(JSON.stringify(captured));
  });

  it("follows the DOM as it changes: masked later, unmasked again, added later", () => {
    const title = document.getElementById("card-title")!;
    clickOn(title);
    expect(lastClick().text).toBe("Payment");
    title.classList.add("tb-mask"); // what the blur tool does
    clickOn(title);
    expect(lastClick().text).toBe("");
    title.classList.remove("tb-mask");
    clickOn(title);
    expect(lastClick().text).toBe("Payment");

    const late = document.createElement("div");
    late.setAttribute("data-tb-mask", "");
    late.innerHTML = `<button id="late">${NAME}</button>`;
    document.getElementById("card-panel")!.appendChild(late);
    clickOn(document.getElementById("late")!);
    expect(lastClick().masked).toBe(true);
    expectClean(JSON.stringify(captured));
  });

  it("normal clicks are unchanged", () => {
    clickOn(document.getElementById("save")!);
    expect(lastClick().text).toBe("Save changes");
    expect(lastClick().masked).toBeUndefined();
  });

  it("a masked select keeps neither its choice, its index nor its options", () => {
    const sel = document.getElementById("plan") as HTMLSelectElement;
    sel.selectedIndex = 1;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    const el = captured.find((c) => c.type === "select_change")!.data.element as Record<string, unknown>;
    expect(el.selectedText).toBe("[REDACTED]");
    expect(el.selectedIndex).toBeUndefined();
    expect(el.allOptions).toBeUndefined();
    expectClean(JSON.stringify(captured));
  });
});

describe("checks (Record & Replay)", () => {
  it("a masked element offers only 'visible' and carries no text or name", () => {
    const card = document.getElementById("card-no")!;
    expect(kindsFor(card)).toEqual(["visible"]);
    const d = describeCheckTarget(document.getElementById("acct-link")!);
    expect(d.text).toBeUndefined();
    expect(d.ariaLabel).toBeUndefined();
    expectClean(JSON.stringify(d));
  });

  it("text checks on a masked element are refused; 'visible' is kept", () => {
    const events: unknown[] = [];
    setCheckEmitter((type, data) => { events.push({ type, data }); });
    expect(addCheckForElement(document.getElementById("card-no")!, "contains")).toBe(false);
    expect(addCheckForElement(document.getElementById("card-no")!, "text", CARD)).toBe(false);
    expect(addCheckForElement(document.getElementById("card-no")!, "visible")).toBe(true);
    expect(buildCheckEvent({ tag: "span", label: "x" }, "contains", CARD, true)).toBeNull();
    expectClean(JSON.stringify(events));
  });

  it("the suggested text of a parent leaves the masked part out", () => {
    const line = document.getElementById("card-line")!;
    expect(suggestedExpected(line, "contains")).toBe(`Card ${MASKED_TEXT} on file`);
    expectClean(JSON.stringify(describeCheckTarget(document.getElementById("card-panel")!)));
  });
});

describe("DOM replay (rrweb)", () => {
  it("maskReplayText masks every tb-mask / data-tb-mask text node (rrweb sends them all here)", () => {
    expect(maskReplayText(CARD, document.getElementById("card-no"))).toBe("**** **** **** ****");
    expect(maskReplayText(SSN, document.getElementById("ssn-deep"))).not.toContain("3456");
    expect(maskReplayText("Save changes", document.getElementById("save"))).toBe("Save changes");
  });

  it("rrweb's own serializer, with the recorder's options, stores no masked text", async () => {
    const { snapshot } = await import("rrweb-snapshot");
    const opts = (fn: typeof maskReplayText | undefined) => ({
      blockClass: "tb-block",
      blockSelector: `#tracebug-root, ${MASKED_MEDIA_SELECTOR}`,
      maskTextClass: "tb-mask",
      maskTextSelector: "[contenteditable][name*=\"password\" i], [data-tb-mask]",
      maskTextFn: fn,
      maskAllInputs: true,
    });
    // A full snapshot as the recorder's emit hook stores it: rrweb, then our scrub.
    const full = { type: 2, data: { node: snapshot(document, opts(maskReplayText) as never) } };
    const masked = new Set<number>();
    scrubHiddenInputs(full as never, new Set(), masked);
    const json = JSON.stringify(full);
    expectClean(json);
    expect(json).toContain("Save changes");
    expect(masked.size).toBeGreaterThan(0);
    // Later events: a node masked mid-recording, and one added inside a masked region.
    const [someId] = Array.from(masked);
    const change = { type: 3, data: { source: 0, adds: [
      { parentId: someId, node: { type: 2, id: 9001, tagName: "a", attributes: { href: `/u/${ACCT}`, title: NAME } } },
    ], attributes: [{ id: 9002, attributes: { class: "tb-mask", "aria-label": SSN } }] } };
    scrubHiddenInputs(change as never, new Set(), masked);
    expectClean(JSON.stringify(change));
    expect(masked.has(9001) && masked.has(9002)).toBe(true);
    // What the recorder stored before the fix (maskReplayText let tb-mask text through):
    const before = (text: string) => text;
    expect(JSON.stringify(snapshot(document, opts(before as never) as never))).toContain(CARD);
  });

  it("media inside a masked region is blocked", () => {
    document.body.insertAdjacentHTML("beforeend",
      `<div class="tb-mask"><img id="m-img" alt=""></div><img id="m-self" class="tb-mask" alt=""><div data-tb-mask><canvas id="m-cv"></canvas></div><img id="free" alt="">`);
    for (const id of ["m-img", "m-self", "m-cv"]) expect(document.getElementById(id)!.matches(MASKED_MEDIA_SELECTOR), id).toBe(true);
    expect(document.getElementById("free")!.matches(MASKED_MEDIA_SELECTOR)).toBe(false);
  });
});

describe("Replay results (page-fns, run in the page)", () => {
  const byId = (loc: { css?: string }) => document.querySelector(loc.css || "");
  const resolve = ((loc: { css?: string }) => byId(loc)) as never;

  it("a failed check never reports masked text as 'actual'", () => {
    const r1 = checkElement(resolve, { css: "#card-no" } as never, "contains", "nope");
    expect(r1.ok).toBe(false);
    expect(r1.actual).toBe(MASKED_TEXT);
    const r2 = checkElement(resolve, { css: "#card-panel" } as never, "contains", "nope");
    expect(r2.ok).toBe(false);
    expectClean(r2.actual);
    expect(r2.actual).toContain("Payment");
    // The comparison itself still uses the real text.
    expect(checkElement(resolve, { css: "#card-line" } as never, "contains", CARD).ok).toBe(true);
  });

  it("a masked list's options are not listed when an option is missing", () => {
    const r = chooseOption(resolve, { css: "#plan" } as never, "Premium");
    expect(r.ok).toBe(false);
    expect(r.options).toBeUndefined();
  });

  it("page-fns and the shared module use the same selector", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "src", "replay", "page-fns.ts"), "utf8");
    expect(src).toContain(`"${MASK_SELECTOR}"`);
  });
});

describe("screenshot mask (installCaptureMask)", () => {
  it("installs rules for every marker and removes them again", () => {
    const m = maskForCapture(document);
    expect(m.count).toBeGreaterThan(0);
    const has = () => Array.from(document.querySelectorAll("style")).some((s) => s.textContent === MASK_CAPTURE_CSS)
      || ((document as unknown as { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets || []).length > 0;
    expect(has()).toBe(true);
    m.off();
    expect(has()).toBe(false);
    for (const marker of [".tb-mask", ".tb-block", "[data-tb-mask]"]) expect(MASK_CAPTURE_CSS).toContain(marker);
    expect(MASK_CAPTURE_CSS).toContain("visibility: hidden");
  });

  it("does nothing on a page with no masked region", () => {
    document.body.innerHTML = "<p>plain</p>";
    const m = maskForCapture(document);
    expect(m.count).toBe(0);
    expect(m.applied).toBe(true);
    expect(document.querySelectorAll("style").length).toBe(0);
  });

  it("is self-contained, so the Replay engine can send it as source text", () => {
    const fn = new Function(`return (${installCaptureMask.toString()})`)() as typeof installCaptureMask;
    const m = fn(document, MASK_CAPTURE_CSS, "*{}", MASK_SELECTOR);
    expect(m.count).toBeGreaterThan(0);
    m.off();
    const on = new Function(`return ${captureMaskOnExpression()}`)() as { count: number };
    expect(on.count).toBeGreaterThan(0);
    expect(new Function(`return ${CAPTURE_MASK_OFF_EXPRESSION}`)()).toBe(true);
    expect(Array.from(document.querySelectorAll("style")).some((s) => s.textContent === MASK_CAPTURE_CSS)).toBe(false);
  });
});

// ── Downstream: everything built from the captured events ─────────────────
describe("downstream outputs carry no masked content", () => {
  const SID_ = "priv7-session";
  let dir = "";
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = ""; });

  function seedSession() {
    clearAllSessions();
    localStorage.clear();
    let n = 0;
    const store = (type: string, data: Record<string, unknown>) => {
      n++;
      appendEvent(SID_, {
        id: "p7e" + n, sessionId: SID_, projectId: "p", type, page: "/billing",
        timestamp: 1765000000000 + n * 100, data,
      } as TraceBugEvent, 500, 50);
    };
    for (const s of stops) s();
    stops = [collectClicks(store as never), collectSelectChanges(store as never)];
    for (const id of ["card-no", "acct-link", "ssn-deep", "blocked-btn", "both", "card-line", "card-panel", "save"]) {
      clickOn(document.getElementById(id)!);
    }
    const sel = document.getElementById("plan") as HTMLSelectElement;
    sel.selectedIndex = 1;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    store("error", { error: { message: "TypeError: total is undefined", stack: "at pay (app.js:1:1)" } });
    return getAllSessions().find((s) => s.sessionId === SID_)!;
  }

  it("report, repro steps, AI prompts, Playwright spec, saved-test steps", () => {
    const session = seedSession();
    expect(session.events.length).toBeGreaterThan(5);
    const report = buildReport(session);
    expectClean(JSON.stringify(report));
    expectClean(generateAIPrompt(report));
    expectClean(buildAnalysisPrompt(report));
    expectClean(generatePlaywrightTest(report) || "");
    expectClean(JSON.stringify(stepsFromEvents(session.events, "http://localhost")));
    // The unmasked step is still there.
    expect(JSON.stringify(report)).toContain("Save changes");
  });

  it("the ticket .html export and the MCP tools that read it", async () => {
    const session = seedSession();
    const report = buildReport(session);
    const html = await (await buildReplayBlob(session, report, { includeVideo: false })).text();
    expectClean(html);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tb-priv7-"));
    const file = path.join(dir, "masked-report.html");
    fs.writeFileSync(file, html, "utf8");
    expectClean(JSON.stringify(toolGetBugReport(dir, { file })));
    expectClean(JSON.stringify(toolGetReproSteps(dir, { file })));
    expectClean(JSON.stringify(toolGetPlaywrightTest(dir, { file })));
  });
});
