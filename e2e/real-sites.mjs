// Run: node e2e/real-sites.mjs [--only=<substring>] [--headful]
//
// Real-site reliability pass (docs-internal/plans/PLAN-qa-workflow.md, P0). NOT a gate:
// it needs the live internet and real sites change, so it runs by hand before
// a release and its table is compared with the last one.
//
// On each site, the real extension does what a tester does:
//   Capture Bug (the popup's call) → click and type a little → Stop → the
//   ticket opens with events → Save (stored) → Export (.html) → Site Audit.
// On the sites marked `video`, it also records the tab and moves to another
// page mid-recording (the case an owner's recording was lost on).
// It never signs in, never types personal data, never submits a form.
//
// Output: e2e/output/real-sites.json and real-sites.md (gitignored).
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync, statSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedTabCapture } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, outDir } from "./paths.mjs";

const SITES = [
  // Single-page apps (route changes without reloads)
  { group: "SPA", url: "https://react.dev/learn", nav: "a[href^='/learn/']", video: true },
  { group: "SPA", url: "https://vuejs.org/guide/introduction.html", nav: "a[href^='/guide/']" },
  { group: "SPA", url: "https://angular.dev/overview", nav: "a[href^='/guide']" },
  { group: "SPA", url: "https://svelte.dev/docs", nav: "a[href^='/docs/']" },
  { group: "SPA", url: "https://todomvc.com/examples/react/dist/", type: "input.new-todo" },
  // Strict CSP / Trusted Types
  { group: "Strict CSP", url: "https://github.com/microsoft/vscode", nav: "a[href='/microsoft/vscode/issues']", video: true },
  { group: "Strict CSP", url: "https://www.gov.uk/search/all", type: "input[type=search]" },
  { group: "Strict CSP", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript", nav: "a[href^='/en-US/docs/Web/JavaScript/']" },
  { group: "Strict CSP", url: "https://web.dev/learn", nav: "a[href^='/learn/']" },
  { group: "Strict CSP", url: "https://www.wikipedia.org/", type: "input#searchInput" },
  // Iframes / shadow DOM
  { group: "Iframes & shadow DOM", url: "https://the-internet.herokuapp.com/iframe" },
  { group: "Iframes & shadow DOM", url: "https://the-internet.herokuapp.com/shadowdom" },
  { group: "Iframes & shadow DOM", url: "https://shoelace.style/", nav: "a[href^='/getting-started']", video: true },
  { group: "Iframes & shadow DOM", url: "https://lit.dev/", nav: "a[href^='/docs']" },
  { group: "Iframes & shadow DOM", url: "https://www.w3schools.com/html/html_iframe.asp" },
  // Forms / checkout-like flows (demo sites built for test automation)
  { group: "Forms", url: "https://www.saucedemo.com/", type: "#user-name", video: true },
  { group: "Forms", url: "https://demoqa.com/text-box", type: "#userName" },
  { group: "Forms", url: "https://the-internet.herokuapp.com/dropdown" },
  { group: "Forms", url: "https://practicetestautomation.com/practice-test-table/", nav: "a[href*='practice']", video: true },
  { group: "Forms", url: "https://www.automationexercise.com/products", type: "#search_product", video: true },
];

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const sites = only ? SITES.filter((s) => s.url.includes(only)) : SITES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EXT = withGrantedTabCapture(EXT_SRC_DIR, "real-sites");

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-real-sites-")),
  extensionLaunchOptions([
    `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required",
  ]),
);
let sw = ctx.serviceWorkers()[0];
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
// Signed in for the whole run, so every site gets a real audit (the 3-free
// limit is tested in e2e:audit-gate).
await sw.evaluate(() => chrome.storage.local.set({ tb_audit_gate_v1: { audits: 0, account: { email: "qa@example.test", userId: "real-sites" } } }));

const tabIdFor = (host) => sw.evaluate(async (h) => {
  const tabs = (await chrome.tabs.query({})).filter((t) => { try { return new URL(t.url || t.pendingUrl || "").host === h; } catch { return false; } });
  tabs.sort((a, b) => b.id - a.id);
  return tabs[0] ? tabs[0].id : null;
}, host);
const combo = (msg) => sw.evaluate(async (m) => {
  try { await handleComboAction(m, {}); return { ok: true }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
}, msg);
const storedFor = (origin) => sw.evaluate(async (o) => {
  const r = await ticketStore().list(o);
  return r.ok ? r.tickets.map((t) => ({ id: t.id, title: t.title, video: !!t.video, shots: t.shotsCount, events: t.eventsCount })) : [];
}, origin);

/** Click up to `n` visible, harmless buttons (no submit, no links away). */
async function pokeButtons(page, n) {
  return page.evaluate((max) => {
    const els = [...document.querySelectorAll("button:not([type=submit]), [role=button]")]
      .filter((b) => !b.closest("#tracebug-root, form") && b.offsetParent && b.getBoundingClientRect().height > 8);
    let done = 0;
    for (const b of els) { if (done >= max) break; try { b.click(); done++; } catch { /* next */ } }
    return done;
  }, n);
}

async function runSite(s) {
  const r = { group: s.group, site: s.url, steps: {}, notes: [], ourErrors: [] };
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { const st = String(e.stack || e.message || ""); if (/tracebug|chrome-extension:/i.test(st)) r.ourErrors.push(st.split("\n")[0].slice(0, 160)); });
  page.on("console", (m) => { if (m.type() === "error" && /\[TraceBug\]|tracebug-sdk/i.test(m.text())) r.ourErrors.push(m.text().slice(0, 160)); });
  const step = (k, ok, note) => { r.steps[k] = ok ? "pass" : "FAIL"; if (note) r.notes.push(`${k}: ${note}`); return ok; };
  try {
    const host = new URL(s.url).host;
    const origin = new URL(s.url).origin;
    const resp = await page.goto(s.url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch((e) => ({ err: e }));
    if (!step("load", resp && !resp.err && (!resp.status || resp.status() < 400), resp?.err ? String(resp.err.message).slice(0, 80) : "")) return r;
    await sleep(2500);
    const tabId = await tabIdFor(host);

    // ── Events-only capture (the popup's Capture Bug: TB_START_RECORDING, video off) ──
    const c = await combo({ type: "TB_START_RECORDING", tabId, video: false });
    const hud = await page.waitForSelector("#tracebug-recording-hud", { timeout: 12000 }).then(() => true, () => false);
    if (!step("capture starts", c.ok && hud, c.error || (hud ? "" : "no HUD"))) return r;
    await sleep(800);
    const hookAtStart = await page.evaluate(() => { window.__tbProbeConsole = console; window.__tbProbeDoc = 1; return /native code/.test(String(console.error)) ? "native" : "hooked"; }).catch(() => "?");
    await pokeButtons(page, 2);
    if (s.type) {
      const typed = await page.fill(s.type, "tracebug test", { timeout: 5000 }).then(() => true, () => false);
      if (!typed) r.notes.push(`typing: ${s.type} not found`);
    }
    const hookAtProbe = await page.evaluate(() => { const native = /native code/.test(String(console.error));
      const why = !window.__tbProbeDoc ? (window.__TraceBugExtension ? " (page reloaded; SDK back but not hooked)" : " (page reloaded; SDK not re-injected yet: page still loading)") : window.__tbProbeConsole !== console ? " (window.console object replaced)" : (Object.getOwnPropertyDescriptor(console, "error") || {}).get ? " (accessor present but returns native?)" : " (accessor overwritten by defineProperty)"; console.error("tracebug-real-site-probe"); return native ? "console.error was native at probe time" + why : "hook present at probe time"; }).catch((e) => "probe failed: " + String(e.message).slice(0, 60));
    if (s.nav) {
      const before = page.url();
      // A visible link on the same site (the selector first, then any).
      const clicked = await page.evaluate((sel) => {
        const ok = (a) => a.offsetParent && a.getBoundingClientRect().height > 6 && !a.closest("#tracebug-root")
          && a.href.startsWith(location.origin) && a.href.split("#")[0] !== location.href.split("#")[0] && !a.target;
        const a = [...document.querySelectorAll(sel)].find(ok) || [...document.querySelectorAll("a[href]")].find(ok);
        if (!a) return "";
        a.click();
        return a.getAttribute("href") || "";
      }, s.nav).catch(() => "");
      await sleep(3000);
      r.notes.push(!clicked ? "nav: no visible same-site link" : page.url() !== before ? `navigated to ${new URL(page.url()).pathname}` : `nav: clicked ${clicked}, stayed`);
    }
    await sleep(800);
    const hudSel = '#tracebug-recording-hud [data-tb-hud="stop"]';
    // Ad-heavy pages can stall Playwright's wait; a second look decides.
    const stopHud = await page.waitForSelector(hudSel, { timeout: 8000 }).then(() => true, () => false)
      || await page.waitForSelector(hudSel, { timeout: 8000 }).then(() => { r.notes.push("HUD slow to answer (busy page)"); return true; }, () => false);
    if (!stopHud) {
      const why = await page.evaluate(() => {
        const h = document.getElementById("tracebug-recording-hud");
        const root = document.getElementById("tracebug-root");
        if (!h) return root ? "HUD element missing (root present)" : "TraceBug root missing";
        const cs = getComputedStyle(h); const rect = h.getBoundingClientRect();
        return `HUD present: display=${cs.display} visibility=${cs.visibility} opacity=${cs.opacity} ${Math.round(rect.width)}x${Math.round(rect.height)} at ${Math.round(rect.x)},${Math.round(rect.y)}; stop=${!!h.querySelector('[data-tb-hud="stop"]')}; inert=${!!h.closest("[inert]")}`;
      }).catch((e) => String(e.message).slice(0, 80));
      step("still capturing after clicks/navigation", false, why);
      return r;
    }
    await page.click('#tracebug-recording-hud [data-tb-hud="stop"]');
    const modal = await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 12000 }).then(() => true, () => false);
    if (!step("ticket opens", modal)) return r;
    await sleep(1200);
    const head = await page.evaluate(() => document.querySelector("#tracebug-quick-bug-modal")?.textContent || "");
    const ev = Number((/(\d+)\s+events?/.exec(head) || [])[1] || 0);
    step("events captured", ev > 0, `${ev} events`);
    const consoleTab = await page.evaluate(() => /tracebug-real-site-probe/.test(document.querySelector("#tracebug-quick-bug-modal")?.innerHTML || ""));
    const wrapped = consoleTab ? "" : `at start: ${hookAtStart}; ${hookAtProbe}`;
    r.notes.push(consoleTab ? "console error captured" : `console probe not visible in ticket (${wrapped})`);

    // ── Save + Export ──
    await page.fill("#tb-qb-title", `Real site ${host}`).catch(() => {});
    const homeTab = ctx.waitForEvent("page", { timeout: 10000 }).catch(() => null);
    await page.click('#tracebug-quick-bug-modal [data-action="save-ticket"]').catch(() => {});
    const hp = await homeTab;
    if (hp) await hp.close().catch(() => {});
    await sleep(800);
    const stored = (await storedFor(origin)).find((t) => t.title === `Real site ${host}`);
    step("saved to the store", !!stored, stored ? `${stored.events} events, ${stored.shots} shots` : "not in store");
    const dl = page.waitForEvent("download", { timeout: 20000 }).catch(() => null);
    await page.click('#tracebug-quick-bug-modal [data-action="export-replay"]').catch(() => {});
    const f = await dl;
    const size = f ? statSync(await f.path()).size : 0;
    if (f && process.env.TB_KEEP_EXPORT) copyFileSync(await f.path(), join(process.env.TB_KEEP_EXPORT, `${host}.html`));
    step("export .html", size > 10000, f ? `${Math.round(size / 1024)} KB` : "no download");
    await page.evaluate(() => document.querySelector('#tracebug-quick-bug-modal [data-action="close"]')?.click()).catch(() => {});
    await sleep(600);

    // ── Site Audit ──
    const a = await combo({ type: "TB_RUN_AUDIT", tabId: await tabIdFor(new URL(page.url()).host) });
    const scored = await page.waitForSelector("#tracebug-audit-panel .tb-au-score", { timeout: 60000 }).then(() => true, () => false);
    const score = scored ? await page.evaluate(() => (/(\d{1,3})\s*\/100/.exec(document.querySelector("#tracebug-audit-panel")?.textContent || "") || [])[1] || "?") : "";
    step("site audit", a.ok && scored, scored ? `score ${score}` : (a.error || "no score in 60 s"));
    await page.evaluate(() => document.querySelector('#tracebug-audit-panel [data-tb-au="close"]')?.click()).catch(() => {});

    // ── Screenshot (the popup's Screenshot: TB_CAPTURE_NOW) ──
    await page.goto(s.url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    // A real user screenshots the tab they're looking at; clicks above may have
    // opened an ad in another tab, so put this one in front (and close strays).
    for (const p of ctx.pages()) if (p !== page && !/^chrome-extension:/.test(p.url())) await p.close().catch(() => {});
    await page.bringToFront();
    await sleep(2000);
    const sc = await combo({ type: "TB_CAPTURE_NOW", tabId: await tabIdFor(host) });
    const shotModal = await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 20000 }).then(() => true, () => false);
    const shots = shotModal ? await page.evaluate(() => (/(\d+)\s+screenshots?\s+attached/.exec(document.querySelector("#tracebug-quick-bug-modal")?.textContent || "") || [])[1] || "0") : "0";
    const toast = await page.evaluate(() => [...document.querySelectorAll("#tracebug-root [class*=toast], #tracebug-root [role=status]")].map((t) => t.textContent.trim()).filter(Boolean).join(" | ")).catch(() => "");
    step("screenshot", sc.ok && shotModal && Number(shots) > 0, sc.error || `${shots} attached${toast ? " · toast: " + toast.slice(0, 120) : ""}`);
    await page.evaluate(() => document.querySelector('#tracebug-quick-bug-modal [data-action="close"]')?.click()).catch(() => {});
    await sleep(600);

    // ── Video across a page change ──
    if (s.video) {
      await page.goto(s.url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
      await sleep(2000);
      const v = await combo({ type: "TB_START_RECORDING", tabId: await tabIdFor(host), video: true, surfaceMode: "tab" });
      const rec = await page.waitForSelector("#tracebug-recording-hud", { timeout: 15000 }).then(() => true, () => false);
      if (!step("video starts", v.ok && rec, v.error || (rec ? "" : "no HUD"))) return r;
      await sleep(4500);
      // A different page on the same site, mid-recording.
      const target = await page.evaluate((o) => [...document.querySelectorAll("a[href]")].map((a) => a.href)
        .find((h) => h.startsWith(o) && !h.includes("#") && h !== location.href) || "", origin);
      if (target) await page.goto(target, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
      await sleep(4000);
      const hudBack = await page.waitForSelector('#tracebug-recording-hud [data-tb-hud="stop"]', { timeout: 10000 }).then(() => true, () => false);
      step("recording continues after a page change", hudBack, target ? `moved to ${new URL(target).pathname}` : "no same-site link");
      if (hudBack) {
        await page.click('#tracebug-recording-hud [data-tb-hud="stop"]');
        await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 20000 }).catch(() => {});
        await sleep(2500);
        const vid = await page.evaluate(() => ({
          video: !!document.querySelector("#tracebug-quick-bug-modal #tb-qb-video, #tracebug-quick-bug-modal .tb-qb-player-iframe"),
          aside: !!document.querySelector("#tracebug-quick-bug-modal [data-tb-unattached]"),
        }));
        step("the ticket has the video (or offers it)", vid.video || vid.aside, vid.video ? "attached" : vid.aside ? "offered (started before this capture)" : "missing");
      } else {
        // HUD gone: is the recording still running, or lost? Ask the worker.
        const st = await sw.evaluate(async () => { try { const d = await chrome.storage.local.get(["tb_rec_meta_v2"]); return d.tb_rec_meta_v2 ? "a finished recording is stored" : "no stored recording"; } catch { return "?"; } });
        r.notes.push(`after page change: ${st}`);
      }
    }
  } catch (e) {
    step("run", false, String(e && e.message || e).slice(0, 120));
  } finally {
    r.ourErrors = [...new Set(r.ourErrors)];
    if (r.ourErrors.length) r.steps["no TraceBug errors"] = "FAIL"; else r.steps["no TraceBug errors"] = "pass";
    await page.close().catch(() => {});
  }
  return r;
}

const results = [];
for (const s of sites) {
  const t0 = Date.now();
  const r = await runSite(s);
  r.seconds = Math.round((Date.now() - t0) / 1000);
  results.push(r);
  const fails = Object.entries(r.steps).filter(([, v]) => v === "FAIL").map(([k]) => k);
  console.log(`${fails.length ? "FAIL" : "PASS"}  ${s.url}${fails.length ? " — " + fails.join(", ") : ""}`);
  console.log(`      ${r.notes.join(" · ") || "—"}`);
  if (r.ourErrors.length) console.log(`      TraceBug errors: ${r.ourErrors.join(" / ")}`);
}
await ctx.close();

const out = outDir();
writeFileSync(join(out, "real-sites.json"), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
const cols = [...new Set(results.flatMap((r) => Object.keys(r.steps)))];
const md = [
  `# Real-site reliability — ${new Date().toISOString().slice(0, 10)}`, "",
  `| Group | Site | ${cols.join(" | ")} |`, `|---|---|${cols.map(() => "---").join("|")}|`,
  ...results.map((r) => `| ${r.group} | ${new URL(r.site).host}${new URL(r.site).pathname} | ${cols.map((c) => r.steps[c] === "FAIL" ? "**FAIL**" : r.steps[c] === "pass" ? "ok" : "–").join(" | ")} |`),
  "", "## Notes", "",
  ...results.map((r) => `- **${new URL(r.site).host}**: ${r.notes.join("; ") || "—"}${r.ourErrors.length ? ` · TraceBug errors: ${r.ourErrors.join(" / ")}` : ""}`),
].join("\n");
writeFileSync(join(out, "real-sites.md"), md);
const failed = results.filter((r) => Object.values(r.steps).includes("FAIL")).length;
console.log(`\n${results.length - failed}/${results.length} sites passed every step — e2e/output/real-sites.md`);
