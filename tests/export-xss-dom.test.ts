// Audit 2026-12-09 A-02 / A-03 (P1), checked on the real exported file, not on
// a helper: build an export whose page-derived strings all carry markup and
// attribute break-outs, open it in a DOM that runs its scripts, render every
// panel, then hover and focus every element. Nothing from the payload may
// become an element, an event-handler attribute or a running script; every
// payload string must still be readable as text.
// A string check on the shipped viewer is in export-escaping.test.ts.
import { describe, it, expect } from "vitest";
import { JSDOM, VirtualConsole } from "jsdom";
import { buildReplayHtml, type BundlePayload } from "../src/exporters/html-template";

const PAYLOADS = [
  // Closed with "</script >" too: the pre-fix escape rewrote only the exact
  // "</script>", so this one ran when the file was opened (checked by hand).
  `</script ><script>window.__xss="a02-space"</script >`,
  `</SCRIPT\t><img src=x onerror="window.__xss='a02-case'">`,
  `<!--<script>window.__xss="comment"</script>`,
  `x" onmouseover="window.__xss='a03-dq'" data-x="`,
  `x' onfocus='window.__xss="a03-sq"' autofocus tabindex='0`,
  `"><svg onload="window.__xss='svg'"></svg>`,
  `**<img src=x onerror="window.__xss='md'">** _<b>i</b>_ \`<i>c</i>\``,
];
const P = (i: number) => PAYLOADS[i % PAYLOADS.length];

function hostilePayload(): BundlePayload {
  const stack = `TypeError: ${P(0)}\n    at ${P(3)} (https://shop.test/${encodeURIComponent(P(1))}.js:1:1)`;
  return {
    meta: {
      title: P(0), severity: "high", priority: "p1", summary: P(1), rootCause: P(2),
      page: `https://shop.test/?q=${P(3)}`, generatedAt: 1765000000000, sessionId: `sess_${P(4)}`,
      environment: P(5), durationMs: 1000,
    },
    description: `# ${P(6)}\n\n- ${P(3)}\n> ${P(4)}\n\n\`\`\`\n${P(0)}\n\`\`\`\n\n${P(5)}`,
    events: PAYLOADS.map((s, i) => ({ timestamp: 1765000000100 + i, type: "click", description: s, elapsed: "0:01", isError: i % 2 === 0 })),
    screenshots: [],
    info: PAYLOADS.map((s, i) => ({ k: `${s}${i}`, v: P(i + 1) })),
    consoleErrors: PAYLOADS.map((s, i) => ({ message: s, stack, timestamp: 1765000000300 + i })),
    consoleLogs: PAYLOADS.map((s, i) => ({ level: i % 2 ? "warn" : "error", message: s, stack, timestamp: 1765000000300 + i })),
    networkErrors: PAYLOADS.map((s, i) => ({ method: "POST", url: `https://api.test/${s}`, status: 500, duration: 5, timestamp: 1765000000400 + i, response: P(i + 2) })),
    networkRequests: PAYLOADS.map((s, i) => ({ method: "GET", url: `https://api.test/x?${s}`, status: 200 + i, duration: 5, timestamp: 1765000000400 + i, response: s })),
    actions: PAYLOADS.map((s, i) => ({ action: s, detail: P(i + 1), timestamp: 1765000000100 + i })),
    actionChips: PAYLOADS.map((s, i) => ({ kind: "click", verb: s, nounLabel: P(i + 1), target: P(i + 2), detail: P(i + 3), timestamp: 1765000000100 + i, isError: false, frustration: P(i + 4) })),
    annotations: PAYLOADS.map((s) => ({ text: s })),
    elementAnnotations: PAYLOADS.map((s) => ({ selector: s, innerText: s, comment: s, component: { name: s, source: { file: `src/${s}.tsx`, line: 3 } } })),
    voiceTranscripts: PAYLOADS.map((s, i) => ({ text: s, timestamp: 1765000000500 + i, durationMs: 10 })),
    rootCauseHint: P(2),
    playwrightTest: `test(${JSON.stringify(P(0))}, async () => {});`,
    playwrightTestFilename: `${P(1)}.spec.ts`,
  } as unknown as BundlePayload;
}

