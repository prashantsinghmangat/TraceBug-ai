// ── Home: saved tests (ADR 013) ────────────────────────────────────────────
// The list of tests saved from tickets ("Save as test"), and one test's page:
// rename, change or remove steps, mark a typed value as asked at each run,
// export as a Playwright test, delete, Replay (src/home/replay-ui.ts) and its runs.
//
// Step labels, names and values came from a web page: textContent and
// attributes only, never parsed as HTML.

import type { SavedTest, TestStep } from "../test-steps";
import { testCounts, hasActions, removeStep, editStepValue, startUrlOnSite, manualStep, insertStep, looksLikeSelector, testFromSession, type ManualKind } from "../test-steps";
import type { StoredSession, BugReport } from "../types";
import { playwrightFromTest, savedTestFilename, pickPrimaryFailure } from "../exporters/playwright-test";
import { send, h, announce, section, sectionHead, twoClick, safeHttpUrl, iconButton } from "./dom";
import { icon } from "./icons";
import { formatWhen, hostOf, testHash, captureHash } from "./model";
import { replayControls, runsSection, forgetAskedValues, canReplay } from "./replay-ui";
import { isLinkedTo } from "./verify";
import { verifyFixesPanel } from "./verify-ui";

declare const chrome: {
  permissions?: { request(p: { origins: string[] }): Promise<boolean> };
};

// ── Save as test on a capture ───────────────────────────────────────────────
// The capture page's "Save as test": the same steps the ticket's own Save as test
// would keep, saved as a new test, then its page opens to review them. When a
// test was already made from this capture, the button opens it instead.
export function saveAsTestButton(ticket: StoredSession, report: BugReport | null): HTMLElement {
  const slot = h("span", { class: "save-test-slot", "data-home": "save-test-slot" });
  const openLink = (id: string) => h("a", { class: "btn secondary", href: testHash(id), "data-action": "open-test-from-capture", title: "This capture is saved as a test" },
    icon("file"), h("span", { class: "btn-label", text: "Open test" }));
  const btn = iconButton(icon("plus"), "Save as test", { class: "secondary", "data-action": "save-as-test", title: "Save these steps as a test you can replay" });
  slot.appendChild(btn);
  void send<{ tests: SavedTest[] }>("tb:tests:list", {}).then((res) => {
    const made = res.ok ? (res.tests || []).find((t) => t.fromSessionId === ticket.sessionId) : null;
    if (made && btn.isConnected) slot.replaceChildren(openLink(made.id));
  });
  btn.addEventListener("click", async () => {
    let failure: ReturnType<typeof pickPrimaryFailure> | undefined;
    try { failure = report ? pickPrimaryFailure(report) : undefined; } catch { failure = undefined; }
    const test = testFromSession(ticket, Date.now(), failure);
    if (!test) { announce("This capture has no clicks or typing to replay."); btn.title = "This capture has no clicks or typing to replay"; btn.disabled = true; return; }
    btn.disabled = true;
    const res = await send<{ test: SavedTest }>("tb:tests:save", { create: true, test });
    if (!res.ok) { btn.disabled = false; announce(res.error || "Couldn't save the test."); btn.title = res.error || "Couldn't save the test"; return; }
    announce("Saved as a test");
    location.hash = testHash(res.test.id);
  });
  return slot;
}

