// Run: node e2e/mask-capture.e2e.mjs [--browser=chromium|firefox] [--sdk=<path>] [--verbose]
//
// PRIV-7: a masked region (`.tb-mask`, `.tb-block`, `[data-tb-mask]`, the blur
// tool's marks) must not be in a screenshot's PIXELS — not just look covered.
// Every masked thing on the fixture is drawn in pure red; nothing unmasked is.
// Each capture path is decoded and its red pixels counted: there must be none,
// while the blue unmasked text is still there and the masks are gone from the
// page afterwards.
//   1. SDK page, html2canvas (Chromium + Firefox)      → TraceBug.takeScreenshot()
//   2. Extension, chrome.tabs.captureVisibleTab        → __TraceBugExtension.takeScreenshot()
//   3. Replay failure shot: the worker bundle's mask expression, then CDP
//      Page.captureScreenshot (what background.js does after a failed run)
// `--sdk=<file>` runs part 1 against another page SDK build (e.g. the one
// before the fix, to see the check fail). All values are synthetic.
import { chromium, firefox } from "playwright";
import { readFileSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedTabCapture } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, PUBLIC_DIR } from "./paths.mjs";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const BROWSERS = arg("browser") ? [arg("browser")] : ["chromium", "firefox"];
const SDK = arg("sdk") || join(PUBLIC_DIR, "tracebug-sdk.js");
const H2C = createRequire(import.meta.url).resolve("html2canvas/dist/html2canvas.min.js");
const VERBOSE = process.argv.includes("--verbose");
const PORT = 4331;
const ORIGIN = `http://localhost:${PORT}`;

const CARD = "4111 1111 1111 1111";
const SSN = "000-12-3456";
const NAME = "Zed Synthetic";

