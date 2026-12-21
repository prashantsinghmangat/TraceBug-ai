// Verify fixes (PLAN-verify-fixes.md): after "Import agent fixes", Replay the
// tests linked to the fixed tickets and give each ticket one verdict.
// Pure logic only (no DOM, no messages), so every outcome is unit-tested.
//
// The rule (owner, 2026-12-15/16, D2a): a pass is "Verified" only when every
// check passed AND the error the capture recorded was looked for and is gone.
// A pass with no checks, or with nothing recorded to look for, never says Verified.

import type { SavedTest } from "../test-steps";
import { isNoiseRequest } from "../url-hygiene";

export type RunResult = "passed" | "failed" | "stopped" | "error";

export type VerifyOutcome =
  | "still_failing"
  | "couldnt_run"
  | "steps_ran"
  | "error_gone"
  | "checks_passed"
  | "verified";

/** Worst first: a ticket takes the worst outcome among its tests. */
export const OUTCOME_ORDER: readonly VerifyOutcome[] = [
  "still_failing", "couldnt_run", "steps_ran", "error_gone", "checks_passed", "verified",
];

export const OUTCOME_TEXT: Record<VerifyOutcome, string> = {
  verified: "Verified: checks passed and the original error is gone",
  checks_passed: "Checks passed (no recorded error to look for)",
  error_gone: "The recorded error is gone, but nothing on the page was checked",
  steps_ran: "Steps ran — no checks, so the fix isn't verified",
  still_failing: "Still failing",
  couldnt_run: "Couldn't run",
};

/** A ticket with no linked test gets this instead of an outcome. */
export const NO_TEST_TEXT = "No test yet";

/** The test was saved from this ticket's capture, or the tester linked it in Home. */
export function isLinkedTo(test: Pick<SavedTest, "fromSessionId" | "ticketIds">, ticketId: string): boolean {
  return test.fromSessionId === ticketId || (test.ticketIds || []).includes(ticketId);
}

export function hasChecks(test: Pick<SavedTest, "steps">): boolean {
  return test.steps.some((s) => s.kind === "assert");
}

export interface LinkedTest { test: SavedTest; ticketIds: string[] }

/**
 * The tests linked to any of these tickets, each once, with the tickets it covers
 * (in the order given). Tests keep the order they came in.
 */
export function testsForTickets(tests: readonly SavedTest[], ticketIds: readonly string[]): LinkedTest[] {
  const out: LinkedTest[] = [];
  const seen = new Set<string>();
  for (const test of tests) {
    if (!test || seen.has(test.id)) continue;
    const covers = ticketIds.filter((id) => isLinkedTo(test, id));
    if (!covers.length) continue;
    seen.add(test.id);
    out.push({ test, ticketIds: [...new Set(covers)] });
  }
  return out;
}

/** The parts of a run the verdict reads. */
export interface RunEvidence {
  result: RunResult;
  failedStep?: number;
  actual?: string;
  consoleErrors?: string[];
  failedRequests?: string[];
}

/** Replay writes a failed request as "METHOD url → status" (engine.ts). */
const REQUEST_LINE = /^\S+ (.+?) → /;

/**
 * The errors and failed requests a run saw, without beacons and assets. On a pass none of
 * them is the recorded bug (that would have failed the run), so each one is new: a pass is
 * never shown without them (fix-receipt review T2).
 */
export function runErrors(run: Pick<RunEvidence, "consoleErrors" | "failedRequests"> | null | undefined): string[] {
  if (!run) return [];
  const requests = (run.failedRequests || []).filter((r) => {
    const m = REQUEST_LINE.exec(r);
    return !(m && isNoiseRequest(m[1]));
  });
  return [...(run.consoleErrors || []), ...requests];
}

/**
 * The run stopped because an action's element wasn't on the page, and nothing else went wrong:
 * the page most likely didn't start the way it did when the test was recorded (signed in, items
 * in a cart, saved data). That run says nothing about the fix (testbed D15). A missing element
 * WITH an error or failed request stays "Still failing": the page may be broken.
 */
export function startStateMismatch(test: Pick<SavedTest, "steps">, run: RunEvidence | null | undefined): boolean {
  if (!run || run.result !== "failed" || typeof run.failedStep !== "number") return false;
  const step = test.steps[run.failedStep];
  if (!step || step.kind === "assert" || step.kind === "wait_url" || step.kind === "navigate") return false;
  return run.actual === "not found" && runErrors(run).length === 0;
}

export function startStateText(stepNumber: number): string {
  return `Step ${stepNumber}'s element wasn't on the page, and nothing else went wrong. The page probably didn't start ` +
    "the way it did when you recorded (signed in, items in a cart, saved data), so this run doesn't say whether the fix " +
    "works. Add steps that set that up first, or start the test from a page that already has it.";
}

/** What one run of one test proves. No run (not ticked, never started) is "couldn't run". */
export function testOutcome(test: Pick<SavedTest, "steps" | "failure">, run: RunEvidence | null | undefined): VerifyOutcome {
  if (!run) return "couldnt_run";
  if (run.result === "failed") return startStateMismatch(test, run) ? "couldnt_run" : "still_failing";
  if (run.result !== "passed") return "couldnt_run";
  const checks = hasChecks(test);
  const lookedForError = !!test.failure;
  if (checks && lookedForError) return "verified";
  if (checks) return "checks_passed";
  if (lookedForError) return "error_gone";
  return "steps_ran";
}

/** A ticket's verdict: the worst of its tests' outcomes; null when it has no test. */
export function ticketOutcome(outcomes: readonly VerifyOutcome[]): VerifyOutcome | null {
  let worst: VerifyOutcome | null = null;
  for (const o of outcomes) {
    if (worst === null || OUTCOME_ORDER.indexOf(o) < OUTCOME_ORDER.indexOf(worst)) worst = o;
  }
  return worst;
}