// ── Tests linked to a ticket (the ticket's Info tab in Home) ────────────────
// The test made from this capture, and any test the tester linked to it
// ("ticket 1121 has test Checkout"). Links are kept on the test (ticketIds) and
// only Home can change them. Tests of the ticket's own site only.
export function linkedTestsSection(ticketId: string, origin: string): HTMLElement {
  const list = h("ul", { class: "linked-list", "data-home": "linked-tests" });
  const note = h("p", { class: "muted", "data-home": "linked-tests-note" });
  const pick = h("select", { "data-home": "link-test-pick", "aria-label": "Saved test to link" }) as HTMLSelectElement;
  const linkBtn = iconButton(icon("plus"), "Link test", { class: "secondary", "data-action": "link-test" });
  const row = h("div", { class: "add-step-row", "data-home": "link-test-row" }, pick, linkBtn);
  // Verify fixes for this one ticket: replay its linked tests, one verdict (PLAN-verify-fixes.md).
  const verifyRow = h("div", { "data-home": "ticket-verify" });
  const sec = section("Tests", list, note, verifyRow, row);
  sec.setAttribute("data-home", "ticket-tests");

  const setLinks = async (testId: string, link: boolean) => {
    const got = await send<{ test: SavedTest }>("tb:tests:get", { id: testId });
    if (!got.ok) { announce(got.error || "Couldn't read the test."); return; }
    const ids = (got.test.ticketIds || []).filter((x) => x !== ticketId);
    if (link) ids.push(ticketId);
    const r = await send("tb:tests:save", { test: { ...got.test, ticketIds: ids } });
    announce(r.ok ? (link ? "Test linked" : "Test unlinked") : (r.error || "Couldn't save the link."));
    await load();
  };

  const load = async () => {
    const res = await send<{ tests: SavedTest[] }>("tb:tests:list", { origin });
    const tests = res.ok ? res.tests || [] : [];
    const linked = tests.filter((t) => isLinkedTo(t, ticketId));
    list.textContent = "";
    for (const t of linked) {
      const byLink = (t.ticketIds || []).includes(ticketId);
      const unlink = byLink ? iconButton(icon("close", 14), `Unlink ${t.name}`, { class: "secondary small icon-only-sm", "data-action": "unlink-test", title: "Unlink this test" }, false) : null;
      unlink?.addEventListener("click", () => { void setLinks(t.id, false); });
      list.appendChild(h("li", { "data-test-id": t.id },
        h("a", { href: testHash(t.id), text: t.name }),
        h("span", { class: "muted", text: t.fromSessionId === ticketId ? " · saved from this capture" : " · linked" }),
        unlink));
    }
    note.textContent = linked.length ? "" : "No tests yet. Save this capture as a test, or link a test you already have.";
    note.hidden = !!linked.length;
    if (!verifyRow.querySelector('[data-home="verify-fixes"]')) {
      verifyRow.textContent = "";
      if (linked.length && canReplay()) {
        const v = h("button", { type: "button", class: "secondary small", "data-action": "ticket-verify-fix", title: "Replay this ticket's tests and say whether the fix holds" },
          `Verify the fix (${linked.length === 1 ? "1 test" : `${linked.length} tests`})`);
        v.addEventListener("click", () => { verifyRow.textContent = ""; verifyRow.appendChild(verifyFixesPanel([ticketId], { open: true })); });
        verifyRow.appendChild(v);
      }
    }
    const others = tests.filter((t) => !linked.includes(t));
    pick.textContent = "";
    others.forEach((t) => pick.appendChild(h("option", { value: t.id, text: t.name })));
    row.hidden = !others.length;
  };
  linkBtn.addEventListener("click", () => { if (pick.value) void setLinks(pick.value, true); });
  void load();
  return sec;
}

// ── Record a test ───────────────────────────────────────────────────────────
// Opens the start page in a new tab and starts an events-only capture there
// (worker: startTestRecording). Home has no activeTab grant on that tab, so
// it asks for access to that one site first, from the click; if the tester
// says no, the page still opens and they start the capture from the toolbar.
function recordPanel(): { button: HTMLButtonElement; panel: HTMLElement } {
  const button = iconButton(icon("record"), "Record a test", { "data-action": "record-test" });
  const panel = h("div", { class: "record-panel", "data-home": "record-panel" });
  const show = () => {
    panel.textContent = "";
    const url = h("input", { type: "url", class: "test-name-input", "data-home": "record-url", placeholder: "https://staging.example.com/login", "aria-label": "Start page", spellcheck: "false" }) as HTMLInputElement;
    const go = iconButton(icon("record"), "Start recording", { "data-action": "record-go" });
    const cancel = iconButton(icon("close"), "Cancel", { class: "secondary", "data-action": "record-cancel" });
    const msg = h("p", { class: "muted", "data-home": "record-msg", role: "status" });
    cancel.addEventListener("click", () => { panel.textContent = ""; button.disabled = false; });
    const submit = async () => {
      let u: URL;
      try { u = new URL(url.value.trim()); } catch { msg.textContent = "Enter the full address, starting with https://."; return; }
      if (u.protocol !== "https:" && u.protocol !== "http:") { msg.textContent = "Recording works on http(s) pages only."; return; }
      // First await of the click: Chrome needs the gesture for the prompt.
      let granted = false;
      try { granted = chrome.permissions ? await chrome.permissions.request({ origins: [u.origin + "/*"] }) : false; } catch { granted = false; }
      go.disabled = true;
      const r = await send<{ started: boolean }>("tb:tests:record", { url: u.href });
      go.disabled = false;
      if (!r.ok) { msg.textContent = r.error || "Couldn't open the page."; return; }
      msg.textContent = r.started
        ? "Recording in the new tab. Click through the flow, press Check on the recording bar for what the page should show, then Stop and choose Save as test in the ticket."
        : `The page is open in a new tab${granted ? "" : " (TraceBug wasn't allowed on that site)"}. Click the TraceBug icon there, choose Events only and Capture Bug; when you stop, choose Save as test in the ticket.`;
      announce(r.started ? "Recording started in a new tab" : "Page opened in a new tab");
    };
    go.addEventListener("click", () => { void submit(); });
    url.addEventListener("keydown", (e) => { if (e.key === "Enter") void submit(); });
    panel.appendChild(h("div", { class: "card replay-prerun", "data-home": "record-form" },
      h("p", { class: "muted", text: "TraceBug opens the page in a new tab and starts recording clicks and typing (no video). It asks once for access to that site." }),
      h("label", { class: "replay-ask" }, h("span", { text: "Start page" }), url),
      h("div", { class: "test-edit-actions" }, go, cancel),
      msg));
    button.disabled = true;
    url.focus();
  };
  button.addEventListener("click", show);
  return { button, panel };
}

