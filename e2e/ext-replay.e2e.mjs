// Run: node e2e/ext-replay.e2e.mjs   (headless; needs `npx playwright install chromium`)
//
// ADR 013, Phases 3–4 in a real extension: Replay a saved test through the
// debugger API, from Home.
//
// What must be true:
//   • Replay asks for the value marked "asked at each run" (a password) before
//     the first run, then remembers it for this tab; it is never saved
//   • on a broken page the run fails at the right step, with expected vs got,
//     the console error, and a screenshot; Home marks the steps
//   • once the bug is fixed, Replay passes; both runs are kept
//   • a failed run exports as a .html the MCP server reads, and offers Send to AI
//   • Stop ends a run as stopped; a test that clicks "Pay" warns first
//   • the Chrome build REQUIRES `debugger` (Chrome refuses it as optional);
//     Firefox doesn't declare it at all
//
// The extension loads with its real manifest (no harness rewrite), so a
// permission Chrome would drop fails here too.
import { chromium } from "playwright";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, EXT_DIST_DIR } from "./paths.mjs";

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "replay");
const PORT = 4251;
const SITE = `http://localhost:${PORT}`;
const PASSWORD = "pw-asked-at-run-123";
const SHOTS = (process.argv.find((a) => a.startsWith("--shots=")) || "").slice(8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fixed = false;
let lastPassword = "";

const LOGIN = `<!DOCTYPE html><html><head><title>Login</title></head><body>
<input name="email" id="email"><input name="pw" id="pw" type="password">
<button id="go" type="button">Continue</button>
<script>document.getElementById('go').onclick=function(){
  fetch('/pw?v='+encodeURIComponent(document.getElementById('pw').value)).then(function(){location.href='/cart';});
};</script></body></html>`;
const cart = () => `<!DOCTYPE html><html><head><title>Cart</title></head><body>
<button id="add" type="button">Add to cart</button> <button id="pay" type="button">Pay now</button>
<div data-testid="total">Total: $30.00</div>
<script>document.getElementById('add').onclick=function(){
  var t=document.querySelector('[data-testid=total]');
  ${fixed ? "t.textContent='Total: $40.00';" : "console.error('cart broke: price is stale');"}
};</script></body></html>`;
const server = createServer((q, res) => {
  const u = new URL(q.url, SITE);
  if (u.pathname === "/pw") { lastPassword = u.searchParams.get("v") || ""; res.writeHead(204); res.end(); return; }
  res.writeHead(200, { "content-type": "text/html" });
  if (u.pathname === "/chart") {
    // A chart library's container id changes on every load.
    const rnd = Math.random().toString(36).slice(2, 9).replace(/^\d/, "k") + "1z";
    res.end(`<!DOCTYPE html><html><body><div id="highcharts-${rnd}-0"><svg width="300" height="120"><rect width="300" height="120" fill="#eee"></rect><rect x="20" y="20" width="60" height="60" fill="#c33" onclick="document.getElementById('out').textContent='bar clicked'"></rect></svg></div><p id="out">nothing yet</p></body></html>`);
    return;
  }
  res.end(u.pathname === "/cart" ? cart() : LOGIN);
});
await new Promise((r) => server.listen(PORT, r));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok || process.argv.includes("--verbose")) console.log(`${ok ? "ok  " : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
};

// The shipped manifests.
const chromeDev = JSON.parse(readFileSync(join(EXT_SRC_DIR, "manifest.json"), "utf8"));
// Chrome refuses `debugger` as an optional permission (it drops it and
// permissions.request fails), so the Chrome build requires it.
check("Chrome requires debugger (never optional)", (chromeDev.permissions || []).includes("debugger") && !(chromeDev.optional_permissions || []).includes("debugger"));
const CH = join(EXT_DIST_DIR, "..", "chrome", "manifest.json");
if (existsSync(CH)) {
  const ch = JSON.parse(readFileSync(CH, "utf8"));
  check("the packaged Chrome build requires debugger too", (ch.permissions || []).includes("debugger") && !(ch.optional_permissions || []).includes("debugger"));
}
const FF = join(EXT_DIST_DIR, "..", "firefox", "manifest.json");
if (existsSync(FF)) {
  const ff = JSON.parse(readFileSync(FF, "utf8"));
  check("Firefox doesn't declare debugger", ![...(ff.permissions || []), ...(ff.optional_permissions || [])].includes("debugger"));
  check("Firefox doesn't load the replay engine", !(ff.background?.scripts || []).includes("tracebug-replay.js"));
}

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-replay-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

const steps = [
  { kind: "type", label: 'Type "qa@example.com" in "email"', target: { tag: "input", name: "email", id: "email" }, value: "qa@example.com" },
  { kind: "type", label: 'Type in "pw" (asked at run)', target: { tag: "input", name: "pw", id: "pw", type: "password" }, askAtRun: true },
  { kind: "click", label: 'Click "Continue"', target: { tag: "button", id: "go", text: "Continue" } },
  { kind: "wait_url", label: "Wait for /cart", url: "/cart" },
  { kind: "click", label: 'Click "Add to cart"', target: { tag: "button", id: "add", text: "Add to cart" } },
  { kind: "assert", label: 'Check "Total" contains "$40.00"', target: { tag: "div", testId: "total" }, assert: { kind: "contains", expected: "$40.00" } },
];

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  // Seed two tests from the site itself (as Save as test does).
  const page = await ctx.newPage();
  await page.goto(SITE + "/login");
  await sw.evaluate(async (g) => {
    const [tab] = await chrome.tabs.query({ url: g });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["secret-migration.js", "content-script.js"] });
  }, SITE + "/*");
  await sleep(300);
  const pageRpc = (type, data) => page.evaluate(({ type, data }) => new Promise((resolve) => {
    const rid = "e2e_" + Math.random().toString(36).slice(2);
    const onRes = (e) => {
      if (!e.detail || e.detail.id !== rid) return;
      window.removeEventListener("tracebug-rec-response", onRes);
      resolve(e.detail.result);
    };
    window.addEventListener("tracebug-rec-response", onRes);
    window.dispatchEvent(new CustomEvent("tracebug-rec-request", { detail: { id: rid, type, data } }));
    setTimeout(() => resolve(null), 8000);
  }), { type, data });
  const seeded = await pageRpc("tb:tests:save", { test: {
    id: "tst_cart", name: "Cart total after Add", startUrl: SITE + "/login", steps,
    failure: { kind: "console", needle: "cart broke", display: "cart broke: price is stale" },
  } });
  check("test seeded from the page", !!seeded?.ok, JSON.stringify(seeded));
  const paySeed = await pageRpc("tb:tests:save", { test: {
    id: "tst_pay", name: "Pay", startUrl: SITE + "/cart",
    steps: [{ kind: "click", label: 'Click "Pay now"', target: { tag: "button", id: "pay", text: "Pay now" } }],
  } });
  check("risky test seeded", !!paySeed?.ok);

  const home = await ctx.newPage();
  await home.setViewportSize({ width: 1280, height: 1000 });
  await home.goto(`chrome-extension://${extId}/home.html#test/tst_cart`);
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  check("the test page has Replay", true);

  // ── Run 1: broken page ──
  await home.click('[data-action="replay-test"]');
  const asks = await home.waitForSelector('[data-home="replay-prerun"]', { timeout: 3000 }).then(() => true, () => false);
  check("Replay asks for the asked-at-run value first", asks);
  check("the value field is a password field", (await home.getAttribute('[data-home="replay-value"]', "type")) === "password");
  await home.fill('[data-home="replay-value"]', PASSWORD);
  await home.click('[data-action="replay-go"]');
  const running = await home.waitForSelector('[data-home="replay-running"]', { timeout: 8000 }).then(() => true, () => false);
  check("Home shows the run's progress", running);
  await home.waitForSelector('[data-home="run-result"]', { timeout: 60000 });
  const r1 = (await home.textContent('.run.is-latest [data-home="run-result"]')) || "";
  check("broken page: fails at the check (step 6)", r1.startsWith("Failed at step 6"), r1);
  check("shows what was expected", ((await home.textContent('.run.is-latest [data-home="run-expected"]')) || "").includes('contains "$40.00"'));
  check("shows what the page said", ((await home.textContent('.run.is-latest [data-home="run-actual"]')) || "").includes("Total: $30.00"));
  check("lists the console error seen during the run", ((await home.textContent(".run.is-latest .run-errors")) || "").includes("cart broke"));
  check("keeps a screenshot of the failure", !!(await home.$(".run.is-latest img.run-shot")));
  // A failed run keeps its tab, and must have let go of it (or Chrome's debugging bar stays on every tab).
  const failedProbe = await sw.evaluate(async () => {
    const tid = (await chrome.storage.session.get("tb_replay_tab")).tb_replay_tab;
    if (typeof tid !== "number") return { tab: false };
    try { await chrome.debugger.attach({ tabId: tid }, "1.3"); await chrome.debugger.detach({ tabId: tid }); return { tab: true, stillOurs: false }; }
    catch (e) { const m = String((e && e.message) || e); return { tab: true, stillOurs: /already attached/i.test(m), m }; }
  });
  check("a failed run's tab stays open with TraceBug detached", failedProbe.tab && failedProbe.stillOurs === false, JSON.stringify(failedProbe));
  check("the typed password reached the page", lastPassword === PASSWORD, lastPassword);
  const marks = await home.$$eval(".test-step", (els) => els.map((e) => e.getAttribute("data-run")));
  check("steps 1–5 ticked, step 6 marked failed", JSON.stringify(marks) === JSON.stringify(["passed", "passed", "passed", "passed", "passed", "failed"]), JSON.stringify(marks));
  if (SHOTS) await home.screenshot({ path: join(SHOTS, "replay-failed.png"), fullPage: true });
  const runs1 = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:runs", data: { id: "tst_cart" } }));
  const test1 = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id: "tst_cart" } }));
  check("the password is in no run and not in the test", !JSON.stringify(runs1).includes(PASSWORD) && !JSON.stringify(test1).includes(PASSWORD));
  check("the test's last run says failed at step 6", test1?.test?.lastRun?.result === "failed" && test1.test.lastRun.failedStep === 5, JSON.stringify(test1?.test?.lastRun));

  // ── Phase 4: the failed run goes to an AI agent ──
  check("a failed run offers Send to AI", !!(await home.$('.run.is-latest [data-action="send-run"]')));
  const [dl] = await Promise.all([home.waitForEvent("download", { timeout: 10000 }), home.click('.run.is-latest [data-action="export-run"]')]);
  const dlName = dl.suggestedFilename();
  check("Export run downloads tracebug-test-run-*.html", /^tracebug-test-run-cart-total-after-add-.*\.html$/.test(dlName), dlName);
  const exported = readFileSync(await dl.path(), "utf8");
  const tbData = JSON.parse((/<script id="tb-data" type="application\/json">([\s\S]*?)<\/script>/.exec(exported) || [])[1] || "null");
  check("the export carries the run for the MCP server (failed at step 6)", tbData?.testRun?.failedStepNumber === 6 && tbData?.testRun?.result === "failed", JSON.stringify(tbData?.testRun || null).slice(0, 200));
  check("the export keeps the screenshot and the console error", tbData?.screenshots?.length === 1 && JSON.stringify(tbData.consoleErrors).includes("cart broke"));
  check("the export has a strict CSP and no password", exported.includes("default-src 'none'") && !exported.includes(PASSWORD));
  await home.click('.run.is-latest [data-action="send-run"]');
  const menu = await home.$$eval('[role="menuitem"]', (els) => els.map((e) => e.textContent || ""));
  check("Send to AI lists Claude Code, Claude, ChatGPT and Copy prompt", ["Claude Code", "ChatGPT", "Copy prompt"].every((w) => menu.some((m) => m.includes(w))), JSON.stringify(menu));
  await home.keyboard.press("Escape");

  // ── Run 2: fixed ──
  fixed = true;
  await home.click('[data-action="replay-test"]');
  check("Run again doesn't ask again in the same tab", !(await home.$('[data-home="replay-prerun"]')));
  await home.waitForFunction(() => (document.querySelector('.run.is-latest [data-home="run-result"]')?.textContent || "") === "Passed", null, { timeout: 60000 }).catch(() => {});
  const r2 = (await home.textContent('.run.is-latest [data-home="run-result"]')) || "";
  check("fixed page: passes", r2 === "Passed", r2);
  check("both runs are kept, newest first", (await home.$$('[data-home="run-list"] > li')).length === 2);
  const marks2 = await home.$$eval(".test-step", (els) => els.map((e) => e.getAttribute("data-run")));
  check("every step ticked", marks2.every((m) => m === "passed"), JSON.stringify(marks2));
  check("Home is in front again after the run", await home.evaluate(() => document.visibilityState === "visible"));
  check("a passed run closes its replay tab", !ctx.pages().some((p) => p.url().startsWith(SITE + "/cart") || p.url().startsWith(SITE + "/done")),
    ctx.pages().map((p) => p.url()).join(" "));
  if (SHOTS) await home.screenshot({ path: join(SHOTS, "replay-passed.png"), fullPage: true });

  // ── Remember until the browser closes (chrome.storage.session, opt-in) ──
  const sessionVals = () => home.evaluate(() => chrome.storage.session.get("tb_replay_values").then((r) => r.tb_replay_values || {}));
  check("without Remember, nothing is kept in session storage", !JSON.stringify(await sessionVals()).includes(PASSWORD));
  await home.reload();
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  await home.click('[data-action="replay-test"]');
  check("a reloaded Home asks again", !!(await home.waitForSelector('[data-home="replay-prerun"]', { timeout: 3000 }).catch(() => null)));
  check("Remember is off by default", !(await home.isChecked('[data-home="replay-remember"]')));
  await home.fill('[data-home="replay-value"]', PASSWORD);
  await home.check('[data-home="replay-remember"]');
  await home.click('[data-action="replay-go"]');
  await home.waitForFunction(() => document.querySelectorAll('[data-home="run-list"] > li').length === 3, null, { timeout: 60000 }).catch(() => {});
  check("with Remember, the value is in session storage only", (await sessionVals())?.tst_cart?.values?.[1] === PASSWORD
    && !JSON.stringify(await home.evaluate(() => chrome.storage.local.get(null))).includes(PASSWORD)
    && !JSON.stringify(await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id: "tst_cart" } }))).includes(PASSWORD));
  await home.reload();
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  await sleep(300);
  await home.click('[data-action="replay-test"]');
  await sleep(300);
  check("after a reload, a remembered value isn't asked again", !(await home.$('[data-home="replay-prerun"]')));
  await home.waitForFunction(() => document.querySelectorAll('[data-home="run-list"] > li').length === 4, null, { timeout: 60000 }).catch(() => {});
  check("…and the run passes with it", ((await home.textContent('.run.is-latest [data-home="run-result"]')) || "") === "Passed");

  // ── Stop ──
  const slow = await pageRpc("tb:tests:save", { test: {
    id: "tst_slow", name: "Slow", startUrl: SITE + "/cart",
    steps: [{ kind: "click", label: 'Click "Add to cart"', target: { tag: "button", id: "add", text: "Add to cart" } }, { kind: "wait_url", label: "Wait for /never", url: "/never" }],
  } });
  check("slow test seeded", !!slow?.ok);
  await home.goto(`chrome-extension://${extId}/home.html#test/tst_slow`);
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  await home.click('[data-action="replay-test"]');
  await home.waitForSelector('[data-action="replay-stop"]', { timeout: 8000 });
  await home.bringToFront();
  await home.waitForFunction(() => /Step 2 of 2/.test(document.querySelector('[data-home="replay-running"]')?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  // The probe used below really sees TraceBug's attachment: mid-run it must say "still ours".
  const midProbe = await sw.evaluate(async () => {
    const tid = (await chrome.storage.session.get("tb_replay_tab")).tb_replay_tab;
    try { await chrome.debugger.attach({ tabId: tid }, "1.3"); await chrome.debugger.detach({ tabId: tid }); return { stillOurs: false }; }
    catch (e) { const m = String((e && e.message) || e); return { stillOurs: /already attached/i.test(m), m }; }
  });
  check("(probe check) mid-run, TraceBug is attached to the Replay tab", midProbe.stillOurs === true, JSON.stringify(midProbe));
  await home.click('[data-action="replay-stop"]');
  await home.waitForSelector('[data-home="run-result"]', { timeout: 20000 }).catch(() => {});
  const r3 = (await home.textContent('.run.is-latest [data-home="run-result"]').catch(() => "")) || "";
  check("Stop ends the run as stopped", r3 === "Stopped", r3);
  check("a stopped run says who stopped it", ((await home.textContent('.run.is-latest [data-home="run-message"]').catch(() => "")) || "").includes("You pressed Stop"));
  check("a stopped run offers no Send to AI (nothing to fix)", !(await home.$('.run.is-latest [data-action="send-run"]')));
  // The stopped run's tab stays open, but the debugger has let go of it (so Chrome's bar goes away).
  const keptState = await sw.evaluate(async () => {
    const id = (await chrome.storage.session.get("tb_replay_tab")).tb_replay_tab;
    // (getTargets().attached also counts Playwright's own CDP session, so probe instead: a second attach by
    // TraceBug fails only while TraceBug is still attached.)
    try { await chrome.debugger.attach({ tabId: id }, "1.3"); } catch (e) { return { id, ours: true, err: String(e && e.message || e) }; }
    await chrome.debugger.detach({ tabId: id });
    return { id, ours: false };
  });
  check("a stopped run's tab stays open with the debugger detached", keptState.id != null && keptState.ours === false, JSON.stringify(keptState));

  // ── The replay tab is closed mid-run ──
  // The stopped run left its tab open; this run reuses it rather than opening another.
  const tabsBefore = ctx.pages().length;
  const kept = ctx.pages().find((p) => p.url().startsWith(SITE + "/cart") || p.url().startsWith(SITE + "/done"));
  await home.click('[data-action="replay-test"]');
  await home.waitForSelector('[data-action="replay-stop"]', { timeout: 8000 });
  await home.waitForFunction(() => /Step 2 of 2/.test(document.querySelector('[data-home="replay-running"]')?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  check("a run after a stopped one reuses its tab (no new tab)", !!kept && ctx.pages().length === tabsBefore, `${tabsBefore} -> ${ctx.pages().length}`);
  const replayTab = kept;
  if (replayTab) await replayTab.close();
  await home.waitForFunction(() => !document.querySelector('[data-home="replay-running"]'), null, { timeout: 20000 }).catch(() => {});
  await sleep(500);
  const closedMsg = (await home.textContent('.run.is-latest [data-home="run-message"]').catch(() => "")) || "";
  check("closing the replay tab stops the run and says so", !!replayTab && closedMsg.includes("replay tab was closed"), closedMsg);

  // ── A test saved with a chart's made-up id still finds its element ──
  const chartSeed = await pageRpc("tb:tests:save", { test: {
    id: "tst_chart", name: "Chart bar", startUrl: SITE + "/chart",
    steps: [
      { kind: "click", label: 'Click "rect"', target: { tag: "rect", selector: "#highcharts-q0az17f-0 > svg > rect:nth-of-type(2)" } },
      { kind: "assert", label: 'Check "out"', target: { id: "out" }, assert: { kind: "contains", expected: "bar clicked" } },
    ],
  } });
  check("chart test seeded", !!chartSeed?.ok);
  await home.goto(`chrome-extension://${extId}/home.html#test/tst_chart`);
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  await home.click('[data-action="replay-test"]');
  await home.waitForSelector('[data-home="run-result"]', { timeout: 30000 }).catch(() => {});
  await home.waitForFunction(() => !document.querySelector('[data-home="replay-running"]'), null, { timeout: 30000 }).catch(() => {});
  const chartRes = (await home.textContent('.run.is-latest [data-home="run-result"]').catch(() => "")) || "";
  check("a stale chart id in the selector: Replay still clicks the bar and passes", chartRes === "Passed", chartRes);

  // ── Busy: a second start while one runs ──
  // (covered by the worker's single slot; the button is disabled while running)

  // ── Risky ──
  await home.goto(`chrome-extension://${extId}/home.html#test/tst_pay`);
  await home.waitForSelector('[data-action="replay-test"]', { timeout: 8000 });
  await home.click('[data-action="replay-test"]');
  const warn = await home.waitForSelector('[data-home="replay-risky"]', { timeout: 3000 }).then((el) => el.textContent(), () => "");
  check("a test that clicks Pay warns before running", /Pay now/.test(warn || ""), warn);
  await home.click('[data-action="replay-cancel"]');
  check("Cancel closes the warning without running", !(await home.$('[data-home="replay-prerun"]')) && !(await home.$('[data-home="run-list"]')));
} catch (e) {
  check("flow completes", false, String(e?.message || e).split("\n")[0]);
} finally {
  await ctx.close().catch(() => {});
}

// ── Another extension injects its own frame into the tested page ──
// Chrome takes the debugger away from a tab showing another extension's frame
// (Jam, ad blockers, password managers do this). Replay removes such frames,
// re-attaches and carries on; a frame it can't reach (closed shadow root)
// ends the run as Stopped with a message naming the cause, not a raw error.
async function withInjector(shadow, run) {
  const dir = mkdtempSync(join(tmpdir(), "tb-injector-"));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Frame injector (e2e)", version: "1.0",
    content_scripts: [{ matches: ["<all_urls>"], js: ["cs.js"], run_at: "document_idle" }],
    web_accessible_resources: [{ resources: ["f.html"], matches: ["<all_urls>"] }] }));
  writeFileSync(join(dir, "f.html"), "<!doctype html><p>injected</p>");
  writeFileSync(join(dir, "cs.js"), shadow
    ? 'setTimeout(()=>{const h=document.createElement("div");const r=h.attachShadow({mode:"closed"});const f=document.createElement("iframe");f.src=chrome.runtime.getURL("f.html");r.appendChild(f);document.body.appendChild(h);},200);'
    : 'setTimeout(()=>{const f=document.createElement("iframe");f.src=chrome.runtime.getURL("f.html");document.body.appendChild(f);},200);');
  const c = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "tb-replay-inj-")),
    extensionLaunchOptions([`--disable-extensions-except=${EXT},${dir}`, `--load-extension=${EXT},${dir}`]));
  try {
    let w = c.serviceWorkers().find((x) => x.url().includes("background")) || null;
    for (let i = 0; !w && i < 30; i++) { await sleep(500); w = c.serviceWorkers().find((x) => x.url().includes("background")) || null; }
    const id = new URL(w.url()).host;
    await w.evaluate((site) => testStore().saveTest(site, { id: "tst_inj", name: "Injected", startUrl: site + "/cart",
      steps: [{ kind: "click", label: 'Click "Add to cart"', target: { tag: "button", id: "add", text: "Add to cart" } }] }), SITE);
    const h = await c.newPage();
    await h.goto(`chrome-extension://${id}/home.html`);
    await h.evaluate(() => chrome.runtime.sendMessage({ type: "tb:replay:start", data: { id: "tst_inj", values: {} } }));
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const st = await h.evaluate(() => chrome.runtime.sendMessage({ type: "tb:replay:status" }));
      if (!st.running) break;
    }
    const runs = await h.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:runs", data: { id: "tst_inj" } }));
    // Is TraceBug still attached to the Replay tab? A second attach says "already attached" only if so
    // (here Chrome may refuse it for the other extension's frame instead, which is fine).
    const probe = await w.evaluate(async () => {
      const tid = (await chrome.storage.session.get("tb_replay_tab")).tb_replay_tab;
      if (typeof tid !== "number") return { tab: false };
      try { await chrome.tabs.get(tid); } catch { return { tab: false }; }
      try { await chrome.debugger.attach({ tabId: tid }, "1.3"); await chrome.debugger.detach({ tabId: tid }); return { tab: true, stillOurs: false }; }
      catch (e) { const m = String((e && e.message) || e); return { tab: true, stillOurs: /already attached/i.test(m), m }; }
    });
    await run(runs?.runs?.[0] || {}, probe);
  } finally {
    await c.close().catch(() => {});
  }
}
try {
  await withInjector(false, (r) => check("another extension's frame in the page: Replay re-attaches and passes", r.result === "passed", JSON.stringify(r).slice(0, 200)));
  await withInjector(true, (r, probe) => {
    check("a frame it can't remove: Stopped, naming the other extension", r.result === "stopped" && /Another extension/.test(r.message || ""), JSON.stringify(r).slice(0, 200));
    check("…and TraceBug lets go of the tab (Chrome's debugging bar goes away)", probe.tab && probe.stillOurs === false, JSON.stringify(probe));
  });
} catch (e) {
  failures++;
  console.log("FAIL  injector runs threw — " + (e && e.message));
} finally {
  server.close();
}

console.log(`${passes}/${passes + failures} checks passed`);
process.exit(failures ? 1 : 0);
