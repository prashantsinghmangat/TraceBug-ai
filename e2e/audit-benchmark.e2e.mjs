// Run: node e2e/audit-benchmark.e2e.mjs [--live] [--verbose]   (needs `npm run build` first)
//
// Site Audit accuracy benchmark (PLAN-qa-workflow P0): fixture pages with
// PLANTED problems and CLEAN look-alikes (e2e/fixtures/audit-bench, answer key
// answers.json) → precision and recall per category. A planted problem not
// found is a miss; a finding on a clean element (or a clean rule firing) is a
// false alarm. Findings the key doesn't mention are listed, not scored.
//
// Gate: every category must stay at or above its bar (BARS below). Results go
// to e2e/output/audit-benchmark.json.
//
// --live adds the W3C "BAD" demo (before / after the accessibility repair) as a
// real-world signal: the repaired page must have far fewer accessibility
// findings. Needs the internet; not part of the gate.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PUBLIC_DIR, outDir } from "./paths.mjs";

const SDK = join(PUBLIC_DIR, "tracebug-sdk.js");
if (!existsSync(SDK)) { console.error("Missing website/public/tracebug-sdk.js — run `npm run build` first."); process.exit(1); }
const DIR = join(PUBLIC_DIR, "..", "..", "e2e", "fixtures", "audit-bench");
const KEY = JSON.parse(readFileSync(join(DIR, "answers.json"), "utf8"));
const PORT = 4948;
// A public-looking host (mapped to 127.0.0.1): on localhost the audit skips some checks.
const ORIGIN = `http://bench.example:${PORT}`;
const LIVE = process.argv.includes("--live");
const VERBOSE = process.argv.includes("--verbose");