const fixture = (sdk) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Masked regions</title>
<style>
  body { font: bold 34px/1.2 Arial, sans-serif; margin: 12px; background: #fff; color: #000; }
  .row { height: 48px; margin: 4px 0; overflow: hidden; }
  .red { color: #f00; } .blue { color: #00f; }
  .tb-blurred-el { filter: blur(12px); }
  button { font: inherit; background: #fff; border: 0; padding: 0; }
</style></head><body>
<div class="row blue" id="free">Visible text 0123</div>
<div class="row"><span id="m1" class="tb-mask red">${CARD}</span></div>
<div class="row" data-tb-mask><b><i class="red">${SSN}</i></b></div>
<div class="row tb-block"><button class="red">Pay ${NAME}</button></div>
<div class="row tb-mask"><div class="tb-block"><span class="red">${NAME} overlap</span></div></div>
<div class="row tb-blurred-el tb-mask" data-tb-blurred="1"><span class="red">Blurred ${CARD}</span></div>
<div class="row tb-mask"><img id="redimg" width="260" height="40" alt=""></div>
<div class="row tb-mask" id="sh1"></div>
<div class="row" id="sh2"></div>
<div class="row" id="later"></div>
<script>
  const c = document.createElement("canvas"); c.width = 26; c.height = 4;
  const x = c.getContext("2d"); x.fillStyle = "#f00"; x.fillRect(0, 0, 26, 4);
  document.getElementById("redimg").src = c.toDataURL();
  document.getElementById("sh1").attachShadow({ mode: "open" }).innerHTML = '<span style="color:#f00">Shadow ${SSN}</span>';
  document.getElementById("sh2").attachShadow({ mode: "open" }).innerHTML = '<span class="tb-mask" style="color:#f00">Inner ${NAME}</span>';
  setTimeout(() => { document.getElementById("later").innerHTML = '<span data-tb-mask style="color:#f00">Late ${CARD}</span>'; }, 50);
</script>
${sdk ? `<script src="/html2canvas.min.js"></script><script src="/tracebug-sdk.js"></script>
<script>window.TraceBug.init({ projectId: "mask-capture-e2e", enabled: "all" });</script>` : ""}
</body></html>`;

const server = createServer((req, res) => {
  const p = new URL(req.url, ORIGIN).pathname;
  if (p === "/tracebug-sdk.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(SDK)); return; }
  if (p === "/html2canvas.min.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(H2C)); return; }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(fixture(p === "/sdk"));
});
await new Promise((r) => server.listen(PORT, r));

let passes = 0, failures = 0, current = "";
const held = [];
let streaming = VERBOSE;
const check = (name, ok, extra = "") => {
  const line = `${ok ? "PASS" : "FAIL"}  [${current}] ${name}${extra ? " — " + extra : ""}`;
  if (ok) passes++; else { failures++; streaming = true; }
  if (!streaming) { held.push(line); return; }
  while (held.length) console.log(held.shift());
  console.log(line);
};

/** Decode an image in the page and count pure-red, pure-blue and mask-grey pixels. */
function countPixels(page, url) {
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let red = 0, blue = 0, grey = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      // Pure red only: TraceBug's coral accent (255, 92, 108) is not page content.
      if (r > 150 && g < 70 && b < 70) red++;
      if (b > 170 && r < 90 && g < 90) blue++;
      if (Math.abs(r - 59) < 6 && Math.abs(g - 63) < 6 && Math.abs(b - 71) < 6) grey++;
    }
    return { red, blue, grey, w: c.width, h: c.height };
  }, url);
}

/** The page is as it was: masks off, nothing left behind. */
function pageRestored(page) {
  return page.evaluate(() => getComputedStyle(document.getElementById("m1")).color === "rgb(255, 0, 0)"
    && (document.adoptedStyleSheets || []).length === 0
    && !("__tracebugCaptureMaskOff" in window));
}

function expectMasked(px, what) {
  check(`${what}: no masked pixel (red) in the image`, px.red === 0, `red=${px.red} ${px.w}x${px.h}`);
  check(`${what}: unmasked text still captured (blue)`, px.blue > 200, `blue=${px.blue}`);
  check(`${what}: masked regions drawn as boxes`, px.grey > 2000, `grey=${px.grey}`);
}

// ── 1. SDK page: html2canvas ───────────────────────────────────────────────
for (const name of BROWSERS) {
  current = `sdk/${name}`;
  let browser;
  try { browser = await (name === "firefox" ? firefox : chromium).launch({ headless: true }); }
  catch (e) { check("browser launches", false, String(e.message || e).split("\n")[0]); continue; }
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 560 } });
    await page.goto(`${ORIGIN}/sdk`, { waitUntil: "load" });
    await page.waitForFunction(() => !!window.TraceBug && typeof window.html2canvas === "function" && !!document.querySelector("#later span"));
    const shot = await page.evaluate(() => window.TraceBug.takeScreenshot().then((s) => s && s.dataUrl));
    check("screenshot taken", typeof shot === "string" && shot.startsWith("data:image/png"));
    if (shot) expectMasked(await countPixels(page, shot), "html2canvas screenshot");
    check("page unchanged after the capture", await pageRestored(page));
  } catch (e) {
    check("run", false, String(e.message || e).split("\n")[0]);
  } finally { await browser.close(); }
}

// ── 2 + 3. Extension (Chromium) ────────────────────────────────────────────
if (!arg("sdk") && BROWSERS.includes("chromium")) {
  current = "extension";
  const EXT = withGrantedTabCapture(EXT_SRC_DIR, "mask-capture");
  const ctx = await chromium.launchPersistentContext(
    mkdtempSync(join(tmpdir(), "tb-mask-e2e-")),
    { ...extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]), viewport: { width: 900, height: 560 } },
  );
  try {
    let sw = ctx.serviceWorkers()[0];
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
    const page = await ctx.newPage();
    await page.goto(`${ORIGIN}/plain`, { waitUntil: "load" });
    await page.bringToFront();
    const started = await sw.evaluate(async (port) => {
      const [tab] = await chrome.tabs.query({ url: `http://localhost:${port}/*` });
      try { await handleComboAction({ type: "TB_START_RECORDING", tabId: tab.id, video: false }, {}); return { ok: true }; }
      catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    }, PORT);
    check("the capture starts", started.ok, started.error || "");
    await page.waitForFunction(() => !!window.__TraceBugExtension, null, { timeout: 12000 });
    await page.waitForTimeout(800);

    // The worker only screenshots the tab that is showing (background.js
    // CAPTURE_SCREENSHOT). The extension opens its own first-run tab a moment
    // after install, and when that lands in front the capture is refused and
    // the SDK keeps its placeholder: 4 of 12 runs failed that way (2026-12-05).
    // Close every other tab and wait until ours is the active one.
    for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
    await page.bringToFront();
    const activeOk = await sw.evaluate(async (port) => {
      for (let i = 0; i < 40; i++) {
        const tabs = await chrome.tabs.query({});
        const ours = tabs.find((t) => (t.url || "").startsWith(`http://localhost:${port}/`));
        if (tabs.length === 1 && ours && ours.active) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    }, PORT);
    check("the page is the only tab, and in front", activeOk);
    const warnings = [];
    page.on("console", (m) => { if (/TraceBug/.test(m.text())) warnings.push(m.text().slice(0, 160)); });
    const tabs = await sw.evaluate(() => chrome.tabs.query({}).then((ts) => ts.map((t) => `${t.active ? "*" : ""}${(t.url || "").slice(0, 40)}`)));
    // EXT-2: with no real input on the page for 5 s, a request the page makes
    // itself gets no page pixels (the SDK falls back to its placeholder).
    await page.waitForTimeout(5300);
    const refused = await page.evaluate(() => window.__TraceBugExtension.takeScreenshot().then((s) => s && s.dataUrl, (e) => "err " + e));
    const rpx = typeof refused === "string" && refused.startsWith("data:") ? await countPixels(page, refused) : null;
    check("no real input: a page's own screenshot request gets no page pixels (EXT-2)",
      !rpx || !(rpx.w === 900 && rpx.h === 560), rpx ? `${rpx.w}x${rpx.h}` : String(refused).slice(0, 60));
    // The content script relays a page's screenshot request only after real input (EXT-2).
    await page.keyboard.press("Shift");
    const shot = await page.evaluate(() => window.__TraceBugExtension.takeScreenshot().then((s) => s && s.dataUrl, (e) => "err " + e));
    check("captureVisibleTab screenshot taken", typeof shot === "string" && shot.startsWith("data:image/png"), String(shot).slice(0, 60));
    if (typeof shot === "string" && shot.startsWith("data:")) {
      const px = await countPixels(page, shot);
      // A failed capture gives the 400x200 placeholder, not the page: say so, with why.
      check("captureVisibleTab gave the page, not the placeholder", px.w === 900 && px.h === 560,
        `${px.w}x${px.h} tabs=${JSON.stringify(tabs)} warnings=${JSON.stringify(warnings)}`);
      expectMasked(px, "captureVisibleTab screenshot");
    }
    check("page unchanged after the capture", await pageRestored(page));

    current = "replay-cdp";
    const exprs = await sw.evaluate(() => (typeof TraceBugReplay === "undefined" ? null
      : { on: TraceBugReplay.captureMaskOnExpression(), off: TraceBugReplay.CAPTURE_MASK_OFF_EXPRESSION }));
    check("the worker's Replay bundle exports the mask", !!exprs);
    if (exprs) {
      // A Replay run has no TraceBug bar on the page; this capture still does.
      await page.evaluate(() => { const r = document.getElementById("tracebug-root"); if (r) r.style.display = "none"; });
      const on = await page.evaluate((e) => (0, eval)(e), exprs.on);
      check("mask installed and verified in the page", on && on.applied === true && on.count > 0, JSON.stringify(on));
      const buf = await page.screenshot(); // Playwright's Chromium screenshot is CDP Page.captureScreenshot
      await page.evaluate((e) => (0, eval)(e), exprs.off);
      expectMasked(await countPixels(page, "data:image/png;base64," + buf.toString("base64")), "CDP screenshot");
      check("page unchanged after the capture", await pageRestored(page));
    }
  } catch (e) {
    check("run", false, String(e.message || e).split("\n")[0]);
  } finally { await ctx.close(); }
}

server.close();
const total = passes + failures;
if (failures) { console.log(`FAILED — ${failures} of ${total} checks failed`); process.exit(1); }
console.log(`ALL CHECKS PASSED — ${passes}/${total} checks passed`);