function countsText(t: SavedTest): string {
  const c = testCounts(t.steps);
  const parts = [`${c.steps} step${c.steps === 1 ? "" : "s"}`, `${c.checks} check${c.checks === 1 ? "" : "s"}`];
  if (c.asked) parts.push(`${c.asked} asked at run`);
  return parts.join(" · ");
}

function lastRunText(t: SavedTest): string {
  const r = t.lastRun;
  if (!r) return "Not run yet";
  const when = formatWhen(r.startedAt, Date.now());
  if (r.result === "passed") return `${t.steps.some((s) => s.kind === "assert") ? "Passed" : "Passed (no checks)"} · ${when}`;
  if (r.result === "failed") return `Failed${typeof r.failedStep === "number" ? ` at step ${r.failedStep + 1}` : ""} · ${when}`;
  return `${r.result === "stopped" ? "Stopped" : "Couldn't finish"} · ${when}`;
}

function pathOf(url: string): string {
  try { const u = new URL(url); return u.pathname + u.search; } catch { return url; }
}

function loading(content: HTMLElement, head: HTMLElement): void {
  content.textContent = "";
  content.appendChild(head);
  content.appendChild(h("p", { class: "muted", text: "Loading…" }));
}

// ── The list ────────────────────────────────────────────────────────────────
export async function renderTests(content: HTMLElement, isCurrent: () => boolean): Promise<void> {
  const head = sectionHead("Tests", canReplay() ? "Recordings you saved as tests. Replay one after a fix to see that it still works. Tests stay in this browser." : "Recordings you saved as tests. Export one as a Playwright test to run it after a fix. Tests stay in this browser.");
  const rec = recordPanel();
  head.appendChild(h("div", { class: "actions test-actions" }, rec.button));
  head.appendChild(rec.panel);
  loading(content, head);
  const res = await send<{ tests: SavedTest[] }>("tb:tests:list", {});
  if (!isCurrent()) return;
  content.textContent = "";
  content.appendChild(head);
  if (!res.ok) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "tests-error" },
      h("h2", { text: "Couldn't load your tests" }), h("p", { text: res.error || "Reload the page to try again." })));
    return;
  }
  const tests = Array.isArray(res.tests) ? res.tests : [];
  if (!tests.length) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "tests-empty" },
      h("h2", { text: "No tests yet" }),
      h("p", { text: "Press Record a test above, or capture a bug with Events only from the toolbar. Click through it and press Check on the recording bar for what the page should show. Then choose Save as test in the ticket." })));
    return;
  }
  const ul = h("ul", { class: "audit-list", "data-home": "test-list" });
  for (const t of tests) ul.appendChild(testCard(t, () => { void renderTests(content, isCurrent); }));
  content.appendChild(ul);
}

