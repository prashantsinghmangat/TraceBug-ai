// ── "Save as test" review (ADR 013) ────────────────────────────────────────
// After a capture the ticket offers to keep its actions and checks as a saved
// test. This dialog shows the steps first: the tester names the test, sets the
// start page, changes a typed value or marks it "asked at each run", drops
// steps they don't want replayed, adds a check, then saves. Values masked at
// capture start as "asked at run" and are never stored unless the tester types
// one in.
//
// Step labels come from the captured page, so they are escaped (escapeHtml) or
// set as textContent, never parsed as HTML.

import type { SavedTest } from "../test-steps";
import type { TraceBugEvent } from "../types";
import { testCounts, hasActions, removeStep, destructiveStep, editStepValue, stepsFromEvents, startUrlOnSite, stepLabel } from "../test-steps";
import { saveTestToStore } from "../test-store-client";
import { buildCheckEvent } from "../checks";
import type { SuggestedCheck } from "../suggest-checks";
import { escapeHtml, setInnerHTML } from "./helpers";
import { showActionToast, showToast } from "./toast";

const DIALOG_ID = "tb-qb-save-test";

export interface SaveTestOptions {
  /** Pick an element on the page and add a check. Calls `done` with the new
   *  assertion event (null when cancelled); returns false when it can't start.
   *  Absent, or `canAddCheck` false, when the page isn't the one captured. */
  addCheck?: (done: (ev: TraceBugEvent | null) => void) => boolean;
  canAddCheck?: boolean;
  /** Called with the new test's id once it is saved (verified). */
  onSaved?: (id: string) => void;
  /** Checks proposed from the live page (PLAN-suggested-checks.md). Each is
   *  unticked; a ticked one becomes a check at the end of the test on Save. */
  suggest?: () => SuggestedCheck[];
}

/** A ticked suggestion as an assert step, through the same rules as a picked check. */
function suggestionStep(sg: SuggestedCheck, expected: string, origin: string): SavedTest["steps"][number] | null {
  if (sg.kind === "url") {
    const path = expected.trim();
    if (!path.startsWith("/")) return null;
    const s = { kind: "assert" as const, assert: { kind: "url" as const, expected: path.slice(0, 2000) } };
    return { ...s, label: stepLabel(s) };
  }
  if (!sg.element) return null;
  const data = buildCheckEvent(sg.element, sg.kind, expected);
  if (!data) return null;
  const ev = { type: "assertion", timestamp: Date.now(), page: "", data } as unknown as TraceBugEvent;
  return stepsFromEvents([ev], origin).find((x) => x.kind === "assert") || null;
}

function summary(test: SavedTest): string {
  const c = testCounts(test.steps);
  const parts = [`${c.steps} step${c.steps === 1 ? "" : "s"}`, `${c.checks} check${c.checks === 1 ? "" : "s"}`];
  if (c.asked) parts.push(`${c.asked} value${c.asked === 1 ? "" : "s"} asked at each run`);
  return parts.join(" · ");
}

