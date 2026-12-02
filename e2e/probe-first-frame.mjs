// Probe (not a gate): does the start of a recording go MISSING, or is it just
// written LATE? offscreen.js notes MediaRecorder delivers its first real data
// ~3 s after start(). That alone doesn't say whether the frames from those
// 3 s are in the final video.
//
// The page paints its own clock (ms since load / 10, 16-bit) as a row of
// black/white cells every animation frame, records ITSELF with the recorder
// settings offscreen.js uses (start(1000), vp9/vp8), then decodes the clock
// out of the finished video's frames. If frame 0 shows the moment start()
// was called, nothing is lost.
//
// Run: node e2e/probe-first-frame.mjs [chromium|chrome|edge] [--headful]
import { chromium } from "playwright";
import { createServer } from "node:http";

const which = process.argv.find((a) => ["chromium", "chrome", "edge"].includes(a)) || "chromium";
const headless = !process.argv.includes("--headful");
const RECORD_MS = Number(process.env.PROBE_MS || 8000);
const PORT = 4297;

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>TB Probe</title>
<style>html,body{margin:0;background:#888;overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="c"></canvas><script>
const BITS = 16, ROWH = 120;
const c = document.getElementById("c"), g = c.getContext("2d");
c.width = innerWidth; c.height = innerHeight;
window.__base = performance.now();
window.__paints = [];
function paint() {
  window.__paints.push(performance.now() - window.__base);
  const v = Math.floor((performance.now() - window.__base) / 10) & 0xffff;
  if (c.width !== innerWidth || c.height !== innerHeight) { c.width = innerWidth; c.height = innerHeight; }
  const w = c.width / BITS;
  for (let i = 0; i < BITS; i++) {
    g.fillStyle = (v >> (BITS - 1 - i)) & 1 ? "#fff" : "#00f";
    g.fillRect(i * w, 0, w, c.height);
  }
  requestAnimationFrame(paint);
}
paint();

window.__record = async (ms) => {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false, preferCurrentTab: true, selfBrowserSurface: "include" });
  const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks = [], arrivals = [];
  // Watch the LIVE stream's frames, independent of the encoder.
  const live = document.createElement("video");
  live.muted = true; live.srcObject = stream; live.play();
  const liveFrames = [];
  const onLive = (_n, meta) => { liveFrames.push(performance.now() - window.__base); live.requestVideoFrameCallback(onLive); };
  live.requestVideoFrameCallback(onLive);
  rec.ondataavailable = (e) => { if (e.data.size) { chunks.push(e.data); arrivals.push({ at: performance.now() - window.__base, size: e.data.size }); } };
  const done = new Promise((r) => (rec.onstop = r));
  const startAt = performance.now() - window.__base;
  rec.start(1000);
  await new Promise((r) => setTimeout(r, ms));
  const stopAt = performance.now() - window.__base;
  rec.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  window.__blob = new Blob(chunks, { type: mimeType || "video/webm" });
  const p = window.__paints.filter((t) => t >= startAt && t <= stopAt);
  let maxGap = 0, gapAt = 0;
  for (let k = 1; k < p.length; k++) if (p[k] - p[k - 1] > maxGap) { maxGap = p[k] - p[k - 1]; gapAt = p[k - 1] - startAt; }
  const lf = liveFrames.filter((t) => t >= startAt);
  let lGap = 0, lAt = 0;
  for (let k = 1; k < lf.length; k++) if (lf[k] - lf[k - 1] > lGap) { lGap = lf[k] - lf[k - 1]; lAt = lf[k - 1] - startAt; }
  const liveInfo = { count: lf.length, first: Math.round((lf[0] ?? NaN) - startAt), maxGap: Math.round(lGap), maxGapAt: Math.round(lAt) };
  return { liveInfo, mimeType, startAt, stopAt, arrivals, size: window.__blob.size, paints: p.length, maxPaintGap: Math.round(maxGap), maxPaintGapAt: Math.round(gapAt) };
};

