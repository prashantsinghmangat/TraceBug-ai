// Run: node e2e/ext-home.e2e.mjs   (headless; needs `npx playwright install chromium`)
//
// Home (ADR 011, Phase 3) in a real extension: home.html lists every ticket
// saved in this browser, from every site.
//
// What must be true:
//   • no tickets: an empty state with the demo link
//   • tickets saved on two sites both show, with site, stats and nav count
//   • Site / Date filters and search narrow the grid; "Clear filters" resets
//   • a card opens its detail (#capture/<id>): title, steps, environment,
//     Open site; an unknown id says "not found"
//   • Export (card and detail) downloads an .html replay
//   • Delete (two clicks) removes the ticket from Home and the store
//   • a ticket saved while Home is open shows when Home is looked at again
//   • ticket text is shown as text, never run as HTML
//   • the toolbar's Saved tickets button and the popup's Home button open it
//   • 375 px wide: no sideways scroll; dark mode follows the system
//   Phase 4 (the detail's tabs):
//   • Info / Console / Network / Actions / Agent tabs, arrow keys, the tab in the
//     hash (deep link), console and network rows with their filters
//   • Agent tab: per-agent setup command, Export, prompt naming the export, Copy
//   • Copy for agent copies the report as text
//   • Create GitHub issue opens the Create panel ON Home (Chrome), bound to that
//     ticket's request; the window stays for builds without the panel; a
//     created issue shows as a badge on the detail and the card
//   Video (owner 2026-12-01): a recording stored in pieces plays and exports in Home; delete removes it
//   Phase 5: a real audit lands in Site Audits (summary only, own site), Delete;
//   Connections (hub + agent cards), Usage, Account signed out/in; 375 px
//   Phase 6: getting-started list (local state, Hide), Share links + Copy link,
//   Settings shares the sidebar, #account moved, popup Share link
import { chromium, firefox } from "playwright";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, outDir } from "./paths.mjs";

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "home");
const A_PORT = 4241, B_PORT = 4242;
const A = `http://localhost:${A_PORT}`, B = `http://127.0.0.1:${B_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const html = (label) => `<!DOCTYPE html><html><head><title>${label}</title></head><body>
<h1>${label}</h1><button id="b">Button ${label}</button><button id="c">Second ${label}</button>
<script>document.getElementById('b').addEventListener('click',function(){console.error('${label} broke');});
document.getElementById('c').addEventListener('click',function(){fetch('/api/fail').catch(function(){});});</script>
</body></html>`;
const serve = (label) => createServer((q, res) => {
  if (q.url && q.url.startsWith("/api/fail")) { res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"boom"}'); return; }
  res.writeHead(200, { "content-type": "text/html" }); res.end(html(label));
});
const sA = serve("SITE-A"), sB = serve("SITE-B");
await new Promise((r) => sA.listen(A_PORT, r));
await new Promise((r) => sB.listen(B_PORT, r));

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-home-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok) console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`);
};
const total = () => `${passes}/${passes + failures} checks passed`;

let sw = ctx.serviceWorkers()[0];
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const HOME = `chrome-extension://${extId}/home.html`;

async function inject(page, glob) {
  await sw.evaluate(async (g) => {
    const [tab] = await chrome.tabs.query({ url: g });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["secret-migration.js", "content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
  }, glob);
  await page.waitForFunction(() => !!window.__TraceBugExtensionSDK, null, { timeout: 15000 });
  await sleep(400);
  await page.evaluate(() => { try { window.__TraceBugExtension.startEventsCapture && window.__TraceBugExtension.startEventsCapture(); } catch (e) {} });
  await sleep(300);
}

const pageRpc = (page, type, data) => page.evaluate(({ type, data }) => new Promise((resolve) => {
  const id = "e2e_" + Math.random().toString(36).slice(2);
  const onRes = (e) => {
    if (!e.detail || e.detail.id !== id) return;
    window.removeEventListener("tracebug-rec-response", onRes);
    resolve(e.detail.result);
  };
  window.addEventListener("tracebug-rec-response", onRes);
  window.dispatchEvent(new CustomEvent("tracebug-rec-request", { detail: { id, type, data } }));
  setTimeout(() => resolve(null), 10000);
}), { type, data });

async function captureAndSave(page, title) {
  await page.click("#b");
  await sleep(300);
  await page.click("#c");
  await sleep(400);
  await page.keyboard.press("Control+Shift+KeyB");
  await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 8000 });
  await sleep(700);
  await page.fill("#tb-qb-title", title);
  await page.click('#tracebug-quick-bug-modal [data-action="save-ticket"]');
  await sleep(1500);
  await page.evaluate(() => document.querySelector('#tracebug-quick-bug-modal [data-action="close"]')?.click());
  await sleep(400);
}

// A 2×2 PNG, so a card has a real thumbnail.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEIGBkYGBgAAA8ABQH2nMd3AAAAAElFTkSuQmCC";
const synthetic = (id, title, origin, extra = {}) => ({
  sessionId: id, projectId: "e2e", createdAt: Date.now(), updatedAt: Date.now(), errorMessage: null, errorStack: null,
  reproSteps: null, errorSummary: null, events: [], annotations: [], title,
  environment: { browser: "Chrome", browserVersion: "130", os: "Windows", viewport: "1280x800", screenResolution: "1920x1080",
    language: "en", timezone: "UTC", userAgent: "x", url: `${origin}/old-page`, deviceType: "desktop", connectionType: "4g", timestamp: Date.now() },
  ...extra,
});

const grid = (p) => p.evaluate(() => ({
  titles: [...document.querySelectorAll('[data-home="grid"] .card-title')].map((a) => a.textContent),
  count: document.querySelector('[data-home="result-count"]')?.textContent || "",
  nav: document.getElementById("navCount")?.textContent || "",
  empty: !!document.querySelector('[data-home="empty"]'),
  noMatch: !!document.querySelector('[data-home="no-match"]'),
}));
const cardButton = (p, title, action) => p.evaluate(({ title, action }) => {
  const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === title);
  li?.querySelector(`[data-action="${action}"]`)?.click();
  return !!li;
}, { title, action });

