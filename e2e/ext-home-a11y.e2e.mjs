// Run: node e2e/ext-home-a11y.e2e.mjs   (headless; needs Playwright Chromium + Firefox)
//
// Home's Phase 7 pass (ADR 011): the parts of "Firefox, a11y, dark mode,
// 375 px" a machine can check.
//
//   A. Chromium, the real extension: axe (WCAG 2.1 A/AA) on every Home view —
//      Captures, a ticket's five tabs, Site Audits, Connections, Usage,
//      Account, Share — and on Settings, in light AND dark. Any violation fails.
//   B. Keyboard: Tab through Home; every focused control shows a focus ring.
//   C. 375 px: no sideways scroll on any view, the ticket's tabs included.
//   0. Packages: dist/chrome and dist/firefox carry every file home.html loads,
//      Firefox's background loads the ticket store, and Home loads nothing remote.
//   D. Firefox (Gecko): Playwright can't load an extension into Firefox, so
//      home.html is served as a page with the extension APIs stubbed. That
//      runs the same HTML, CSS and tracebug-home.js in Gecko: every view
//      renders, no script errors, no sideways scroll at 375 px, dark mode.
//
// Not covered: Firefox's extension runtime itself (worker, IndexedDB from the
// event page, real messaging). That stays `npm run ext:firefox` by hand,
// RELEASE_CHECKLIST §23–24.
import { chromium, firefox } from "playwright";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, extname } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, EXT_DIST_DIR } from "./paths.mjs";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const EXT = withGrantedHostAccess(EXT_SRC_DIR, "home-a11y");
const PORT = 4251, STATIC_PORT = 4252;
const SITE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok) console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`);
};
const total = () => `${passes}/${passes + failures} checks passed`;

const pageHtml = `<!DOCTYPE html><html><head><title>A11Y SITE</title></head><body>
<h1>Site</h1><button id="b">Break</button><button id="c">Fetch</button>
<script>document.getElementById('b').addEventListener('click',function(){console.error('a11y site broke');});
document.getElementById('c').addEventListener('click',function(){fetch('/api/fail').catch(function(){});});</script></body></html>`;
const site = createServer((q, res) => {
  if (q.url && q.url.startsWith("/api/fail")) { res.writeHead(500, { "content-type": "application/json" }); res.end("{}"); return; }
  res.writeHead(200, { "content-type": "text/html" }); res.end(pageHtml);
});
await new Promise((r) => site.listen(PORT, r));

/** axe on the current document; violations as short strings. */
async function axe(page) {
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] });
    return r.violations.map((v) => `${v.id} ×${v.nodes.length} (${(v.nodes[0]?.target || []).join(" ")})`);
  });
}

// ── 0. The packages carry Home ──────────────────────────────────────────────
{
  const homeSrc = readFileSync(join(EXT_SRC_DIR, "home.html"), "utf8");
  const refs = [...homeSrc.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  check("home.html loads nothing remote", refs.length > 0 && refs.every((r) => !/^(https?:)?\/\//.test(r)), JSON.stringify(refs));
  for (const name of ["chrome", "firefox"]) {
    const dir = join(EXT_DIST_DIR, "..", name);
    const need = ["home.html", ...refs, "ticket-store.js", "options.html", "options.js", "signin.html"];
    const gone = need.filter((r) => !existsSync(join(dir, r)));
    check(`dist/${name} packages Home and everything it loads`, existsSync(dir) && gone.length === 0, gone.join(", ") || (existsSync(dir) ? "" : "no build"));
  }
  const ffm = join(EXT_DIST_DIR, "..", "firefox", "manifest.json");
  if (existsSync(ffm)) {
    const scripts = (JSON.parse(readFileSync(ffm, "utf8")).background || {}).scripts || [];
    check("Firefox: the background loads ticket-store.js before background.js",
      scripts.indexOf("ticket-store.js") !== -1 && scripts.indexOf("ticket-store.js") < scripts.indexOf("background.js"), JSON.stringify(scripts));
  }
}

// ── A–C: Chromium, the real extension ───────────────────────────────────────
const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-home-a11y-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

try {
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const HOME = `chrome-extension://${extId}/home.html`;

  // Seed: one real capture, saved through the ticket UI; one audit summary.
  const p = await ctx.newPage();
  await p.goto(`${SITE}/`, { waitUntil: "load" });
  await sw.evaluate(async (g) => {
    const [tab] = await chrome.tabs.query({ url: g });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["secret-migration.js", "content-script.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-sdk-ext.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["tracebug-init.js"], world: "MAIN" });
  }, `${SITE}/*`);
  await p.waitForFunction(() => !!window.__TraceBugExtensionSDK, null, { timeout: 15000 });
  await sleep(400);
  await p.evaluate(() => { try { window.__TraceBugExtension.startEventsCapture && window.__TraceBugExtension.startEventsCapture(); } catch (e) {} });
  await sleep(300);
  await p.click("#b"); await sleep(300); await p.click("#c"); await sleep(400);
  await p.keyboard.press("Control+Shift+KeyB");
  await p.waitForSelector("#tracebug-quick-bug-modal", { timeout: 8000 });
  await sleep(700);
  await p.fill("#tb-qb-title", "Accessible ticket");
  await p.click('#tracebug-quick-bug-modal [data-action="save-ticket"]');
  await sleep(1500);
  await p.close();
  await sw.evaluate((origin) => new Promise((r) => chrome.storage.local.set({ tb_audit_log_v1: [{
    id: "a11y-run", origin, url: `${origin}/pricing`, scan: "full", scannedAt: Date.now() - 3600000, overall: 72,
    categories: { accessibility: 64, performance: 91, seo: 40 }, counts: { critical: 1, serious: 2, moderate: 0, minor: 4 }, truncated: 0,
  }] }, r)), SITE);

  const home = await ctx.newPage();
  await home.setViewportSize({ width: 1280, height: 900 });
  await home.goto(HOME, { waitUntil: "load" });
  await home.waitForSelector('[data-home="grid"]', { timeout: 8000 }).catch(() => {});
  const ticketId = await home.evaluate(() => {
    const a = document.querySelector('[data-home="grid"] .card-title');
    return a ? decodeURIComponent(a.getAttribute("href").replace("#capture/", "")) : "";
  });
  check("setup: a saved ticket is listed", !!ticketId);

  const views = [
    ["captures", ""],
    ...["info", "console", "network", "actions", "agent"].map((t) => [`ticket ${t}`, `#capture/${encodeURIComponent(ticketId)}${t === "info" ? "" : "/" + t}`]),
    ["audits", "#audits"], ["connections", "#connections"], ["usage", "#usage"], ["account", "#account"], ["share", "#share"],
  ];

  for (const scheme of ["light", "dark"]) {
    await home.emulateMedia({ colorScheme: scheme });
    const found = [];
    for (const [name, hash] of views) {
      await home.goto(`${HOME}${hash}`, { waitUntil: "load" });
      await sleep(900);
      const v = await axe(home);
      if (v.length) found.push(`${name}: ${v.join("; ")}`);
    }
    check(`axe (WCAG 2.1 AA): no violations on any Home view, ${scheme}`, found.length === 0, found.join(" | "));

    const set = await ctx.newPage();
    await set.emulateMedia({ colorScheme: scheme });
    await set.goto(`chrome-extension://${extId}/options.html`, { waitUntil: "load" });
    await sleep(900);
    const sv = await axe(set);
    check(`axe: no violations on Settings (with Home's sidebar), ${scheme}`, sv.length === 0, sv.join("; "));
    await set.close();
  }
  await home.emulateMedia({ colorScheme: "light" });

  // B. Keyboard: every focus stop shows a ring.
  async function focusRings(hash, stops) {
    await home.goto(`${HOME}${hash}`, { waitUntil: "load" });
    await sleep(800);
    await home.evaluate(() => { document.activeElement?.blur?.(); window.focus(); });
    const bad = [];
    let seen = 0;
    for (let i = 0; i < stops; i++) {
      await home.keyboard.press("Tab");
      const f = await home.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const ring = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none");
        return { ring, what: `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.dataset.action ? "[" + el.dataset.action + "]" : ""}${el.textContent ? " '" + el.textContent.trim().slice(0, 20) + "'" : ""}` };
      });
      if (!f) continue;
      seen++;
      if (!f.ring) bad.push(f.what);
    }
    return { seen, bad: [...new Set(bad)] };
  }
  for (const [name, hash, stops] of [["Captures", "", 22], ["a ticket", `#capture/${encodeURIComponent(ticketId)}`, 18], ["Connections", "#connections", 22], ["Share", "#share", 18]]) {
    const r = await focusRings(hash, stops);
    check(`keyboard: every focus stop on ${name} shows a focus ring`, r.seen > 5 && r.bad.length === 0, `${r.seen} stops; no ring: ${r.bad.join(", ")}`);
  }

  // C. 375 px everywhere.
  await home.setViewportSize({ width: 375, height: 800 });
  const wide = [];
  for (const [name, hash] of views) {
    await home.goto(`${HOME}${hash}`, { waitUntil: "load" });
    await sleep(700);
    const w = await home.evaluate(() => document.documentElement.scrollWidth);
    if (w > 375) wide.push(`${name}:${w}`);
  }
  check("375 px: no sideways scroll on any Home view, the ticket's tabs included", wide.length === 0, wide.join(" "));
} catch (err) {
  failures++;
  console.log("FAIL  harness error (Chromium) —", err && err.message);
} finally {
  await ctx.close();
}