function open(html: string) {
  const errors: string[] = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(String(e && (e as Error).message)));
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "file:///C:/x/tracebug-report.html", virtualConsole: vc });
  return { dom, errors };
}

/** Every element the payload could have made, or any handler attribute at all. */
function injected(doc: Document): string[] {
  const out: string[] = [];
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const a of Array.from(el.attributes)) {
      if (/^on/i.test(a.name)) out.push(`${el.tagName.toLowerCase()}[${a.name}]`);
      if (a.name === "data-x" || a.name === "autofocus") out.push(`${el.tagName.toLowerCase()}[${a.name}]`);
    }
    if (el.tagName === "IMG" && el.getAttribute("src") === "x") out.push("img[src=x]");
  }
  return out;
}

describe("exported .html: page text never becomes markup (A-02, A-03)", () => {
  it("renders every panel with the payloads as text, and runs none of them", async () => {
    const html = buildReplayHtml(hostilePayload());
    const scriptsBefore = (html.match(/<script\b/gi) || []).length;
    const { dom, errors } = open(html);
    const win = dom.window as unknown as Window & { __xss?: string };
    const doc = win.document;
    await new Promise((r) => setTimeout(r, 50));

    // The viewer really ran: its panels hold the payload, as text.
    const consoleText = doc.getElementById("panel-console")?.textContent || "";
    expect(consoleText).toContain(PAYLOADS[3]);
    expect(doc.getElementById("panel-network")?.textContent || "").toContain("onmouseover");
    expect(doc.getElementById("desc-md")?.textContent || "").toContain(`<img src=x onerror=`);
    expect(doc.getElementById("summary")?.textContent).toBe(PAYLOADS[1]);

    // The data block ended where TraceBug ended it: no extra <script> in the file.
    expect(doc.querySelectorAll("script").length).toBe(scriptsBefore);

    // Hover, focus and click every element: a handler smuggled into an
    // attribute (A-03) would run here.
    for (const el of Array.from(doc.querySelectorAll("*"))) {
      for (const type of ["mouseover", "mouseenter", "focus", "focusin"]) {
        el.dispatchEvent(new win.Event(type, { bubbles: true }));
      }
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(win.__xss).toBeUndefined();
    expect(injected(doc)).toEqual([]);
    expect(errors.filter((e) => /__xss/.test(e))).toEqual([]);
    dom.window.close();
  });

  it("a test-run export (saved test Replay result) is just as inert", async () => {
    const p = hostilePayload() as unknown as Record<string, unknown>;
    p.testRun = {
      testId: "tst_1", name: P(0), site: "https://shop.test", startUrl: `https://shop.test/${P(3)}`,
      result: "failed", ranAt: "2026-12-14T10:00:00.000Z", durationMs: 1000, failedStepNumber: 1, failedStepLabel: P(4),
      message: P(1), expected: P(3), actual: P(5), recordedBug: P(6),
      steps: PAYLOADS.map((s, i) => ({ n: i + 1, label: s, kind: "click", status: i === 0 ? "failed" : "passed" })),
      consoleErrors: PAYLOADS.slice(0, 3), failedRequests: PAYLOADS.slice(3),
    };
    const { dom } = open(buildReplayHtml(p as unknown as BundlePayload));
    const win = dom.window as unknown as Window & { __xss?: string };
    await new Promise((r) => setTimeout(r, 50));
    for (const el of Array.from(win.document.querySelectorAll("*"))) {
      for (const type of ["mouseover", "focus"]) el.dispatchEvent(new win.Event(type, { bubbles: true }));
    }
    expect(win.__xss).toBeUndefined();
    expect(injected(win.document)).toEqual([]);
    dom.window.close();
  });
});
