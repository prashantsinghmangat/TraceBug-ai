// ── Home: Verify fixes (PLAN-verify-fixes.md, Phase 1) ─────────────────────
// After "Import agent fixes" (or from a ticket's Tests section): find the saved
// tests linked to the fixed tickets, ask once for everything a run needs, Replay
// them one after another through the worker's one Replay tab, and give each
// ticket one verdict (src/home/verify.ts decides it; only "checks passed AND the
// recorded error is gone" says Verified).
//
// Nothing moves by itself (owner D1b): one button moves the Verified tickets to
// QA ready. Nothing new is stored (D3a): each run is the test's own saved run.

import type { SavedTest } from "../test-steps";
import { destructiveStep } from "../test-steps";
import type { TicketMeta } from "../ticket-store-client";
import { send, h, announce } from "./dom";
import { captureHash, testHash, displayTitle, statusOf } from "./model";
import {
  canReplay, runActions, runHeadline, knownAskedValues, keepAskedValues, canRememberValues, onReplayEvent,
  type RunRow, type ReplayProgress,
} from "./replay-ui";
import {
  testsForTickets, testOutcome, ticketOutcome, hasChecks, OUTCOME_TEXT, NO_TEST_TEXT, runErrors, startStateMismatch, startStateText,
  type LinkedTest, type VerifyOutcome,
} from "./verify";

/** The worker re-checks every 5 s in case it restarted mid-run and never sent "done" (A-22). */
const STATUS_POLL_MS = 5000;

interface TestResult { linked: LinkedTest; run: RunRow | null; note: string }

const CHIP: Record<VerifyOutcome, string> = {
  verified: "s-good", checks_passed: "s-fair", error_gone: "s-fair", steps_ran: "s-fair", still_failing: "s-poor", couldnt_run: "",
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

async function loadTickets(ids: readonly string[]): Promise<Map<string, TicketMeta>> {
  const res = await send<{ tickets: TicketMeta[] }>("tb:tickets:list", {});
  const all = res.ok && Array.isArray(res.tickets) ? res.tickets : [];
  return new Map(all.filter((m) => ids.includes(m.id)).map((m) => [m.id, m]));
}

async function loadTests(): Promise<SavedTest[]> {
  const res = await send<{ tests: SavedTest[] }>("tb:tests:list", {});
  return res.ok && Array.isArray(res.tests) ? res.tests : [];
}

/**
 * Replay one test and wait for it to end. Resolves with the run the worker
 * saved, or null with a reason (couldn't start, worker gone, stopped first).
 */
async function runOne(test: SavedTest, values: Record<number, string>, onStep: (p: ReplayProgress) => void, stopped: () => boolean): Promise<{ run: RunRow | null; note: string }> {
  const t0 = Date.now();
  const started = await send<{ running: ReplayProgress }>("tb:replay:start", { id: test.id, values });
  if (!started.ok) return { run: null, note: started.error || "Replay couldn't start." };
  if (started.running) onStep(started.running);
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => { if (finished) return; finished = true; off(); clearInterval(poll); resolve(); };
    const off = onReplayEvent((p, done) => {
      if (p && p.testId === test.id) onStep(p);
      if (done && done.testId === test.id) finish();
    });
    const poll = setInterval(async () => {
      const s = await send<{ running: ReplayProgress | null }>("tb:replay:status", {});
      if (s.ok && (!s.running || s.running.testId !== test.id)) finish();
    }, STATUS_POLL_MS);
  });
  const runs = await send<{ runs: RunRow[] }>("tb:tests:runs", { id: test.id });
  const newest = runs.ok && Array.isArray(runs.runs) ? runs.runs[0] : undefined;
  // Only a run that started after we asked counts (a few seconds' slack for clocks).
  if (newest && newest.startedAt >= t0 - 2000) return { run: newest, note: "" };
  return { run: null, note: stopped() ? "Stopped before it finished." : "The run ended without a result (the extension may have restarted)." };
}

/**
 * The Verify fixes block for these tickets. Shows a one-line summary and the
 * Verify button first (`open` skips straight to the pre-run card).
 */