function testCard(t: SavedTest, onDeleted: () => void): HTMLElement {
  const result = t.lastRun?.result;
  const badge = h("span", {
    class: `chip test-result${result === "passed" ? " s-good" : result === "failed" || result === "error" ? " s-poor" : ""}`,
    "data-home": "test-last-run", text: lastRunText(t),
  });
  const open = h("a", { class: "btn secondary small-btn", href: testHash(t.id), "data-action": "open-test" }, icon("file"), h("span", { class: "btn-label", text: "Open" }));
  const del = iconButton(icon("trash"), "Delete", { class: "secondary small", "data-action": "delete-test" }, false);
  twoClick(del, "Click again to delete", async () => {
    const r = await send("tb:tests:delete", { id: t.id });
    announce(r.ok ? "Test deleted" : "Couldn't delete it");
    if (r.ok) { forgetAskedValues(t.id); onDeleted(); }
  });
  return h("li", { class: "card audit test", "data-id": t.id },
    h("div", { class: "audit-body" },
      h("div", { class: "audit-place" }, h("a", { class: "test-name", href: testHash(t.id), text: t.name })),
      h("div", { class: "capture-meta", text: `${hostOf(t.origin)}${pathOf(t.startUrl)} · ${countsText(t)} · saved ${formatWhen(t.updatedAt || t.createdAt || 0, Date.now())}` }),
      h("div", { class: "chips" }, badge)),
    h("div", { class: "audit-actions" }, open, del));
}

