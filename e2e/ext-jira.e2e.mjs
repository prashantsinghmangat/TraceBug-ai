// Run: node e2e/ext-jira.e2e.mjs   (needs `npm run build:ext` first)
//
// Jira (PLAN-jira.md, ADR 010): no OAuth — site + email + API token, entered
// in Settings, checked against the site, saved by the worker only. Then Send
// to Jira from the ticket: the Create window lists projects, issue types and
// fields; a project with a required custom field shows Jira's own words and
// "Open in Jira"; the next project files the issue with the wiki description,
// the send marker, the picked fields and the .html report as an attachment.
//
// Two fakes, no real Jira:
//   • Cloud: https://jira-e2e.atlassian.net, stubbed with context.route (it
//     reaches the worker's fetches), so the https-only rules (open the issue,
//     trust its link) are exercised as on a real site.
//   • Data Center: a real local HTTP server with a /jira context path, for
//     Bearer auth and the older endpoints (no /project/search, no createmeta).
import { chromium } from "playwright";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { withGrantedHostAccess, withoutInPagePanel } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_DIST_DIR, PUBLIC_DIR, requireBuilt } from "./paths.mjs";

const EXT_SRC = requireBuilt(EXT_DIST_DIR, "run `npm run build:ext` first");
const EXT = withoutInPagePanel(withGrantedHostAccess(EXT_SRC, "jira"));

const PORT = 4945;
const DC_PORT = 4946;
const SITE = `http://localhost:${PORT}/try.html`;
const GLOB = `http://localhost:${PORT}/*`;
const JIRA = "https://jira-e2e.atlassian.net";
const EMAIL = "qa@jira-e2e.test";
const TOKEN = "ATATT3xFfGF0_E2E_JIRA_TOKEN=0A1B2C3D";
const BASIC = "Basic " + Buffer.from(`${EMAIL}:${TOKEN}`).toString("base64");
const DC_TOKEN = "NjQ1MjE4ODU2MTk4OkPAT_E2E+dc/xyz";

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  const p = join(PUBLIC_DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
await new Promise((r) => server.listen(PORT, r));

// ── Data Center fake: a real HTTP server at /jira ───────────────────────────
const dcHits = [];
const dc = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${DC_PORT}`);
  dcHits.push(`${req.method} ${url.pathname} ${req.headers.authorization || ""}`);
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${DC_TOKEN}`) return send(401, { errorMessages: ["Unauthorized"] });
  if (url.pathname === "/jira/rest/api/2/myself") return send(200, { name: "jdoe", displayName: "J. Doe" });
  if (url.pathname === "/jira/rest/api/2/project") return send(200, [{ key: "OPS", name: "Operations" }]);
  if (url.pathname === "/jira/rest/api/2/project/OPS") return send(200, { key: "OPS", issueTypes: [{ id: "1", name: "Bug" }, { id: "5", name: "Sub-task", subtask: true }] });
  if (url.pathname === "/jira/rest/api/2/priority") return send(200, [{ id: "3", name: "Major" }]);
  if (url.pathname === "/jira/rest/api/2/user/assignable/search") return send(200, [{ name: "jdoe", displayName: "J. Doe" }]);
  return send(404, { errorMessages: ["Not found"] });
});
await new Promise((r) => dc.listen(DC_PORT, "127.0.0.1", r));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
};
const total = () => `${passes}/${passes + failures} checks passed`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-jira-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

