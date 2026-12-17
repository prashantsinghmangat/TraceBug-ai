// Verify fixes (PLAN-verify-fixes.md): after "Import agent fixes", Replay the
// tests linked to the fixed tickets and give each ticket one verdict.
// Pure logic only (no DOM, no messages), so every outcome is unit-tested.
//
// The rule (owner, 2026-12-15/16, D2a): a pass is "Verified" only when every
// check passed AND the error the capture recorded was looked for and is gone.
// A pass with no checks, or with nothing recorded to look for, never says Verified.

import type { SavedTest } from "../test-steps";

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

/** What one run of one test proves. No run (not ticked, never started) is "couldn't run". */
export function testOutcome(test: Pick<SavedTest, "steps" | "failure">, run: { result: RunResult } | null | undefined): VerifyOutcome {
  if (!run) return "couldnt_run";
  if (run.result === "failed") return "still_failing";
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
