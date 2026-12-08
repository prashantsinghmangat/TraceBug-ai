// Run: node e2e/ext-early-errors.e2e.mjs   (gate e2e:early-errors)
//
// Errors a page logs while it loads, after a page change mid-capture
// (docs-internal/plans/done/PLAN-early-capture.md). The SDK only comes back on the tab's
// "complete" — the end of the whole load — so before early-capture.js, errors
// from the page's own startup never reached the ticket. The second page here
// logs an error inline, at DOMContentLoaded and on window load, while a slow
// image holds "complete" back for a few seconds. All three must be in the
// ticket, in that order, with nothing twice. Real worker path: the capture is
// started through handleComboAction, the reload is a real click, and the
// worker's own tabs.onUpdated does the early injection and the re-injection.
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedTabCapture } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR } from "./paths.mjs";

const PORT = 4311;
const SLOW_MS = 4000;
const EXT = withGrantedTabCapture(EXT_SRC_DIR, "early-errors");

const FIRST = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Early errors 1</title></head><body>
<h1>Cart</h1><button id="go" onclick="location.href='/second'">Add to cart</button></body></html>`;
const SECOND = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Early errors 2</title>
<script>console.error("tb-early-inline");</script></head><body>
<h1>Checkout</h1><img src="/slow.png" alt="">
<script src="/app.js"></script>
<script>
  document.addEventListener("DOMContentLoaded", function () { console.error("tb-early-dcl"); });
  window.addEventListener("load", function () { console.error("tb-late-load"); });
  setTimeout(function () { throw new Error("tb-early-throw"); }, 300);
</script></body></html>`;
// 1x1 transparent PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const server = createServer((req, res) => {
  // A synchronous app bundle: real pages reach DOMContentLoaded only after
  // their scripts ran, not milliseconds after the document starts.
  if (req.url.startsWith("/app.js")) {
    setTimeout(() => { res.writeHead(200, { "content-type": "text/javascript" }); res.end("window.__app = 1;"); }, 700);
    return;
  }
  if (req.url.startsWith("/slow.png")) {
    setTimeout(() => { res.writeHead(200, { "content-type": "image/png" }); res.end(PNG); }, SLOW_MS);
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url.startsWith("/second") ? SECOND : FIRST);
});
await new Promise((r) => server.listen(PORT, r));

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-early-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

