// Run: node e2e/ext-video-mask.e2e.mjs   (--headful to watch)
//
// PRIV-7 video policy, real extension recorder (owner, 2026-12-05): a video
// cannot hide a masked area, so video fails closed.
//   1. A mask appears mid-recording (what the HUD's Blur does): the recording
//      stops by itself, the ticket opens with NO video, says why, and neither
//      the page nor chrome.storage.local keeps a recording to restore.
//   2. Capture Bug with video on while something is already masked (Blur
//      before recording): no screen share at all; a capture without video
//      runs instead and says why.
//   3. Mask added then removed before Stop: still no video.
// The no-mask path is ext-video-recording-tab.e2e.mjs. Synthetic values only.
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedTabCapture } from "./ext-host-access.mjs";
import { EXT_SRC_DIR, extensionLaunchOptions } from "./paths.mjs";

const PORT = 4293;
const html = (masked) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Video mask</title></head><body>
<h1>Billing</h1><p id="acct">Account ACCT-SYN-55501</p>${masked ? `<p class="tb-mask">Card 4111 1111 1111 1111</p>` : ""}
</body></html>`;
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(html(req.url.includes("masked")));
});
await new Promise((r) => server.listen(PORT, r));

const VERBOSE = process.argv.includes("--verbose");
let failures = 0, passes = 0, streaming = VERBOSE;
const held = [];
const check = (name, ok, extra = "") => {
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`;
  if (ok) passes++; else { failures++; streaming = true; }
  if (!streaming) { held.push(line); return; }
  while (held.length) console.log(held.shift());
  console.log(line);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function newContext(label) {
  const EXT = withGrantedTabCapture(EXT_SRC_DIR, label);
  return chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), `tb-video-mask-${label}-`)), extensionLaunchOptions([
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  ]));
}
async function inject(sw, url) {
  return sw.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
    return tab.id;
  }, url);
}
const startVideo = (sw, tabId) => sw.evaluate(async (id) => chrome.tabs.sendMessage(id, {
  type: "TB_START_RECORDING", video: true, withMic: false, blurFirst: false, delaySec: 0, surfaceMode: "tab",
}).catch((e) => ({ error: String(e && e.message) })), tabId);
const storedVideo = (sw) => sw.evaluate(async () => {
  const d = await chrome.storage.local.get(["tb_rec_data_v2", "tb_rec_meta_v2"]);
  return (d["tb_rec_data_v2"] || "").length;
});
const offscreens = (sw) => sw.evaluate(async () => {
  try { return (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length; } catch { return -1; }
});
const toastSays = (page, re) => page.waitForFunction(
  (src) => [...document.querySelectorAll(".bt-toast, [class*='toast']")].some((t) => new RegExp(src).test(t.textContent || "")),
  re.source, { timeout: 10000, polling: 100 },
).then(() => true, () => false);
const modalVideo = (page) => page.evaluate(() => {
  const v = document.querySelector("#tracebug-quick-bug-modal video, #tb-qb-video");
  return v ? (v.currentSrc || v.src || "").length : 0;
});
const NO_VIDEO = /No video: part of the page is masked/;

async function scenario(label, fn) {
  const ctx = await newContext(label);
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
    await fn(ctx, sw);
  } catch (e) {
    check(`[${label}] runs`, false, String(e && e.message || e).split("\n")[0]);
  } finally { await ctx.close().catch(() => {}); }
}

// ── 1. Mask appears mid-recording ──────────────────────────────────────────
await scenario("mid", async (ctx, sw) => {
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await sleep(400);
  const tabId = await inject(sw, `http://localhost:${PORT}/*`);
  await sleep(400);
  await startVideo(sw, tabId);
  const recording = await page.waitForFunction(() => !!document.getElementById("tracebug-recording-hud"), null, { timeout: 12000 }).then(() => true, () => false);
  check("[mid] video recording started (HUD up)", recording);
  await sleep(2500);
  check("[mid] recorder running", (await offscreens(sw)) === 1);
  // What the HUD's Blur does to the clicked element.
  await page.evaluate(() => document.getElementById("acct").classList.add("tb-blurred-el", "tb-mask"));
  check("[mid] the ticket says why there is no video", await toastSays(page, NO_VIDEO));
  await sleep(1500);
  check("[mid] the recording stopped by itself (HUD gone)", !(await page.evaluate(() => !!document.getElementById("tracebug-recording-hud"))));
  check("[mid] the ticket opened", await page.evaluate(() => !!document.getElementById("tracebug-quick-bug-modal")));
  check("[mid] the ticket has no video", (await modalVideo(page)) === 0, String(await modalVideo(page)));
  check("[mid] no stored video to restore (chrome.storage.local)", (await storedVideo(sw)) === 0, String(await storedVideo(sw)));
  const restored = await page.evaluate(() => new Promise((resolve) => {
    const id = "probe-" + Date.now();
    const onRes = (e) => { if (e.detail && e.detail.id === id) { window.removeEventListener("tracebug-rec-response", onRes); resolve(e.detail.result || null); } };
    window.addEventListener("tracebug-rec-response", onRes);
    window.dispatchEvent(new CustomEvent("tracebug-rec-request", { detail: { id, type: "tb:rec:last-recording" } }));
    setTimeout(() => resolve("timeout"), 4000);
  }));
  check("[mid] the recorder has no last recording either", restored === null || (restored && !restored.dataUrl && !restored.durationMs), JSON.stringify(restored).slice(0, 80));
});

// ── 2. Something already masked when Capture Bug starts with video on ─────
await scenario("start", async (ctx, sw) => {
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/masked`, { waitUntil: "load" });
  await sleep(400);
  const tabId = await inject(sw, `http://localhost:${PORT}/*`);
  await sleep(400);
  await startVideo(sw, tabId);
  check("[start] says why there is no video", await toastSays(page, NO_VIDEO));
  check("[start] a capture without video runs instead (HUD up)",
    await page.waitForFunction(() => !!document.getElementById("tracebug-recording-hud"), null, { timeout: 8000 }).then(() => true, () => false));
  await sleep(1000);
  check("[start] no screen recorder was started", (await offscreens(sw)) === 0, String(await offscreens(sw)));
  await page.click('#tracebug-recording-hud [data-tb-hud="stop"]').catch(() => {});
  await sleep(1500);
  check("[start] no stored video", (await storedVideo(sw)) === 0);
});

// ── 3. Mask added, then removed before Stop ───────────────────────────────
await scenario("gone", async (ctx, sw) => {
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await sleep(400);
  const tabId = await inject(sw, `http://localhost:${PORT}/*`);
  await sleep(400);
  await startVideo(sw, tabId);
  await page.waitForFunction(() => !!document.getElementById("tracebug-recording-hud"), null, { timeout: 12000 }).catch(() => {});
  await sleep(2000);
  await page.evaluate(() => { const el = document.getElementById("acct"); el.setAttribute("data-tb-mask", ""); });
  await sleep(300);
  await page.evaluate(() => { const el = document.getElementById("acct"); el.removeAttribute("data-tb-mask"); });
  await sleep(2000);
  await page.click('#tracebug-recording-hud [data-tb-hud="stop"]').catch(() => {});
  await sleep(2000);
  check("[gone] no video in the ticket", (await modalVideo(page)) === 0);
  check("[gone] no stored video", (await storedVideo(sw)) === 0, String(await storedVideo(sw)));
});

server.close();
const total = `${passes}/${passes + failures} checks passed`;
if (failures) { console.log(`FAILED — ${failures} of ${passes + failures} checks failed`); process.exit(1); }
console.log(`ALL CHECKS PASSED — ${total}`);