try {
  // ── Empty state ────────────────────────────────────────────────────────
  const home = await ctx.newPage();
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);
  const empty = await grid(home);
  check("no tickets: Home shows the empty state", empty.empty, JSON.stringify(empty));
  const demoHref = await home.evaluate(() => document.querySelector('[data-home="empty"] a')?.getAttribute("href") || "");
  check("the empty state links to the demo page", /^https:\/\/tracebug\.dev\/try\.html/.test(demoHref), demoHref);

  // ── Tickets on two sites ───────────────────────────────────────────────
  const pA = await ctx.newPage();
  await pA.goto(`${A}/`, { waitUntil: "load" });
  await inject(pA, `${A}/*`);
  await captureAndSave(pA, "Login broken on A");
  const old = synthetic("e2e_old_a", "Old dashboard glitch", A, {
    createdAt: Date.now() - 40 * 86400000, updatedAt: Date.now() - 40 * 86400000,
    screenshots: [{ id: "s1", timestamp: Date.now(), dataUrl: PNG, filename: "s.png", eventContext: "After clicking Save", page: "/", width: 2, height: 2 }],
  });
  const savedOld = await pageRpc(pA, "tb:tickets:save", { ticket: old });
  check("a synthetic old ticket saves (setup)", savedOld?.ok === true, JSON.stringify(savedOld));
  const nasty = synthetic("e2e_xss", "<img src=x onerror=\"window.__pwned=1\">", A);
  await pageRpc(pA, "tb:tickets:save", { ticket: nasty });

  const pB = await ctx.newPage();
  await pB.goto(`${B}/`, { waitUntil: "load" });
  await inject(pB, `${B}/*`);
  await captureAndSave(pB, "Checkout fails on B");

  await home.bringToFront();
  await home.reload({ waitUntil: "load" });
  await sleep(1000);
  const g1 = await grid(home);
  check("Home lists tickets from both sites, newest first",
    g1.titles.length === 4 && g1.titles[0] === "Checkout fails on B" && g1.titles[g1.titles.length - 1] === "Old dashboard glitch", JSON.stringify(g1.titles));
  check("the nav shows the count", g1.nav === "4", g1.nav);
  const cardInfo = await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Old dashboard glitch");
    return { site: li?.querySelector(".capture-site")?.lastChild?.textContent, chip: li?.querySelector(".capture-site [data-home=\"status-chip\"]")?.textContent, meta: li?.querySelector(".capture-meta")?.textContent, img: !!li?.querySelector(".thumb img") };
  });
  const shotBadge = await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Old dashboard glitch");
    return li?.querySelector('[data-media="shots"]')?.textContent || "";
  });
  check("a card with screenshots shows how many", /^1\b/.test(shotBadge) && /screenshot/.test(shotBadge), shotBadge);
  check("a card shows its site, stats and thumbnail", cardInfo.site === `localhost:${A_PORT}` && /1 shot/.test(cardInfo.meta || "") && cardInfo.img, JSON.stringify(cardInfo));
  const xss = await home.evaluate(() => ({
    pwned: window.__pwned === 1,
    shownAsText: [...document.querySelectorAll(".card-title")].some((a) => a.textContent.startsWith("<img")),
    imgInTitle: !!document.querySelector(".card-title img"),
  }));
  check("ticket text is shown as text, never run as HTML", !xss.pwned && xss.shownAsText && !xss.imgInTitle, JSON.stringify(xss));

  // ── Filters and search ─────────────────────────────────────────────────
  await home.selectOption("#site", B);
  await sleep(200);
  const gB = await grid(home);
  check("the Site filter narrows to one site", gB.titles.join() === "Checkout fails on B", JSON.stringify(gB));
  check("and says how many of how many", /1 of 4/.test(gB.count), gB.count);
  await home.selectOption("#site", "");
  await home.selectOption("#date", "7d");
  await sleep(200);
  check("the Date filter hides older tickets", !(await grid(home)).titles.includes("Old dashboard glitch"));
  await home.selectOption("#date", "all");
  await home.fill("#q", "login");
  await sleep(200);
  check("search matches the title", (await grid(home)).titles.join() === "Login broken on A");
  const focusKept = await home.evaluate(() => document.activeElement?.id === "q");
  check("typing in search keeps focus in the box", focusKept);
  await home.fill("#q", "127.0.0.1");
  await sleep(200);
  check("search matches the site", (await grid(home)).titles.join() === "Checkout fails on B");
  await home.fill("#q", "old-page");
  await sleep(200);
  check("search matches the page URL", (await grid(home)).titles.includes("Old dashboard glitch"));
  await home.fill("#q", "zzzz nothing");
  await sleep(200);
  check("no match says so", (await grid(home)).noMatch);
  await home.evaluate(() => document.querySelector('[data-home="no-match"] button')?.click());
  await sleep(200);
  check("Clear filters shows everything again", (await grid(home)).titles.length === 4);

  // ── Detail ─────────────────────────────────────────────────────────────
  await home.evaluate(() => [...document.querySelectorAll(".card-title")].find((a) => a.textContent === "Login broken on A")?.click());
  await home.waitForSelector('[data-home="detail"]', { timeout: 8000 }).catch(() => {});
  await sleep(500);
  const detail = await home.evaluate(() => ({
    hash: location.hash,
    h1: document.querySelector("#pageTitle")?.textContent,
    focused: document.activeElement?.id === "pageTitle",
    steps: !!document.querySelector("pre.steps-box"),
    env: document.querySelector("dl.env")?.textContent || "",
    site: document.querySelector('[data-action="open-site"]')?.getAttribute("href") || "",
    rel: document.querySelector('[data-action="open-site"]')?.getAttribute("rel") || "",
  }));
  check("a card opens its detail", detail.hash.startsWith("#capture/") && detail.h1 === "Login broken on A", JSON.stringify(detail));
  check("the detail moves focus to its title", detail.focused);
  check("the detail shows steps and environment", detail.steps && detail.env.includes(`localhost:${A_PORT}`), JSON.stringify(detail.env.slice(0, 120)));
  check("Open site links to the page, safely", detail.site.startsWith(`${A}/`) && /noopener/.test(detail.rel), JSON.stringify(detail));

  // Description: read as text, Edit markdown changes it (owner, 2026-12-01).
  const descView = await home.evaluate(() => {
    const v = document.querySelector('[data-home="desc-view"]');
    return v ? { text: v.textContent || "", raw: /\*\*|^>/m.test(v.textContent || ""), tags: v.querySelectorAll("p, ul, ol, strong, blockquote, .md-quote").length } : null;
  });
  check("the description reads as formatted text, not markdown", !!descView && !descView.raw && descView.tags > 0, JSON.stringify(descView && { raw: descView.raw, tags: descView.tags, t: descView.text.slice(0, 60) }));
  await home.click('[data-action="edit-desc"]');
  await home.waitForSelector('[data-home="desc-edit"]', { timeout: 4000 }).catch(() => {});
  const rawText = await home.inputValue('[data-home="desc-edit"]').catch(() => "");
  check("Edit markdown shows the raw markdown", rawText.length > 0, String(rawText.length));
  await home.fill('[data-home="desc-edit"]', "**Expected:** the order goes through.\n\n- Click Pay\n- See an error");
  await home.click('[data-action="save-desc"]');
  await home.waitForSelector('[data-home="desc-view"] strong', { timeout: 5000 }).catch(() => {});
  const savedDesc = await home.evaluate(async () => {
    const id = decodeURIComponent(location.hash.replace("#capture/", "").split("/")[0]);
    const g = await chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id } });
    return { stored: g?.ticket?.description, strong: document.querySelector('[data-home="desc-view"] strong')?.textContent, items: document.querySelectorAll('[data-home="desc-view"] li').length };
  });
  check("Save stores the new description and shows it formatted",
    savedDesc.stored === "**Expected:** the order goes through.\n\n- Click Pay\n- See an error" && savedDesc.strong === "Expected:" && savedDesc.items === 2, JSON.stringify(savedDesc));
  const names = await home.evaluate(() => [...document.querySelectorAll('[data-home="detail"] button.icon-only, [data-home="detail"] a.icon-only')].map((b) => (b.textContent || "").trim()));
  check("icon-only buttons keep a name for screen readers", names.length >= 2 && names.every(Boolean), JSON.stringify(names));

  // ── Detail tabs (Phase 4) ──────────────────────────────────────────────
  const tabsInfo = await home.evaluate(() => ({
    tabs: [...document.querySelectorAll('[role="tab"]')].map((t) => t.dataset.tab),
    selected: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab,
    panelTab: document.getElementById("tabpanel")?.dataset.tab,
  }));
  check("the detail has Info, Console, Network, Actions and Agent tabs, Info first",
    tabsInfo.tabs.join() === "info,console,network,actions,agent" && tabsInfo.selected === "info" && tabsInfo.panelTab === "info", JSON.stringify(tabsInfo));

  await home.click('[role="tab"][data-tab="console"]');
  await sleep(200);
  const con = await home.evaluate(() => ({
    hash: location.hash,
    rows: [...document.querySelectorAll('[data-home="console-rows"] li')].map((li) => li.textContent),
    errBadge: !!document.querySelector('[data-home="console-rows"] .b-error'),
  }));
  check("Console tab lists the captured console error", con.rows.some((t) => /SITE-A broke/.test(t)) && con.errBadge, JSON.stringify(con.rows.slice(0, 3)));
  check("the tab is in the hash", con.hash.endsWith("/console"), con.hash);
  await home.click('.seg-btn[data-filter="error"]');
  await sleep(150);
  const conErr = await home.evaluate(() => ({
    pressed: document.querySelector('.seg-btn[data-filter="error"]')?.getAttribute("aria-pressed"),
    levels: [...document.querySelectorAll('[data-home="console-rows"] .badge')].map((b) => b.textContent),
  }));
  check("the Errors filter shows only errors", conErr.pressed === "true" && conErr.levels.length > 0 && conErr.levels.every((l) => l === "error"), JSON.stringify(conErr));

  await home.focus('[role="tab"][data-tab="console"]');
  await home.keyboard.press("ArrowRight");
  await sleep(200);
  const net = await home.evaluate(() => ({
    focused: document.activeElement?.dataset?.tab,
    selected: document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab,
    failed: [...document.querySelectorAll('[data-home="network-rows"] li.failed')].map((li) => li.textContent),
  }));
  check("Right arrow moves to the Network tab and focuses it", net.focused === "network" && net.selected === "network", JSON.stringify(net));
  check("Network tab marks the failed request", net.failed.some((t) => /500/.test(t) && /\/api\/fail/.test(t)), JSON.stringify(net.failed));
  await home.click('.seg-btn[data-filter="failed"]');
  await sleep(150);
  const netF = await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="network-rows"] li')];
    return li.length > 0 && li.every((x) => x.classList.contains("failed"));
  });
  check("the Failed filter shows only failures", netF);

  await home.focus('[role="tab"][data-tab="network"]');
  await home.keyboard.press("End");
  await sleep(150);
  check("End jumps to the last tab (Agent)", await home.evaluate(() => document.activeElement?.dataset?.tab === "agent"));
  await home.click('[role="tab"][data-tab="actions"]');
  await sleep(150);
  const acts = await home.evaluate(() => [...document.querySelectorAll('[data-home="action-rows"] li')].map((li) => li.textContent));
  check("Actions tab lists what the user did", acts.some((t) => /Click/i.test(t)), JSON.stringify(acts.slice(0, 3)));

  // Deep link straight to a tab.
  const capId = decodeURIComponent(detail.hash.replace("#capture/", "").split("/")[0]);
  await home.goto(`${HOME}#capture/${encodeURIComponent(capId)}/network`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="network-rows"]', { timeout: 8000 }).catch(() => {});
  check("a #capture/<id>/network link opens the Network tab",
    await home.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab === "network"));

  // Agent tab
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await home.click('[role="tab"][data-tab="agent"]');
  await sleep(200);
  const setup1 = await home.evaluate(() => document.querySelector('[data-home="copy-setup-text"]')?.textContent || "");
  await home.click('.seg-btn[data-filter="cursor"]');
  await sleep(150);
  const setup2 = await home.evaluate(() => document.querySelector('[data-home="copy-setup-text"]')?.textContent || "");
  check("Agent tab shows each agent's setup (Claude Code, then Cursor)", /claude mcp add/.test(setup1) && /mcpServers/.test(setup2), JSON.stringify([setup1, setup2]));
  const dlA = home.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await home.click('[data-action="agent-export"]');
  const fA = await dlA;
  await sleep(300);
  const prompt = await home.evaluate(() => document.querySelector('[data-home="copy-prompt-text"]')?.textContent || "");
  check("Agent tab's Export downloads the report and the prompt names it",
    !!fA && prompt.includes(fA.suggestedFilename()) && /get_bug_report/.test(prompt), JSON.stringify({ file: fA && fA.suggestedFilename(), prompt: prompt.slice(0, 80) }));
  await home.click('[data-action="copy-prompt"]');
  await sleep(200);
  const clip1 = await home.evaluate(() => navigator.clipboard.readText().catch((e) => "ERR " + e.message));
  // Windows clipboards hand text back with CRLF.
  check("Copy puts the prompt on the clipboard", clip1.split("\r\n").join("\n") === prompt, clip1.slice(0, 80));

  // Send to agent (owner, 2026-12-01): one menu with the apps, the web chats and Copy.
  await home.click('[data-home="detail"] [data-action="send-agent"]');
  const agentMenu = await home.evaluate(() => [...document.querySelectorAll('[data-home="detail"] .menu:not([hidden]) [role="menuitem"]')].map((b) => b.dataset.action));
  check("Send to agent offers Claude Code, the Claude app, Claude web, ChatGPT and Copy",
    agentMenu.join() === "agent-claude-code,agent-claude-app,agent-claude-web,agent-chatgpt,copy-agent", JSON.stringify(agentMenu));
  // The app links: built, not followed (headless has no app to open).
  const links = await home.evaluate(async () => {
    const out = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (/^claude(-cli)?:/.test(this.href)) out.push(this.href); else orig.call(this); };
    document.querySelector('[data-action="agent-claude-app"]').click();
    await new Promise((r) => setTimeout(r, 300));
    HTMLAnchorElement.prototype.click = orig;
    return out;
  });
  check("the Claude app choice opens claude://claude.ai/new with the report as the prompt",
    links.length === 1 && links[0].startsWith("claude://claude.ai/new?q=") && decodeURIComponent(links[0]).includes("Login broken on A"), (links[0] || "").slice(0, 90));
  await home.click('[data-home="detail"] [data-action="send-agent"]');
  const cliLink = await home.evaluate(async () => {
    const out = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (/^claude-cli:/.test(this.href)) out.push(this.href); else orig.call(this); };
    document.querySelector('[data-action="agent-claude-code"]').click();
    await new Promise((r) => setTimeout(r, 200));
    HTMLAnchorElement.prototype.click = orig;
    return out[0] || "";
  });
  await home.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  const cliPrompt = decodeURIComponent(cliLink.slice("claude-cli://open?q=".length));
  check("Claude Code opens claude-cli://open with a prompt naming the saved report (and the MCP setup line)",
    cliLink.startsWith("claude-cli://open?q=") && cliPrompt.includes("tracebug-replay-") && /claude mcp add/.test(cliPrompt) && cliPrompt.length <= 5000, cliPrompt.slice(0, 120));
  await home.click('[data-home="detail"] [data-action="send-agent"]');
  await home.click('[data-action="copy-agent"]');
  await sleep(300);
  const clip2 = await home.evaluate(() => navigator.clipboard.readText().catch((e) => "ERR " + e.message));
  check("Copy for agent copies the report as text", /^# Bug report/.test(clip2) && clip2.includes("Login broken on A"), clip2.slice(0, 80));

  // Create GitHub issue → the Create panel on Home itself (owner, 2026-12-01).
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.set({ tb_integrations_v1: { github: { token: "ghp_e2e_not_real" } } }, r)));
  let strayWindow = null;
  const onPage = (p) => { if (/confirm-send\.html/.test(p.url())) strayWindow = p; };
  ctx.on("page", onPage);
  await home.click('[data-home="detail"] [data-action="create-issue"]');
  await home.waitForSelector('[data-home="issue-panel"] iframe', { timeout: 8000 }).catch(() => {});
  let bound = null;
  for (let i = 0; i < 20 && !bound; i++) {
    await sleep(300);
    const pend = await sw.evaluate(() => new Promise((r) => chrome.storage.session.get(["tb_pending_sends_v1"], (x) => r(Object.values(x.tb_pending_sends_v1 || {})))));
    bound = pend.find((p) => p.ticketId === capId && p.mode === "panel" && p.panelFrameId != null) || null;
  }
  const extOrigin = `chrome-extension://${extId}`;
  check("Create GitHub issue opens the Create panel on Home, not a window",
    !!bound && !strayWindow && await home.evaluate(() => !!document.querySelector('[data-home="issue-panel"] iframe')), JSON.stringify(bound && { mode: bound.mode, frame: bound.panelFrameId }));
  check("the panel's request is this ticket's, from its site, and its parent is Home",
    !!bound && bound.target === "github" && bound.origin === A && bound.panelParent === extOrigin && /Login broken on A/.test(bound.payload.title),
    JSON.stringify(bound && { t: bound.payload.title, o: bound.origin, parent: bound.panelParent }));
  const panelFrame = home.frames().find((fr) => /create-issue\.html/.test(fr.url()));
  if (panelFrame) await panelFrame.waitForFunction(() => [...(document.getElementById("tracker")?.options || [])].some((o) => /GitHub/.test(o.textContent || "")), null, { timeout: 6000 }).catch(() => {});
  const trackers = panelFrame ? await panelFrame.evaluate(() => [...(document.getElementById("tracker")?.options || [])].map((o) => o.textContent)).catch(() => []) : [];
  check("the panel loads, offering GitHub", trackers.some((t) => /GitHub/.test(t || "")), JSON.stringify(trackers));
  // Cancel in the panel closes it and drops the request.
  if (panelFrame) await panelFrame.evaluate(() => { const b = document.getElementById("cancel"); if (b) b.click(); }).catch(() => {});
  await home.waitForSelector('[data-home="issue-panel"]', { state: "detached", timeout: 5000 }).catch(() => {});
  await sleep(600);
  const pendAfter = await sw.evaluate(() => new Promise((r) => chrome.storage.session.get(["tb_pending_sends_v1"], (x) => r(Object.values(x.tb_pending_sends_v1 || {})))));
  check("Cancel closes the panel and the request", await home.evaluate(() => !document.querySelector('[data-home="issue-panel"]')) && !pendAfter.some((p) => p.ticketId === capId),
    JSON.stringify(pendAfter.map((p) => p.mode)));
  // A build without the panel (Firefox) keeps the window.
  const winP = ctx.waitForEvent("page", { timeout: 10000 }).catch(() => null);
  await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:home:create-issue", data: { ticketId: id, payload: { title: "Window path", body: "b" }, panel: false } }), capId);
  const winPage = await winP;
  check("without the panel, the worker's window opens instead", !!winPage && /confirm-send\.html\?id=home-/.test(winPage.url()), winPage ? winPage.url() : "none");
  if (winPage) await winPage.close().catch(() => {});
  ctx.off("page", onPage);
  await sleep(500);
  // The Create itself is covered by e2e:tracker; here, the link it leaves behind.
  await sw.evaluate((id) => noteIssueOnTicket({ ticketId: id, target: "github" }, { url: "https://github.com/o/r/issues/12", ref: "#12" }), capId);
  await home.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sleep(800);
  const badge = await home.evaluate(() => {
    const a = document.querySelector('[data-home="detail"] [data-home="issue-badge"]');
    return a ? { text: a.textContent, href: a.getAttribute("href"), rel: a.getAttribute("rel") } : null;
  });
  check("a created issue shows as a badge on the detail", !!badge && badge.text === "GitHub #12" && badge.href === "https://github.com/o/r/issues/12" && /noopener/.test(badge.rel), JSON.stringify(badge));
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.remove(["tb_integrations_v1"], r)));
  await home.screenshot({ path: join(outDir(), "home-detail-agent-light.png"), fullPage: true });
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);
  check("and on its card", await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Login broken on A");
    return li?.querySelector(".issue-badge")?.textContent === "GitHub #12";
  }));
  // A click on the card's trash ICON arms Delete and stays on the grid (the
  // icon is swapped for text mid-click; the card must not open the ticket).
  const hashBefore = await home.evaluate(() => location.hash);
  await home.locator('[data-home="grid"] li', { hasText: "Login broken on A" }).locator('[data-action="delete"] svg').click();
  await sleep(200);
  const afterIcon = await home.evaluate(() => ({
    hash: location.hash,
    armed: [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Login broken on A")?.querySelector('[data-action="delete"]')?.textContent,
  }));
  check("clicking the card's trash icon arms Delete, doesn't open the ticket", afterIcon.hash === hashBefore && afterIcon.armed === "Click again to delete", JSON.stringify(afterIcon));

  // ── Import agent fixes (ADR 012): MCP mark_fixed's file → Dev done + the note ──
  const tbMsg = (m) => home.evaluate((x) => chrome.runtime.sendMessage(x), m);
  const preFix = await tbMsg({ type: "tb:tickets:get", data: { id: capId } });
  await tbMsg({ type: "tb:tickets:set-status", data: { id: capId, status: "open" } });
  const fixPath = join(tmpdir(), `tb-fixes-${Date.now()}.json`);
  (await import("node:fs")).writeFileSync(fixPath, JSON.stringify({ format: "tracebug-fixes", version: 1, fixes: [
    { id: capId, summary: "Guarded the login request.", files: ["src/login.ts"], title: "Login broken on A", at: 1767225600000 },
    { id: "not-in-this-browser", summary: "Elsewhere.", files: [], title: "", at: 1767225600000 },
  ] }));
  await home.setInputFiles('[data-home="fixes-file"]', fixPath);
  await home.waitForFunction(() => /moved to Dev done/.test(document.querySelector('[data-home="fixes-status"]')?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const fixMsg = await home.evaluate(() => document.querySelector('[data-home="fixes-status"]')?.textContent || "");
  const fixed = await tbMsg({ type: "tb:tickets:get", data: { id: capId } });
  check("Import agent fixes: the ticket moves to Dev done with the agent's note and files",
    fixed?.ok && fixed.meta.status === "dev_done" && /Guarded the login request\./.test(fixed.ticket.description || "") && /src\/login\.ts/.test(fixed.ticket.description || ""),
    fixMsg);
  check("…a fix for a ticket not in this browser is counted, nothing is created", /1 ticket moved to Dev done · 1 note added · 1 not in this browser/.test(fixMsg), fixMsg);
  await home.setInputFiles('[data-home="fixes-file"]', fixPath);
  await home.waitForFunction(() => /^0 tickets moved/.test(document.querySelector('[data-home="fixes-status"]')?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const again = await tbMsg({ type: "tb:tickets:get", data: { id: capId } });
  check("…importing the same file again changes nothing",
    ((again?.ticket?.description || "").match(/Fixed by your coding agent/g) || []).length === 1,
    await home.evaluate(() => document.querySelector('[data-home="fixes-status"]')?.textContent || ""));
  // Put the ticket back as it was for the checks below.
  await tbMsg({ type: "tb:tickets:set-description", data: { id: capId, description: preFix?.ticket?.description || "" } });
  await tbMsg({ type: "tb:tickets:set-status", data: { id: capId, status: preFix?.meta?.status || "open" } });
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(600);
  await home.evaluate(() => [...document.querySelectorAll(".card-title")].find((a) => a.textContent === "Login broken on A")?.click());
  await home.waitForSelector('[data-home="detail"]', { timeout: 8000 }).catch(() => {});
  await sleep(500);

  const dl1 = home.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await home.click('[data-home="detail"] [data-action="export"]');
  const f1 = await dl1;
  check("Export in the detail downloads an .html replay", !!f1 && /\.html$/i.test(f1.suggestedFilename()), f1 ? f1.suggestedFilename() : "none");

  const loginId = decodeURIComponent(detail.hash.replace("#capture/", ""));
  await home.click('[data-home="detail"] [data-action="delete"]');
  await sleep(200);
  const armed = await home.evaluate(() => document.querySelector('[data-home="detail"] [data-action="delete"]')?.textContent);
  check("the first Delete click only arms it", /again/i.test(armed || ""), armed);
  await home.click('[data-home="detail"] [data-action="delete"]');
  await sleep(1000);
  const afterDel = await grid(home);
  check("Delete in the detail goes back to the grid without it", !afterDel.titles.includes("Login broken on A") && afterDel.titles.length === 3, JSON.stringify(afterDel.titles));
  const inStore = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id } }), loginId);
  check("and from the store", inStore && inStore.ok === false && inStore.code === "not_found", JSON.stringify(inStore));

  // Not found
  await home.goto(`${HOME}#capture/does-not-exist`, { waitUntil: "load" });
  await sleep(800);
  check("an unknown capture says not found", await home.evaluate(() => !!document.querySelector('[data-home="not-found"]')));
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);

  // ── Card actions ───────────────────────────────────────────────────────
  const dl2 = home.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await cardButton(home, "Old dashboard glitch", "export");
  const f2 = await dl2;
  check("Export on a card downloads an .html replay", !!f2 && /\.html$/i.test(f2.suggestedFilename()), f2 ? f2.suggestedFilename() : "none");
  await cardButton(home, "Old dashboard glitch", "delete");
  await sleep(200);
  await cardButton(home, "Old dashboard glitch", "delete");
  await sleep(1000);
  const g2 = await grid(home);
  check("Delete on a card removes it", !g2.titles.includes("Old dashboard glitch") && g2.nav === "2", JSON.stringify(g2));

  // ── Picks up tickets saved elsewhere ───────────────────────────────────
  await pageRpc(pB, "tb:tickets:save", { ticket: synthetic("e2e_late", "Saved while Home was open", B) });
  await home.bringToFront();
  await home.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sleep(1000);
  check("a ticket saved in another tab shows when Home is looked at again", (await grid(home)).titles.includes("Saved while Home was open"));

  // Screenshots for a human look (gitignored e2e/output/).
  await home.setViewportSize({ width: 1280, height: 860 });
  await home.screenshot({ path: join(outDir(), "home-grid-light.png") });
  await home.evaluate(() => document.querySelector(".card-title")?.click());
  await sleep(900);
  await home.screenshot({ path: join(outDir(), "home-detail-light.png"), fullPage: true });
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);

  // ── Ways in ────────────────────────────────────────────────────────────
  await pA.bringToFront();
  // While the recording bar is up the side toolbar hides (the bar has the tools); stop the capture to get it back.
  const tbShown = () => pA.evaluate(() => { const t = document.getElementById("tracebug-compact-toolbar"); return !!t && getComputedStyle(t).display !== "none"; });
  const hudUp = await pA.evaluate(() => !!document.getElementById("tracebug-recording-hud"));
  if (hudUp) {
    check("the side toolbar hides while the recording bar is up", !(await tbShown()));
    await pA.evaluate(() => window.__TraceBugExtension.stopEventsCapture());
    await sleep(800);
    await pA.evaluate(() => document.querySelector('#tracebug-quick-bug-modal [data-action="close"]')?.click());
    await sleep(400);
  }
  check("the side toolbar is back once the recording bar is gone", await tbShown());
  // EXT-7: a page script's click (no real input for 15 s) opens nothing.
  await sleep(15500);
  const scripted = ctx.waitForEvent("page", { timeout: 2500 }).catch(() => null);
  await pA.evaluate(() => document.getElementById("tracebug-toolbar-tickets-btn")?.click());
  const p0 = await scripted;
  check("a page script's click on Saved tickets opens no tab (EXT-7)", !p0, p0 ? p0.url() : "");
  if (p0) await p0.close();
  const opened1 = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  // A real click: EXT-7 ignores a page script's click on it.
  const clicked = await pA.click("#tracebug-toolbar-tickets-btn", { force: true, timeout: 5000 }).then(() => true, () => false);
  const p1 = await opened1;
  if (p1) await p1.waitForLoadState("load").catch(() => {});
  check("the toolbar's Saved tickets button opens Home", clicked && !!p1 && p1.url().startsWith(HOME), JSON.stringify({ clicked, url: p1 && p1.url() }));
  if (p1) await p1.close();

  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: "load" });
  await sleep(600);
  const opened2 = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await popup.evaluate(() => document.getElementById("homeBtn")?.click());
  const p2 = await opened2;
  if (p2) await p2.waitForLoadState("load").catch(() => {});
  check("the popup's Home button opens Home", !!p2 && p2.url().startsWith(HOME), p2 ? p2.url() : "none");
  if (p2) await p2.close();
  if (!popup.isClosed()) await popup.close();

  // ── A recording saved with a ticket (owner, 2026-12-01) ────────────────
  // A real 2.5 s WebM (recorded in Firefox), stored through the page's own
  // relay in several pieces (what Save does), then played and exported by Home.
  const vt = synthetic("e2e_video_a", "Ticket with a video", A);
  const vSaved = await pageRpc(pA, "tb:tickets:save", { ticket: vt });
  check("setup: a ticket for the video saves", vSaved?.ok === true, JSON.stringify(vSaved));
  // Bundled Chromium can't encode video headless; Firefox can (as e2e:video-cut uses).
  const fxb = await firefox.launch({ headless: true });
  const fxp = await fxb.newPage();
  await fxp.setContent("<body></body>");
  const clip = await fxp.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 320; c.height = 240; document.body.appendChild(c);
    const cx = c.getContext("2d"); let n = 0;
    const iv = setInterval(() => { cx.fillStyle = `hsl(${(n++ * 9) % 360},80%,50%)`; cx.fillRect(0, 0, 320, 240); }, 33);
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: "video/webm" }); const ch = [];
    rec.ondataavailable = (e) => { if (e.data.size) ch.push(e.data); }; rec.start(500);
    await new Promise((res) => setTimeout(res, 2500)); rec.stop(); await new Promise((res) => (rec.onstop = res));
    clearInterval(iv);
    const blob = new Blob(ch, { type: "video/webm" });
    const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, "")); r.readAsDataURL(blob); });
    return { b64, size: blob.size };
  });
  await fxb.close();
  // Pieces of 3 KB raw (4096 base64 chars): several messages, like a long video.
  const STEP = 4096;
  const total = Math.ceil(clip.b64.length / STEP);
  let vres = null;
  for (let i = 0; i < total; i++) {
    vres = await pageRpc(pA, "tb:tickets:video-put", { id: "e2e_video_a", i, total, data: clip.b64.slice(i * STEP, (i + 1) * STEP), mimeType: "video/webm", sizeBytes: clip.size, durationMs: 2500 });
    if (!vres?.ok) break;
  }
  check("the page stores its ticket's recording in pieces, verified at the end",
    total > 1 && vres?.ok === true && vres.done === true && vres.meta?.video?.pieces === total, JSON.stringify({ total, size: clip.size, r: vres && { ok: vres.ok, code: vres.code, error: vres.error } }));
  await home.goto(`${HOME}#capture/e2e_video_a`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="ticket-video"]', { timeout: 8000 }).catch(() => {});
  await home.waitForFunction(() => { const v = document.querySelector('[data-home="ticket-video"]'); return v && v.readyState >= 1; }, null, { timeout: 10000 }).catch(() => {});
  const played = await home.evaluate(() => {
    const v = document.querySelector('[data-home="ticket-video"]');
    return v ? { ready: v.readyState, src: (v.getAttribute("src") || "").slice(0, 5), err: v.error && v.error.code } : null;
  });
  check("Home plays the saved recording in the ticket's Info tab", !!played && played.ready >= 1 && played.src === "blob:" && !played.err, JSON.stringify(played));
  const dlv = home.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  await home.click('[data-home="detail"] [data-action="export"]');
  const fv = await dlv;
  const vSize = fv ? (await import("node:fs")).statSync(await fv.path()).size : 0;
  check("Export from Home carries the recording", !!fv && vSize > clip.size, JSON.stringify({ file: fv && fv.suggestedFilename(), vSize, clip: clip.size }));
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);
  check("the card says it has a video", await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Ticket with a video");
    return /video/.test(li?.querySelector(".capture-meta")?.textContent || "");
  }));
  const vBadge = await home.evaluate(() => {
    const li = [...document.querySelectorAll('[data-home="grid"] li')].find((x) => x.querySelector(".card-title")?.textContent === "Ticket with a video");
    return { badge: li?.querySelector('[data-media="video"]')?.textContent || "", play: !!li?.querySelector(".thumb-video svg") };
  });
  check("a video ticket's card shows a play picture and a video badge with its length", vBadge.play && /0:0[23]/.test(vBadge.badge), JSON.stringify(vBadge));
  await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tickets:delete", data: { id: "e2e_video_a" } }));
  const vGone = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tickets:video-get", data: { id: "e2e_video_a", i: 0 } }));
  check("deleting the ticket deletes its recording", vGone && vGone.ok === false, JSON.stringify(vGone));

  // ── Cards, status, the ticket's Home button (owner, 2026-12-01) ────────
  await home.goto(HOME, { waitUntil: "load" });
  await home.waitForSelector('[data-home="grid"] li', { timeout: 8000 }).catch(() => {});
  await home.evaluate(() => document.querySelector('[data-home="grid"] li .thumb')?.click());
  await home.waitForSelector('[data-home="detail"]', { timeout: 5000 }).catch(() => {});
  const cardOpened = await home.evaluate(() => location.hash.startsWith("#capture/"));
  check("clicking anywhere on a card opens the ticket", cardOpened);
  const stId = cardOpened ? await home.evaluate(() => decodeURIComponent(location.hash.replace("#capture/", "").split("/")[0])) : "";
  const before = await home.evaluate(() => document.querySelector('[data-home="status-select"]')?.value);
  await home.selectOption('[data-home="status-select"]', "qa_ready").catch(() => {});
  await sleep(600);
  const stored = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id } }), stId);
  check("a ticket starts Open; picking QA ready saves it", before === "open" && stored?.meta?.status === "qa_ready", JSON.stringify({ before, status: stored?.meta?.status }));
  await home.goto(HOME, { waitUntil: "load" });
  await home.waitForSelector('[data-home="grid"] li', { timeout: 8000 }).catch(() => {});
  const chip = await home.evaluate((id) => document.querySelector(`[data-home="grid"] li[data-id="${CSS.escape(id)}"] [data-home="status-chip"]`)?.textContent, stId);
  check("the card shows its status", chip === "QA ready", String(chip));
  await home.selectOption("#status-filter", "qa_ready");
  await sleep(200);
  const onlyQa = await home.evaluate(() => [...document.querySelectorAll('[data-home="grid"] li')].map((li) => li.querySelector('[data-home="status-chip"]')?.textContent));
  check("the status filter shows only those tickets", onlyQa.length >= 1 && onlyQa.every((t) => t === "QA ready"), JSON.stringify(onlyQa));
  await home.selectOption("#status-filter", "");
  // The ticket on the page has a Home button.
  await pA.bringToFront();
  await pA.keyboard.press("Control+Shift+KeyB");
  await pA.waitForSelector('#tracebug-quick-bug-modal [data-action="open-home"]', { timeout: 8000 }).catch(() => {});
  const fromTicket = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await pA.click('#tracebug-quick-bug-modal [data-action="open-home"]').catch(() => {});
  const ht = await fromTicket;
  check("the ticket's Home button opens Home", !!ht && ht.url().startsWith(HOME), ht ? ht.url() : "none");
  if (ht) await ht.close();
  await pA.evaluate(() => document.querySelector('#tracebug-quick-bug-modal [data-action="close"]')?.click());
  await sleep(400);

  // ── Back up and restore (owner, 2026-12-01) ────────────────────────────
  // A saved test goes in the backup too.
  const bkTest = await pageRpc(pA, "tb:tests:save", { test: { id: "tst_e2e_backup", name: "Backup me", startUrl: `${A}/cart`,
    steps: [{ kind: "click", label: 'Click "Pay"', target: { tag: "button", text: "Pay" } }] } });
  check("a test to back up is saved", !!bkTest?.ok, JSON.stringify(bkTest).slice(0, 160));
  await home.goto(`${HOME}#usage`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="backup"]', { timeout: 8000 }).catch(() => {});
  const bdl = home.waitForEvent("download", { timeout: 20000 }).catch(() => null);
  await home.click('[data-action="backup"]');
  const bfile = await bdl;
  const bpath = bfile ? await bfile.path() : "";
  const backup = bpath ? JSON.parse((await import("node:fs")).readFileSync(bpath, "utf8")) : null;
  const inBackup = backup ? backup.tickets.find((t) => t.ticket.sessionId === stId) : null;
  check("Back up downloads one file with every ticket, its site and status",
    !!backup && backup.format === "tracebug-backup" && backup.tickets.length >= 2 && !!inBackup && inBackup.status === "qa_ready" && [A, B].includes(inBackup.origin),
    JSON.stringify(backup && { n: backup.tickets.length, file: bfile && bfile.suggestedFilename(), st: inBackup && inBackup.status }));
  check("the backup carries saved tests", Array.isArray(backup?.tests) && backup.tests.some((t) => t.id === "tst_e2e_backup" && t.origin === A),
    JSON.stringify(backup?.tests?.map((t) => t.id)));
  check("the file is named for the day", !!bfile && /^tracebug-backup-\d{4}-\d{2}-\d{2}\.json$/.test(bfile.suggestedFilename()), bfile && bfile.suggestedFilename());
  // Lose a ticket, then restore the file.
  await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tickets:delete", data: { id } }), stId);
  await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:delete", data: { id: "tst_e2e_backup" } }));
  await home.setInputFiles('[data-home="restore-file"]', bpath);
  await home.waitForFunction(() => /^Restored/.test(document.querySelector('[data-home="backup-status"]')?.textContent || ""), null, { timeout: 20000 }).catch(() => {});
  const rs = await home.evaluate(() => document.querySelector('[data-home="backup-status"]')?.textContent || "");
  const back = await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id } }), stId);
  check("Restore brings the lost ticket back, with its status, and leaves the others as they are",
    /^Restored 1 ticket/.test(rs) && /already here/.test(rs) && back?.ok && back.meta.status === "qa_ready" && back.meta.origin === inBackup?.origin, JSON.stringify({ rs, st: back?.meta?.status }));
  const testBack = await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id: "tst_e2e_backup" } }));
  check("Restore brings the lost test back", /1 test restored/.test(rs) && testBack?.ok && testBack.test.name === "Backup me" && testBack.test.origin === A, JSON.stringify({ rs, ok: testBack?.ok }));
  await home.setInputFiles('[data-home="restore-file"]', bpath);
  await home.waitForFunction(() => /^Restored 0/.test(document.querySelector('[data-home="backup-status"]')?.textContent || ""), null, { timeout: 20000 }).catch(() => {});
  const rs2 = await home.evaluate(() => document.querySelector('[data-home="backup-status"]')?.textContent || "");
  check("restoring the same file again changes nothing", /^Restored 0 tickets/.test(rs2) && /0 tests restored, \d+ already here/.test(rs2), rs2);
  await home.evaluate(() => chrome.runtime.sendMessage({ type: "tb:tests:delete", data: { id: "tst_e2e_backup" } }));
  const notBackup = (await import("node:path")).join((await import("node:os")).tmpdir(), "tb-not-a-backup.json");
  (await import("node:fs")).writeFileSync(notBackup, '{"hello":1}');
  await home.setInputFiles('[data-home="restore-file"]', notBackup);
  await home.waitForFunction(() => /isn't a TraceBug backup/.test(document.querySelector('[data-home="backup-status"]')?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  check("a file that isn't a backup is refused, nothing changes", /isn't a TraceBug backup/.test(await home.evaluate(() => document.querySelector('[data-home="backup-status"]')?.textContent || "")));

  // ── Counts, sort, bulk, rename, more exports, repeats, clean-up ───────
  // Two tickets with the same error (numbers differ), and one closed 40 days ago.
  const rep = (id, n) => synthetic(id, `Repeat ${n}`, A, { errorSummary: `TypeError: Cannot read 'x${n}' of undefined at line ${n}` });
  await pageRpc(pA, "tb:tickets:save", { ticket: rep("e2e_rep_1", 1) });
  await pageRpc(pA, "tb:tickets:save", { ticket: rep("e2e_rep_2", 2) });
  const oldClosed = synthetic("e2e_old_closed", "Old closed one", A, { createdAt: Date.now() - 40 * 86400000, updatedAt: Date.now() - 40 * 86400000 });
  await home.evaluate((t) => chrome.runtime.sendMessage({ type: "tb:tickets:import", data: { origin: t.origin, ticket: t.ticket, extras: { status: "closed" } } }), { origin: A, ticket: oldClosed });
  await pageRpc(pA, "tb:tickets:save", { ticket: synthetic("e2e_rename", "Rename me", A) });
  await home.goto(HOME, { waitUntil: "load" });
  await home.waitForSelector('[data-home="grid"] li', { timeout: 8000 }).catch(() => {});
  const titles = () => home.evaluate(() => [...document.querySelectorAll('[data-home="grid"] .card-title')].map((a) => a.textContent));

  const strip = await home.evaluate(() => [...document.querySelectorAll('[data-home="status-strip"] button')].map((b) => b.textContent));
  check("a counts strip shows tickets per status", strip.some((t) => /^\d+ Open$/.test(t)) && strip.some((t) => /^1 Closed$/.test(t)), JSON.stringify(strip));
  await home.click("#cnt-closed");
  await sleep(200);
  check("a count filters to that status", (await titles()).join() === "Old closed one", JSON.stringify(await titles()));
  await home.click("#cnt-closed");
  await home.selectOption("#sort", "oldest");
  await sleep(200);
  check("sort: oldest first", (await titles())[0] === "Old closed one", (await titles())[0]);
  await home.selectOption("#sort", "newest");

  // Repeats
  const badges = await home.evaluate(() => [...document.querySelectorAll('[data-home="repeat-badge"]')].map((b) => b.textContent));
  check("tickets with the same error say how many", badges.length === 2 && badges.every((t) => t === "Seen in 2 tickets"), JSON.stringify(badges));
  await home.click('[data-home="repeat-badge"]');
  await sleep(200);
  check("the badge filters to those tickets", (await titles()).sort().join() === "Repeat 1,Repeat 2", JSON.stringify(await titles()));
  await home.click("#group-clear");
  await sleep(200);

  // Bulk: tick the two repeats, set Dev done, then delete them together.
  await home.check('#sel-e2e_rep_1');
  await home.check('#sel-e2e_rep_2');
  const barText = await home.evaluate(() => document.querySelector('[data-home="bulk-bar"] strong')?.textContent);
  check("ticking cards shows the bulk bar", barText === "2 selected", String(barText));
  await home.selectOption("#bulk-status", "dev_done");
  await home.waitForFunction(() => [...document.querySelectorAll('[data-home="grid"] li')].filter((li) => li.querySelector('[data-home="status-chip"]')?.textContent === "Dev done").length === 2, null, { timeout: 8000 }).catch(() => {});
  const devDone = await home.evaluate(() => [...document.querySelectorAll('[data-home="grid"] li')].filter((li) => li.querySelector('[data-home="status-chip"]')?.textContent === "Dev done").map((li) => li.dataset.id).sort());
  check("bulk status sets every ticked ticket", devDone.join() === "e2e_rep_1,e2e_rep_2", JSON.stringify(devDone));
  await home.click("#bulk-delete");
  await sleep(150);
  check("bulk delete asks for a second click", /Click again/.test(await home.textContent("#bulk-delete")));
  await home.click("#bulk-delete");
  await home.waitForFunction(() => !document.querySelector('[data-home="grid"] li[data-id="e2e_rep_1"]'), null, { timeout: 8000 }).catch(() => {});
  const gone = await home.evaluate(async () => (await chrome.runtime.sendMessage({ type: "tb:tickets:list" })).tickets.filter((t) => t.id.startsWith("e2e_rep_")).length);
  check("bulk delete removes them from Home and the store", gone === 0, String(gone));

  // Save as test on a capture: a new test from its steps, then the button opens it.
  const toSave = synthetic("e2e_tosave", "Pay is slow", A, { events: [
    { id: "ev_pay", type: "click", timestamp: Date.now(), page: "/cart", data: { element: { tag: "button", text: "Pay", id: "pay", selector: "#pay" } } },
  ] });
  toSave.environment.url = `${A}/cart?lang=fr`;
  await pageRpc(pA, "tb:tickets:save", { ticket: toSave });
  await home.goto(`${HOME}#capture/e2e_tosave`, { waitUntil: "load" });
  await home.waitForSelector('[data-action="save-as-test"]', { timeout: 8000 }).catch(() => {});
  check("a capture offers Save as test", !!(await home.$('[data-action="save-as-test"]')));
  await home.click('[data-action="save-as-test"]').catch(() => {});
  await home.waitForFunction(() => location.hash.startsWith("#test/"), null, { timeout: 8000 }).catch(() => {});
  const madeTest = await home.evaluate(async () => {
    const id = decodeURIComponent(location.hash.replace("#test/", ""));
    return (await chrome.runtime.sendMessage({ type: "tb:tests:get", data: { id } })).test || null;
  });
  check("Save as test makes a test and opens it", !!madeTest && madeTest.fromSessionId === "e2e_tosave" && madeTest.steps?.[0]?.label === 'Click "Pay"', JSON.stringify(madeTest)?.slice(0, 200));
  check("the test starts on the captured page, query kept", madeTest?.startUrl === `${A}/cart?lang=fr`, madeTest?.startUrl);
  await home.goto(`${HOME}#capture/e2e_tosave`, { waitUntil: "load" });
  await home.waitForSelector('[data-action="open-test-from-capture"]', { timeout: 8000 }).catch(() => {});
  check("once saved, the capture opens its test instead", !!(await home.$('[data-action="open-test-from-capture"]')) && !(await home.$('[data-action="save-as-test"]')));
  if (madeTest) await home.evaluate((id) => chrome.runtime.sendMessage({ type: "tb:tests:delete", data: { id } }), madeTest.id);

  // Rename + more exports (a ticket of their own: renaming counts as a change).
  await home.goto(`${HOME}#capture/e2e_rename`, { waitUntil: "load" });
  await home.waitForSelector('[data-action="rename"]', { timeout: 8000 }).catch(() => {});
  await home.click('[data-action="rename"]');
  await home.fill('[data-home="title-input"]', "Renamed in Home");
  await home.press('[data-home="title-input"]', "Enter");
  await home.waitForFunction(() => document.getElementById("pageTitle")?.textContent === "Renamed in Home", null, { timeout: 5000 }).catch(() => {});
  const renamed = await home.evaluate(async () => (await chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id: "e2e_rename" } })).meta.title);
  check("Rename changes the title, stored", renamed === "Renamed in Home" && (await home.textContent("#pageTitle")) === "Renamed in Home", String(renamed));
  await home.click('[data-action="more-exports"]');
  const mdP = home.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await home.click('[data-action="export-md"]');
  const md = await mdP;
  await home.click('[data-action="more-exports"]');
  const aiP = home.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await home.click('[data-action="export-ai"]');
  const ai = await aiP;
  check("More exports downloads the .md report and the AI report", !!md && /\.md$/.test(md.suggestedFilename()) && !!ai && /\.html$/.test(ai.suggestedFilename()),
    JSON.stringify({ md: md && md.suggestedFilename(), ai: ai && ai.suggestedFilename() }));

  // Clean-up in Usage.
  await home.goto(`${HOME}#usage`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="cleanup"]', { timeout: 8000 }).catch(() => {});
  const cleanText = await home.evaluate(() => document.querySelector('[data-home="cleanup-text"]')?.textContent || "");
  check("Usage offers to delete closed tickets older than 30 days", /^1 closed ticket hasn't changed in 30 days/.test(cleanText), cleanText);
  await home.click('[data-action="cleanup"]');
  await sleep(150);
  await home.click('[data-action="cleanup"]');
  await home.waitForFunction(() => /No closed tickets older/.test(document.querySelector('[data-home="cleanup-text"]')?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const stillThere = await home.evaluate(async () => (await chrome.runtime.sendMessage({ type: "tb:tickets:get", data: { id: "e2e_old_closed" } })).ok);
  check("two clicks delete them", stillThere === false);

  // ── Site Audits, Connections, Usage, Account (Phase 5) ─────────────────
  await home.goto(`${HOME}#audits`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="audits-empty"], [data-home="audit-list"]', { timeout: 8000 }).catch(() => {});
  const aud0 = await home.evaluate(() => ({
    empty: !!document.querySelector('[data-home="audits-empty"]'),
    allowance: document.querySelector('[data-home="allowance"]')?.textContent || "",
    current: document.querySelector('[data-nav][aria-current="page"]')?.dataset.nav,
    focused: document.activeElement?.id === "pageTitle",
  }));
  check("Site Audits with none run says so, with the free allowance", aud0.empty && /3 of 3 free audits left/.test(aud0.allowance), JSON.stringify(aud0));
  check("the nav marks Site Audits as the current section", aud0.current === "audits", aud0.current);

  // A real audit on site A, started the way the popup starts one.
  const pAud = await ctx.newPage();
  await pAud.goto(`${A}/audited?token=abc123`, { waitUntil: "load" });
  await inject(pAud, `${A}/audited*`);
  await sw.evaluate(async (glob) => {
    const [tab] = (await chrome.tabs.query({ url: glob })).sort((a, b) => b.id - a.id);
    // eslint-disable-next-line no-undef
    await handleComboAction({ type: "TB_RUN_AUDIT", tabId: tab.id }, {});
  }, `${A}/audited*`);
  await pAud.waitForFunction(() => !!window.__TraceBugExtension.getLastAudit(), null, { timeout: 30000 }).catch(() => {});
  const runId = await pAud.evaluate(() => window.__TraceBugExtension.getLastAudit()?.id || "");
  let logged = [];
  for (let i = 0; i < 20 && !logged.length; i++) {
    await sleep(300);
    logged = await sw.evaluate(() => new Promise((r) => chrome.storage.local.get(["tb_audit_log_v1"], (x) => r(x.tb_audit_log_v1 || []))));
  }
  const entry = logged.find((e) => e.id === runId);
  check("a finished audit adds a summary to the log, tagged with its site", !!runId && !!entry && entry.origin === A, JSON.stringify({ runId, n: logged.length }));
  check("the summary holds no query values and no finding text",
    !!entry && !/abc123/.test(JSON.stringify(entry)) && !("findings" in entry), JSON.stringify(entry).slice(0, 200));
  await pAud.close();

  await home.bringToFront();
  await home.reload({ waitUntil: "load" });
  await home.waitForSelector('[data-home="audit-list"]', { timeout: 8000 }).catch(() => {});
  const aud1 = await home.evaluate(() => {
    const li = document.querySelector('[data-home="audit-list"] li');
    return li ? {
      text: li.textContent,
      score: li.querySelector(".score")?.textContent,
      open: li.querySelector('[data-action="open-audit-page"]')?.getAttribute("href"),
      allowance: document.querySelector('[data-home="allowance"]')?.textContent || "",
    } : null;
  });
  check("Home lists the audit: site, page, scan, score", !!aud1 && aud1.text.includes(`localhost:${A_PORT}`) && aud1.text.includes("/audited") && /\d/.test(aud1.score || ""), JSON.stringify(aud1));
  check("Open page links to the page without its query", aud1?.open === `${A}/audited`, aud1?.open);
  check("the allowance counts the audit", /2 of 3 free audits left/.test(aud1?.allowance || ""), aud1?.allowance);
  await home.click('[data-home="audit-list"] [data-action="delete-audit"]');
  await sleep(150);
  await home.click('[data-home="audit-list"] [data-action="delete-audit"]');
  await home.waitForSelector('[data-home="audits-empty"]', { timeout: 5000 }).catch(() => {});
  check("Delete (two clicks) removes an audit", await home.evaluate(() => !!document.querySelector('[data-home="audits-empty"]')));

  // Connections
  await home.click('[data-nav="connections"]');
  await home.waitForSelector('[data-home="agents"]', { timeout: 5000 }).catch(() => {});
  await sleep(800);
  const conn = await home.evaluate(() => ({
    hub: !!document.querySelector('[data-home="hub"] .tbh'),
    trackers: document.querySelector('[data-home="hub"]')?.textContent || "",
    agents: [...document.querySelectorAll('[data-home="agents"] [data-agent]')].map((a) => a.dataset.agent),
    honest: /can't see whether an agent is set up/.test(document.querySelector("main")?.textContent || ""),
  }));
  check("Connections shows the integrations hub", conn.hub && /GitHub/.test(conn.trackers), JSON.stringify({ hub: conn.hub, t: conn.trackers.slice(0, 80) }));
  check("and a setup card per coding agent, without claiming a connection",
    conn.agents.join() === "claude,cursor,vscode,codex,windsurf" && conn.honest, JSON.stringify(conn.agents));
  await home.click('[data-action="copy-mcp-codex"]');
  await sleep(200);
  const clip3 = await home.evaluate(() => navigator.clipboard.readText().catch((e) => "ERR " + e.message));
  check("an agent's Copy puts its setup command on the clipboard", clip3 === "codex mcp add tracebug -- npx -y tracebug mcp", clip3);

  // Usage
  await home.click('[data-nav="usage"]');
  await home.waitForSelector('[data-home="counts"]', { timeout: 8000 }).catch(() => {});
  const usage = await home.evaluate(() => ({
    storage: document.querySelector('[data-home="storage-text"]')?.textContent || "",
    room: document.querySelector('[data-home="room-text"]')?.textContent || "",
    counts: document.querySelector('[data-home="counts"]')?.textContent || "",
    meter: document.querySelector('[role="meter"]')?.getAttribute("aria-valuenow"),
  }));
  check("Usage shows storage used and room left", /used of/.test(usage.storage) && /^Room for/.test(usage.room) && usage.meter !== null, JSON.stringify(usage));
  check("Usage counts saved tickets and the audit allowance", /Saved tickets/.test(usage.counts) && /2 of 3 free audits left/.test(usage.counts), usage.counts.slice(0, 160));

  // Account
  // ── Help → Report a problem (PLAN-qa-workflow P0) ──
  await home.click('[data-nav="help"]');
  await home.waitForSelector('[data-home="problem-what"]', { timeout: 8000 }).catch(() => {});
  await home.waitForFunction(() => !/Reading/.test(document.querySelector('[data-home="problem-diag-text"]')?.textContent || "Reading"), null, { timeout: 8000 }).catch(() => {});
  const diag = await home.evaluate(() => document.querySelector('[data-home="problem-diag-text"]')?.textContent || "");
  check("Report a problem: the form, with the scrubbed diagnostics shown before anything opens",
    await home.isVisible('[data-home="problem-expected"]') && /TraceBug/i.test(diag) && !/localhost:\d+/.test(diag), diag.slice(0, 120));
  await home.click('[data-action="problem-github"]');
  check("…it asks for what happened first", /Say what happened/.test(await home.textContent('[data-home="problem-status"]')));
  await home.fill('[data-home="problem-what"]', "Save Ticket said Saved but Home is empty");
  // No live GitHub in a test: the new-issue page is stubbed.
  await ctx.route("https://github.com/prashantsinghmangat/TraceBug-ai/issues/new**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>New issue</title>" }));
  const ghTab = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await home.click('[data-action="problem-github"]');
  const gh = await ghTab;
  const ghUrl = gh ? gh.url() : "";
  check("…opens a prefilled GitHub issue on the TraceBug repo, sent by nobody but the user",
    ghUrl.startsWith("https://github.com/prashantsinghmangat/TraceBug-ai/issues/new?") && /Save\+Ticket\+said|Save%20Ticket%20said/.test(ghUrl), ghUrl.slice(0, 120));
  if (gh) await gh.close().catch(() => {});

  await home.click('[data-nav="account"]');
  await home.waitForSelector('[data-home="account"]', { timeout: 8000 }).catch(() => {});
  const acct = await home.evaluate(() => ({
    text: document.querySelector('[data-home="account-text"]')?.textContent || "",
    link: document.querySelector('[data-home="sign-in"]')?.getAttribute("href"),
  }));
  check("Account, signed out: allowance and Sign in", /free audits left/.test(acct.text) && acct.link === "signin.html", JSON.stringify(acct));
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.get(["tb_audit_gate_v1"], (x) =>
    chrome.storage.local.set({ tb_audit_gate_v1: { ...(x.tb_audit_gate_v1 || {}), account: { email: "qa@example.test" } } }, r))));
  await home.reload({ waitUntil: "load" });
  await home.waitForSelector('[data-home="account"]', { timeout: 8000 }).catch(() => {});
  const acct2 = await home.evaluate(() => ({
    text: document.querySelector('[data-home="account-text"]')?.textContent || "",
    manage: !!document.querySelector('[data-home="manage-account"]'),
  }));
  check("Account, signed in: the email and Manage", /qa@example\.test/.test(acct2.text) && acct2.manage, JSON.stringify(acct2));
  await sw.evaluate(() => new Promise((r) => chrome.storage.local.get(["tb_audit_gate_v1"], (x) => {
    const g = { ...(x.tb_audit_gate_v1 || {}) }; delete g.account; chrome.storage.local.set({ tb_audit_gate_v1: g }, r);
  })));

  await home.setViewportSize({ width: 375, height: 800 });
  let wide = [];
  for (const v of ["audits", "connections", "usage", "account"]) {
    await home.goto(`${HOME}#${v}`, { waitUntil: "load" });
    await sleep(700);
    const w = await home.evaluate(() => document.documentElement.scrollWidth);
    if (w > 375) wide.push(`${v}:${w}`);
  }
  check("375 px wide: no sideways scroll in any new section", wide.length === 0, wide.join(" "));
  await home.screenshot({ path: join(outDir(), "home-account-375.png"), fullPage: true });
  await home.setViewportSize({ width: 1280, height: 900 });
  await home.goto(`${HOME}#connections`, { waitUntil: "load" });
  await sleep(800);
  await home.screenshot({ path: join(outDir(), "home-connections-light.png"), fullPage: true });
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(800);

  // ── Share TraceBug, getting started, Settings shell (Phase 6) ──────────
  const checklist = (p) => p.evaluate(() => {
    const c = document.getElementById("checklist");
    return {
      shown: !!c && !c.hidden,
      progress: c?.querySelector(".check-progress")?.textContent || "",
      done: [...(c?.querySelectorAll("li.done") || [])].map((li) => li.dataset.step),
    };
  });
  await home.goto(`${HOME}#share`, { waitUntil: "load" });
  await home.waitForSelector('[data-home="share-buttons"]', { timeout: 5000 }).catch(() => {});
  await sleep(600);
  const cl1 = await checklist(home);
  check("the getting-started list ticks what's done here (ticket, audit, agent setup copied)",
    cl1.shown && cl1.done.join() === "install,ticket,audit,agent" && cl1.progress === "4 of 6 done", JSON.stringify(cl1));
  const share = await home.evaluate(() => [...document.querySelectorAll('[data-home="share-buttons"] a[data-share]')].map((a) => {
    const u = new URL(a.href);
    return { id: a.dataset.share, host: u.protocol === "mailto:" ? "mailto" : u.hostname, rel: a.getAttribute("rel"), ref: a.href.includes("ref%3Dhome-share") || a.href.includes("ref=home-share") };
  }));
  check("Share offers WhatsApp, LinkedIn, X and Email links to the website",
    share.map((s) => `${s.id}:${s.host}`).join() === "whatsapp:wa.me,linkedin:www.linkedin.com,x:x.com,email:mailto" &&
    share.every((s) => s.ref) && share.filter((s) => s.host !== "mailto").every((s) => /noopener/.test(s.rel || "")), JSON.stringify(share));
  await home.click('[data-share="copy"]');
  await sleep(400);
  const clip4 = await home.evaluate(() => navigator.clipboard.readText().catch((e) => "ERR " + e.message));
  check("Copy link copies the website link", clip4 === "https://tracebug.dev/?ref=home-share&utm_source=copy", clip4);
  await sleep(400);
  const cl2 = await checklist(home);
  check("sharing ticks Share TraceBug", cl2.done.includes("share") && cl2.progress === "5 of 6 done", JSON.stringify(cl2));
  // Collapsible like Jam's: the header names the next step and the progress; the chevron hides the list.
  const head = () => home.evaluate(() => ({
    expanded: document.querySelector('[data-action="toggle-checklist"]')?.getAttribute("aria-expanded"),
    next: document.querySelector("#checklist .check-next")?.textContent || "",
    bodyHidden: !!document.getElementById("checklistBody")?.hidden,
  }));
  const h1 = await head();
  check("the checklist header names the next step, open by default", h1.expanded === "true" && h1.next === "Connect GitHub" && !h1.bodyHidden, JSON.stringify(h1));
  await home.click('[data-action="toggle-checklist"]');
  const h2 = await head();
  check("…the chevron collapses it to the header (progress still shown)", h2.expanded === "false" && h2.bodyHidden &&
    (await checklist(home)).progress === "5 of 6 done", JSON.stringify(h2));
  await home.reload({ waitUntil: "load" });
  await home.waitForSelector('[data-action="toggle-checklist"]', { timeout: 5000 }).catch(() => {});
  await sleep(400);
  check("…and stays collapsed after a reload", (await head()).expanded === "false");
  await home.click('[data-action="toggle-checklist"]');
  check("…and opens again", (await head()).expanded === "true");
  await home.click('[data-action="dismiss-checklist"]');
  await sleep(300);
  await home.reload({ waitUntil: "load" });
  await sleep(800);
  check("Hide removes the list, and it stays hidden", !(await checklist(home)).shown);

  // Settings shares Home's sidebar; its Account moved to Home.
  const set = await ctx.newPage();
  await set.goto(`chrome-extension://${extId}/options.html`, { waitUntil: "load" });
  await sleep(600);
  const setNav = await set.evaluate(() => ({
    home: [...document.querySelectorAll("[data-home-link]")].map((a) => a.getAttribute("href")),
    account: !!document.getElementById("section-account"),
    current: document.querySelector('.nav-item[aria-current="page"]')?.dataset.section,
  }));
  check("Settings shows Home's sections in its sidebar",
    setNav.home.join() === "home.html,home.html#tests,home.html#audits,home.html#connections,home.html#usage,home.html#account,home.html#share,home.html#help" && setNav.current === "integrations", JSON.stringify(setNav));
  check("Settings no longer has its own Account section", !setNav.account);
  await set.goto(`chrome-extension://${extId}/options.html#account`, { waitUntil: "load" });
  await set.waitForURL(/home\.html#account$/, { timeout: 5000 }).catch(() => {});
  check("an old Settings #account link lands on Home's Account", /home\.html#account$/.test(set.url()), set.url());
  await set.close();

  const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: "load" });
  await sleep(600);
  const shareTab = ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await pop.click("#shareLink").catch(() => {});
  const sp = await shareTab;
  check("the popup's Share TraceBug opens Home's Share section", !!sp && sp.url().endsWith("home.html#share"), sp ? sp.url() : "none");
  if (sp) await sp.close();
  if (!pop.isClosed()) await pop.close();
  await home.goto(HOME, { waitUntil: "load" });
  await sleep(600);

  // ── Narrow and dark ────────────────────────────────────────────────────
  await home.setViewportSize({ width: 375, height: 800 });
  await sleep(300);
  const narrow = await home.evaluate(() => document.documentElement.scrollWidth);
  check("375 px wide: no sideways scroll", narrow <= 375, String(narrow));
  await home.emulateMedia({ colorScheme: "dark" });
  await sleep(200);
  await home.screenshot({ path: join(outDir(), "home-grid-dark-375.png"), fullPage: true });
  const bg = await home.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check("dark mode follows the system", bg === "rgb(11, 13, 20)", bg);
  const errs = [];
  home.on("pageerror", (e) => errs.push(e.message));
  await home.reload({ waitUntil: "load" });
  await sleep(800);
  check("Home loads with no script errors", errs.length === 0, errs.join(" | "));
} catch (err) {
  failures++;
  console.log("FAIL  harness error —", err && err.message);
} finally {
  await ctx.close();
  sA.close();
  sB.close();
}

if (failures > 0) { console.log(`\n${failures} CHECK(S) FAILED — ${total()}`); process.exit(1); }
console.log(`ALL CHECKS PASSED — ${total()}`);