// The bar each category must keep (precision, recall). Set from the first
// measured run (2026-12-02); raise it as the audit improves, never lower it
// without the owner's say.
const BARS = {
  a11y: { precision: 1, recall: 1 },
  keyboard: { precision: 1, recall: 1 },
  layout: { precision: 1, recall: 1 },
  seo: { precision: 1, recall: 1 },
};

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const INIT = '<script src="/tracebug-sdk.js"></script><script>window.TraceBug.init({ projectId: "audit-benchmark", enabled: "all" });</script>';
const server = createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  if (url.pathname === "/tracebug-sdk.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(SDK)); return; }
  if (url.pathname === "/og.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(PNG); return; }
  if (url.pathname === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end("User-agent: *\nAllow: /\n"); return; }
  const file = join(DIR, url.pathname.replace(/^\//, ""));
  if (/^\/[\w-]+\.html$/.test(url.pathname) && existsSync(file)) {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(readFileSync(file, "utf8").replace("</body>", INIT + "</body>"));
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(PORT, r));

const categoryOf = (ruleId) => /^kbd\//.test(ruleId) ? "keyboard" : /^(ui|mobile)\//.test(ruleId) ? "layout"
  : /^seo\//.test(ruleId) ? "seo" : /^perf\//.test(ruleId) ? "performance" : "a11y";
const idsIn = (selector) => (String(selector || "").match(/#[\w-]+/g) || []).map((s) => s.slice(1));

const tally = {};
const bump = (cat, k) => { tally[cat] = tally[cat] || { tp: 0, fn: 0, fp: 0 }; tally[cat][k]++; };
const misses = [], alarms = [], unclassified = [];

const browser = await chromium.launch({ channel: "chromium", headless: false, args: ["--headless=new", "--host-resolver-rules=MAP bench.example 127.0.0.1"] });
let failures = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const tab = await ctx.newPage();
  for (const [page, key] of Object.entries(KEY)) {
    if (page.startsWith("_")) continue;
    await tab.goto(`${ORIGIN}/${page}`, { waitUntil: "load" });
    await tab.waitForFunction(() => window.TraceBug && window.TraceBug.runAudit, null, { timeout: 15000 });
    const run = await tab.evaluate(() => window.TraceBug.runAudit());
    const findings = (run.findings || []).map((f) => ({ ruleId: f.ruleId || "", ids: idsIn(f.selector), selector: f.selector || "" }));
    const used = new Set();
    for (const [rule, el] of key.expect) {
      const want = el ? el.split("|") : null;
      const hit = findings.findIndex((f, i) => !used.has(i) && f.ruleId === rule && (!want || f.ids.some((id) => want.includes(id))));
      if (hit >= 0) { used.add(hit); bump(categoryOf(rule), "tp"); }
      else { bump(categoryOf(rule), "fn"); misses.push(`${page}: ${rule}${el ? " on #" + el : ""}`); }
    }
    findings.forEach((f, i) => {
      if (used.has(i)) return;
      const onClean = f.ids.some((id) => (key.clean || []).includes(id));
      const cleanRule = (key.cleanRules || []).includes(f.ruleId);
      if (onClean || cleanRule) { bump(categoryOf(f.ruleId), "fp"); alarms.push(`${page}: ${f.ruleId} ${f.selector}`); return; }
      // A second finding for a planted problem (both sides of an overlap) isn't a false alarm.
      const dup = key.expect.some(([r, el]) => r === f.ruleId && (!el || f.ids.some((id) => el.split("|").includes(id))));
      if (!dup) unclassified.push(`${page}: ${f.ruleId} ${f.selector}`);
    });
  }

  const rows = [];
  for (const [cat, t] of Object.entries(tally)) {
    const precision = t.tp + t.fp ? t.tp / (t.tp + t.fp) : 1;
    const recall = t.tp + t.fn ? t.tp / (t.tp + t.fn) : 1;
    const bar = BARS[cat];
    const ok = !bar || (precision >= bar.precision && recall >= bar.recall);
    if (!ok) failures++;
    rows.push({ category: cat, ...t, precision: +precision.toFixed(2), recall: +recall.toFixed(2), bar, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${cat.padEnd(9)} precision ${precision.toFixed(2)}  recall ${recall.toFixed(2)}  (found ${t.tp}, missed ${t.fn}, false alarms ${t.fp})${bar ? `  bar ${bar.precision}/${bar.recall}` : ""}`);
  }
  if (misses.length) console.log("\nMissed:\n  " + misses.join("\n  "));
  if (alarms.length) console.log("\nFalse alarms:\n  " + alarms.join("\n  "));
  if (VERBOSE && unclassified.length) console.log("\nNot in the key (not scored):\n  " + unclassified.join("\n  "));

  let live = null;
  if (LIVE) {
    // W3C's BAD demo: the same site before and after an accessibility repair.
    const count = async (u) => {
      await tab.goto(u, { waitUntil: "load", timeout: 45000 });
      await tab.addScriptTag({ content: readFileSync(SDK, "utf8") });
      await tab.evaluate(() => window.TraceBug.init({ projectId: "audit-benchmark-live", enabled: "all" }));
      const run = await tab.evaluate(() => window.TraceBug.runAudit());
      return (run.findings || []).filter((f) => categoryOf(f.ruleId || "") === "a11y").length;
    };
    try {
      const before = await count("https://www.w3.org/WAI/demos/bad/before/home.html");
      const after = await count("https://www.w3.org/WAI/demos/bad/after/home.html");
      live = { before, after };
      console.log(`\nLive (W3C BAD demo): accessibility findings before ${before}, after the repair ${after}` +
        (before > 0 && after < before * 0.5 ? " — the repair is visible" : " — check this by hand"));
    } catch (e) {
      console.log(`\nLive run skipped: ${String((e && e.message) || e).split("\n")[0]}`);
    }
  }
  writeFileSync(join(outDir(), "audit-benchmark.json"), JSON.stringify({ at: new Date().toISOString(), rows, misses, alarms, unclassified, live }, null, 2));
} finally {
  await browser.close();
  server.close();
}
const cats = Object.keys(tally).length;
// check.mjs reads "N/M checks passed": one check per category.
console.log(failures ? `\n${failures} category below its bar — ${cats - failures}/${cats} checks passed` : `\nAll categories at their bar — ${cats}/${cats} checks passed`);
process.exit(failures ? 1 : 0);
