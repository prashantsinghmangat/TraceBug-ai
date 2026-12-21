// Run: node e2e/ext-verify-fixes.e2e.mjs   (headless; needs `npx playwright install chromium`)
//
// Verify fixes (PLAN-verify-fixes.md) in the real extension: Import agent fixes
// → Home offers to replay the tests linked to the fixed tickets → one verdict
// per ticket.
//
// What must be true:
//   • after the import Home says how many fixed tickets have linked tests
//   • the pre-run card leaves a test that clicks "Pay" unticked and warns, and
//     says a test with no checks can't verify the fix
//   • the tests run one after another; each ticket gets one verdict:
//       checks passed + the recorded error gone → Verified
//       a failing check                          → Still failing (+ Send to AI)
//       no checks, nothing recorded             → Steps ran, never Verified
//       no linked test                           → No test yet
//     and a ticket whose test wasn't ticked is not Verified
//   • nothing moves by itself; "Move 1 verified ticket to QA ready" moves only that one
//   • a ticket's Tests section has "Verify the fix" for that ticket alone
//   • a value asked at run is asked once, up front; it reaches the page and is in no run
//   • Stop ends the batch: the running test stops, the rest don't start, nothing is Verified
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR } from "./paths.mjs";

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "verify-fixes");
const PORT = 4253;
const SITE = `http://localhost:${PORT}`;
const PASSWORD = "pw-verify-asked-456";
let lastPassword = "";
const SHOTS = (process.argv.find((a) => a.startsWith("--shots=")) || "").slice(8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The agent has fixed the cart: Add sets the right total and logs no error.
const CART = `<!DOCTYPE html><html><head><title>Cart</title></head><body>
<input id="pw" type="password"> <button id="login" type="button">Log in</button>
<button id="add" type="button">Add to cart</button> <button id="pay" type="button">Pay now</button>
<button id="noisy" type="button">Refresh prices</button> <button id="place" type="button">Open latest order</button>
<div data-testid="total">Total: $30.00</div>
<script>document.getElementById('login').onclick=function(){
  fetch('/pw?v='+encodeURIComponent(document.getElementById('pw').value));
};
// Something else breaks while the fixed flow works: the pass must not hide it (review T2).
document.getElementById('noisy').onclick=function(){
  console.error('prices widget: rates unavailable');
  fetch('/api/rates');
};
// Every run opens a new order with a new id (testbed D9).
document.getElementById('place').onclick=function(){
  location.href='/orders/LS-'+(10000+Math.floor(Math.random()*89999));
};
document.getElementById('add').onclick=function(){
  document.querySelector('[data-testid=total]').textContent='Total: $40.00';
};</script></body></html>`;
const server = createServer((q, res) => {
  const u = new URL(q.url, SITE);
  if (u.pathname === "/pw") { lastPassword = u.searchParams.get("v") || ""; res.writeHead(204); res.end(); return; }
  if (u.pathname === "/api/rates") { res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"down"}'); return; }
  res.writeHead(200, { "content-type": "text/html" }); res.end(CART);
});
await new Promise((r) => server.listen(PORT, r));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok || process.argv.includes("--verbose")) console.log(`${ok ? "ok  " : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
};

const add = { kind: "click", label: 'Click "Add to cart"', target: { tag: "button", id: "add", text: "Add to cart" } };
const total = (v) => ({ kind: "assert", label: `Check "Total" contains "${v}"`, target: { tag: "div", testId: "total" }, assert: { kind: "contains", expected: v } });
// "Ends on /path" (assert kind url): no element, the page the flow should end on.
const endsOn = (p) => ({ kind: "assert", label: `Check the page is ${p}`, assert: { kind: "url", expected: p } });
const pay = { kind: "click", label: 'Click "Pay now"', target: { tag: "button", id: "pay", text: "Pay now" } };
const ticket = (id, title) => ({
  sessionId: id, projectId: "e2e", createdAt: Date.now(), updatedAt: Date.now(), errorMessage: null, errorStack: null,
  reproSteps: null, errorSummary: null, events: [], annotations: [], title,
  environment: { browser: "Chrome", browserVersion: "130", os: "Windows", viewport: "1280x800", screenResolution: "1920x1080",
    language: "en", timezone: "UTC", userAgent: "x", url: `${SITE}/cart`, deviceType: "desktop", connectionType: "4g", timestamp: Date.now() },
});

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-verify-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  // Seed tickets and tests from the site itself (as Save and Save as test do).
  const page = await ctx.newPage();
  await page.goto(SITE + "/cart");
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

  const seeds = [
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_fixed", "Cart total is stale") }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_wrong", "Discount not applied") }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_nocheck", "Add button does nothing") }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_notest", "Footer overlaps") }),
    await pageRpc("tb:tests:save", { test: { id: "t_fixed", name: "Cart total after Add", startUrl: SITE + "/cart", fromSessionId: "tk_fixed",
      steps: [add, total("$40.00"), endsOn("/cart")], failure: { kind: "console", needle: "cart broke", display: "cart broke: price is stale" } } }),
    await pageRpc("tb:tests:save", { test: { id: "t_wrong", name: "Discounted total", startUrl: SITE + "/cart", fromSessionId: "tk_wrong",
      steps: [add, endsOn("/thanks")] } }),
    await pageRpc("tb:tests:save", { test: { id: "t_pay", name: "Pay with discount", startUrl: SITE + "/cart", steps: [add, pay] } }),
    await pageRpc("tb:tests:save", { test: { id: "t_nocheck", name: "Add runs", startUrl: SITE + "/cart", fromSessionId: "tk_nocheck", steps: [add] } }),
    // Not in the fixes file: checked from their own ticket pages below.
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_asked", "Login then add") }),
    await pageRpc("tb:tests:save", { test: { id: "t_asked", name: "Log in and add", startUrl: SITE + "/cart", fromSessionId: "tk_asked",
      steps: [{ kind: "type", label: 'Type in "pw" (asked at run)', target: { tag: "input", id: "pw", type: "password" }, askAtRun: true },
        { kind: "click", label: 'Click "Log in"', target: { tag: "button", id: "login", text: "Log in" } }, add, total("$40.00")] } }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_stop", "Slow checkout") }),
    await pageRpc("tb:tests:save", { test: { id: "t_slow1", name: "Slow one", startUrl: SITE + "/cart", fromSessionId: "tk_stop",
      steps: [add, { kind: "wait_url", label: "Wait for /never", url: "/never" }, total("$40.00")] } }),
    await pageRpc("tb:tests:save", { test: { id: "t_slow2", name: "Slow two", startUrl: SITE + "/cart", fromSessionId: "tk_stop",
      steps: [add, { kind: "wait_url", label: "Wait for /never", url: "/never" }, total("$40.00")] } }),
  ];
  // Fix-receipt review T2 / testbed D15 / D9 (2026-12-20): checked from their own ticket pages at the end.
  const noisy = { kind: "click", label: 'Click "Refresh prices"', target: { tag: "button", id: "noisy", text: "Refresh prices" } };
  const apply = { kind: "click", label: 'Click "Apply coupon"', target: { tag: "button", id: "apply", text: "Apply coupon" } };
  const place = { kind: "click", label: 'Click "Open latest order"', target: { tag: "button", id: "place", text: "Open latest order" } };
  seeds.push(
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_noisy", "Total wrong, prices widget noisy") }),
    await pageRpc("tb:tests:save", { test: { id: "t_noisy", name: "Total with prices refresh", startUrl: SITE + "/cart", fromSessionId: "tk_noisy",
      steps: [add, noisy, total("$40.00")], failure: { kind: "console", needle: "cart broke", display: "cart broke: price is stale" } } }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_start", "Coupon not applied") }),
    // Recorded with a coupon field on the page; this run's page has none, and nothing else goes wrong.
    await pageRpc("tb:tests:save", { test: { id: "t_start", name: "Apply coupon", startUrl: SITE + "/cart", fromSessionId: "tk_start",
      steps: [add, apply, total("$36.00")] } }),
    await pageRpc("tb:tickets:save", { ticket: ticket("tk_route", "Order page blank") }),
    // Saved by an older version: the wait names the recorded order's exact id.
    await pageRpc("tb:tests:save", { test: { id: "t_route", name: "Open the new order", startUrl: SITE + "/cart", fromSessionId: "tk_route",
      steps: [place, { kind: "wait_url", label: "Wait for /orders/LS-24556", url: "/orders/LS-24556" }, endsOn("/orders/*")] } }),
  );
  check("tickets and tests seeded", seeds.every((s) => s?.ok), JSON.stringify(seeds.filter((s) => !s?.ok)));

  const home = await ctx.newPage();
  await home.setViewportSize({ width: 1280, height: 1000 });
  await home.goto(`chrome-extension://${extId}/home.html`);
  const tbMsg = (m) => home.evaluate((x) => chrome.runtime.sendMessage(x), m);
  // The Pay test is linked to the discount ticket from Home (ticketIds are set only from Home).
  const payTest = await tbMsg({ type: "tb:tests:get", data: { id: "t_pay" } });
  await tbMsg({ type: "tb:tests:save", data: { test: { ...payTest.test, ticketIds: ["tk_wrong"] } } });
  await home.reload();
  await home.waitForSelector('[data-action="import-fixes"]', { timeout: 10000 });

  // ── Import the agent's fixes ──
  const fixPath = join(tmpdir(), `tb-verify-fixes-${Date.now()}.json`);
  writeFileSync(fixPath, JSON.stringify({ format: "tracebug-fixes", version: 1, fixes: ["tk_fixed", "tk_wrong", "tk_nocheck", "tk_notest"]
    .map((id) => ({ id, summary: "Fixed.", files: ["src/cart.ts"], title: "", at: 1767225600000 })) }));
  await home.setInputFiles('[data-home="fixes-file"]', fixPath);
  const line = await home.waitForSelector('[data-home="verify-line"]', { timeout: 10000 }).then((e) => e.textContent(), () => "");
  check("after the import Home counts the fixed tickets' linked tests", /3 fixed tickets have 4 linked tests\. 1 ticket without a test\./.test(line || ""), line);
  const before = await tbMsg({ type: "tb:tickets:get", data: { id: "tk_fixed" } });
  check("the import moved the tickets to Dev done (and no further)", before?.meta?.status === "dev_done", before?.meta?.status);

  // ── Pre-run card ──
  await home.click('[data-action="verify-fixes"]');
  await home.waitForSelector('[data-home="verify-prerun"]', { timeout: 5000 });
  const pre = await home.evaluate(() => {
    const row = (id) => document.querySelector(`[data-home="verify-tests"] li[data-test-id="${id}"]`);
    return {
      payTicked: row("t_pay")?.querySelector('[data-home="verify-pick"]')?.checked,
      payWarn: !!row("t_pay")?.querySelector('[data-home="verify-risky"]'),
      fixedTicked: row("t_fixed")?.querySelector('[data-home="verify-pick"]')?.checked,
      noChecks: !!row("t_nocheck")?.querySelector('[data-home="verify-no-checks"]'),
      fixedNoChecks: !!row("t_fixed")?.querySelector('[data-home="verify-no-checks"]'),
    };
  });
  check("a test that clicks Pay is unticked and warns", pre.payTicked === false && pre.payWarn, JSON.stringify(pre));
  check("other tests are ticked", pre.fixedTicked === true, JSON.stringify(pre));
  check("a test with no checks says it can't verify the fix", pre.noChecks && !pre.fixedNoChecks, JSON.stringify(pre));

  // ── Run ──
  await home.click('[data-action="verify-start"]');
  const running = await home.waitForSelector('[data-home="verify-running"]', { timeout: 8000 }).then(() => true, () => false);
  check("Home shows the batch's progress", running);
  await home.waitForSelector('[data-home="verify-summary"]', { timeout: 120000 });
  if (SHOTS) await home.screenshot({ path: join(SHOTS, "verify-fixes-summary.png"), fullPage: true });
  const out = await home.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-home="verify-results"] > li')]
    .map((li) => [li.getAttribute("data-ticket-id"), {
      outcome: li.getAttribute("data-outcome"),
      chip: li.querySelector('[data-home="verify-outcome"]')?.textContent || "",
      tests: Object.fromEntries([...li.querySelectorAll("li[data-test-id]")].map((t) => [t.getAttribute("data-test-id"), t.getAttribute("data-outcome")])),
      sendToAi: !!li.querySelector('[data-action="send-run"]'),
    }])));
  check("checks passed + the recorded error gone → Verified", out.tk_fixed?.outcome === "verified" && /^Verified/.test(out.tk_fixed.chip), JSON.stringify(out.tk_fixed));
  check("a failing check → Still failing, with Send to AI", out.tk_wrong?.outcome === "still_failing" && out.tk_wrong.sendToAi, JSON.stringify(out.tk_wrong));
  check("…its unticked Pay test didn't run", out.tk_wrong?.tests?.t_pay === "couldnt_run", JSON.stringify(out.tk_wrong));
  check("no checks, nothing recorded → Steps ran, not Verified", out.tk_nocheck?.outcome === "steps_ran" && !/^Verified/.test(out.tk_nocheck.chip), JSON.stringify(out.tk_nocheck));
  check("a ticket with no linked test → No test yet", out.tk_notest?.outcome === "no_test", JSON.stringify(out.tk_notest));
  const counts = await home.textContent('[data-home="verify-counts"]');
  check("the summary counts verified and still failing", /^1 ticket verified, 1 still failing\.$/.test(counts || ""), counts);
  const runs = await tbMsg({ type: "tb:tests:runs", data: { id: "t_fixed" } });
  check("each run is the test's own saved run (nothing else stored)", runs?.ok && runs.runs?.length === 1 && runs.runs[0].result === "passed", JSON.stringify(runs?.runs?.map((r) => r.result)));
  const wrongRuns = await tbMsg({ type: "tb:tests:runs", data: { id: "t_wrong" } });
  const wr = wrongRuns?.runs?.[0] || {};
  check("an Ends on check that doesn't hold fails with the page it ended on", wr.result === "failed" && wr.failedStep === 1 && wr.expected === "page is /thanks" && wr.actual === "/cart", JSON.stringify(wr).slice(0, 300));
  const payRuns = await tbMsg({ type: "tb:tests:runs", data: { id: "t_pay" } });
  check("the unticked test never ran", payRuns?.ok && (payRuns.runs || []).length === 0);

  // ── Nothing moves until asked ──
  const still = await tbMsg({ type: "tb:tickets:get", data: { id: "tk_fixed" } });
  check("a verified ticket stays in Dev done until the tester moves it", still?.meta?.status === "dev_done", still?.meta?.status);
  const moveText = await home.textContent('[data-action="verify-move"]');
  check("one button offers to move the verified ticket", moveText === "Move 1 verified ticket to QA ready", moveText);
  await home.click('[data-action="verify-move"]');
  await home.waitForSelector('[data-home="verify-moved"]', { timeout: 8000 }).catch(() => {});
  const [a, b, c] = await Promise.all(["tk_fixed", "tk_wrong", "tk_nocheck"].map((id) => tbMsg({ type: "tb:tickets:get", data: { id } })));
  check("…it moves only the verified ticket to QA ready", a?.meta?.status === "qa_ready" && b?.meta?.status === "dev_done" && c?.meta?.status === "dev_done",
    [a, b, c].map((x) => x?.meta?.status).join(","));

  // ── From one ticket's Tests section ──
  await home.goto(`chrome-extension://${extId}/home.html#capture/tk_nocheck`);
  const btn = await home.waitForSelector('[data-action="ticket-verify-fix"]', { timeout: 10000 }).then(() => true, () => false);
  check("a ticket with a linked test offers Verify the fix", btn);
  await home.click('[data-action="ticket-verify-fix"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-prerun"]', { timeout: 5000 });
  const only = await home.$$eval('[data-home="ticket-verify"] [data-home="verify-tests"] li[data-test-id]', (els) => els.map((e) => e.getAttribute("data-test-id")));
  check("…for that ticket's tests only", JSON.stringify(only) === '["t_nocheck"]', JSON.stringify(only));
  await home.click('[data-home="ticket-verify"] [data-action="verify-start"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-summary"]', { timeout: 60000 });
  const one = await home.getAttribute('[data-home="ticket-verify"] [data-home="verify-results"] > li', "data-outcome");
  check("…and gives it its verdict", one === "steps_ran", one);
  await home.goto(`chrome-extension://${extId}/home.html#capture/tk_notest`);
  await home.waitForSelector('[data-home="ticket-tests"]', { timeout: 10000 });
  await sleep(500);
  check("a ticket without a test has no Verify button", !(await home.$('[data-action="ticket-verify-fix"]')));

  // ── A value asked at run: once, up front ──
  await home.goto(`chrome-extension://${extId}/home.html#capture/tk_asked`);
  await home.waitForSelector('[data-action="ticket-verify-fix"]', { timeout: 10000 });
  await home.click('[data-action="ticket-verify-fix"]');
  await home.waitForSelector('[data-home="verify-value"]', { timeout: 5000 });
  check("the pre-run card asks for the value, as a password field", (await home.getAttribute('[data-home="verify-value"]', "type")) === "password");
  await home.fill('[data-home="verify-value"]', PASSWORD);
  await home.click('[data-action="verify-start"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-summary"]', { timeout: 60000 });
  const asked = await home.getAttribute('[data-home="ticket-verify"] [data-home="verify-results"] > li', "data-outcome");
  check("…the run doesn't stop to ask, and its checks pass", asked === "checks_passed", asked);
  check("…the value reached the page", lastPassword === PASSWORD, lastPassword);
  const askedRuns = await tbMsg({ type: "tb:tests:runs", data: { id: "t_asked" } });
  const askedTest = await tbMsg({ type: "tb:tests:get", data: { id: "t_asked" } });
  check("…and is in no run and not in the test", !JSON.stringify(askedRuns).includes(PASSWORD) && !JSON.stringify(askedTest).includes(PASSWORD));
  await home.click('[data-home="ticket-verify"] [data-action="verify-again"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-value"]', { timeout: 5000 });
  check("Run again keeps the value for this tab", (await home.inputValue('[data-home="ticket-verify"] [data-home="verify-value"]')) === PASSWORD);

  // ── Stop the batch ──
  await home.goto(`chrome-extension://${extId}/home.html#capture/tk_stop`);
  await home.waitForSelector('[data-action="ticket-verify-fix"]', { timeout: 10000 });
  await home.click('[data-action="ticket-verify-fix"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-action="verify-start"]', { timeout: 5000 });
  await home.click('[data-home="ticket-verify"] [data-action="verify-start"]');
  await home.waitForFunction(() => /Step 2 of 3/.test(document.querySelector('[data-home="verify-running"]')?.textContent || ""), null, { timeout: 30000 }).catch(() => {});
  await home.click('[data-action="verify-stop"]');
  await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-summary"]', { timeout: 30000 });
  const stopOut = await home.evaluate(() => {
    const li = document.querySelector('[data-home="ticket-verify"] [data-home="verify-results"] > li');
    return { outcome: li?.getAttribute("data-outcome"), tests: Object.fromEntries([...(li?.querySelectorAll("li[data-test-id]") || [])].map((t) => [t.getAttribute("data-test-id"), t.textContent])) };
  });
  check("Stop: the ticket is not Verified (Couldn't run)", stopOut.outcome === "couldnt_run", JSON.stringify(stopOut));
  // Both tests wait for a page that never comes; whichever ran first is stopped, the other never starts.
  const texts = Object.values(stopOut.tests);
  check("…the running test shows Stopped", texts.filter((t) => /· Stopped/.test(t)).length === 1, JSON.stringify(stopOut.tests));
  check("…the next test never started", texts.filter((t) => /you stopped the batch/.test(t)).length === 1, JSON.stringify(stopOut.tests));
  const notRun = Object.keys(stopOut.tests).find((id) => /you stopped the batch/.test(stopOut.tests[id]));
  const slowRuns = notRun ? await tbMsg({ type: "tb:tests:runs", data: { id: notRun } }) : null;
  check("…and has no run", slowRuns?.ok && (slowRuns.runs || []).length === 0, notRun);
  const status = await tbMsg({ type: "tb:replay:status", data: {} });
  check("…and no replay is left running", status?.ok && !status.running, JSON.stringify(status));

  // ── Trust rules (2026-12-20): new errors on a pass, a start state that differs, record ids ──
  const verifyTicket = async (id) => {
    await home.goto(`chrome-extension://${extId}/home.html#capture/${id}`);
    await home.waitForSelector('[data-action="ticket-verify-fix"]', { timeout: 10000 });
    await home.click('[data-action="ticket-verify-fix"]');
    await home.waitForSelector('[data-home="ticket-verify"] [data-action="verify-start"]', { timeout: 5000 });
    await home.click('[data-home="ticket-verify"] [data-action="verify-start"]');
    const ended = await home.waitForSelector('[data-home="ticket-verify"] [data-home="verify-summary"]', { timeout: 90000 }).then(() => true, () => false);
    if (!ended) {
      const running = await home.evaluate(() => document.querySelector('[data-home="verify-running"]')?.textContent || "");
      const status = await tbMsg({ type: "tb:replay:status", data: {} });
      throw new Error(`Verify of ${id} never finished: "${running}" ${JSON.stringify(status).slice(0, 300)}`);
    }
    return home.evaluate(() => {
      const li = document.querySelector('[data-home="ticket-verify"] [data-home="verify-results"] > li');
      const q = (sel) => li?.querySelector(sel)?.textContent || "";
      return {
        outcome: li?.getAttribute("data-outcome"),
        chip: q('[data-home="verify-outcome"]'),
        newErrors: q('[data-home="verify-new-errors"]'),
        verifiedWithErrors: q('[data-home="verify-verified-with-errors"]'),
        startState: q('[data-home="verify-start-state"]'),
      };
    });
  };

  const nz = await verifyTicket("tk_noisy");
  check("a pass with checks and the recorded error gone is still Verified", nz.outcome === "verified", JSON.stringify(nz));
  check("…and lists the new console error and failed request it saw",
    /2 new errors during this run/.test(nz.newErrors) && nz.newErrors.includes("prices widget: rates unavailable") && /\/api\/rates → 500/.test(nz.newErrors), nz.newErrors);
  check("…the ticket says Verified, but with new errors to look at", /^Verified, but 2 new errors appeared during the run/.test(nz.verifiedWithErrors), nz.verifiedWithErrors);
  await home.goto(`chrome-extension://${extId}/home.html#test/t_noisy`);
  const runErr = await home.waitForSelector('[data-home="run-new-errors"]', { timeout: 10000 }).then(() => home.evaluate(() => {
    const d = document.querySelector('[data-home="run-new-errors"]');
    return { open: d?.hasAttribute("open"), text: d?.querySelector("summary")?.textContent || "" };
  }), () => null);
  check("the test's Runs list shows them open, not folded away",
    runErr?.open === true && /^2 new errors during the run: the pass didn't look at them$/.test(runErr.text), JSON.stringify(runErr));

  const st = await verifyTicket("tk_start");
  check("an action's element missing, nothing else wrong → Couldn't run, not Still failing", st.outcome === "couldnt_run", JSON.stringify(st));
  check("…saying the page probably didn't start as recorded", /^Step 2's element wasn't on the page, and nothing else went wrong\. The page probably didn't start/.test(st.startState), st.startState);
  check("…with no new-errors list (it didn't pass)", !st.newErrors, st.newErrors);

  const rt = await verifyTicket("tk_route");
  check("an old test that waits for an exact order id reaches the new order's page", rt.outcome === "checks_passed", JSON.stringify(rt));
  const rtRuns = await tbMsg({ type: "tb:tests:runs", data: { id: "t_route" } });
  check("…its run passed", rtRuns?.ok && rtRuns.runs?.[0]?.result === "passed", JSON.stringify(rtRuns?.runs?.[0] || null).slice(0, 300));
} catch (e) {
  failures++;
  console.log("FAIL  threw — " + (e && e.stack || e));
} finally {
  await ctx.close().catch(() => {});
  server.close();
}

console.log(`${passes}/${passes + failures} checks passed`);
process.exit(failures ? 1 : 0);