let passes = 0, failures = 0;
const VERBOSE = process.argv.includes("--verbose");
const held = [];
let streaming = VERBOSE;
const check = (name, ok, extra = "") => {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`;
  if (ok) passes++; else { failures++; streaming = true; }
  if (!streaming) { held.push(line); return; }
  while (held.length) console.log(held.shift());
  console.log(line);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });

  const started = await sw.evaluate(async (port) => {
    const [tab] = await chrome.tabs.query({ url: `http://localhost:${port}/*` });
    try { await handleComboAction({ type: "TB_START_RECORDING", tabId: tab.id, video: false }, {}); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  }, PORT);
  check("the capture starts", started.ok, started.error || "");
  check("the HUD is up", await page.waitForSelector("#tracebug-recording-hud", { timeout: 12000 }).then(() => true, () => false));
  await sleep(600);

  // Option B: access to this site is granted here, so the stub is registered
  // at document_start for it — for the captured tab only (the gate).
  const regs = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts({ ids: ["tb-early-main", "tb-early-gate"] }));
  check("option B: the stub and its gate are registered for this site at document_start",
    regs.length === 2 && regs.every((r) => r.runAt === "document_start" && JSON.stringify(r.matches) === '["http://localhost/*"]') &&
    regs.find((r) => r.id === "tb-early-main").world === "MAIN", JSON.stringify(regs.map((r) => [r.id, r.matches, r.world])));
  const other = await ctx.newPage();
  await other.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await other.evaluate(() => console.error("tb-other-tab"));
  await sleep(400);
  check("…another tab on the same site isn't captured: the gate switched the stub off there",
    await other.evaluate(() => !window.__tbEarly && /native code/.test(String(console.error))));
  await other.close();
  await page.bringToFront();

  // The page change mid-capture: a real click.
  const clickedAt = Date.now();
  await page.click("#go");
  // Early stub in the new page before it finishes loading.
  const early = await page.waitForFunction(() => !!window.__tbEarly, null, { timeout: SLOW_MS - 500, polling: 50 }).then(() => Date.now() - clickedAt, () => -1);
  check("the early buffer is in the new page before it finishes loading", early >= 0 && early < SLOW_MS, `${early} ms after the click`);
  check("the SDK is not back yet at that point", await page.evaluate(() => !window.__TraceBugExtension));
  const seen = await page.evaluate(() => ({ state: document.readyState, buf: (window.__tbEarly?.buf || []).map((e) => e.message) })).catch(() => ({}));
  if (VERBOSE) console.log("      at first sight:", JSON.stringify(seen));

  // The SDK returns on "complete" and takes the buffer over.
  const back = await page.waitForSelector('#tracebug-recording-hud [data-tb-hud="stop"]', { timeout: SLOW_MS + 12000 }).then(() => true, () => false);
  check("the capture continues on the new page", back);
  await sleep(800);
  check("the SDK took the buffer over", await page.evaluate(() => !window.__tbEarly));
  check("console.error is TraceBug's hook again, not the early one", await page.evaluate(() => !/native code/.test(String(console.error))));
  await page.evaluate(() => console.error("tb-after-sdk"));
  await sleep(300);

  await page.click('#tracebug-recording-hud [data-tb-hud="stop"]');
  check("the ticket opens", await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 12000 }).then(() => true, () => false));
  await sleep(1200);

  // What the ticket holds: from the session the SDK stored.
  const events = await page.evaluate(() => {
    let all = [];
    try { all = JSON.parse(localStorage.getItem("tracebug_sessions") || "[]"); } catch {}
    all.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const evs = all.flatMap((x) => x.events || []);
    return evs.filter((e) => /^(console_error|error|unhandled_rejection)$/.test(e.type))
      .map((e) => ({ type: e.type, msg: String(e.data && e.data.error && e.data.error.message || ""), early: !!(e.data && e.data.early), ts: e.timestamp }));
  });
  const html = await page.evaluate(() => document.querySelector("#tracebug-quick-bug-modal")?.innerHTML || "");
  const find = (m) => events.filter((e) => e.msg.includes(m));
  // A <head> script runs before option A's stub can land; option B (access
  // granted, as here) registers the stub at document_start, so it's caught.
  const inline = find("tb-early-inline").length;
  check('"tb-early-inline" (head script) is in the ticket once (option B)', inline === 1, `${inline} events`);
  check("the other tab's error is not in the ticket", find("tb-other-tab").length === 0);
  for (const m of ["tb-early-dcl", "tb-early-throw"]) {
    const hits = find(m);
    check(`"${m}" is in the ticket once`, hits.length === 1, `${hits.length} events`);
  }
  check('"tb-late-load" is in the ticket once', find("tb-late-load").length === 1, `${find("tb-late-load").length} events`);
  check('"tb-after-sdk" is in the ticket once', find("tb-after-sdk").length === 1, `${find("tb-after-sdk").length} events`);
  check("early ones are marked early", find("tb-early-dcl").every((e) => e.early) && find("tb-early-dcl").length > 0);
  const order = ["tb-early-dcl", "tb-late-load", "tb-after-sdk"].map((m) => (find(m)[0] || {}).ts || 0);
  check("in the order they happened", order.every((t, i) => t > 0 && (i === 0 || t >= order[i - 1])), JSON.stringify(order.map((t) => t - order[0])));
  check("the ticket's Console shows them", ["tb-early-dcl", "tb-early-throw"].every((m) => html.includes(m)));
  await sleep(500);
  const left = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts({ ids: ["tb-early-main", "tb-early-gate"] }));
  check("option B: Stop removes the registration", left.length === 0, JSON.stringify(left.map((r) => r.id)));
} catch (e) {
  check("run completes", false, String(e && e.stack || e).split("\n").slice(0, 2).join(" "));
} finally {
  await ctx.close().catch(() => {});
  server.close();
}

if (!VERBOSE && failures === 0) held.length = 0;
console.log(`early errors: ${failures ? failures + " FAILED — " : ""}${passes}/${passes + failures} checks passed`);
process.exit(failures ? 1 : 0);
