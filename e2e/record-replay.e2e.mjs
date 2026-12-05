// Run: node e2e/record-replay.e2e.mjs   (--browser=chromium|firefox, --verbose)
//
// RECORD & REPLAY, Phase A (docs-internal/plans/PLAN-record-replay.md §5):
// a tester records a silent bug (the cart total is wrong, nothing throws),
// adds an expected-result check with the recording bar's "Check" button, and
// the generated Playwright spec asserts it.
//
//   1. Picker, in Chromium and Firefox (script-tag SDK): start a capture, click
//      "Add to cart", press Check, pick the total, type the expected "$40.00",
//      Add. The picking click must not reach the page or the click recorder.
//   2. Ticket Actions tab: the check shows as a chip; remove it; add it again
//      with "+ Add a check" (the capture has stopped: the ticket stores it).
//   3. The spec: has the expect() line, then RUNS with `npx playwright test`
//      against the same page — red while the total is wrong, green once fixed.
//
// Build first: npm run build
import { chromium, firefox } from "playwright";
import { createServer } from "node:http";
import { existsSync, readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SDK = join(ROOT, "website/public/tracebug-sdk.js");
if (!existsSync(SDK)) { console.error("Missing website/public/tracebug-sdk.js — run `npm run build` first."); process.exit(1); }

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const BROWSERS = arg("browser") ? [arg("browser")] : ["chromium", "firefox"];
const VERBOSE = process.argv.includes("--verbose");
const PORT = 4327;
const ORIGIN = `http://localhost:${PORT}`;

// ── The page: a cart whose total is wrong until `fixed` ─────────────────────
let fixed = false;
const cart = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cart — record &amp; replay fixture</title>
<style>body{font-family:system-ui,sans-serif;padding:24px} #total{font-size:20px;margin:16px 0}</style></head><body>
<h1>Your cart</h1>
<p>Notebook · $20.00 · qty <span id="qty">1</span></p>
<button id="add" type="button">Add to cart</button>
<p id="total" data-testid="cart-total">Total: $20.00</p>
<script>
  window.__totalClicks = 0;
  document.getElementById("total").addEventListener("click", () => { window.__totalClicks++; });
  document.getElementById("add").addEventListener("click", () => {
    const qty = document.getElementById("qty");
    const n = Number(qty.textContent) + 1;
    qty.textContent = String(n);
    // The bug: the total ignores the quantity (a silent bug, no error thrown).
    const total = ${fixed ? "20 * n" : "20 + 10 * (n - 1)"};
    document.getElementById("total").textContent = "Total: $" + total.toFixed(2);
  });
</script>
<script src="/tracebug-sdk.js"></script>
<script>window.TraceBug.init({ projectId: "record-replay-e2e", enabled: "all" });</script>
</body></html>`;

const server = createServer((req, res) => {
  const path = new URL(req.url, ORIGIN).pathname;
  if (path === "/tracebug-sdk.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(readFileSync(SDK)); return; }
  if (path === "/cart") { res.writeHead(200, { "content-type": "text/html" }); res.end(cart()); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(PORT, r));

let failures = 0, passes = 0;
let current = "";
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok || VERBOSE) console.log(`${ok ? "PASS" : "FAIL"}  [${current}] ${name}${extra ? " — " + extra : ""}`);
};

const HUD = "#tracebug-recording-hud";
const MODAL = "#tracebug-quick-bug-modal";

/** Pick #total in the open picker and add a "Text contains $40.00" check. */
async function pickTotal(page) {
  await page.waitForSelector("#tracebug-check-layer", { timeout: 5000 });
  await page.hover("#total");
  await page.click("#total");
  const panel = '[data-tracebug="check-panel"]';
  await page.waitForSelector(panel, { timeout: 5000 });
  const suggested = await page.inputValue(`${panel} input`);
  const kinds = await page.$$eval(`${panel} select option`, (os) => os.map((o) => o.value));
  await page.fill(`${panel} input`, "$40.00");
  await page.click(`${panel} button:has-text("Add check")`);
  await page.waitForSelector("#tracebug-check-layer", { state: "detached", timeout: 5000 });
  return { suggested, kinds };
}

let specText = "";

async function run(name) {
  current = name;
  fixed = false;
  const engine = name === "firefox" ? firefox : chromium;
  let browser;
  try { browser = await engine.launch({ headless: true }); }
  catch (e) { check("browser launches", false, String(e.message || e).split("\n")[0]); return; }
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  try {
    await page.goto(`${ORIGIN}/cart`, { waitUntil: "load" });
    await page.waitForFunction(() => !!window.TraceBug && !!window.TraceBugSDK);
    await page.evaluate(() => window.TraceBug.startEventsCapture());
    await page.waitForSelector(`${HUD} [data-tb-hud="check"]`, { timeout: 8000 });
    check("recording bar has a Check button", true);

    await page.click("#add");
    await page.waitForFunction(() => document.getElementById("total").textContent === "Total: $30.00");

    // ── 0. A screenshot from the bar is named after the step it followed ──
    await page.click(`${HUD} [data-tb-hud="shot"]`);
    await page.waitForFunction(() => (window.TraceBug.getScreenshots?.() || []).length === 1, null, { timeout: 15000 })
      .catch(() => {});
    const shotName = await page.evaluate(() => (window.TraceBug.getScreenshots?.() || [])[0]?.filename || "");
    check("bar screenshot is named after the last action", /^\d+_click_add_to_cart/i.test(shotName), shotName);

    // ── 1. Picker during the capture ─────────────────────────────────────
    await page.click(`${HUD} [data-tb-hud="check"]`);
    check("Check button shows pressed while picking",
      (await page.getAttribute(`${HUD} [data-tb-hud="check"]`, "aria-pressed")) === "true");
    const { suggested, kinds } = await pickTotal(page);
    check("panel suggests the element's current text", suggested === "Total: $30.00", suggested);
    check("text element offers contains / text / visible", kinds.join(",") === "contains,text,visible", kinds.join(","));
    check("the picking click never reached the page", (await page.evaluate(() => window.__totalClicks)) === 0);

    const evs = await page.evaluate(() => (window.TraceBug.generateReport()?.session?.events || []).map((e) => ({ type: e.type, id: e.data?.element?.id, check: e.data?.check })));
    const checks = evs.filter((e) => e.type === "assertion");
    check("one assertion event recorded", checks.length === 1, JSON.stringify(checks));
    check("it holds the typed expected value", checks[0]?.check?.expected === "$40.00" && checks[0]?.check?.kind === "contains");
    check("the picking click was not recorded as a step", !evs.some((e) => e.type === "click" && e.id === "total"));
    check("Check button released after adding",
      (await page.getAttribute(`${HUD} [data-tb-hud="check"]`, "aria-pressed")) === "false");

    // Esc cancels without adding.
    await page.click(`${HUD} [data-tb-hud="check"]`);
    await page.waitForSelector("#tracebug-check-layer");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#tracebug-check-layer", { state: "detached", timeout: 3000 });
    const after = await page.evaluate(() => (window.TraceBug.generateReport()?.session?.events || []).filter((e) => e.type === "assertion").length);
    check("Esc cancels the picker and adds nothing", after === 1);

    // A password field offers only "visible".
    await page.evaluate(() => {
      const i = document.createElement("input"); i.type = "password"; i.id = "pw"; i.value = "hunter2";
      document.body.appendChild(i);
    });
    await page.click(`${HUD} [data-tb-hud="check"]`);
    await page.waitForSelector("#tracebug-check-layer");
    await page.click("#pw");
    await page.waitForSelector('[data-tracebug="check-panel"]');
    const pwKinds = await page.$$eval('[data-tracebug="check-panel"] select option', (os) => os.map((o) => o.value));
    check("a password field offers only 'Is visible'", pwKinds.join(",") === "visible", pwKinds.join(","));
    await page.keyboard.press("Escape"); // close panel
    await page.keyboard.press("Escape"); // leave picker
    await page.waitForSelector("#tracebug-check-layer", { state: "detached", timeout: 3000 });
    await page.evaluate(() => document.getElementById("pw").remove());

    // ── 2. Ticket Actions tab ────────────────────────────────────────────
    await page.click(`${HUD} [data-tb-hud="stop"]`);
    await page.waitForSelector(MODAL, { timeout: 8000 });
    await page.click(`${MODAL} [data-tab="actions"]`);
    const chipSel = `${MODAL} .tb-qb-chip-check`;
    await page.waitForSelector(chipSel, { timeout: 5000 });
    check("Actions tab shows the check as a chip", (await page.textContent(chipSel))?.includes('text contains "$40.00"'));
    check("checks bar counts it", (await page.textContent(`${MODAL} [data-checks-bar]`))?.includes("1 check"));
    await page.click(`${chipSel} [data-action="remove-check"]`);
    await page.waitForSelector(chipSel, { state: "detached", timeout: 3000 });
    check("removing a check takes the chip out", true);
    check("checks bar says there are none", (await page.textContent(`${MODAL} [data-checks-bar]`))?.includes("No checks yet"));

    await page.click(`${MODAL} [data-action="add-check"]`);
    check("the ticket steps aside while picking", !(await page.isVisible(`${MODAL} .tb-qb-shell`)));
    await pickTotal(page);
    await page.waitForSelector(chipSel, { timeout: 5000 });
    check("a check added from the ticket shows up", (await page.textContent(chipSel))?.includes('text contains "$40.00"'));
    check("the ticket comes back after picking", await page.isVisible(`${MODAL} .tb-qb-shell`));

    // ── 3. The spec ──────────────────────────────────────────────────────
    const spec = await page.evaluate(() => {
      const sid = window.TraceBug.getSessionId?.() || null;
      // getAllSessions reads through the in-memory cache, so the check the
      // ticket just added is there before the debounced localStorage flush.
      const sessions = window.TraceBugSDK.getAllSessions();
      const s = sessions.find((x) => x.sessionId === sid)
        || sessions.find((x) => (x.events || []).some((e) => e.type === "assertion"));
      if (!s) return null;
      const report = window.TraceBugSDK.buildReport(s);
      window.__steps = report.steps;
      return window.TraceBugSDK.generatePlaywrightTest(report);
    });
    const steps = await page.evaluate(() => window.__steps || "");
    const addLine = steps.split("\n").find((l) => /Add to cart/i.test(l)) || "";
    check("repro steps name the shot on the Add to cart step", /→ screenshot \d+_click_add_to_cart\S*\.png$/i.test(addLine), addLine);
    check("spec generated", !!spec);
    check("spec clicks Add to cart", !!spec?.includes("page.locator('#add').click()"));
    check("spec asserts the expected total", !!spec?.includes(`await expect(page.getByTestId('cart-total'), 'Check on "Total: $30.00": text should contain "$40.00"').toContainText('$40.00');`),
      spec?.split("\n").find((l) => l.includes("toContainText")) || "");
    check("spec header counts 1 check", !!spec?.includes("// Expected-result checks: 1."));
    if (spec && name === "chromium") specText = spec;
    check("no page errors", errors.length === 0, errors.join(" | "));
  } catch (e) {
    check("flow completes", false, String(e.message || e).split("\n")[0]);
  }

  // ── 4. The toolbar's track button runs the same events capture ─────────
  // It used to arm a bare session with no recording bar, so there was no way
  // to take a screenshot, draw or add a check while tracking from the toolbar.
  const tp = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  try {
    await tp.goto(`${ORIGIN}/cart`, { waitUntil: "load" });
    await tp.waitForSelector("#tracebug-toolbar-track-btn", { timeout: 10000 });
    await tp.click("#tracebug-toolbar-track-btn");
    const barUp = await tp.waitForSelector(`${HUD} [data-tb-hud="shot"]`, { timeout: 8000 }).then(() => true, () => false);
    check("toolbar track opens the recording bar", barUp);
    check("the bar has Screenshot and Check", barUp && await tp.isVisible(`${HUD} [data-tb-hud="check"]`));
    check("track button shows it is capturing",
      (await tp.getAttribute("#tracebug-toolbar-track-btn", "class"))?.includes("tb-active"));
    await tp.click("#add");
    await tp.click(`${HUD} [data-tb-hud="stop"]`);
    check("the bar's Stop files the ticket", await tp.waitForSelector(MODAL, { timeout: 8000 }).then(() => true, () => false));
    check("track button is idle again",
      !(await tp.getAttribute("#tracebug-toolbar-track-btn", "class"))?.includes("tb-active"));
  } catch (e) {
    check("toolbar track flow completes", false, String(e.message || e).split("\n")[0]);
  } finally {
    await browser.close();
  }
}

for (const b of BROWSERS) await run(b);

// ── Run the generated spec: red on the bug, green after the fix ───────────
if (specText) {
  current = "spec run";
  // Inside the repo (gitignored e2e/output) so '@playwright/test' resolves.
  const dir = join(ROOT, "e2e", "output", `record-replay-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cart.spec.ts"), specText);
  writeFileSync(join(dir, "playwright.config.mjs"),
    `export default { testDir: '.', reporter: 'line', workers: 1, timeout: 30000, expect: { timeout: 3000 }, use: { browserName: 'chromium', headless: true } };\n`);
  // Async, not spawnSync: the fixture server lives in this process and must
  // keep answering while the spec runs.
  const runSpec = () => new Promise((resolve) => {
    // One command string (no args array) so Node doesn't warn about shell concatenation.
    const child = spawn(`npx playwright test --config "${join(dir, "playwright.config.mjs")}"`, {
      cwd: ROOT, shell: true, env: { ...process.env, BASE_URL: ORIGIN },
    });
    let stdout = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stdout += d; });
    child.on("close", (status) => resolve({ status, stdout }));
  });
  fixed = false;
  const red = await runSpec();
  const redOut = red.stdout;
  const errLines = redOut.split("\n").filter((l) => /Error:|Check on|Expected|Received/.test(l)).slice(0, 4).join(" | ");
  check("spec FAILS while the total is wrong (red)", red.status !== 0, `exit ${red.status}`);
  // The assertion's own message, not the source excerpt: Playwright prints it as "Error: <message>".
  check("it fails on the tester's check, not on setup",
    /Error: Check on "Total: \$30\.00": text should contain "\$40\.00"/.test(redOut) && !/page\.goto:/.test(redOut), errLines);
  check("the failure shows what the page really said", /Total: \$30\.00/.test(redOut.split("Received")[1] || ""), errLines);
  fixed = true;
  const green = await runSpec();
  check("spec PASSES once the total is fixed (green)", green.status === 0,
    `exit ${green.status} ${(green.stdout || "").split("\n").filter((l) => /passed|failed|Error/.test(l)).slice(0, 3).join(" | ")}`);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
} else if (BROWSERS.includes("chromium")) {
  current = "spec run";
  check("a spec to run (chromium flow)", false);
}

server.close();
const total = passes + failures;
console.log(failures ? `${failures} CHECK(S) FAILED — ${passes}/${total} checks passed` : `ALL CHECKS PASSED — ${total}/${total} checks passed`);
process.exit(failures ? 1 : 0);