/** Open the review over the ticket. */
export function openSaveTestDialog(modal: HTMLElement, root: HTMLElement, initial: SavedTest, opts: SaveTestOptions = {}): void {
  modal.querySelector(`#${DIALOG_ID}`)?.remove();
  let test: SavedTest = { ...initial, steps: [...initial.steps] };
  const box = document.createElement("div");
  box.id = DIALOG_ID;
  box.className = "tb-qb-confirm";
  const addCheckBtn = opts.addCheck
    ? opts.canAddCheck === false
      ? `<button type="button" class="tb-qb-btn tb-qb-btn-ghost" data-st="add-check" disabled title="Open the page this bug was captured on to add a check">+ Add a check</button>`
      : `<button type="button" class="tb-qb-btn tb-qb-btn-ghost" data-st="add-check" title="Pick an element on the page and say what it should show; the check runs after the last step">+ Add a check</button>`
    : "";
  setInnerHTML(box, `
    <div class="tb-qb-confirm-card tb-qb-test-card" role="dialog" aria-modal="true" aria-labelledby="tb-qb-st-title">
      <h3 id="tb-qb-st-title">Save as test</h3>
      <p>Replay (Chrome, Edge) runs these steps again after a fix and tells you if the checks pass; in Firefox, export them as a Playwright test. Change a value, or remove any step you don't want replayed.</p>
      <label class="tb-qb-test-name">Name <input type="text" data-st="name" maxlength="120"></label>
      <label class="tb-qb-test-name">Start page <input type="text" data-st="start" maxlength="2000" spellcheck="false"></label>
      <ol class="tb-qb-test-steps" data-st="steps"></ol>
      <div class="tb-qb-test-suggest" data-st="suggest" hidden></div>
      <div class="tb-qb-test-sum"><span data-st="sum"></span>${addCheckBtn}</div>
      <div class="tb-qb-test-note" data-st="note" hidden></div>
      <div class="tb-qb-test-err" data-st="err" role="alert" hidden></div>
      <div class="tb-qb-confirm-actions">
        <button type="button" class="tb-qb-btn" data-st="cancel">Cancel</button>
        <button type="button" class="tb-qb-btn tb-qb-btn-primary" data-st="save">Save test</button>
      </div>
    </div>`);
  const $ = <T extends HTMLElement>(k: string) => box.querySelector<T>(`[data-st="${k}"]`)!;
  const nameInput = $<HTMLInputElement>("name");
  nameInput.value = test.name;
  const startInput = $<HTMLInputElement>("start");
  startInput.value = test.startUrl;
  startInput.title = `A page on ${test.origin}`;

  // Suggested checks: computed once, from the page as it is when the review opens.
  let suggestions: SuggestedCheck[] = [];
  try { suggestions = opts.suggest ? opts.suggest() : []; } catch { suggestions = []; }
  const picked = new Set<number>();
  const pickedSteps = () => suggestions
    .map((sg, k) => picked.has(k) ? suggestionStep(sg, box.querySelector<HTMLInputElement>(`[data-st="sug-value"][data-k="${k}"]`)?.value || "", test.origin) : null)
    .filter((x): x is NonNullable<typeof x> => !!x);
  if (suggestions.length) {
    const wrap = $("suggest");
    wrap.hidden = false;
    const head = document.createElement("p");
    head.className = "tb-qb-test-suggest-head";
    head.textContent = "Suggested checks from this page. Tick the ones that should hold after a fix.";
    wrap.appendChild(head);
    suggestions.forEach((sg, k) => {
      const row = document.createElement("label");
      row.className = "tb-qb-test-suggest-row";
      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.dataset.st = "sug-pick";
      box2.dataset.k = String(k);
      const what = document.createElement("span");
      what.textContent = sg.reason === "message" ? "Message shows" : sg.reason === "page" ? "Ends on" : "Heading shows";
      const val = document.createElement("input");
      val.type = "text";
      val.dataset.st = "sug-value";
      val.dataset.k = String(k);
      val.maxLength = 200;
      val.value = sg.expected;
      val.setAttribute("aria-label", sg.reason === "page" ? "Ends on (the page path)" : `${what.textContent} (text it should contain)`);
      row.append(box2, what, val);
      wrap.appendChild(row);
    });
  }

  const startOk = () => !!startUrlOnSite(startInput.value, test.origin);
  const syncSave = () => {
    const save = $<HTMLButtonElement>("save");
    save.disabled = !hasActions(test.steps) || !startOk();
    save.title = !hasActions(test.steps) ? "Keep at least one click, typed value or choice to replay"
      : !startOk() ? `The start page must be on ${test.origin}` : "";
    startInput.setAttribute("aria-invalid", startOk() ? "false" : "true");
  };

  const render = () => {
    const ol = $("steps");
    ol.textContent = "";
    test.steps.forEach((s, i) => {
      const li = document.createElement("li");
      li.className = "tb-qb-test-step" + (s.kind === "assert" ? " is-check" : "");
      const label = document.createElement("span");
      label.className = "tb-qb-test-label";
      label.textContent = s.label;
      li.appendChild(label);
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "tb-qb-test-rm";
      rm.dataset.i = String(i);
      rm.setAttribute("aria-label", `Remove step ${i + 1}`);
      rm.title = "Remove this step";
      rm.textContent = "✕";
      li.appendChild(rm);
      if (s.kind === "type" || s.kind === "select") {
        const row = document.createElement("div");
        row.className = "tb-qb-test-edit";
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.st = "value";
        input.dataset.i = String(i);
        input.setAttribute("aria-label", `Value for step ${i + 1}`);
        input.value = s.value ?? "";
        input.disabled = !!s.askAtRun;
        input.placeholder = s.askAtRun ? "Asked at each run" : "";
        const ask = document.createElement("label");
        const boxEl = document.createElement("input");
        boxEl.type = "checkbox";
        boxEl.dataset.st = "ask";
        boxEl.dataset.i = String(i);
        boxEl.checked = !!s.askAtRun;
        ask.append(boxEl, " Ask at each run");
        row.append(input, ask);
        li.appendChild(row);
      }
      ol.appendChild(li);
    });
    const extra = picked.size;
    $("sum").textContent = summary(test) + (extra ? ` · ${extra} suggested check${extra === 1 ? "" : "s"} ticked` : "");
    const notes: string[] = [];
    if (!testCounts(test.steps).checks && !extra) notes.push("No checks yet: Replay can only tell that the steps run and the captured error is gone. Use <b>+ Add a check</b>, or press <b>Check</b> on the recording bar next time, to say what the page should show.");
    const risky = destructiveStep(test.steps);
    if (risky) notes.push(`This test includes <b>${escapeHtml(risky)}</b>. Replay asks before running it; use a test site, not production.`);
    if (test.steps.some((s) => (s.kind === "type" || s.kind === "select") && !s.askAtRun && initial.steps.some((o) => o.askAtRun && o.target === s.target))) {
      notes.push("A value TraceBug hid at capture (such as a password) is now saved with the test. Keep <b>Ask at each run</b> on for real passwords.");
    }
    const note = $("note");
    note.hidden = !notes.length;
    setInnerHTML(note, notes.map((n) => `<p>${n}</p>`).join(""));
    syncSave();
  };

  const close = () => {
    box.remove();
    try { modal.querySelector<HTMLElement>('[data-action="save-test"]')?.focus(); } catch { /* gone */ }
  };

  startInput.addEventListener("input", syncSave);
  box.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.st !== "value") return;
    const i = Number(t.dataset.i);
    test = { ...test, steps: editStepValue(test.steps, i, { value: t.value }) };
    const label = $("steps").children[i]?.querySelector<HTMLElement>(".tb-qb-test-label");
    if (label) label.textContent = test.steps[i].label;
  });
  box.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.st === "sug-pick") {
      if (t.checked) picked.add(Number(t.dataset.k)); else picked.delete(Number(t.dataset.k));
      render();
      return;
    }
    if (t.dataset.st !== "ask") return;
    test = { ...test, steps: editStepValue(test.steps, Number(t.dataset.i), t.checked ? { askAtRun: true } : { askAtRun: false, value: "" }) };
    render();
  });

  box.addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    if (e.target === box || t.closest('[data-st="cancel"]')) { close(); return; }
    const rm = t.closest<HTMLElement>(".tb-qb-test-rm");
    if (rm) {
      test = { ...test, steps: removeStep(test.steps, Number(rm.dataset.i)) };
      render();
      return;
    }
    const add = t.closest<HTMLButtonElement>('[data-st="add-check"]');
    if (add && !add.disabled && opts.addCheck) {
      const started = opts.addCheck((ev) => {
        const added = ev ? stepsFromEvents([ev], test.origin).filter((s) => s.kind === "assert") : [];
        if (added.length) test = { ...test, steps: [...test.steps, ...added] };
        render();
        try { $("add-check").focus(); } catch { /* gone */ }
      });
      if (!started) {
        $("err").hidden = false;
        $("err").textContent = "Couldn't start the element picker on this page.";
      }
      return;
    }
    if (t.closest('[data-st="save"]')) {
      const btn = $<HTMLButtonElement>("save");
      const err = $("err");
      const startUrl = startUrlOnSite(startInput.value, test.origin);
      if (!startUrl) {
        err.hidden = false;
        err.textContent = `The start page must be on ${test.origin}.`;
        return;
      }
      err.hidden = true;
      btn.disabled = true;
      btn.textContent = "Saving…";
      const res = await saveTestToStore({ ...test, steps: [...test.steps, ...pickedSteps()], name: nameInput.value.trim() || test.name, startUrl });
      if (!res.ok) {
        btn.disabled = false;
        btn.textContent = "Save test";
        err.hidden = false;
        err.textContent = res.code === "storage_full" ? "Extension storage is full. Delete old tickets or tests in Home, then try again." : `Couldn't save the test: ${res.error}`;
        return;
      }
      close();
      try { opts.onSaved?.(res.test.id); } catch { /* the toast still shows */ }
      // The ticket window shows its own "Open test in Home" (onSaved): a second
      // button in the toast would cover it and do the same thing.
      if (opts.onSaved) { showToast("✓ Saved as test", root); return; }
      const hash = "#test/" + encodeURIComponent(res.test.id);
      showActionToast("✓ Saved as test", "Open in Home", () => {
        try { window.dispatchEvent(new CustomEvent("tracebug-open-home", { detail: hash })); } catch { /* no bridge */ }
      }, root);
    }
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); }
  });

  render();
  modal.appendChild(box);
  try { nameInput.focus(); nameInput.select(); } catch { /* not focusable */ }
}
