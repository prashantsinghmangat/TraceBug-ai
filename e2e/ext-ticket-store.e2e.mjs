// Run: node e2e/ext-ticket-store.e2e.mjs   (headless; needs `npx playwright install chromium`)
//
// ADR 011 in a real extension: saved tickets live in the extension's own
// IndexedDB, written only by the worker.
//
// What must be true:
//   • Save Ticket on site A and on site B each land in the store, and the
//     button says "Saved" only after that
//   • an extension page (options.html) sees both sites; a page sees only its own
//   • site A can't read, list or delete site B's tickets, even if it asks for B
//   • a page can't save as another site, and an extension page can't save at all
//   • the Saved Tickets popover lists a ticket that exists only in the store,
//     and Open, Export and Delete work on it
//   • a refused write keeps the capture on the page and doesn't say "Saved"
//   • an unreachable store falls back to saving on the page (as before 2.0)
import { chromium } from "playwright";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withGrantedHostAccess } from "./ext-host-access.mjs";
import { extensionLaunchOptions, EXT_SRC_DIR, EXT_DIST_DIR } from "./paths.mjs";

const EXT = withGrantedHostAccess(EXT_SRC_DIR, "ticket-store");
// localhost and 127.0.0.1 are different origins: two sites, no DNS.
const A_PORT = 4231, B_PORT = 4232;
const A = `http://localhost:${A_PORT}`, B = `http://127.0.0.1:${B_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const html = (label) => `<!DOCTYPE html><html><head><title>${label}</title></head><body>
<h1>${label}</h1><button id="b">Button ${label}</button><button id="c">Second ${label}</button>
<script>document.getElementById('b').addEventListener('click',function(){console.error('${label} broke');});</script>
</body></html>`;
const serve = (label) => createServer((_q, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html(label)); });
const sA = serve("SITE-A"), sB = serve("SITE-B");
await new Promise((r) => sA.listen(A_PORT, r));
await new Promise((r) => sB.listen(B_PORT, r));

const ctx = await chromium.launchPersistentContext(
  mkdtempSync(join(tmpdir(), "tb-ticket-store-e2e-")),
  extensionLaunchOptions([`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]),
);