// ── One test ────────────────────────────────────────────────────────────────
export async function renderTest(content: HTMLElement, id: string, isCurrent: () => boolean): Promise<void> {
  const back = h("a", { class: "back", href: "#tests", "data-action": "back-to-tests", text: "← All tests" });
  content.textContent = "";
  content.appendChild(back);
  content.appendChild(h("p", { class: "muted", text: "Loading…" }));
  const res = await send<{ test: SavedTest }>("tb:tests:get", { id });
  // Link the capture only while its ticket is still saved.
  const ticket = res.ok && res.test.fromSessionId ? await send("tb:tickets:get", { id: res.test.fromSessionId }) : null;
  if (!isCurrent()) return;
  content.textContent = "";
  content.appendChild(back);
  if (!res.ok) {
    content.appendChild(h("div", { class: "card empty-state", "data-home": "test-missing" },
      h("h1", { text: "Test not found", tabindex: "-1", id: "pageTitle" }),
      h("p", { text: "It may have been deleted in another tab." })));
    return;
  }
  const saved = res.test;
  let draft: SavedTest = { ...saved, steps: [...saved.steps] };
  const head = sectionHead(saved.name, `${hostOf(saved.origin)}${pathOf(saved.startUrl)} · ${lastRunText(saved)}`);
  content.appendChild(head);

  // Actions
  const exportBtn = iconButton(icon("download"), "Export Playwright test", { class: "secondary", "data-action": "export-test-spec" });
  exportBtn.addEventListener("click", () => {
    const spec = playwrightFromTest(draft);
    if (!spec) { announce("Nothing to export: the test has no actions"); return; }
    const a = h("a", { href: URL.createObjectURL(new Blob([spec], { type: "text/plain;charset=utf-8" })), download: savedTestFilename(draft) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    announce(`${savedTestFilename(draft)} downloaded. Run it with: npx playwright test`);
  });
  const del = iconButton(icon("trash"), "Delete test", { class: "secondary", "data-action": "delete-test" }, false);
  twoClick(del, "Click again to delete", async () => {
    const r = await send("tb:tests:delete", { id: saved.id });
    announce(r.ok ? "Test deleted" : "Couldn't delete it");
    if (r.ok) { forgetAskedValues(saved.id); location.hash = "#tests"; }
  });
  const site = safeHttpUrl(saved.startUrl);
  const openSite = site ? h("a", { class: "btn secondary", href: site, target: "_blank", rel: "noopener noreferrer", "data-action": "open-test-site", title: "Open start page", "aria-label": "Open start page" }, icon("external"), h("span", { class: "sr-only", text: "Open start page" })) : null;
  openSite?.classList.add("icon-only");
  const fromCapture = saved.fromSessionId && ticket?.ok
    ? h("a", { class: "btn secondary", href: captureHash(saved.fromSessionId), "data-action": "open-test-capture" }, icon("file"), h("span", { class: "btn-label", text: "Original capture" }))
    : null;
  // A recorded test whose capture has no ticket yet: open the ticket in the tab it was recorded in.
  const makeTicket = saved.fromSessionId && !ticket?.ok
    ? iconButton(icon("file"), "Save as ticket", { class: "secondary", "data-action": "test-save-as-ticket" })
    : null;
  makeTicket?.addEventListener("click", async () => {
    makeTicket.disabled = true;
    const r = await send("tb:tests:open-ticket", { id: saved.id });
    makeTicket.disabled = false;
    announce(r.ok ? "The ticket is open in the tab you recorded in" : (r.error || "Couldn't open the ticket"));
  });
  const redraw = () => { if (isCurrent()) void renderTest(content, id, isCurrent); };
  const replay = replayControls(saved, () => dirty(), isCurrent, redraw);
  head.appendChild(h("div", { class: "actions test-actions" }, replay.button, exportBtn, makeTicket, openSite, fromCapture, del));
  if (replay.button) head.appendChild(h("p", { class: "muted replay-note", text: "Replay runs the steps for real in its own tab (one tab, reused; closed when the run passes). While it runs, Chrome shows “TraceBug started debugging this browser” at the top of every tab: that is Chrome's own notice and it can't be limited to one tab. TraceBug controls only the Replay tab, and the notice goes away when the run ends. Cancel on it stops the run." }));
  head.appendChild(replay.panel);

  // Name
  const nameInput = h("input", { type: "text", class: "test-name-input", maxlength: "120", "aria-label": "Test name", "data-home": "test-name" }) as HTMLInputElement;
  nameInput.value = saved.name;
  const startInput = h("input", { type: "text", class: "test-name-input", maxlength: "2000", spellcheck: "false", "aria-label": "Start page", "data-home": "test-start" }) as HTMLInputElement;
  startInput.value = saved.startUrl;
  const startUrl = () => startUrlOnSite(startInput.value, saved.origin);

  // Steps
  const ol = h("ol", { class: "test-steps", "data-home": "test-steps" });
  const sum = h("p", { class: "muted", "data-home": "test-counts" });
  const saveBtn = iconButton(icon("check"), "Save changes", { "data-action": "save-test-edits" });
  const discardBtn = iconButton(icon("close"), "Discard", { class: "secondary", "data-action": "discard-test-edits" });
  const err = h("p", { class: "warn-text", role: "alert", hidden: true });

  const dirty = () => JSON.stringify({ n: nameInput.value.trim(), u: startInput.value.trim(), s: draft.steps }) !== JSON.stringify({ n: saved.name, u: saved.startUrl, s: saved.steps });
  const sync = () => {
    sum.textContent = countsText(draft);
    const can = dirty() && hasActions(draft.steps) && !!nameInput.value.trim() && !!startUrl();
    saveBtn.disabled = !can;
    discardBtn.disabled = !dirty();
    startInput.setAttribute("aria-invalid", startUrl() ? "false" : "true");
    saveBtn.title = !hasActions(draft.steps) ? "Keep at least one click, typed value or choice"
      : !startUrl() ? `The start page must be on ${saved.origin}` : "";
  };

  const renderSteps = () => {
    ol.textContent = "";
    draft.steps.forEach((s, i) => ol.appendChild(stepRow(s, i, {
      remove: () => { draft = { ...draft, steps: removeStep(draft.steps, i) }; renderSteps(); },
      value: (v) => { draft = { ...draft, steps: editStepValue(draft.steps, i, { value: v }) }; refreshLabel(i); sync(); },
      ask: (on) => { draft = { ...draft, steps: editStepValue(draft.steps, i, on ? { askAtRun: true } : { askAtRun: false, value: "" }) }; renderSteps(); },
    })));
    sync();
  };
  const refreshLabel = (i: number) => {
    const el = ol.children[i]?.querySelector<HTMLElement>(".test-step-label");
    if (el) el.textContent = draft.steps[i].label;
  };

  nameInput.addEventListener("input", sync);
  startInput.addEventListener("input", sync);
  discardBtn.addEventListener("click", () => {
    draft = { ...saved, steps: [...saved.steps] };
    nameInput.value = saved.name;
    startInput.value = saved.startUrl;
    err.hidden = true;
    renderSteps();
  });
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    err.hidden = true;
    const r = await send<{ test: SavedTest }>("tb:tests:save", { test: { ...draft, name: nameInput.value.trim(), startUrl: startUrl() || saved.startUrl } });
    if (!r.ok) {
      err.hidden = false;
      err.textContent = `Couldn't save: ${r.error || "try again"}`;
      sync();
      return;
    }
    announce("Test saved");
    redraw();
  });

  content.appendChild(section("Name", nameInput));
  content.appendChild(section("Start page", startInput,
    h("p", { class: "muted", text: `${canReplay() ? "Replay" : "The test"} opens this page first. It must be on ${saved.origin}.` })));
  content.appendChild(section("Steps",
    h("p", { class: "muted", text: canReplay() ? "Replay runs these in order, in its own tab on the start page. Values marked “asked at each run” (passwords and other hidden fields always are) are never stored: Replay asks for them." : "The steps run in this order. Values marked “asked at each run” (passwords and other hidden fields always are) are never stored: the exported test marks where to fill one in." }),
    ol, addStepPanel(saved.origin, () => draft.steps, (st, after) => {
      draft = { ...draft, steps: insertStep(draft.steps, st, after) };
      renderSteps();
      announce(`Step added: ${st.label}. Save changes to keep it.`);
    }),
    sum, err, h("div", { class: "test-edit-actions" }, saveBtn, discardBtn)));
  if (saved.failure) {
    content.appendChild(section("Bug it was recorded on",
      h("p", { text: saved.failure.display }),
      h("p", { class: "muted", text: "The exported test also fails while this still happens." })));
  }
  // Tickets this test is linked to (linked from the ticket's page in Home). Gone tickets are left out.
  if (saved.ticketIds && saved.ticketIds.length) {
    const ul = h("ul", { class: "linked-list", "data-home": "test-linked-tickets" });
    const linkedSec = section("Linked tickets", ul);
    content.appendChild(linkedSec);
    void (async () => {
      for (const tid of saved.ticketIds || []) {
        const got = await send<{ meta: { title?: string; displayTitle?: string } ; ticket: { title?: string } }>("tb:tickets:get", { id: tid });
        if (!got.ok) continue;
        const name = got.ticket?.title || got.meta?.title || "Untitled ticket";
        ul.appendChild(h("li", {}, h("a", { href: captureHash(tid), text: name })));
      }
      if (!ul.children.length) linkedSec.remove();
    })();
  }
  renderSteps();
  // Steps of the latest run: done ones ticked, the failed one marked.
  const last = saved.lastRun;
  if (last) {
    const upTo = last.result === "passed" ? draft.steps.length : typeof last.failedStep === "number" ? last.failedStep : -1;
    Array.from(ol.children).forEach((li, i) => {
      if (i < upTo) li.setAttribute("data-run", "passed");
      else if (i === last.failedStep && last.result !== "passed") li.setAttribute("data-run", last.result === "stopped" ? "stopped" : "failed");
    });
  }
  const runs = await runsSection(saved);
  if (runs && isCurrent()) content.appendChild(runs);
  document.getElementById("pageTitle")?.focus({ preventScroll: true });
}

