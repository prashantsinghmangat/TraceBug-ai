// Run: node e2e/ext-saved-tests.e2e.mjs   (headless; needs `npx playwright install chromium`)
//
// ADR 013, Phase 2 in a real extension: a capture becomes a saved test.
//
// What must be true:
//   • the ticket offers "Save as test" (extension mode); its review lists the
//     steps, a password is "asked at run", a step can be removed
//   • Save lands in the extension's store (verified) and "Open test in Home" opens
//     that test; the typed password is stored nowhere
//   • Home → Tests lists it; its page edits a value, marks one asked at run,
//     removes a step, saves (survives a reload), exports a Playwright spec, deletes
//   • a page can't read or delete tests, and lists only its own site's
//   • the Firefox build loads test-store.js before background.js
import { chromium } from "playwright";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, EXT_DIST_DIR } from "./paths.mjs";

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "saved-tests");
const PORT = 4241;
const SITE = `http://localhost:${PORT}`;
const PASSWORD = "hunter2-secret-pw";
const MODAL = "#tracebug-quick-bug-modal";
const DIALOG = "#tb-qb-save-test";
// --shots=<dir>: save screenshots of the review and Home's test page (by hand).
const SHOTS = (process.argv.find((a) => a.startsWith("--shots=")) || "").slice(8);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, name + ".png") }).catch(() => {}); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!DOCTYPE html><html><head><title>Sign in</title></head><body>
<h1>Sign in</h1>
<form onsubmit="return false">
  <input name="username" id="username" type="text" aria-label="Username">
  <input name="pw" id="pw" type="password" aria-label="Password">
  <label><input name="news" id="news" type="checkbox"> Newsletter</label>
  <button id="go" type="button">Continue</button>
</form>
<div id="msg" role="status"></div>
<script>document.getElementById('go').addEventListener('click',function(){document.getElementById('msg').textContent='Welcome';console.error('login broke');});</script>
</body></html>`;
const server = createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); });
await new Promise((r) => server.listen(PORT, r));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok || process.argv.includes("--verbose")) console.log(`${ok ? "ok  " : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
};