let failures = 0, passes = 0;
const check = (name, ok, extra = "") => {
  if (ok) passes++; else failures++;
  if (!ok) console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`);
};
const total = () => `${passes}/${passes + failures} checks passed`;

// Firefox can't be driven here (Playwright loads no Firefox extensions). What
// can be checked: its event page loads the store before the worker code.
const FF_MANIFEST = join(EXT_DIST_DIR, "..", "firefox", "manifest.json");
if (existsSync(FF_MANIFEST)) {
  const scripts = JSON.parse(readFileSync(FF_MANIFEST, "utf8")).background?.scripts || [];
  const at = scripts.indexOf("ticket-store.js");
  check("the Firefox build loads ticket-store.js before background.js", at !== -1 && at < scripts.indexOf("background.js"), JSON.stringify(scripts));
  check("the Firefox build packages ticket-store.js", existsSync(join(EXT_DIST_DIR, "..", "firefox", "ticket-store.js")));
}

let sw = ctx.serviceWorkers()[0];
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;

/** Replay the worker's injection after a navigation. */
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

/** A raw request over the page bridge, as any script on the site could send. */
const pageRpc = (page, type, data) => page.evaluate(({ type, data }) => new Promise((resolve) => {
  const id = "e2e_" + Math.random().toString(36).slice(2);
  const onRes = (e) => {
    if (!e.detail || e.detail.id !== id) return;
    window.removeEventListener("tracebug-rec-response", onRes);
    resolve({ result: e.detail.result, error: e.detail.error });
  };
  window.addEventListener("tracebug-rec-response", onRes);
  window.dispatchEvent(new CustomEvent("tracebug-rec-request", { detail: { id, type, data } }));
  setTimeout(() => resolve({ result: null, error: "timeout" }), 10000);
}), { type, data });

/** Capture a little, open the ticket with the shortcut, title it, Save. */
async function captureAndSave(page, title) {
  await page.click("#b");
  await sleep(300);
  await page.click("#c");
  await sleep(400);
  await page.keyboard.press("Control+Shift+KeyB");
  await page.waitForSelector("#tracebug-quick-bug-modal", { timeout: 8000 });
  await sleep(700);
  await page.fill("#tb-qb-title", title);
  await sleep(200);
  await page.click('#tracebug-quick-bug-modal [data-action="save-ticket"]');
  await sleep(1500);
  return page.evaluate(() => {
    const btn = document.querySelector('#tracebug-quick-bug-modal [data-action="save-ticket"]');
    const sessions = JSON.parse(localStorage.getItem("tracebug_sessions") || "[]");
    return {
      saved: !!btn && btn.classList.contains("tb-qb-btn-saved"),
      modalText: document.getElementById("tracebug-root")?.textContent || "",
      local: sessions.map((s) => ({ id: s.sessionId, title: s.title, saved: !!s.saved, inStore: !!s.inStore })),
    };
  });
}

const closeModal = async (page) => {
  await page.evaluate(() => {
    const m = document.getElementById("tracebug-quick-bug-modal");
    m?.querySelector('[data-action="close"]')?.click();
  });
  await sleep(500);
};

const popover = (page) => page.evaluate(() => {
  const pop = document.querySelector('[data-tracebug="offline-tickets-pop"]');
  return pop ? pop.textContent || "" : null;
});

const toggleTickets = async (page) => {
  await page.evaluate(() => document.getElementById("tracebug-toolbar-tickets-btn")?.click());
  await sleep(1200);
};

try {
  // ── Save on two sites ──────────────────────────────────────────────────
  const pA = await ctx.newPage();
  await pA.goto(`${A}/`, { waitUntil: "load" });
  await inject(pA, `${A}/*`);
  const savedA = await captureAndSave(pA, "Ticket from A");
  check("Save on site A says Saved", savedA.saved, JSON.stringify(savedA.local));
  const aLocal = savedA.local.find((s) => s.title === "Ticket from A");
  check(
    "site A keeps only a working copy (inStore, not saved) in its localStorage",
    !!aLocal && aLocal.inStore && !aLocal.saved,
    JSON.stringify(savedA.local),
  );
  const idA = aLocal?.id;
  await closeModal(pA);

  const pB = await ctx.newPage();
  await pB.goto(`${B}/`, { waitUntil: "load" });
  await inject(pB, `${B}/*`);
  const savedB = await captureAndSave(pB, "Ticket from B");
  check("Save on site B says Saved", savedB.saved, JSON.stringify(savedB.local));
  const idB = savedB.local.find((s) => s.title === "Ticket from B")?.id;
  await closeModal(pB);

  // ── An extension page sees both sites ──────────────────────────────────
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html`, { waitUntil: "load" });
  const extRpc = (type, data) => opt.evaluate(({ type, data }) => chrome.runtime.sendMessage({ type, data }), { type, data });
  const all = await extRpc("tb:tickets:list", {});
  const allIds = (all.tickets || []).map((t) => t.id);
  check("options.html lists tickets from both sites", all.ok && allIds.includes(idA) && allIds.includes(idB), JSON.stringify(all));
  const metaA = (all.tickets || []).find((t) => t.id === idA);
  check("each ticket records its site", metaA?.origin === A, JSON.stringify(metaA && metaA.origin));
  check("the stored title is the one typed", metaA?.title === "Ticket from A", JSON.stringify(metaA && metaA.title));
  const onlyB = await extRpc("tb:tickets:list", { origin: B });
  check("an extension page can narrow the list to one site", onlyB.ok && onlyB.tickets.map((t) => t.id).join() === idB, JSON.stringify(onlyB));
  const fullA = await extRpc("tb:tickets:get", { id: idA });
  check("an extension page can read a full ticket", fullA.ok && fullA.ticket?.sessionId === idA && (fullA.ticket.events || []).length > 0,
    JSON.stringify({ ok: fullA.ok, code: fullA.code }));
  const extSave = await extRpc("tb:tickets:save", { ticket: { sessionId: "ext_forged", events: [] } });
  check("an extension page can't save tickets", !extSave.ok && extSave.code === "rejected", JSON.stringify(extSave));

  // ── Site A can't reach site B's tickets ────────────────────────────────
  const listA = await pageRpc(pA, "tb:tickets:list", {});
  const listAIds = (listA.result?.tickets || []).map((t) => t.id);
  check("site A lists only its own tickets", listAIds.includes(idA) && !listAIds.includes(idB), JSON.stringify(listAIds));
  const askForB = await pageRpc(pA, "tb:tickets:list", { origin: B });
  check("site A asking for site B's list still gets only its own",
    !(askForB.result?.tickets || []).some((t) => t.id === idB), JSON.stringify(askForB.result));
  const getB = await pageRpc(pA, "tb:tickets:get", { id: idB });
  check("site A can't read site B's ticket", getB.result && !getB.result.ok && getB.result.code === "not_found", JSON.stringify(getB));
  const delB = await pageRpc(pA, "tb:tickets:delete", { id: idB });
  check("site A can't delete site B's ticket", delB.result && !delB.result.ok, JSON.stringify(delB));
  const overwriteB = await pageRpc(pA, "tb:tickets:save", { ticket: { sessionId: idB, title: "hijack", events: [] } });
  check("site A can't overwrite site B's ticket by id", overwriteB.result && !overwriteB.result.ok && overwriteB.result.code === "conflict",
    JSON.stringify(overwriteB));
  const forgedOrigin = await pageRpc(pA, "tb:tickets:save", { origin: B, ticket: { sessionId: "forged_1", events: [] } });
  const afterForge = await extRpc("tb:tickets:list", { origin: B });
  check("a page can't save as another site",
    forgedOrigin.result?.ok === true ? !afterForge.tickets.some((t) => t.id === "forged_1") : true,
    JSON.stringify({ forgedOrigin, afterForge: afterForge.tickets.map((t) => t.id) }));
  if (forgedOrigin.result?.ok) await pageRpc(pA, "tb:tickets:delete", { id: "forged_1" });
  const stillB = await extRpc("tb:tickets:get", { id: idB });
  check("site B's ticket is untouched", stillB.ok && stillB.ticket.title === "Ticket from B", JSON.stringify(stillB.ticket && stillB.ticket.title));
  const usageA = await pageRpc(pA, "tb:tickets:usage", {});
  check("usage on site A counts only site A", usageA.result?.ok && usageA.result.count === 1, JSON.stringify(usageA.result));

  // ── The popover: a ticket that exists only in the store ────────────────
  // Clear the page's own copy so Open, Export and Delete must go to the store.
  await pA.evaluate(() => localStorage.removeItem("tracebug_sessions"));
  await pA.reload({ waitUntil: "load" });
  await inject(pA, `${A}/*`);
  await sleep(800);
  await toggleTickets(pA);
  const popText = await popover(pA);
  check("the popover lists the stored ticket", !!popText && popText.includes("Ticket from A"), JSON.stringify(popText && popText.slice(0, 200)));
  check("the popover says where tickets are kept", !!popText && /TraceBug's storage/.test(popText), JSON.stringify(popText && popText.slice(0, 300)));
  check("the popover doesn't list site B's ticket", !!popText && !popText.includes("Ticket from B"));

  // Open
  await pA.evaluate(() => {
    const pop = document.querySelector('[data-tracebug="offline-tickets-pop"]');
    [...pop.querySelectorAll("button")].find((b) => b.textContent === "Open")?.click();
  });
  await pA.waitForSelector("#tracebug-quick-bug-modal", { timeout: 8000 }).catch(() => {});
  await sleep(900);
  const opened = await pA.evaluate(() => ({
    modal: !!document.getElementById("tracebug-quick-bug-modal"),
    title: document.getElementById("tb-qb-title")?.value || "",
    savedBtn: !!document.querySelector('#tracebug-quick-bug-modal [data-action="save-ticket"].tb-qb-btn-saved'),
  }));
  check("Open shows the stored ticket in the modal", opened.modal && opened.title === "Ticket from A", JSON.stringify(opened));
  check("an opened stored ticket shows as Saved", opened.savedBtn, JSON.stringify(opened));
  await closeModal(pA);

  // Export
  await toggleTickets(pA);
  const dl = pA.waitForEvent("download", { timeout: 10000 }).catch(() => null);
  await pA.evaluate(() => {
    const pop = document.querySelector('[data-tracebug="offline-tickets-pop"]');
    [...pop.querySelectorAll("button")].find((b) => b.textContent === "Export")?.click();
  });
  const got = await dl;
  check("Export downloads a replay of the stored ticket", !!got && /\.html$/i.test(got.suggestedFilename()), got ? got.suggestedFilename() : "no download");

  // Delete (two clicks)
  const clickDelete = () => pA.evaluate(() => {
    const pop = document.querySelector('[data-tracebug="offline-tickets-pop"]');
    [...pop.querySelectorAll("button")].find((b) => b.textContent === "Delete" || b.textContent === "Sure?")?.click();
  });
  if ((await popover(pA)) === null) await toggleTickets(pA);
  await clickDelete();
  await sleep(200);
  await clickDelete();
  await sleep(1500);
  const afterDel = await popover(pA);
  check("Delete removes it from the popover", afterDel !== null && !afterDel.includes("Ticket from A"), JSON.stringify(afterDel && afterDel.slice(0, 200)));
  const storeAfterDel = await extRpc("tb:tickets:list", {});
  const idsAfterDel = storeAfterDel.tickets.map((t) => t.id);
  check("Delete removes it from the store, and only it", !idsAfterDel.includes(idA) && idsAfterDel.includes(idB), JSON.stringify(idsAfterDel));
  await pA.evaluate(() => document.querySelector('[data-tracebug="offline-tickets-pop"]')?._tbClose?.());

  // ── A refused write keeps the capture on the page ──────────────────────
  // The worker resolves handleTicketMessage by name on each message, so
  // replacing the global swaps the store's answer for this run only.
  await sw.evaluate(() => {
    globalThis.__tbRealTicketHandler = globalThis.handleTicketMessage;
    globalThis.handleTicketMessage = async () => ({ ok: false, code: "write_failed", error: "Simulated write failure." });
  });
  const refused = await captureAndSave(pA, "Refused ticket");
  // The typed title reaches localStorage only on a successful save, so find
  // the capture itself: the one session on this page since the reload.
  const refusedLocal = refused.local.find((s) => !s.saved && !s.inStore);
  check("a refused write does not say Saved", !refused.saved, JSON.stringify(refused.local));
  check("a refused write tells the user", /Could not save/.test(refused.modalText), JSON.stringify(refused.modalText.slice(-200)));
  check("the capture stays on the page, unsaved", refused.local.length === 1 && !!refusedLocal, JSON.stringify(refused.local));
  await closeModal(pA);

  // ── An unreachable store falls back to the page ────────────────────────
  // No reply at all reads as a dead extension (code "transport").
  await sw.evaluate(() => { globalThis.handleTicketMessage = async () => undefined; });
  const fallback = await captureAndSave(pA, "Fallback ticket");
  const fbLocal = fallback.local.find((s) => s.title === "Fallback ticket");
  check("an unreachable store still saves, on the page", fallback.saved && !!fbLocal && fbLocal.saved, JSON.stringify(fallback.local));
  await closeModal(pA);
  await sw.evaluate(() => { globalThis.handleTicketMessage = globalThis.__tbRealTicketHandler; });

  await toggleTickets(pA);
  const mixed = await popover(pA);
  check("the popover lists a ticket saved on the page as well", !!mixed && mixed.includes("Fallback ticket"), JSON.stringify(mixed && mixed.slice(0, 200)));

  // ── Migration: tickets saved on the page move into the store ───────────
  // The fallback ticket above is saved in site A's localStorage. The next
  // load moves it, and the page keeps only a working copy.
  const fbId = fbLocal?.id;
  await pA.reload({ waitUntil: "load" });
  await inject(pA, `${A}/*`);
  await sleep(2500);
  const afterMove = await extRpc("tb:tickets:list", { origin: A });
  check("on the next load, a ticket saved on the page moves into the store",
    afterMove.ok && afterMove.tickets.some((t) => t.id === fbId && t.title === "Fallback ticket"), JSON.stringify(afterMove.tickets?.map((t) => t.title)));
  const localAfterMove = await pA.evaluate((id) => JSON.parse(localStorage.getItem("tracebug_sessions") || "[]").find((s) => s.sessionId === id) || null, fbId);
  check("and the page keeps only a working copy of it", !!localAfterMove && localAfterMove.inStore === true && !localAfterMove.saved,
    JSON.stringify(localAfterMove && { saved: localAfterMove.saved, inStore: localAfterMove.inStore }));

  // A ticket saved before 2.0 on site B. The first load can't move it (the
  // store refuses): it must stay saved and listed. The next load moves it.
  const template = (await extRpc("tb:tickets:get", { id: idB })).ticket;
  const OLD_ID = "pre2_old_ticket_b";
  // Seed from a tab with no TraceBug in it: a running SDK would write its own
  // session cache back over this on unload (a real old ticket was written by
  // the SDK itself, so it never meets that).
  await pB.close();
  const pB2 = await ctx.newPage();
  await pB2.goto(`${B}/`, { waitUntil: "load" });
  await pB2.evaluate(({ t, id }) => {
    const sessions = JSON.parse(localStorage.getItem("tracebug_sessions") || "[]");
    sessions.push({ ...t, sessionId: id, title: "Old ticket from B", saved: true, inStore: undefined, updatedAt: Date.now() });
    localStorage.setItem("tracebug_sessions", JSON.stringify(sessions));
  }, { t: template, id: OLD_ID });
  await sw.evaluate(() => {
    globalThis.handleTicketMessage = async (m, s) => m.type === "tb:tickets:save"
      ? { ok: false, code: "write_failed", error: "Simulated write failure." }
      : globalThis.__tbRealTicketHandler(m, s);
  });
  await pB2.reload({ waitUntil: "load" });
  await inject(pB2, `${B}/*`);
  await sleep(2500);
  const oldLocal = () => pB2.evaluate((id) => JSON.parse(localStorage.getItem("tracebug_sessions") || "[]").find((s) => s.sessionId === id) || null, OLD_ID);
  const refusedMove = await oldLocal();
  check("a refused move keeps the old ticket saved on the page", !!refusedMove && refusedMove.saved === true && !refusedMove.inStore,
    JSON.stringify(refusedMove && { saved: refusedMove.saved, inStore: refusedMove.inStore }));
  await toggleTickets(pB2);
  const popB = await popover(pB2);
  check("and still lists it", !!popB && popB.includes("Old ticket from B"), JSON.stringify(popB && popB.slice(0, 200)));
  await pB2.evaluate(() => document.querySelector('[data-tracebug="offline-tickets-pop"]')?._tbClose?.());

  await sw.evaluate(() => { globalThis.handleTicketMessage = globalThis.__tbRealTicketHandler; });
  await pB2.reload({ waitUntil: "load" });
  await inject(pB2, `${B}/*`);
  await sleep(2500);
  const movedOld = await extRpc("tb:tickets:get", { id: OLD_ID });
  check("the next load moves it, with its content", movedOld.ok && movedOld.ticket.title === "Old ticket from B" &&
    (movedOld.ticket.events || []).length === (template.events || []).length && movedOld.meta.origin === B,
    JSON.stringify({ ok: movedOld.ok, code: movedOld.code, origin: movedOld.meta && movedOld.meta.origin }));
  const movedLocal = await oldLocal();
  // A working copy is unsaved, so the trim at capture start may already have
  // removed it (it keeps the two newest unsaved sessions). Either is fine; a
  // second saved copy on the page is not.
  check("and the page no longer holds it as saved (a working copy, or trimmed)", !movedLocal || (movedLocal.inStore === true && !movedLocal.saved),
    JSON.stringify(movedLocal && { saved: movedLocal.saved, inStore: movedLocal.inStore }));
  await toggleTickets(pB2);
  const popB2 = await popover(pB2);
  const listedOnce = popB2 ? popB2.split("Old ticket from B").length - 1 : 0;
  check("the popover lists it once, not twice", listedOnce === 1, JSON.stringify(popB2 && popB2.slice(0, 300)));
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