// ── Add a step by hand ──────────────────────────────────────────────────────
// For what the recording missed: a click, typing, a check, or a page to go to
// or wait for. The element is a CSS selector or the words on it; nothing is
// picked from a live page here (the ticket's "+ Add a check" does that).
const ADD_KINDS: { kind: ManualKind; label: string; el: boolean; value: string }[] = [
  { kind: "click", label: "Click", el: true, value: "" },
  { kind: "type", label: "Type into a field", el: true, value: "Text to type" },
  { kind: "select", label: "Pick an option", el: true, value: "Option to pick" },
  { kind: "check", label: "Tick a box", el: true, value: "" },
  { kind: "uncheck", label: "Untick a box", el: true, value: "" },
  { kind: "contains", label: "Check: element contains text", el: true, value: "Text it should contain" },
  { kind: "visible", label: "Check: element is visible", el: true, value: "" },
  { kind: "url", label: "Check: page ends on", el: false, value: "/path the flow should end on" },
  { kind: "navigate", label: "Go to a page", el: false, value: "/path on the site" },
  { kind: "wait_url", label: "Wait for a page", el: false, value: "/path it should reach" },
];

function addStepPanel(origin: string, steps: () => TestStep[], onAdd: (s: TestStep, after: number) => void): HTMLElement {
  const wrap = h("div", { class: "add-step", "data-home": "add-step" });
  const open = iconButton(icon("plus"), "Add a step", { class: "secondary small", "data-action": "add-step" });
  const show = () => {
    open.hidden = true;
    const kind = h("select", { "data-home": "add-kind", "aria-label": "What the step does" }) as HTMLSelectElement;
    ADD_KINDS.forEach((k) => kind.appendChild(h("option", { value: k.kind, text: k.label })));
    const el = h("input", { type: "text", class: "test-step-value", "data-home": "add-element", spellcheck: "false", "aria-label": "Element", placeholder: "Element: #save, button.primary, or the words on it" }) as HTMLInputElement;
    const val = h("input", { type: "text", class: "test-step-value", "data-home": "add-value", "aria-label": "Value" }) as HTMLInputElement;
    const after = h("select", { "data-home": "add-after", "aria-label": "Where" }) as HTMLSelectElement;
    const n = steps().length;
    after.appendChild(h("option", { value: String(n - 1), text: "At the end" }));
    after.appendChild(h("option", { value: "-1", text: "At the start" }));
    for (let i = 0; i < n - 1; i++) after.appendChild(h("option", { value: String(i), text: `After step ${i + 1}` }));
    const msg = h("p", { class: "warn-text", "data-home": "add-msg", role: "alert", hidden: true });
    const go = iconButton(icon("check"), "Add", { class: "small", "data-action": "add-step-go" });
    const cancel = iconButton(icon("close"), "Cancel", { class: "secondary small", "data-action": "add-step-cancel" });
    const fit = () => {
      const k = ADD_KINDS.find((x) => x.kind === kind.value) || ADD_KINDS[0];
      el.hidden = !k.el;
      val.hidden = !k.value;
      val.placeholder = k.value;
    };
    const close = () => { wrap.querySelector(".add-step-form")?.remove(); open.hidden = false; open.focus(); };
    kind.addEventListener("change", fit);
    cancel.addEventListener("click", close);
    const submit = () => {
      const e = el.value.trim();
      if (!el.hidden && e && looksLikeSelector(e)) {
        try { document.createDocumentFragment().querySelector(e); } catch { msg.hidden = false; msg.textContent = "That CSS selector isn't valid."; return; }
      }
      const r = manualStep(kind.value as ManualKind, el.hidden ? "" : e, val.hidden ? "" : val.value, origin);
      if ("error" in r) { msg.hidden = false; msg.textContent = r.error; return; }
      close();
      onAdd(r, Number(after.value));
    };
    go.addEventListener("click", submit);
    [el, val].forEach((i) => i.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); submit(); } }));
    fit();
    wrap.appendChild(h("div", { class: "add-step-form" },
      h("div", { class: "add-step-row" }, kind, after),
      h("div", { class: "add-step-row" }, el, val),
      msg,
      h("div", { class: "add-step-row" }, go, cancel)));
    kind.focus();
  };
  open.addEventListener("click", show);
  wrap.appendChild(open);
  return wrap;
}