// ── Jira Cloud stub ─────────────────────────────────────────────────────────
const hits = [];
let issuePost = null;
let issuePosts = 0;
const attachments = [];
await ctx.route(`${JIRA}/**`, async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const h = req.headers();
  hits.push(`${req.method()} ${url.pathname}`);
  const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  if (url.pathname.startsWith("/browse/")) {
    return route.fulfill({ status: 200, contentType: "text/html", body: "<title>ENG-7</title><h1>ENG-7</h1>" });
  }
  if (h["authorization"] !== BASIC) return reply(401, { errorMessages: ["Client must be authenticated to access this resource."] });
  if (h["cookie"]) return reply(400, { errorMessages: ["A browser cookie reached Jira"] });
  if (url.pathname === "/rest/api/2/myself") return reply(200, { displayName: "Q. A. Tester", emailAddress: EMAIL });
  if (url.pathname === "/rest/api/2/project/search") {
    return reply(200, { values: [{ key: "ENG", name: "Engineering" }, { key: "REQ", name: "Requests" }, { key: "OLD", name: "Old", archived: true }], isLast: true });
  }
  if (/^\/rest\/api\/2\/issue\/createmeta\/(ENG|REQ)\/issuetypes$/.test(url.pathname)) {
    return reply(200, { issueTypes: [{ id: "10001", name: "Task" }, { id: "10004", name: "Bug" }, { id: "10005", name: "Sub-task", subtask: true }] });
  }
  if (url.pathname === "/rest/api/2/priority") return reply(200, [{ id: "2", name: "High" }, { id: "3", name: "Medium" }]);
  if (url.pathname === "/rest/api/2/user/assignable/search") return reply(200, [{ accountId: "5b10ac", displayName: "Ana Dev" }]);
  if (url.pathname === "/rest/api/2/issue" && req.method() === "POST") {
    issuePosts++;
    const body = JSON.parse(req.postData() || "{}");
    if (h["x-atlassian-token"] !== "no-check") return reply(403, { errorMessages: ["XSRF check failed"] });
    if (body.fields && body.fields.project && body.fields.project.key === "REQ") {
      return reply(400, { errorMessages: [], errors: { customfield_10020: "Team is required." } });
    }
    issuePost = body;
    return reply(201, { id: "10070", key: "ENG-7", self: `${JIRA}/rest/api/2/issue/10070` });
  }
  if (url.pathname === "/rest/api/2/issue/ENG-7/attachments" && req.method() === "POST") {
    const raw = req.postDataBuffer() || Buffer.alloc(0);
    attachments.push({ token: h["x-atlassian-token"], type: h["content-type"] || "", body: raw.toString("latin1") });
    return reply(200, [{ id: "1", filename: "x" }]);
  }
  return reply(404, { errorMessages: ["Not found"] });
});

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;

  // ── 1. Connect in Settings ────────────────────────────────────────────────
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html#integrations`);
  await opt.waitForSelector('.add-tile[data-tracker="jira"]:not([hidden]) .tile-connect', { timeout: 8000 });
  check("Settings offers Jira under Add a tracker", true);
  await opt.click('.tile-connect[data-tracker="jira"]');
  await opt.waitForSelector('#connectDialog[open] .pane[data-pane="jira"]:not([hidden])', { timeout: 5000 });
  check("the Jira pane asks for the site, email and token, with a link to get one",
    await opt.isVisible("#jiraSite") && await opt.isVisible("#jiraEmail") && await opt.isVisible("#jiraToken") &&
    (await opt.getAttribute("#jiraTokenLink", "href")) === "https://id.atlassian.com/manage-profile/security/api-tokens");

  await opt.fill("#jiraSite", "jira-e2e.atlassian.net");
  await opt.fill("#jiraEmail", EMAIL);
  await opt.fill("#jiraToken", "ATATT3xFfGF0_WRONG_TOKEN=00000000");
  await opt.click("#jiraSave");
  await opt.waitForFunction(() => /didn't accept/.test(document.getElementById("jiraStatus").textContent), null, { timeout: 8000 }).catch(() => {});
  check("a wrong token is refused, in plain words, and nothing is saved",
    /didn't accept this token/.test(await opt.textContent("#jiraStatus")) &&
    !(await sw.evaluate(async () => ((await chrome.storage.local.get("tb_integrations_v1")).tb_integrations_v1 || {}).jira)),
    (await opt.textContent("#jiraStatus")).trim());

  await opt.fill("#jiraToken", TOKEN);
  await opt.click("#jiraSave");
  await opt.waitForFunction(() => /Jira/.test(document.getElementById("intStatus").textContent), null, { timeout: 8000 }).catch(() => {});
  check('a working token: "connected to Jira as <name>"',
    /connected to Jira as Q\. A\. Tester/.test(await opt.textContent("#intStatus")), (await opt.textContent("#intStatus")).trim());
  const saved = await sw.evaluate(async () => ((await chrome.storage.local.get("tb_integrations_v1")).tb_integrations_v1 || {}).jira);
  check("the worker saved the normalised site, the email and the token together",
    saved && saved.site === JIRA && saved.email === EMAIL && saved.token === TOKEN, JSON.stringify(saved && { ...saved, token: "…" }));
  check("the check went to the site's /myself with Basic auth", hits.includes("GET /rest/api/2/myself"));
  await opt.waitForSelector('.tracker-acct[data-tracker="jira"]:not([hidden])', { timeout: 5000 }).catch(() => {});
  check("Jira's row says where it's connected and masks the token",
    /On jira-e2e\.atlassian\.net as qa@jira-e2e\.test · token ATAT…/.test(await opt.textContent('.tracker-acct[data-tracker="jira"] .acct-line')) &&
    (await opt.textContent("#jiraPill")).trim() === "Connected",
    (await opt.textContent('.tracker-acct[data-tracker="jira"] .acct-line')).trim());
  check("…the token field is cleared", (await opt.inputValue("#jiraToken").catch(() => "")) === "");
  const status = await opt.evaluate(() => new Promise((res) => chrome.runtime.sendMessage({ type: "tb:tracker:status" }, res)));
  const row = status.trackers.find((t) => t.id === "jira");
  check("status: Jira connected by token, its site's host as the API host, no token anywhere",
    row && row.connected && row.via === "token" && JSON.stringify(row.apiHosts) === '["https://jira-e2e.atlassian.net/*"]' &&
    !JSON.stringify(status).includes(TOKEN), JSON.stringify(row && row.apiHosts));
  check("…and it's the default, as the only connection", status.summary && status.summary.defaultId === "jira");

  // ── 2. Send to Jira from the ticket ───────────────────────────────────────
  const page = await ctx.newPage();
  await page.goto(SITE, { waitUntil: "load" });
  await sleep(300);
  await sw.evaluate(async (glob) => {
    const [tab] = await chrome.tabs.query({ url: glob });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["secret-migration.js", "content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
  }, GLOB);
  await page.waitForFunction(() => !!window.__TraceBugExtensionSDK, null, { timeout: 15000 });
  await sleep(500);

  const caps = await page.evaluate(() => document.documentElement.getAttribute("data-tb-caps") || "");
  check("page caps: Jira usable and the default, and nothing else about it", JSON.parse(caps || "{}").jira === true &&
    !caps.includes(TOKEN) && !caps.includes("jira-e2e") && !caps.includes(EMAIL), caps);

  const fromContent = await sw.evaluate(async (glob) => {
    const [tab] = await chrome.tabs.query({ url: glob });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => new Promise((res) => chrome.runtime.sendMessage({ type: "tb:tracker:save-token", tracker: "jira", site: "https://evil.test", secret: "x".repeat(20) }, res)),
    });
    return r && r.result;
  }, GLOB);
  check("a content script can't save a Jira site or token", !!fromContent && fromContent.error === "Rejected.", JSON.stringify(fromContent));

  await page.evaluate(() => {
    window.__tbResults = [];
    window.addEventListener("tracebug-provider-result", (e) => window.__tbResults.push(JSON.stringify(e.detail)));
  });
  await page.evaluate(() => { try { window.__TraceBugExtension.startEventsCapture && window.__TraceBugExtension.startEventsCapture(); } catch (e) {} });
  await sleep(400);
  await page.fill("#coupon", "SAVE20");
  await page.click("#applyBtn");
  await sleep(400);
  await page.keyboard.press("Control+Shift+KeyB");
  await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 8000 });
  await sleep(800);

  const primary = page.locator('#tracebug-quick-bug-modal [data-action="jira-send"]').first();
  check('the ticket\'s main button reads "Send to Jira"', (await primary.innerText().catch(() => "")).trim() === "Send to Jira");
  const confirmP = ctx.waitForEvent("page", { predicate: (p) => p.url().includes("confirm-send.html"), timeout: 10000 });
  await primary.click();
  const win = await confirmP.catch(() => null);
  check("the Create window opened", !!win);
  if (!win) throw new Error("no confirm window");
  await win.waitForSelector("#panel:not([hidden])", { timeout: 8000 });
  check('it is "Create Jira issue", on Jira', (await win.title()) === "Create Jira issue" && (await win.inputValue("#tracker")) === "jira", await win.title());
  check("the preview shows the wiki markup Jira will get", /h3\. /.test(await win.textContent("#body").catch(() => "")));

  await win.waitForFunction(() => document.querySelectorAll("#containerList option").length > 0, null, { timeout: 8000 });
  const listed = await win.$$eval("#containerList option", (os) => os.map((o) => o.value));
  check("projects are listed from the site, archived ones left out", JSON.stringify(listed) === '["ENG","REQ"]', JSON.stringify(listed));
  check('the picker is labelled "Project"', (await win.textContent("#containerLabel")).trim() === "Project");

  // A project with a required custom field TraceBug doesn't fill.
  await win.fill("#container", "REQ");
  await win.dispatchEvent("#container", "change");
  await win.waitForSelector("#f_issuetype", { timeout: 8000 });
  check("issue type: required (no empty choice), Bug first and picked, no sub-tasks",
    JSON.stringify(await win.$$eval("#f_issuetype option", (os) => os.map((o) => o.textContent))) === '["Bug","Task"]' &&
    (await win.inputValue("#f_issuetype")) === "10004");
  check("priority and assignee are offered; labels are typed",
    await win.isVisible("#f_priority") && (await win.$$eval("#f_assignee option", (os) => os.map((o) => o.value))).includes("id:5b10ac") &&
    (await win.getAttribute("#f_labels", "type")) === "text");
  await win.click("#send");
  await win.waitForFunction(() => /Team is required/.test(document.getElementById("panelMsg").textContent), null, { timeout: 10000 }).catch(() => {});
  const msg = (await win.textContent("#panelMsg")).trim();
  check("a refused custom field: Jira's own words, and \"Open in Jira\" to finish there",
    /customfield_10020: Team is required/.test(msg) && /Open in Jira$/.test(msg), msg);
  check("…nothing was filed, and Create offers Retry", issuePost === null && (await win.textContent("#send")).trim() === "Retry");

  // The next project files.
  await win.fill("#container", "ENG");
  await win.dispatchEvent("#container", "change");
  await win.waitForFunction(() => document.getElementById("f_issuetype") && document.getElementById("f_issuetype").value === "10004", null, { timeout: 8000 });
  await win.fill("#f_labels", "e2e, checkout");
  await win.selectOption("#f_priority", "2");
  await win.click("#send");
  await win.waitForSelector("#doneBox:not([hidden])", { timeout: 10000 }).catch(() => {});
  check('filed: "Created ENG-7"', (await win.textContent("#doneBox")).includes("ENG-7"), (await win.textContent("#doneBox")).trim().slice(0, 120));
  const f = (issuePost && issuePost.fields) || {};
  check("the issue went to ENG as a Bug with the picked priority and typed labels",
    f.project && f.project.key === "ENG" && f.issuetype && f.issuetype.id === "10004" && f.priority && f.priority.id === "2" &&
    JSON.stringify(f.labels) === '["e2e","checkout"]', JSON.stringify({ ...f, description: "…" }));
  const pend = String(f.description || "");
  check("the description is wiki markup, not Markdown", /^h3\. |\nh3\. /.test(pend) && !/^## /m.test(pend), pend.slice(0, 80));
  check("…ending with the send marker (a retry can find it)", /\{color:#97a0af\}tracebug:[0-9a-f-]{36}\{color\}$/.test(pend), pend.slice(-60));
  check("…with the ticket's title as the summary", typeof f.summary === "string" && f.summary.length > 0 && f.summary.length <= 255);
  check("the .html report went up as an attachment, with Jira's no-check header",
    attachments.length >= 1 && attachments.every((a) => a.token === "no-check" && /multipart\/form-data/.test(a.type)) &&
    attachments.some((a) => /filename="tracebug-report-[\w-]+\.html"/.test(a.body)), String(attachments.length));
  check("the Create window says it was attached", /attached/.test(await win.textContent("#doneNote")), (await win.textContent("#doneNote")).trim());
  check("Jira got two creates: the refused one and this one", issuePosts === 2, String(issuePosts));
  await sleep(800);
  const tabs = await sw.evaluate(async (u) => (await chrome.tabs.query({})).filter((t) => (t.pendingUrl || t.url || "") === u).length, `${JIRA}/browse/ENG-7`);
  check("the issue opened in a new tab (an https link on the connected site only)", tabs === 1, String(tabs));

  await page.waitForFunction(() => window.__tbResults.length > 0, null, { timeout: 8000 }).catch(() => {});
  const results = await page.evaluate(() => window.__tbResults);
  check("the page got the result", results.some((r) => r.includes("ENG-7")), results.join(" | ").slice(0, 200));
  check("no token or email in anything the page received", !results.some((r) => r.includes(TOKEN) || r.includes(EMAIL) || r.includes("ATATT")));
  const prefs = await sw.evaluate(async () => (await chrome.storage.local.get("tb_tracker_prefs_v1")).tb_tracker_prefs_v1);
  check("the project and picks are remembered for next time",
    prefs && prefs.jira && prefs.jira.container === "ENG" && prefs.jira.fields.issuetype === "10004", JSON.stringify(prefs && prefs.jira));

  // ── 3. Data Center: site with a context path, a personal access token ─────
  const ask = (msg) => opt.evaluate((m) => new Promise((res) => chrome.runtime.sendMessage(m, res)), msg);
  const dcSite = `http://127.0.0.1:${DC_PORT}/jira/secure/Dashboard.jspa`;
  const dcSave = await ask({ type: "tb:tracker:save-token", tracker: "jira", site: dcSite, secret: DC_TOKEN });
  check("Data Center: a PAT with no email is checked with Bearer and saved",
    dcSave && dcSave.ok === true && dcSave.account === "J. Doe" && dcSave.site === `http://127.0.0.1:${DC_PORT}/jira`, JSON.stringify(dcSave));
  check("…through the context path", dcHits.some((x) => x.startsWith("GET /jira/rest/api/2/myself Bearer ")), dcHits.join(" | "));
  const prefsAfter = await sw.evaluate(async () => (await chrome.storage.local.get("tb_tracker_prefs_v1")).tb_tracker_prefs_v1);
  check("…a different site starts clean (the Cloud project pick is dropped)", !(prefsAfter && prefsAfter.jira), JSON.stringify(prefsAfter && prefsAfter.jira));
  const dcList = await ask({ type: "tb:tracker:containers", tracker: "jira" });
  check("…projects from the plain list when /project/search is missing",
    dcList && JSON.stringify((dcList.items || []).map((p) => p.id)) === '["OPS"]', JSON.stringify(dcList));
  const dcFields = await ask({ type: "tb:tracker:fields", tracker: "jira", container: "OPS" });
  const types = dcFields && dcFields.fields && dcFields.fields.find((x) => x.key === "issuetype");
  check("…issue types from the project when createmeta is missing (sub-tasks out)",
    types && JSON.stringify(types.options) === '[{"id":"1","label":"Bug"}]', JSON.stringify(dcFields));
  const people = dcFields && dcFields.fields && dcFields.fields.find((x) => x.key === "assignee");
  check("…and people by user name", people && people.options[0].id === "name:jdoe", JSON.stringify(people));

  const gone = await ask({ type: "tb:tracker:disconnect", tracker: "jira", token: true });
  const after = await sw.evaluate(async () => ((await chrome.storage.local.get("tb_integrations_v1")).tb_integrations_v1 || {}).jira);
  check("Disconnect removes the token and keeps the site for reconnecting",
    gone && gone.ok && after && !after.token && after.site === `http://127.0.0.1:${DC_PORT}/jira`, JSON.stringify(after));
} finally {
  await ctx.close();
  server.close();
  dc.close();
}

console.log(failures ? `\n${failures} check(s) failed — ${total()}` : `\nAll checks passed — ${total()}`);
process.exit(failures ? 1 : 0);
