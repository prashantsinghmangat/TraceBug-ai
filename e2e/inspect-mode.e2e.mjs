// Run: node e2e/inspect-mode.e2e.mjs
// End-to-end check of inspect mode + style evidence on the live sandbox:
// activate → hover paints the box-model overlay + tooltip → click attaches
// an "inspect" annotation with computed styles → the export carries the
// evidence (payload.elementAnnotations + "Element evidence" in description).
import { chromium } from "playwright";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "website", "public");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  const p = join(PUBLIC_DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
await new Promise((r) => server.listen(4175, r));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://localhost:4175" });
const page = await context.newPage();

let failures = 0;
// Output only: counts every check, but stays quiet while they all pass. The
// moment one fails it flushes the run so far and streams the rest — a failing
// check is only legible next to the ones that got that far. `--verbose` prints
// everything from the start. Assertions, timeouts and order are untouched.
const VERBOSE = process.argv.includes("--verbose");
let passes = 0;
let _streaming = VERBOSE;
const _held = [];
const check = (name, ok, extra = "") => {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`;
  if (ok) passes++;
  else { failures++; _streaming = true; }
  if (!_streaming) { _held.push(line); return; }
  while (_held.length) console.log(_held.shift());
  console.log(line);
};
const total = () => `${passes}/${passes + failures} checks passed`;

try {
  await page.goto("http://localhost:4175/try.html", { waitUntil: "load" });
  await page.waitForTimeout(1500);
  // try.html deliberately does not load the SDK on page load any more (see
  // its own comment: loading it unconditionally would race the extension's
  // injected copy and lock the page into page mode) — the "No extension? Try
  // the in-page demo" button is what loads it now. Without this click
  // window.TraceBug stays undefined and every call below throws.
  await page.click("#inPageDemoBtn");
  await page.waitForTimeout(1000);

  await page.evaluate(() => window.TraceBug.startRecording());
  await page.waitForTimeout(300);
  // A real interaction first, so the session has events and persists.
  await page.click("#applyBtn");
  await page.waitForTimeout(500);
  await page.evaluate(() => window.TraceBug.activateInspectMode());
  check("inspect mode reports active", await page.evaluate(() => window.TraceBug.isInspectModeActive()));

  // Hover the Place order button → overlay + tooltip paint.
  const btn = await page.locator("#orderBtn").boundingBox();
  await page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await page.waitForTimeout(300);
  const overlay = await page.evaluate(() => {
    const layer = document.getElementById("tracebug-inspect-layer");
    if (!layer) return null;
    const tip = layer.querySelector('[data-tb-i="tip"]');
    const content = layer.querySelector('[data-tb-i="content"]');
    return {
      tipShown: tip && tip.style.display !== "none" ? tip.textContent : null,
      contentShown: content && content.style.display !== "none",
    };
  });
  check("box-model overlay paints on hover", !!overlay?.contentShown);
  check("tooltip shows the style summary", !!overlay?.tipShown && /color #|px/.test(overlay.tipShown), (overlay?.tipShown || "").split("\n")[1] || "");

  // Click → annotation with styles lands in the store.
  await page.mouse.click(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await page.waitForTimeout(400);
  const ann = await page.evaluate(() => {
    const r = window.TraceBug.getAnnotationReport();
    const a = r.elementAnnotations[r.elementAnnotations.length - 1];
    return a ? { intent: a.intent, selector: a.selector, hasStyles: !!a.styles, color: a.styles?.colors?.color, contrast: a.styles?.contrast?.ratio ?? null } : null;
  });
  check("click attaches an inspect annotation", ann?.intent === "inspect", ann?.selector);
  check("annotation carries computed styles", !!ann?.hasStyles, `color=${ann?.color} contrast=${ann?.contrast}`);

  // After a click the note field opens, focused: the first Esc only closes
  // it (and keeps the default comment); the second Esc exits.
  const noteOpen = await page.evaluate(() => {
    const n = document.querySelector('#tracebug-inspect-layer [data-tb-i="note"]');
    return !!n && n.style.display !== "none" && document.activeElement === n;
  });
  check("note field opens focused after a click", noteOpen);
  await page.keyboard.press("Escape");
  check("first Esc closes the note, inspect stays on", await page.evaluate(() => window.TraceBug.isInspectModeActive()));
  await page.keyboard.press("Escape");
  const stillActive = await page.evaluate(() => window.TraceBug.isInspectModeActive());
  check("Esc exits inspect mode", stillActive === false);
  check("a non-React element carries no component info", ann && !(await page.evaluate(() => {
    const r = window.TraceBug.getAnnotationReport();
    return r.elementAnnotations[r.elementAnnotations.length - 1].component;
  })));

  // React component info: plant a fiber the way React does (an expando on the
  // DOM node, read in the page's main world), then inspect that element.
  await page.evaluate(() => {
    function ProfileCard() {}
    function CheckoutPage() {}
    document.getElementById("applyBtn")["__reactFiber$e2e"] = {
      type: "button",
      _debugSource: { fileName: "/Users/alice/shop/src/components/ProfileCard.tsx", lineNumber: 42 },
      memoizedProps: { email: "jane.doe@example.com" },
      return: { type: ProfileCard, return: { type: CheckoutPage, return: null } },
    };
    window.TraceBug.activateInspectMode();
  });
  const apply = await page.locator("#applyBtn").boundingBox();
  await page.mouse.move(apply.x + apply.width / 2, apply.y + apply.height / 2);
  await page.waitForTimeout(300);
  const tip = await page.evaluate(() => document.querySelector('#tracebug-inspect-layer [data-tb-i="tip"]')?.textContent || "");
  check("tooltip names the React component and file", tip.includes("<ProfileCard> in <CheckoutPage> · src/components/ProfileCard.tsx:42"), tip.split("\n")[1] || "");
  await page.mouse.click(apply.x + apply.width / 2, apply.y + apply.height / 2);
  await page.waitForTimeout(400);
  const comp = await page.evaluate(() => {
    const r = window.TraceBug.getAnnotationReport();
    return r.elementAnnotations[r.elementAnnotations.length - 1].component || null;
  });
  check("annotation carries component names + project-relative source",
    comp?.names?.join(",") === "ProfileCard,CheckoutPage" && comp?.source?.file === "src/components/ProfileCard.tsx" && comp?.source?.line === 42,
    JSON.stringify(comp));
  check("no props or home dir leak into the annotation", !/jane|alice/.test(JSON.stringify(comp)));

  // Note + "Copy for agent": type a note, Enter saves it, Copy puts every
  // captured element on the clipboard as markdown, without a ticket.
  await page.keyboard.type("Radius should be 16px");
  await page.keyboard.press("Enter");
  const saved = await page.evaluate(() => {
    const r = window.TraceBug.getAnnotationReport();
    return r.elementAnnotations[r.elementAnnotations.length - 1].comment;
  });
  check("Enter saves the note on the element", saved === "Radius should be 16px", saved);
  check("typing the note didn't exit inspect", await page.evaluate(() => window.TraceBug.isInspectModeActive()));
  const copyLabel = await page.evaluate(() => document.querySelector('#tracebug-inspect-layer [data-tb-i="copy"]')?.textContent);
  check("Copy button shows the element count", copyLabel === "Copy 2 for agent", copyLabel);
  await page.click('#tracebug-inspect-layer [data-tb-i="copy"]');
  await page.waitForTimeout(400);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check("clipboard holds the agent block with both elements", clip.includes("## UI notes from TraceBug (2 elements)") && clip.includes("2. Radius should be 16px") && clip.includes("1. (no note)"), clip.split("\n")[0]);
  check("agent block names the component and file", clip.includes("Component: `<ProfileCard> in <CheckoutPage> · src/components/ProfileCard.tsx:42`"));
  const hintNow = await page.evaluate(() => document.querySelector('#tracebug-inspect-layer [data-tb-i="hint"]')?.textContent || "");
  check("hint confirms the copy and says no ticket", /Copied 2 elements.*no ticket/.test(hintNow), hintNow);
  check("Copy click didn't capture the button as an element", await page.evaluate(() => window.TraceBug.getAnnotationReport().elementAnnotations.length) === 2);
  await page.keyboard.press("Escape");

  // Annotate mode's banner offers the same copy.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.evaluate(() => window.TraceBug.activateAnnotateMode());
  await page.waitForTimeout(300);
  const bannerBtn = await page.evaluate(() => {
    const b = document.getElementById("tracebug-annotate-copy");
    return b ? { shown: b.style.display !== "none", label: b.textContent } : null;
  });
  check("annotate banner shows Copy for agent with the count", bannerBtn?.shown && bannerBtn.label === "Copy 2 for agent", JSON.stringify(bannerBtn));
  await page.click("#tracebug-annotate-copy");
  await page.waitForTimeout(400);
  const clip2 = await page.evaluate(() => navigator.clipboard.readText());
  check("annotate banner copy fills the clipboard", clip2.includes("## UI notes from TraceBug (2 elements)"));
  check("annotate mode stays on after copying", await page.evaluate(() => window.TraceBug.isAnnotateModeActive?.() ?? true));
  await page.evaluate(() => window.TraceBug.deactivateAnnotateMode());

  // Layout hints: a padded box flush inside a padded card (stacked spacing),
  // and a too-wide child inside an overflow:hidden card (cut off).
  await page.evaluate(() => {
    const wrap = document.createElement("div");
    wrap.id = "tbcard";
    wrap.setAttribute("style", "position:fixed;left:20px;top:20px;width:300px;box-sizing:border-box;padding:24px;overflow:hidden;background:#eee;z-index:5");
    wrap.innerHTML = '<div id="tbprofile" style="padding:16px;background:#ccc">Profile</div><div id="tbwide" style="width:400px;height:20px;background:#999"></div>';
    document.body.appendChild(wrap);
    window.TraceBug.activateInspectMode();
  });
  const prof = await page.locator("#tbprofile").boundingBox();
  await page.mouse.move(prof.x + 5, prof.y + 5);
  await page.waitForTimeout(300);
  const tip3 = await page.evaluate(() => document.querySelector('#tracebug-inspect-layer [data-tb-i="tip"]')?.textContent || "");
  check("tooltip shows the stacked-spacing hint", tip3.includes("stacked spacing on top + right + left: 40px = 16px padding (div#tbprofile) + 24px padding (div#tbcard)"), tip3.split("\n").pop());
  const wide = await page.locator("#tbwide").boundingBox();
  await page.mouse.click(wide.x + 5, wide.y + 5);
  await page.waitForTimeout(300);
  const hints = await page.evaluate(() => {
    const r = window.TraceBug.getAnnotationReport();
    return r.elementAnnotations[r.elementAnnotations.length - 1].styles?.spacing || [];
  });
  check("annotation carries the cut-off hint", hints.some((h) => h === "cut off: extends 124px past the right edge of div#tbcard (overflow: hidden)"), JSON.stringify(hints));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.getElementById("tbcard")?.remove());

  // Export path end-to-end: the GitHub markdown flows through buildReport →
  // elementAnnotations → the Element Evidence section. Give the session
  // buffer a moment to flush to storage first.
  await page.waitForTimeout(2500);
  const md = await page.evaluate(() => window.TraceBug.getGitHubIssue());
  check("GitHub markdown includes Element Evidence", !!md && md.includes("Element Evidence"), md ? "" : "no markdown");
  check("markdown carries the style receipt", !!md && /contrast \d/.test(md));
  check("markdown carries the layout hint", !!md && md.includes("Layout hint: cut off: extends 124px"));
  check("markdown carries the component line", !!md && md.includes("Component: `<ProfileCard> in <CheckoutPage> · src/components/ProfileCard.tsx:42`"));
} catch (err) {
  console.error("E2E error:", err);
  failures++;
} finally {
  server.close();
  await browser.close();
}

console.log(failures === 0 ? `\nALL CHECKS PASSED — ${total()}` : `\n${failures} CHECK(S) FAILED — ${total()}`);
process.exit(failures === 0 ? 0 : 1);