function stepRow(s: TestStep, i: number, on: { remove(): void; value(v: string): void; ask(on: boolean): void }): HTMLElement {
  const rm = h("button", { type: "button", class: "secondary small icon-only", "data-action": "remove-step", "aria-label": `Remove step ${i + 1}`, title: "Remove this step" }, icon("close", 14));
  rm.addEventListener("click", on.remove);
  const li = h("li", { class: `test-step${s.kind === "assert" ? " is-check" : ""}`, "data-kind": s.kind },
    h("span", { class: "test-step-label", text: s.label }));
  if (s.kind === "type" || s.kind === "select") {
    const input = h("input", { type: "text", class: "test-step-value", "aria-label": `Value for step ${i + 1}`, "data-home": "step-value" }) as HTMLInputElement;
    input.value = s.value ?? "";
    input.disabled = !!s.askAtRun;
    input.placeholder = s.askAtRun ? "Asked at each run" : "";
    input.addEventListener("input", () => on.value(input.value));
    const box = h("input", { type: "checkbox", "data-home": "step-ask" }) as HTMLInputElement;
    box.checked = !!s.askAtRun;
    box.addEventListener("change", () => on.ask(box.checked));
    li.appendChild(h("div", { class: "test-step-edit" }, input, h("label", { class: "test-step-ask" }, box, "Ask at each run")));
  }
  li.appendChild(rm);
  return li;
}