window.__decode = async (times) => {
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(window.__blob);
  await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = () => j(new Error("video error")); });
  // MediaRecorder webm has no duration: seek far to make the browser find it.
  if (!isFinite(v.duration)) {
    v.currentTime = 1e6;
    await new Promise((r) => (v.ondurationchange = r));
  }
  const duration = v.duration;
  const cv = document.createElement("canvas");
  cv.width = v.videoWidth; cv.height = v.videoHeight;
  const cg = cv.getContext("2d", { willReadFrequently: true });
  const read = () => {
    cg.drawImage(v, 0, 0);
    const y = Math.floor(cv.height / 2);
    const row = cg.getImageData(0, y, cv.width, 1).data;
    // Letterbox bars are black; the page is blue/white stripes. Find its edges.
    const lit = (x) => { const r = row[x * 4], b = row[x * 4 + 2]; return (r > 200 && b > 200) || (b > 150 && r < 90); };
    let x0 = 0, x1 = cv.width - 1;
    while (x0 < x1 && !lit(x0)) x0++;
    while (x1 > x0 && !lit(x1)) x1--;
    let val = 0;
    for (let i = 0; i < BITS; i++) {
      const x = Math.floor(x0 + ((i + 0.5) / BITS) * (x1 - x0 + 1));
      val = (val << 1) | (row[x * 4] > 128 ? 1 : 0);
    }
    read.mid = "x0=" + x0 + " x1=" + x1 + " w=" + cv.width;
    return val * 10;
  };
  // Seeking a cue-less webm can snap to a keyframe, so PLAY it and read every
  // decoded frame via requestVideoFrameCallback (exact mediaTime per frame).
  v.currentTime = 0;
  await new Promise((r) => (v.onseeked = r));
  const out = [];
  await new Promise((resolve) => {
    const onFrame = (_now, meta) => {
      out.push({ videoT: meta.mediaTime, clockMs: read() });
      if (!v.ended) v.requestVideoFrameCallback(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
    v.onended = () => setTimeout(resolve, 100);
    v.play();
  });
  return { duration, videoW: cv.width, videoH: cv.height, frames: out };
};
</script></body></html>`;

const server = createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
await new Promise((r) => server.listen(PORT, r));

const launch = {
  headless,
  args: ["--auto-accept-this-tab-capture", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  ...(which === "chrome" ? { channel: "chrome" } : which === "edge" ? { channel: "msedge" } : {}),
};
const browser = await chromium.launch(launch);
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.on("console", (m) => { if (m.type() === "error") console.log("[page]", m.text()); });
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForTimeout(500);
  const rec = await page.evaluate((ms) => window.__record(ms), RECORD_MS);
  const dec = await page.evaluate(() => window.__decode([0, 0.1, 0.5, 1, 2, 3, 4, 6, 99]));

  const wall = rec.stopAt - rec.startAt;
  const first = dec.frames[0].clockMs;
  console.log(`browser=${which} headless=${headless} ${rec.mimeType} size=${rec.size}B`);
  console.log(`first non-empty chunk arrived ${Math.round(rec.arrivals[0]?.at - rec.startAt)} ms after start(); first >1KB chunk ${Math.round((rec.arrivals.find((a) => a.size > 1024)?.at ?? NaN) - rec.startAt)} ms`);
  console.log(`wall clock recorded: ${Math.round(wall)} ms   video duration: ${Math.round(dec.duration * 1000)} ms`);
  console.log(`frame 0 shows page clock ${first} ms = ${Math.round(first - rec.startAt)} ms after start()`);
  console.log(`page painted ${rec.paints} times while recording; longest gap between paints ${rec.maxPaintGap} ms at start+${rec.maxPaintGapAt} ms`);
  console.log(`live stream: ${rec.liveInfo.count} frames, first at start+${rec.liveInfo.first} ms, longest gap ${rec.liveInfo.maxGap} ms at start+${rec.liveInfo.maxGapAt} ms`);
  console.log(`decoded ${dec.frames.length} frames by playback`);
  const drifts = dec.frames.map((f) => f.clockMs - rec.startAt - f.videoT * 1000);
  let maxStep = 0, at = 0;
  for (let k = 1; k < dec.frames.length; k++) {
    const st = dec.frames[k].clockMs - dec.frames[k - 1].clockMs;
    if (st > maxStep) { maxStep = st; at = dec.frames[k].videoT; }
  }
  console.log(`  drift (page clock vs video time): min ${Math.round(Math.min(...drifts))} ms, max ${Math.round(Math.max(...drifts))} ms`);
  console.log(`  largest clock step between decoded frames: ${maxStep} ms at video ${at.toFixed(2)}s`);
  console.log(`  first 1.5 s: ` + dec.frames.filter((f) => f.videoT < 1.5).map((f) => `${f.videoT.toFixed(2)}→+${Math.round(f.clockMs - rec.startAt)}`).join(" "));
  // A "frozen span" = consecutive frames showing the same page clock.
  let i = 0;
  while (i < dec.frames.length) {
    let j = i;
    while (j + 1 < dec.frames.length && dec.frames[j + 1].clockMs === dec.frames[i].clockMs) j++;
    const a = dec.frames[i], b = dec.frames[j];
    const span = (b.videoT - a.videoT) * 1000;
    if (span >= 150 || i === 0 || j === dec.frames.length - 1) {
      console.log(`  video ${a.videoT.toFixed(2)}–${b.videoT.toFixed(2)}s shows clock start+${Math.round(a.clockMs - rec.startAt)} ms${span >= 150 ? `  << same picture for ${Math.round(span)} ms` : ""}  (drift ${Math.round(a.clockMs - rec.startAt - a.videoT * 1000)} ms)`);
    }
    i = j + 1;
  }
} finally {
  await browser.close();
  server.close();
}