const FF_MANIFEST = join(EXT_DIST_DIR, "..", "firefox", "manifest.json");
if (existsSync(FF_MANIFEST)) {
  const scripts = JSON.parse(readFileSync(FF_MANIFEST, "utf8")).background?.scripts || [];
  const at = scripts.indexOf("test-store.js");
  check("the Firefox build loads test-store.js before background.js", at !== -1 && at < scripts.indexOf("background.js"), JSON.stringify(scripts));
  check("the Firefox build packages test-store.js", existsSync(join(EXT_DIST_DIR, "..", "firefox", "test-store.js")));
}

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-saved-tests-e2e-")),
  { ...extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]), acceptDownloads: true },
);

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(SITE + "/login");
  await sw.evaluate(async (g) => {
    const [tab] = await chrome.tabs.query({ url: g });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["secret-migration.js", "content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
  }, SITE + "/*");
  await page.waitForFunction(() => !!window.__TraceBugExtensionSDK, null, { timeout: 15000 });
  await sleep(400);
  await page.evaluate(() => { try { window.__TraceBugExtension.startEventsCapture && window.__TraceBugExtension.startEventsCapture(); } catch (e) {} });
  await sleep(500);

  // ── Record ──
  await page.fill("#username", "tester@example.com");
  await sleep(300);
  await page.fill("#pw", PASSWORD);
  await sleep(300);
  await page.check("#news");
  await sleep(300);
  await page.click("#go");
  await sleep(600);
  await page.keyboard.press("Control+Shift+KeyB");
  await page.waitForSelector(MODAL, { timeout: 8000 });
  await sleep(700);
  await page.fill("#tb-qb-title", "Sign in welcomes the user");
  await sleep(200);

  // ── Review ──
  check("the ticket offers Save as test", await page.isVisible(`${MODAL} [data-action="save-test"]`));
  await page.click(`${MODAL} [data-action="save-test"]`);
  const opened = await page.waitForSelector(DIALOG, { timeout: 4000 }).then(() => true, () => false);
  check("Save as test opens the review", opened);
  const labels = () => page.$$eval(`${DIALOG} .tb-qb-test-step > span`, (els) => els.map((e) => e.textContent));
  const before = await labels();
  check("the review lists the typed username", before.includes('Type "tester@example.com" in "Username"'), JSON.stringify(before));
  check("the password is asked at run, not shown", before.includes('Type in "Password" (asked at run)') && !before.join(" ").includes(PASSWORD), JSON.stringify(before));
  check("the review lists the click", before.includes('Click "Continue"'), JSON.stringify(before));
  check("the name is the ticket title", (await page.inputValue(`${DIALOG} [data-st="name"]`)) === "Sign in welcomes the user");
  check("no checks: the review says so", ((await page.textContent(`${DIALOG} [data-st="note"]`)) || "").includes("No checks yet"));
  // Suggested checks (PLAN-suggested-checks.md): from what the page shows now, none ticked.
  const sugg = await page.$$eval(`${DIALOG} [data-st="suggest"] .tb-qb-test-suggest-row`, (rows) => rows.map((r) => ({
    what: r.querySelector("span")?.textContent, value: r.querySelector('[data-st="sug-value"]')?.value, ticked: r.querySelector('[data-st="sug-pick"]')?.checked,
  })));
  check("the review suggests the showing message, then the heading", JSON.stringify(sugg.map((x) => [x.what, x.value])) === JSON.stringify([["Message shows", "Welcome"], ["Heading shows", "Sign in"]]), JSON.stringify(sugg));
  check("…none of them ticked", sugg.length > 0 && sugg.every((x) => x.ticked === false), JSON.stringify(sugg));
  check("…and none of TraceBug's own text", !sugg.some((x) => /TraceBug|Save as test/i.test(x.value || "")), JSON.stringify(sugg));
  await page.check(`${DIALOG} [data-st="sug-pick"][data-k="0"]`);
  await shot(page, "save-test-suggested");
  check("ticking one counts it and drops the No checks note",
    /1 suggested check ticked/.test((await page.textContent(`${DIALOG} [data-st="sum"]`)) || "") && !((await page.textContent(`${DIALOG} [data-st="note"]`)) || "").includes("No checks yet"));
  const newsIdx = before.findIndex((l) => /newsletter/i.test(l || ""));
  check("the checkbox is one Check step (its click is not a second toggle)", newsIdx >= 0 && before.filter((l) => /newsletter/i.test(l || "")).length === 1 && before[newsIdx] === 'Check "Newsletter"', JSON.stringify(before));
  if (newsIdx >= 0) await page.click(`${DIALOG} .tb-qb-test-rm[data-i="${newsIdx}"]`);
  const after = await labels();
  check("removing a step takes it out", after.length === before.length - 1 && !after.some((l) => /newsletter/i.test(l || "")), JSON.stringify(after));
  // Review edits: start page, a typed value, asked at run, + Add a check.
  check("the ticket's More menu also offers Save as test", !!(await page.$(`${MODAL} .tb-qb-more-menu [data-action="save-test"]`)));
  const start0 = await page.inputValue(`${DIALOG} [data-st="start"]`);
  check("the review shows the start page", start0.startsWith(SITE), start0);
  await page.fill(`${DIALOG} [data-st="start"]`, "https://elsewhere.test/");
  check("a start page on another site turns Save off", await page.isDisabled(`${DIALOG} [data-st="save"]`));
  await page.fill(`${DIALOG} [data-st="start"]`, start0 + (start0.includes("?") ? "&" : "?") + "e2e=1");
  check("a start page on the site turns Save back on", await page.isEnabled(`${DIALOG} [data-st="save"]`));
  const emailIdx = (await labels()).findIndex((l) => /username/i.test(l || ""));
  await page.fill(`${DIALOG} [data-st="value"][data-i="${emailIdx}"]`, "edited@example.com");
  check("editing a value updates its step", (await labels())[emailIdx] === 'Type "edited@example.com" in "Username"', JSON.stringify(await labels()));
  const pwIdx = (await labels()).findIndex((l) => /password/i.test(l || ""));
  check("the hidden password stays asked at run, its value disabled",
    (await page.isChecked(`${DIALOG} [data-st="ask"][data-i="${pwIdx}"]`)) && (await page.isDisabled(`${DIALOG} [data-st="value"][data-i="${pwIdx}"]`)));
  await page.click(`${DIALOG} [data-st="add-check"]`);
  await sleep(400);
  check("+ Add a check hides the ticket to pick", !(await page.isVisible(MODAL)));
  await page.keyboard.press("Escape");
  await sleep(400);
  check("Esc in the picker brings the review back, edits kept",
    (await page.isVisible(DIALOG)) && (await labels())[emailIdx] === 'Type "edited@example.com" in "Username"');
  await page.fill(`${DIALOG} [data-st="name"]`, "Sign in flow");
  await shot(page, "save-test-review");

  // ── Save → Home ──
  await page.click(`${DIALOG} [data-st="save"]`);
  await sleep(1200);
  check("the review closes after saving", !(await page.$(DIALOG)));
  const toast = await page.evaluate(() => document.querySelector(".bt-toast")?.textContent || "");
  check("a toast says it is saved", toast.includes("Saved as test"), toast);
  const footAfter = await page.evaluate(() => document.querySelector("[data-tb-test-footer]")?.textContent?.trim() || "");
  check("once saved, the footer button opens the test instead of saving again", footAfter === "Open test in Home", footAfter);
  const moreAfter = await page.evaluate(() => document.querySelector("[data-tb-test-more]")?.textContent?.trim() || "");
  check("More still offers a new copy", moreAfter === "Save as a new test", moreAfter);
  const nextPage = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  // The toast has no second "Open in Home" here: the ticket's footer button is it.
  const toastBtns = await page.evaluate(() => [...(document.querySelector(".bt-toast")?.querySelectorAll("button") || [])].map((b) => b.textContent?.trim()));
  check("the toast doesn't repeat the ticket's Open test in Home", !toastBtns.some((t) => /Open in Home/.test(t || "")), toastBtns.join(","));
  await page.click("[data-tb-test-footer]");
  const home = await nextPage;
  check("Open test in Home opens a tab", !!home);
  if (!home) throw new Error("no Home tab");
  await home.waitForLoadState("load").catch(() => {});
  await home.waitForSelector('[data-home="test-steps"]', { timeout: 8000 }).catch(() => {});
  check("Home opens on the saved test", /home\.html#test\//.test(home.url()) && new URL(home.url()).host === extId, home.url());
  check("its title is the name given", ((await home.textContent("#pageTitle")) || "").trim() === "Sign in flow");
  check("no link to a capture that was never saved", !(await home.$('[data-action="open-test-capture"]')));
  check("steps are numbered", (await home.evaluate(() => getComputedStyle(document.querySelector(".test-step"), "::before").content)).includes("counter"));
  check("the Tests nav item is current", (await home.getAttribute('[data-nav="tests"]', "aria-current")) === "page");

  const id = decodeURIComponent(new URL(home.url()).hash.replace("#test/", ""));
  const stored = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id } }), id);
  check("the store has it, on the page's site", stored?.ok && stored.test.origin === SITE, JSON.stringify(stored).slice(0, 200));
  check("the password is stored nowhere", !JSON.stringify(stored).includes(PASSWORD));
  check("the captured error is kept as the bug", stored?.test?.failure?.kind === "console" && /login broke/.test(stored.test.failure.needle), JSON.stringify(stored?.test?.failure));
  const savedSteps = stored?.test?.steps || [];
  check("three steps and the ticked suggestion saved", savedSteps.length === 4, String(savedSteps.length));
  const sugStep = savedSteps[savedSteps.length - 1];
  check("…the suggestion is a check at the end: #msg contains Welcome", sugStep?.kind === "assert" && sugStep.assert?.kind === "contains" && sugStep.assert?.expected === "Welcome" && sugStep.target?.id === "msg", JSON.stringify(sugStep));
  check("…the unticked heading isn't saved", !JSON.stringify(savedSteps).includes("Sign in\""), JSON.stringify(savedSteps).slice(0, 300));
  check("the edited start page and value are saved", /[?&]e2e=1$/.test(stored?.test?.startUrl || "") && JSON.stringify(stored?.test?.steps || []).includes("edited@example.com"), stored?.test?.startUrl);
  check("Home shows the start page", ((await home.inputValue('[data-home="test-start"]').catch(() => "")) || "").includes("e2e=1"));
  await home.fill('[data-home="test-start"]', "https://elsewhere.test/");
  check("Home won't save a start page on another site", await home.isDisabled('[data-action="save-test-edits"]'));
  await home.click('[data-action="discard-test-edits"]');

  // ── Add a step by hand ──
  const stepsBefore = await home.$$eval('[data-home="test-steps"] > li', (l) => l.length);
  await home.click('[data-action="add-step"]');
  await home.selectOption('[data-home="add-kind"]', "contains");
  await home.click('[data-action="add-step-go"]');
  check("Add a step asks which element", ((await home.textContent('[data-home="add-msg"]')) || "").includes("which element"));
  await home.fill('[data-home="add-element"]', "#welcome");
  await home.fill('[data-home="add-value"]', "Hello");
  await home.click('[data-action="add-step-go"]');
  const stepsAfter = await home.$$eval('[data-home="test-steps"] > li', (l) => l.map((x) => x.textContent || ""));
  check("the step is added at the end, as a check", stepsAfter.length === stepsBefore + 1 && /Check "#welcome" contains "Hello"/.test(stepsAfter[stepsAfter.length - 1]), stepsAfter[stepsAfter.length - 1]);
  check("adding a step turns Save changes on", await home.isEnabled('[data-action="save-test-edits"]'));
  await home.click('[data-action="add-step"]');
  await home.selectOption('[data-home="add-kind"]', "navigate");
  check("Go to a page hides the element field", await home.isHidden('[data-home="add-element"]'));
  await home.fill('[data-home="add-value"]', "https://elsewhere.test/");
  await home.click('[data-action="add-step-go"]');
  check("a page on another site is refused", ((await home.textContent('[data-home="add-msg"]')) || "").includes("must be on"));
  await home.click('[data-action="add-step-cancel"]');
  await home.click('[data-action="save-test-edits"]');
  await home.waitForSelector('[data-home="test-steps"]', { timeout: 8000 });
  await sleep(500);
  const savedAdd = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id } }), id);
  check("the added step is stored", JSON.stringify(savedAdd?.test?.steps || []).includes('"expected":"Hello"'));
  check("Open start page and Delete test are icon-only", await home.evaluate(() => ["open-test-site", "delete-test"].every((a) => {
    const b = document.querySelector(`.test-actions [data-action="${a}"]`);
    return b && b.classList.contains("icon-only") && !!b.getAttribute("title");
  })));

  await home.setViewportSize({ width: 1280, height: 900 }).catch(() => {});
  await shot(home, "home-test");
  // ── Edit ──
  const saveBtn = '[data-action="save-test-edits"]';
  check("Save changes is off until something changes", await home.isDisabled(saveBtn));
  const values = await home.$$('[data-home="step-value"]');
  await values[0].fill("other@example.com");
  check("an edit turns Save changes on", await home.isEnabled(saveBtn));
  const labelNow = await home.$$eval(".test-step-label", (els) => els.map((e) => e.textContent));
  check("the step's label follows the value", labelNow[0] === 'Type "other@example.com" in "Username"', JSON.stringify(labelNow));
  await home.click(saveBtn);
  await sleep(1000);
  await home.reload();
  await home.waitForSelector('[data-home="step-value"]', { timeout: 8000 });
  check("the edit survives a reload", (await home.inputValue('[data-home="step-value"]')) === "other@example.com");

  await home.check('[data-home="step-ask"]');
  check("asked at run disables the value", await home.isDisabled('[data-home="step-value"]'));
  await home.click(saveBtn);
  await sleep(1000);
  const asked = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id } }), id);
  check("asked at run drops the stored value", asked?.test?.steps?.[0]?.askAtRun === true && !("value" in asked.test.steps[0]), JSON.stringify(asked?.test?.steps?.[0]));

  // ── Export ──
  await home.waitForSelector('[data-action="export-test-spec"]');
  const dl = home.waitForEvent("download", { timeout: 6000 }).catch(() => null);
  await home.click('[data-action="export-test-spec"]');
  const download = await dl;
  check("Export downloads a spec", !!download && /\.spec\.ts$/.test(download.suggestedFilename()), download?.suggestedFilename());
  if (download) {
    const text = readFileSync(await download.path(), "utf8");
    check("the spec clicks Continue", text.includes("page.locator('#go').click()"));
    check("the spec leaves asked values to fill in", text.includes("TODO-asked-at-run") && !text.includes(PASSWORD));
    check("the spec fails while the recorded error still happens", text.includes("pageErrors.filter((e) => e.includes('login broke"));
  }

  // ── Remove a step ──
  const n0 = (await home.$$(".test-step")).length;
  await home.click('.test-step [data-action="remove-step"]');
  await home.click(saveBtn);
  await sleep(1000);
  const n1 = (await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id } }), id))?.test?.steps?.length;
  check("removing a step in Home saves", n1 === n0 - 1, `${n0} → ${n1}`);

  // ── Page scope ──
  const pageRpc = (type, data) => page.evaluate(({ type, data }) => new Promise((resolve) => {
    const rid = "e2e_" + Math.random().toString(36).slice(2);
    const onRes = (e) => {
      if (!e.detail || e.detail.id !== rid) return;
      window.removeEventListener("tracebug-rec-response", onRes);
      resolve({ result: e.detail.result, error: e.detail.error });
    };
    window.addEventListener("tracebug-rec-response", onRes);
    window.dispatchEvent(new CustomEvent("tracebug-rec-request", { detail: { id: rid, type, data } }));
    setTimeout(() => resolve({ result: null, error: "timeout" }), 8000);
  }), { type, data });
  const get = await pageRpc("tb:tests:get", { id });
  check("a page can't read a test", !get.result?.ok, JSON.stringify(get));
  const del = await pageRpc("tb:tests:delete", { id });
  check("a page can't delete a test", !del.result?.ok, JSON.stringify(del));

  // ── List + delete ──
  await home.goto(`chrome-extension://${extId}/home.html#tests`);
  await home.waitForSelector('[data-home="test-list"]', { timeout: 8000 }).catch(() => {});
  const card = await home.textContent('[data-home="test-list"]').catch(() => "");
  check("Tests lists it, not run yet", (card || "").includes("Sign in flow") && (card || "").includes("Not run yet"), card);
  await shot(home, "home-tests-list");
  await home.click('[data-home="test-list"] [data-action="delete-test"]');
  await home.click('[data-home="test-list"] [data-action="delete-test"]');
  const empty = await home.waitForSelector('[data-home="tests-empty"]', { timeout: 5000 }).then(() => true, () => false);
  check("Delete (two clicks) empties the list", empty);

  // ── Record a test from Home ──
  await home.click('[data-action="record-test"]');
  await home.fill('[data-home="record-url"]', SITE + "/");
  const capsBefore = await sw.evaluate(() => captureTabs.size).catch(() => -1);
  const recTab = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await home.click('[data-action="record-go"]');
  const rec = await recTab;
  check("Record a test opens the start page in a new tab", !!rec && rec.url().startsWith(SITE), rec?.url());
  await home.waitForFunction(() => /Recording in the new tab|The page is open/.test(document.querySelector('[data-home="record-msg"]')?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  const recMsg = (await home.textContent('[data-home="record-msg"]')) || "";
  check("…and starts recording there", recMsg.startsWith("Recording in the new tab"), recMsg);
  const capsAfter = await sw.evaluate(() => captureTabs.size).catch((e) => String(e));
  check("the worker has a new capture for that tab", capsBefore >= 0 && capsAfter === capsBefore + 1, `${capsBefore} → ${capsAfter}`);
  // The recording bar says it's a test; Stop saves it without opening the ticket.
  if (rec) {
    await rec.waitForSelector('[data-tb-hud="label"]', { timeout: 8000 }).catch(() => {});
    check("the bar says Recording test", ((await rec.textContent('[data-tb-hud="label"]').catch(() => "")) || "").trim() === "Recording test");
    await rec.fill("#username", "rec@example.com");
    await rec.click("#go");
    await sleep(800);
    const autoHome = ctx.waitForEvent("page", { timeout: 10000, predicate: (p) => /home\.html#test\//.test(p.url()) }).catch(() => null);
    await rec.click('[data-tb-hud="stop"]');
    await rec.waitForSelector('[data-tracebug="toast"]', { timeout: 10000 }).catch(() => {});
    const toastText = (await rec.textContent('[data-tracebug="toast"]').catch(() => "")) || "";
    check("Stop saves the test and says so", /Saved as test/.test(toastText) && /Save as ticket/.test(toastText), toastText);
    check("…without opening the ticket", !(await rec.isVisible(MODAL).catch(() => false)));
    const recTests = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:list", data: {} }));
    const recorded = (recTests?.tests || []).find((t) => t.steps.some((s) => s.label === 'Click "Continue"') && t.steps.some((s) => /rec@example\.com/.test(s.label)));
    check("the recorded test is in the store", !!recorded, JSON.stringify((recTests?.tests || []).map((t) => t.name)));
    // Stop opens Home on the saved test; its Save as ticket opens the ticket in the recorded tab.
    const opened = await autoHome;
    check("Stop opens Home on the saved test", !!opened && !!recorded && opened.url().endsWith("#test/" + encodeURIComponent(recorded.id)), opened?.url());
    if (opened) {
      await opened.waitForSelector('[data-action="test-save-as-ticket"]', { timeout: 8000 }).catch(() => {});
      check("the test page offers Save as ticket (no ticket yet)", await opened.isVisible('[data-action="test-save-as-ticket"]').catch(() => false));
      await opened.click('[data-action="test-save-as-ticket"]').catch(() => {});
      await rec.waitForSelector(MODAL, { timeout: 8000 }).catch(() => {});
      check("…which opens the ticket in the tab it was recorded in", await rec.isVisible(MODAL).catch(() => false));
      const bogus = await opened.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:open-ticket", data: { id: "tst_no_such" } }));
      check("an unknown test gets no ticket", bogus && bogus.ok === false, JSON.stringify(bogus));
      await opened.close();
    }
    await rec.click('[data-tracebug="toast"] [data-tb-action="secondary"]').catch(() => {});
    await rec.waitForSelector(MODAL, { timeout: 8000 }).catch(() => {});
    check("Save as ticket opens the ticket for the same capture", await rec.isVisible(MODAL).catch(() => false));
    await rec.waitForFunction((sel) => /Open test in Home/.test(document.querySelector(sel)?.textContent || ""), `${MODAL} [data-tb-test-footer]`, { timeout: 8000 }).catch(() => {});
    const footer = (await rec.textContent(`${MODAL} [data-tb-test-footer]`).catch(() => "")) || "";
    check("…which already knows its test", /Open test in Home/.test(footer), footer);

    // Link another test to this capture's ticket in Home: save the ticket first.
    if (recorded) {
      const ticketId = recorded.fromSessionId;
      await home.evaluate(async ({ id, site }) => {
        // A saved ticket for the capture, as the ticket's Save would make (the worker's own message).
        return chrome.runtime.sendMessage({ type: "tb:tickets:import", data: { origin: site, ticket: { sessionId: id, title: "Ticket 1121", updatedAt: Date.now(), createdAt: Date.now(), events: [] } } });
      }, { id: ticketId, site: SITE });
      const other = await home.evaluate((site) => chrome.runtime.sendMessage({ type: "tb:tests:save", data: { create: true, test: {
        id: "tst_e2e_link", name: "Checkout test", origin: site, startUrl: site + "/", steps: [{ kind: "click", label: 'Click "Continue"', target: { id: "go" } }] } } }), SITE);
      check("a second test exists to link", !!other?.ok, JSON.stringify(other).slice(0, 160));
      await home.goto(`chrome-extension://${extId}/home.html#capture/${encodeURIComponent(ticketId)}`);
      await home.waitForSelector('[data-home="linked-tests"] li', { timeout: 8000 }).catch(() => {});
      const linkedNow = await home.$$eval('[data-home="linked-tests"] li', (l) => l.map((x) => x.textContent || ""));
      check("the ticket lists the test saved from its capture", linkedNow.some((x) => /saved from this capture/.test(x)), JSON.stringify(linkedNow));
      await home.selectOption('[data-home="link-test-pick"]', "tst_e2e_link").catch(() => {});
      await home.click('[data-action="link-test"]').catch(() => {});
      await home.waitForFunction(() => [...document.querySelectorAll('[data-home="linked-tests"] li')].some((li) => /Checkout test/.test(li.textContent || "")), null, { timeout: 8000 }).catch(() => {});
      const stored2 = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id: "tst_e2e_link" } }));
      check("Link test links it to the ticket, stored on the test", (stored2?.test?.ticketIds || []).includes(ticketId), JSON.stringify(stored2?.test?.ticketIds));
      await home.goto(`chrome-extension://${extId}/home.html#test/tst_e2e_link`);
      await home.waitForSelector('[data-home="test-linked-tickets"] li', { timeout: 8000 }).catch(() => {});
      check("the test page lists the linked ticket", /Ticket 1121/.test((await home.textContent('[data-home="test-linked-tickets"]').catch(() => "")) || ""));
      await home.goto(`chrome-extension://${extId}/home.html#capture/${encodeURIComponent(ticketId)}`);
      await home.waitForSelector('[data-action="unlink-test"]', { timeout: 8000 }).catch(() => {});
      await home.click('[data-action="unlink-test"]').catch(() => {});
      await home.waitForFunction(() => ![...document.querySelectorAll('[data-home="linked-tests"] li')].some((li) => /Checkout test/.test(li.textContent || "")), null, { timeout: 8000 }).catch(() => {});
      const stored3 = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id: "tst_e2e_link" } }));
      check("Unlink removes the link", !(stored3?.test?.ticketIds || []).includes(ticketId), JSON.stringify(stored3?.test?.ticketIds));
    }
    await rec.close();
  }

  // The popup has a Record test card and a way to the saved tests.
  const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: "load" });
  check("the popup offers Record test", await pop.isVisible("#btnRecordTest").catch(() => false) && /Record test/.test((await pop.textContent("#btnRecordTest").catch(() => "")) || ""));
  check("…and opens the saved tests", await pop.isVisible("#btnOpenTests").catch(() => false));
  await pop.close();

  check("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("flow completes", false, String(e?.message || e).split("\n")[0]);
} finally {
  await ctx.close().catch(() => {});
  server.close();
}

console.log(`${passes}/${passes + failures} checks passed`);
process.exit(failures ? 1 : 0);
