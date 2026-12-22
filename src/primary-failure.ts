// Which captured failure is the bug. One ranking for the report's Summary and root-cause hint, the
// saved test's recorded error (Replay, Verify, the spec): they must never disagree about it.
// Testbed D1 (2026-12-20): failed logins before the right password outranked the crash in the title.

import type { BugReport, NetworkErrorEntry } from "./types";
import { isNoiseRequest } from "./url-hygiene";

type ConsoleEntry = BugReport["consoleErrors"][number];

export type RankedFailure =
  | { kind: "network"; request: NetworkErrorEntry }
  | { kind: "console"; error: ConsoleEntry; uncaught: boolean }
  | { kind: "none" };

export function pathOf(url: string): string {
  try { return new URL(url, "http://x.local").pathname; } catch { return url; }
}

/** A failed request the same endpoint later answered fine: a wrong password before the
 *  right one, a retry that worked. The app handled it; it isn't the bug. */
export function isRecovered(r: { method?: string; url: string; timestamp: number }, all: BugReport["networkRequests"] | undefined): boolean {
  const path = pathOf(r.url);
  return (all || []).some((x) => x.timestamp > r.timestamp && x.method === r.method && x.status >= 200 && x.status < 400 && pathOf(x.url) === path);
}

/** Failed requests that count: not page noise (beacons, assets), not recovered. */
export function relevantFailures(report: BugReport): NetworkErrorEntry[] {
  return (report.networkErrors || []).filter((r) => !isNoiseRequest(r.url) && !isRecovered(r, report.networkRequests));
}

/** Failed app requests that a later request to the same endpoint fixed. */
export function recoveredFailures(report: BugReport): NetworkErrorEntry[] {
  return (report.networkErrors || []).filter((r) => !isNoiseRequest(r.url) && isRecovered(r, report.networkRequests));
}

/**
 * Order:
 *   1. a server failure (5xx, no response);
 *   2. an uncaught error or rejection (what the ticket's title names);
 *   3. a 4xx;
 *   4. an error the app logged itself (console.error: also framework dev warnings, so last).
 */
export function rankFailure(report: BugReport): RankedFailure {
  const failures = relevantFailures(report);
  const errors = (report.consoleErrors || []).filter((e) => e?.message);
  const uncaughtAt = new Set((report.session?.events || [])
    .filter((e) => e.type === "error" || e.type === "unhandled_rejection").map((e) => e.timestamp));

  const serverSide = failures.find((r) => r.status === 0 || r.status >= 500);
  if (serverSide) return { kind: "network", request: serverSide };
  const uncaught = errors.find((e) => uncaughtAt.has(e.timestamp));
  if (uncaught) return { kind: "console", error: uncaught, uncaught: true };
  if (failures.length) return { kind: "network", request: failures[0] };
  if (errors.length) return { kind: "console", error: errors[0], uncaught: false };
  return { kind: "none" };
}
