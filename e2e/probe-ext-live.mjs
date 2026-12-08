// Probe (not a gate, headful only — headless capture records a blank surface):
// does the extension's HUD switch from "Starting…" to the timer only once
// frames are really reaching the video?
//
// Records the clock page from probe-first-frame.mjs through the REAL extension
// recorder (offscreen document), logs the page clock when the HUD flips, then
// decodes the saved recording frame by frame and finds where frames resume
// after the capturer's start-up freeze. Pass = the flip comes after frames
// resume, and not long after.
//
// Run: node e2e/probe-ext-live.mjs   (npm run build first)
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { EXT_SRC_DIR, extensionLaunchOptions } from "./paths.mjs";

const PORT = 4298;
const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>TB Probe</title>
<style>html,body{margin:0;background:#888;overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="c"></canvas><script>
const BITS = 16;
const c = document.getElementById("c"), g = c.getContext("2d");
window.__base = performance.now();
window.__clock = () => Math.floor((performance.now() - window.__base) / 10) * 10;
function paint() {
  if (c.width !== innerWidth || c.height !== innerHeight) { c.width = innerWidth; c.height = innerHeight; }
  const v = Math.floor((performance.now() - window.__base) / 10) & 0xffff;
  const w = c.width / BITS;
  for (let i = 0; i < BITS; i++) {
    g.fillStyle = (v >> (BITS - 1 - i)) & 1 ? "#fff" : "#00f";
    g.fillRect(i * w, 0, w, c.height);
  }
  requestAnimationFrame(paint);
}
paint();
window.__decode = async (dataUrl) => {
  const v = document.createElement("video");
  // Decode via a Blob: the stored data URL's media type can carry a codecs
  // list with a comma ("vp9,opus"), which ends a data URL's header early.
  const b64 = dataUrl.slice(dataUrl.indexOf(";base64,") + 8);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  v.muted = true; v.src = URL.createObjectURL(new Blob([bytes], { type: "video/webm" }));
  await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = () => j(new Error("video error")); });
  const cv = document.createElement("canvas");
  cv.width = v.videoWidth; cv.height = v.videoHeight;
  const cg = cv.getContext("2d", { willReadFrequently: true });
  const read = () => {
    cg.drawImage(v, 0, 0);
    const y = Math.floor(cv.height / 2);
    const row = cg.getImageData(0, y, cv.width, 1).data;
    const lit = (x) => { const r = row[x * 4], b = row[x * 4 + 2]; return (r > 200 && b > 200) || (b > 150 && r < 90); };
    let x0 = 0, x1 = cv.width - 1;
    while (x0 < x1 && !lit(x0)) x0++;
    while (x1 > x0 && !lit(x1)) x1--;
    let val = 0;
    for (let i = 0; i < BITS; i++) {
      const x = Math.floor(x0 + ((i + 0.5) / BITS) * (x1 - x0 + 1));
      val = (val << 1) | (row[x * 4] > 128 ? 1 : 0);
    }
    return val * 10;
  };
  const out = [];
  await new Promise((resolve) => {
    const onFrame = (_n, meta) => { out.push({ t: meta.mediaTime, clock: read() }); if (!v.ended) v.requestVideoFrameCallback(onFrame); };
    v.requestVideoFrameCallback(onFrame);
    v.onended = () => setTimeout(resolve, 100);
    v.play();
  });
  return out;
};
</script></body></html>`;

const server = createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
await new Promise((r) => server.listen(PORT, r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "probe-live");
const userDir = mkdtempSync(join(tmpdir(), "tb-probe-live-"));
const opts = extensionLaunchOptions([
  `--disable-extensions-except=${EXT}`,
  `--load-extension=${EXT}`,
  "--auto-select-tab-capture-source-by-title=TB Probe",
  "--autoplay-policy=no-user-gesture-required",
]);
const ctx = await chromium.launchPersistentContext(userDir, { ...opts, headless: false, viewport: { width: 960, height: 600 } });
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await sleep(500);
  const tabId = await sw.evaluate(async (p) => {
    const [tab] = await chrome.tabs.query({ url: `http://localhost:${p}/*` });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
    return tab.id;
  }, PORT);
  await sleep(500);

  // Watch the HUD timer from inside the page so the clock readings line up.
  await page.evaluate(() => {
    window.__hudLog = [];
    let last = null;
    const tick = () => {
      const el = document.querySelector('#tracebug-recording-hud [data-tb-hud="timer"]');
      const text = el ? el.textContent : null;
      if (text !== last) { window.__hudLog.push({ clock: window.__clock(), text }); last = text; }
      requestAnimationFrame(tick);
    };
    tick();
  });

  const started = await sw.evaluate(async (id) => chrome.tabs.sendMessage(id, {
    type: "TB_START_RECORDING", video: true, withMic: false, blurFirst: false, delaySec: 0, surfaceMode: "desktop",
  }).catch((e) => ({ error: String(e && e.message) })), tabId);
  console.log("start:", JSON.stringify(started));
  await sleep(8000);
  const hudLog = await page.evaluate(() => window.__hudLog);
  await page.click('#tracebug-recording-hud [data-tb-hud="stop"]').catch(() => {});
  await sleep(3000);

  const dataUrl = await sw.evaluate(async () => (await chrome.storage.local.get("tb_rec_data_v2"))["tb_rec_data_v2"] || "");
  console.log(`recording: ${dataUrl.length} chars, starts ${JSON.stringify(dataUrl.slice(0, 50))}`);
  console.log("HUD:", hudLog.slice(0, 6).map((h) => `${h.clock}ms "${h.text}"`).join("  →  "));
  // Decode in a fresh, frontmost tab: the ticket modal (or a background
  // throttle) on the recorded page starves requestVideoFrameCallback.
  const dec = await ctx.newPage();
  await dec.goto(`http://localhost:${PORT}/`, { waitUntil: "load" });
  await dec.bringToFront();
  const frames = dataUrl ? await dec.evaluate((d) => window.__decode(d), dataUrl) : [];

  const first = hudLog.find((h) => h.text === "Starting…");
  const flip = hudLog.find((h) => h.text && /^\d\d:\d\d$/.test(h.text));

  let resume = null, gap = 0;
  for (let k = 1; k < frames.length; k++) {
    const step = frames[k].clock - frames[k - 1].clock;
    if (step > gap) { gap = step; resume = frames[k].clock; }
  }
  console.log(`video: ${frames.length} frames; first frame clock ${frames[0]?.clock} ms; longest freeze ${gap} ms, frames resume at clock ${resume} ms`);
  if (first && flip && resume != null) {
    const lag = flip.clock - resume;
    console.log(`"Starting…" shown ${flip.clock - first.clock} ms; timer appeared ${lag} ms ${lag >= 0 ? "AFTER" : "BEFORE"} frames resumed`);
    console.log(gap < 500 ? "NO FREEZE this run (nothing to compare against)" : lag >= -50 && lag < 1500 ? "PASS (within a frame or later)" : "FAIL");
  } else {
    console.log("could not compare:", JSON.stringify({ first, flip, resume }));
  }
} finally {
  await ctx.close().catch(() => {});
  server.close();
}