// ── D. Firefox (Gecko) renders Home ─────────────────────────────────────────
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
const stat = createServer((req, res) => {
  const p = join(EXT_SRC_DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(EXT_SRC_DIR) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
await new Promise((r) => stat.listen(STATIC_PORT, r));

// The extension APIs Home uses, answered with fixed data.
const STUB = () => {
  const now = Date.now();
  const origin = "https://shop.example.test";
  const ticket = {
    sessionId: "ff-1", projectId: "p", createdAt: now - 60000, updatedAt: now - 30000, errorMessage: "TypeError: x is undefined",
    errorStack: null, reproSteps: null, errorSummary: "TypeError: x is undefined", annotations: [], title: "Checkout breaks in Firefox",
    description: "Pay does nothing.", saved: true,
    environment: { browser: "Firefox", browserVersion: "128", os: "Windows", viewport: "1280x800", screenResolution: "1920x1080",
      language: "en", timezone: "UTC", userAgent: "x", url: `${origin}/checkout`, deviceType: "desktop", connectionType: "4g", timestamp: now },
    events: [
      { id: "e1", sessionId: "ff-1", projectId: "p", type: "click", page: "/checkout", timestamp: now - 50000, data: { element: { tag: "button", text: "Pay", id: "pay" } } },
      { id: "e2", sessionId: "ff-1", projectId: "p", type: "console_error", page: "/checkout", timestamp: now - 49000, data: { error: { message: "TypeError: x is undefined", stack: "at pay (app.js:1:1)" } } },
      { id: "e3", sessionId: "ff-1", projectId: "p", type: "api_request", page: "/checkout", timestamp: now - 48000, data: { request: { method: "POST", url: `${origin}/api/pay`, statusCode: 500, durationMs: 120 } } },
    ],
  };
  const meta = { id: "ff-1", origin, title: ticket.title, errorSummary: ticket.errorSummary, url: `${origin}/checkout`, createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt, savedAt: ticket.updatedAt, eventsCount: 3, shotsCount: 0, size: 4096, screenshotsDropped: false, thumbnail: "",
    issue: { url: "https://github.com/acme/shop/issues/4", ref: "#4", at: now } };
  const audits = [{ id: "r1", origin, url: `${origin}/pricing`, scan: "full", scannedAt: now - 7200000, overall: 81,
    categories: { accessibility: 70, seo: 95 }, counts: { critical: 0, serious: 1, moderate: 2, minor: 0 }, truncated: 0 }];
  const local = {};
  const answer = (m) => {
    switch (m && m.type) {
      case "tb:tickets:list": return { ok: true, tickets: [meta] };
      case "tb:tickets:get": return { ok: true, meta, ticket };
      case "tb:tickets:usage": return { ok: true, count: 1, bytes: 4096 };
      case "tb:audits:list": return { ok: true, audits };
      case "TB_AUDIT_PERMIT": return { allowed: true, signedIn: false, remaining: 2, free: 3 };
      case "tb:tracker:status": return { trackers: [{ id: "github", label: "GitHub", connected: false }, { id: "linear", label: "Linear", connected: false }],
        slack: { id: "slack", connected: false }, summary: { connections: [], defaultId: null, attention: false, tooltip: "No tracker connected" }, oauthUi: false };
      default: return { ok: false, code: "rejected", error: "stub" };
    }
  };
  const runtime = {
    id: "stub", lastError: undefined,
    sendMessage(m, cb) { const r = answer(m); if (typeof cb === "function") { setTimeout(() => cb(r), 0); return undefined; } return Promise.resolve(r); },
    getURL: (p) => location.origin + "/" + p,
    onMessage: { addListener() {}, removeListener() {} },
    getManifest: () => ({ version: "2.0.0", optional_permissions: [] }),
  };
  const area = {
    get(keys, cb) { const o = {}; (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in local) o[k] = local[k]; }); if (cb) { cb(o); return undefined; } return Promise.resolve(o); },
    set(items, cb) { Object.assign(local, items); if (cb) { cb(); return undefined; } return Promise.resolve(); },
    remove(keys, cb) { (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete local[k]); if (cb) { cb(); return undefined; } return Promise.resolve(); },
  };
  const api = { runtime, storage: { local: area, session: area, onChanged: { addListener() {}, removeListener() {} } },
    permissions: { contains: (_o, cb) => (cb ? cb(false) : Promise.resolve(false)), request: (_o, cb) => (cb ? cb(false) : Promise.resolve(false)) },
    tabs: { create() {} } };
  window.chrome = api;
  window.browser = api;
};

let ffBrowser = null;
try {
  ffBrowser = await firefox.launch({ headless: true });
  const fctx = await ffBrowser.newContext({ viewport: { width: 1280, height: 900 } });
  await fctx.addInitScript(STUB);
  const fp = await fctx.newPage();
  const errs = [];
  fp.on("pageerror", (e) => errs.push(e.message));
  const FH = `http://localhost:${STATIC_PORT}/home.html`;
  const ffViews = [
    ["captures", "", '[data-home="grid"] .card-title'],
    ["ticket info", "#capture/ff-1", '[data-home="detail"]'],
    ["ticket console", "#capture/ff-1/console", '[data-home="console-rows"] li'],
    ["ticket network", "#capture/ff-1/network", '[data-home="network-rows"] li.failed'],
    ["ticket actions", "#capture/ff-1/actions", '[data-home="action-rows"] li, [data-home="tab-empty"]'],
    ["ticket agent", "#capture/ff-1/agent", '[data-home="copy-setup-text"]'],
    ["audits", "#audits", '[data-home="audit-list"] li'],
    ["connections", "#connections", '[data-home="agents"] [data-agent]'],
    ["usage", "#usage", '[data-home="counts"]'],
    ["account", "#account", '[data-home="account"]'],
    ["share", "#share", '[data-home="share-buttons"] a'],
  ];
  const missing = [];
  for (const [name, hash, sel] of ffViews) {
    await fp.goto(`${FH}${hash}`, { waitUntil: "load" });
    const ok = await fp.waitForSelector(sel, { timeout: 6000 }).then(() => true, () => false);
    if (!ok) missing.push(name);
  }
  check("Firefox (Gecko): every Home view renders", missing.length === 0, missing.join(", "));
  await fp.goto(FH, { waitUntil: "load" });
  await fp.waitForSelector('[data-home="grid"]', { timeout: 6000 }).catch(() => {});
  check("Firefox: the card shows its GitHub issue badge", (await fp.textContent(".issue-badge").catch(() => "")) === "GitHub #4");
  check("Firefox: the getting-started list renders in the sidebar", await fp.evaluate(() => !document.getElementById("checklist")?.hidden));
  await fp.setViewportSize({ width: 375, height: 800 });
  const ffWide = [];
  for (const [name, hash] of ffViews) {
    await fp.goto(`${FH}${hash}`, { waitUntil: "load" });
    await sleep(500);
    const w = await fp.evaluate(() => document.documentElement.scrollWidth);
    if (w > 375) ffWide.push(`${name}:${w}`);
  }
  check("Firefox: 375 px, no sideways scroll on any view", ffWide.length === 0, ffWide.join(" "));
  await fp.emulateMedia({ colorScheme: "dark" });
  await fp.goto(FH, { waitUntil: "load" });
  await sleep(400);
  const bg = await fp.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check("Firefox: dark mode follows the system", bg === "rgb(11, 13, 20)", bg);
  check("Firefox: no script errors on any view", errs.length === 0, [...new Set(errs)].join(" | "));
  await fctx.close();
} catch (err) {
  failures++;
  console.log("FAIL  harness error (Firefox) —", err && err.message);
} finally {
  if (ffBrowser) await ffBrowser.close();
  site.close();
  stat.close();
}

if (failures > 0) { console.log(`\n${failures} CHECK(S) FAILED — ${total()}`); process.exit(1); }
console.log(`ALL CHECKS PASSED — ${total()}`);