export function verifyFixesPanel(ticketIds: readonly string[], opts: { open?: boolean; onMoved?: () => void } = {}): HTMLElement {
  const root = h("div", { class: "verify-fixes", "data-home": "verify-fixes" });
  const ids = [...new Set(ticketIds)];
  let tickets = new Map<string, TicketMeta>();
  let linked: LinkedTest[] = [];
  let busy = false;

  const ticketLink = (id: string) => {
    const m = tickets.get(id);
    return h("a", { href: captureHash(id), text: m ? displayTitle(m) : id });
  };

  // ── 1. Summary line ──
  const intro = () => {
    root.textContent = "";
    if (!ids.length) return;
    if (!linked.length) {
      root.appendChild(h("p", { class: "muted", "data-home": "verify-none",
        text: `${ids.length === 1 ? "This ticket has" : `None of these ${ids.length} tickets has`} a linked test yet, so there's nothing to replay. Open a ticket and use Save as test, or link a test in its Tests section.` }));
      return;
    }
    const covered = new Set(linked.flatMap((l) => l.ticketIds)).size;
    const without = ids.length - covered;
    const line = `${plural(covered, "fixed ticket")} ${covered === 1 ? "has" : "have"} ${plural(linked.length, "linked test")}.`
      + (without ? ` ${plural(without, "ticket")} without a test.` : "");
    if (!canReplay()) {
      const list = h("ul", { class: "linked-list", "data-home": "verify-export-list" });
      for (const l of linked) list.appendChild(h("li", {}, h("a", { href: testHash(l.test.id), text: l.test.name })));
      root.appendChild(h("div", { class: "card verify-card" },
        h("p", { "data-home": "verify-line", text: line }),
        h("p", { class: "muted", text: "Replay runs in Chrome and Edge. Here, open each test and use Export Playwright test, then run it with npx playwright test." }),
        list));
      return;
    }
    const go = h("button", { type: "button", "data-action": "verify-fixes", text: "Verify fixes" });
    go.addEventListener("click", () => { void prerun(); });
    root.appendChild(h("div", { class: "card verify-card verify-intro" },
      h("p", { "data-home": "verify-line", text: `${line} Replay them to check the fixes.` }), go));
  };

  // ── 2. Pre-run card: which tests, values asked at run, risky steps ──
  const prerun = async () => {
    if (busy) return;
    root.textContent = "";
    const rows: { l: LinkedTest; box: HTMLInputElement; inputs: { i: number; input: HTMLInputElement }[]; known: Record<number, string> | null }[] = [];
    const list = h("ul", { class: "verify-tests", "data-home": "verify-tests" });
    for (const l of linked) {
      const t = l.test;
      const risky = destructiveStep(t.steps);
      const known = await knownAskedValues(t);
      const box = h("input", { type: "checkbox", "data-home": "verify-pick", "aria-label": `Replay ${t.name}` }) as HTMLInputElement;
      box.checked = !risky;
      const asked = t.steps.map((s, i) => ({ s, i })).filter((x) => x.s.askAtRun);
      const inputs = asked.map(({ s, i }) => {
        const input = h("input", { type: s.target?.type === "password" ? "password" : "text", class: "test-step-value", "data-home": "verify-value", "aria-label": `${t.name}, value for step ${i + 1}`, autocomplete: "off" }) as HTMLInputElement;
        input.value = known?.[i] ?? "";
        return { i, input, row: h("label", { class: "replay-ask" }, h("span", { text: `Step ${i + 1}: ${s.label}` }), input) };
      });
      const checks = t.steps.filter((s) => s.kind === "assert").length;
      list.appendChild(h("li", { "data-test-id": t.id },
        h("label", { class: "verify-pick" }, box, h("strong", { text: t.name })),
        h("span", { class: "muted", text: ` · ${l.ticketIds.map((id) => tickets.get(id) ? displayTitle(tickets.get(id)!) : id).join(", ")} · ${plural(t.steps.length, "step")} · ${checks ? plural(checks, "check") : "no checks"}` }),
        checks ? null : h("p", { class: "muted", "data-home": "verify-no-checks", text: "No checks: a pass can't verify the fix." }),
        risky ? h("p", { class: "warn-text", "data-home": "verify-risky", text: `Includes ${risky}. Replay really clicks it: tick it only on a test or staging site.` }) : null,
        ...inputs.map((x) => x.row)));
      rows.push({ l, box, inputs: inputs.map(({ i, input }) => ({ i, input })), known });
    }
    const anyAsked = rows.some((r) => r.inputs.length);
    const rememberBox = h("input", { type: "checkbox", "data-home": "verify-remember" }) as HTMLInputElement;
    const rememberRow = anyAsked && canRememberValues()
      ? h("label", { class: "replay-remember" }, rememberBox, " Remember until the browser closes (in this browser only, never saved with the test)")
      : null;
    const start = h("button", { type: "button", "data-action": "verify-start", text: "Start" });
    const cancel = h("button", { type: "button", class: "secondary", "data-action": "verify-cancel", text: "Cancel" });
    cancel.addEventListener("click", intro);
    start.addEventListener("click", () => {
      const picked = rows.filter((r) => r.box.checked);
      if (!picked.length) { announce("Tick at least one test to replay."); return; }
      const plan = rows.map((r) => {
        const values: Record<number, string> = {};
        for (const x of r.inputs) values[x.i] = x.input.value;
        if (r.box.checked && r.inputs.length) keepAskedValues(r.l.test, values, !!rememberRow && rememberBox.checked);
        return { l: r.l, values, run: r.box.checked };
      });
      void runAll(plan);
    });
    root.appendChild(h("div", { class: "card replay-prerun verify-card", "data-home": "verify-prerun" },
      h("p", { text: `Replay ${plural(linked.length, "test")} linked to the fixed ${ids.length === 1 ? "ticket" : "tickets"}, one after another in one tab.` }),
      anyAsked ? h("p", { class: "muted", text: "Values asked at each run stay in this tab and are never saved with the test." }) : null,
      list, rememberRow,
      h("div", { class: "test-edit-actions" }, start, cancel)));
    (rows.find((r) => r.inputs.length)?.inputs[0]?.input || start).focus();
  };

  // ── 3. Run them one after another ──
  const runAll = async (plan: { l: LinkedTest; values: Record<number, string>; run: boolean }[]) => {
    busy = true;
    let stopped = false;
    let current: string | null = null;
    root.textContent = "";
    const where = h("span", { class: "replay-where", text: "Starting…" });
    const stop = h("button", { type: "button", class: "secondary small", "data-action": "verify-stop", text: "Stop" });
    stop.addEventListener("click", () => {
      stopped = true;
      stop.disabled = true; stop.textContent = "Stopping…";
      if (current) void send("tb:replay:stop", { id: current });
    });
    root.appendChild(h("div", { class: "card replay-running", "data-home": "verify-running", role: "status" },
      h("span", { class: "replay-dot", "aria-hidden": "true" }), where, stop));
    const toRun = plan.filter((p) => p.run);
    const results: TestResult[] = [];
    let n = 0;
    for (const p of plan) {
      if (!p.run) { results.push({ linked: p.l, run: null, note: "Not ticked, so not replayed." }); continue; }
      if (stopped) { results.push({ linked: p.l, run: null, note: "Not run: you stopped the batch." }); continue; }
      n++;
      current = p.l.test.id;
      const head = `Test ${n} of ${toRun.length}: ${p.l.test.name}`;
      where.textContent = head;
      const r = await runOne(p.l.test, p.values, (pr) => {
        where.textContent = pr.index < 0 ? `${head} · ${pr.label}` : `${head} · Step ${pr.index + 1} of ${pr.total}: ${pr.label}`;
      }, () => stopped);
      results.push({ linked: p.l, run: r.run, note: r.note });
    }
    current = null;
    busy = false;
    summary(results);
  };

  // ── 4. One verdict per ticket ──
  const summary = (results: TestResult[]) => {
    root.textContent = "";
    const byTicket = ids.map((id) => {
      const mine = results.filter((r) => r.linked.ticketIds.includes(id));
      const outcomes = mine.map((r) => testOutcome(r.linked.test, r.run));
      return { id, mine, outcome: ticketOutcome(outcomes) };
    });
    const verified = byTicket.filter((t) => t.outcome === "verified");
    const list = h("ul", { class: "verify-results", "data-home": "verify-results" });
    for (const t of byTicket) {
      const li = h("li", { "data-ticket-id": t.id, "data-outcome": t.outcome || "no_test" },
        h("div", { class: "run-head" },
          h("span", { class: `chip ${t.outcome ? CHIP[t.outcome] : ""}`, "data-home": "verify-outcome", text: t.outcome ? OUTCOME_TEXT[t.outcome] : NO_TEST_TEXT }),
          ticketLink(t.id)));
      const tests = h("ul", { class: "verify-test-results" });
      for (const r of t.mine) {
        const o = testOutcome(r.linked.test, r.run);
        const text = r.run ? runHeadline(r.run, r.linked.test.steps) : r.note;
        const row = h("li", { "data-test-id": r.linked.test.id, "data-outcome": o },
          h("a", { href: testHash(r.linked.test.id), text: r.linked.test.name }),
          h("span", { class: "muted", text: ` · ${text}` }));
        if (r.run && r.run.result !== "passed" && r.run.message) row.appendChild(h("p", { class: "muted", text: r.run.message }));
        if (r.run && (r.run.expected || r.run.actual)) {
          row.appendChild(h("dl", { class: "run-diff" },
            h("dt", { text: "Expected" }), h("dd", { text: r.run.expected || "—" }),
            h("dt", { text: "Got" }), h("dd", { text: r.run.actual || "—" })));
        }
        if (r.run && (r.run.result === "failed" || r.run.result === "error")) row.appendChild(runActions(r.linked.test, r.run));
        if (r.run && r.run.result === "passed" && !hasChecks(r.linked.test)) {
          row.appendChild(h("p", { class: "muted", text: "Add a check to this test (+ Add a step) so a pass can verify the fix." }));
        }
        if (r.run && startStateMismatch(r.linked.test, r.run)) {
          row.appendChild(h("p", { class: "muted", "data-home": "verify-start-state", text: startStateText((r.run.failedStep ?? 0) + 1) }));
        }
        // A pass never hides what else went wrong during it (review T2): none of these is the recorded bug.
        const errs = r.run && r.run.result === "passed" ? runErrors(r.run) : [];
        if (errs.length) {
          const list = h("ul", { class: "run-errors-list" });
          errs.slice(0, 5).forEach((e) => list.appendChild(h("li", { text: e })));
          if (errs.length > 5) list.appendChild(h("li", { class: "muted", text: `…and ${errs.length - 5} more (open the test's runs)` }));
          row.appendChild(h("div", { class: "run-new-errors", "data-home": "verify-new-errors" },
            h("p", { text: `${errs.length === 1 ? "1 new error" : `${errs.length} new errors`} during this run. The pass didn't look at ${errs.length === 1 ? "it" : "them"}:` }),
            list));
        }
        tests.appendChild(row);
      }
      const newErrs = t.outcome === "verified" ? t.mine.reduce((n, r) => n + (r.run && r.run.result === "passed" ? runErrors(r.run).length : 0), 0) : 0;
      if (newErrs) {
        li.appendChild(h("p", { "data-home": "verify-verified-with-errors", text: `Verified, but ${newErrs === 1 ? "1 new error" : `${newErrs} new errors`} appeared during the run: look at ${newErrs === 1 ? "it" : "them"} before you move this ticket to QA ready.` }));
      }
      if (!t.mine.length) tests.appendChild(h("li", { class: "muted", text: "Open the ticket and use Save as test to check this fix next time." }));
      li.appendChild(tests);
      list.appendChild(li);
    }

    const actions = h("div", { class: "test-edit-actions" });
    const movable = verified.filter((t) => { const m = tickets.get(t.id); return !m || statusOf(m) === "dev_done"; });
    if (movable.length) {
      const move = h("button", { type: "button", "data-action": "verify-move", text: `Move ${plural(movable.length, "verified ticket")} to QA ready` });
      move.addEventListener("click", async () => {
        move.disabled = true;
        let ok = 0;
        for (const t of movable) { const r = await send("tb:tickets:set-status", { id: t.id, status: "qa_ready" }); if (r.ok) ok++; }
        const words = ok === movable.length ? `${plural(ok, "ticket")} moved to QA ready.` : `${ok} of ${movable.length} moved to QA ready; the rest couldn't be saved.`;
        move.replaceWith(h("p", { class: "muted", role: "status", "data-home": "verify-moved", text: words }));
        announce(words);
        opts.onMoved?.();
      });
      actions.appendChild(move);
    }
    const again = h("button", { type: "button", class: "secondary", "data-action": "verify-again", text: "Run again" });
    again.addEventListener("click", () => { void prerun(); });
    actions.appendChild(again);

    const counts = `${plural(verified.length, "ticket")} verified, ${plural(byTicket.filter((t) => t.outcome === "still_failing").length, "still failing", "still failing")}.`;
    root.appendChild(h("div", { class: "card verify-card", "data-home": "verify-summary" },
      h("h3", { text: "Verify fixes" }),
      h("p", { "data-home": "verify-counts", text: counts }),
      list, actions));
    announce(counts);
  };

  void (async () => {
    const [metas, tests] = await Promise.all([loadTickets(ids), loadTests()]);
    tickets = metas;
    linked = testsForTickets(tests, ids);
    if (opts.open && linked.length && canReplay()) await prerun(); else intro();
  })();
  return root;
}
