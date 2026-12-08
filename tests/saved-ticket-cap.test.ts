// Regression guard: starting a new session used to keep only the 20 newest
// saved tickets, so the 21st save silently deleted the oldest one — breaking
// invariant 1 in docs/ticket-flow.md ("saved tickets never disappear
// automatically"). Starting a session must keep every saved ticket.
import { describe, it, expect, beforeEach } from "vitest";
import TraceBug from "../src/index";
import { getCachedSessions, getAllSessions, clearAllSessions, flushPendingEvents } from "../src/storage";
import type { StoredSession } from "../src/types";

type Internals = {
  config: { projectId: string } | null;
  sessionId: string | null;
  _startActiveSession(): void;
};

function saved(i: number): StoredSession {
  return {
    sessionId: `saved_${i}`, projectId: "p", createdAt: i, updatedAt: i, errorMessage: null,
    errorStack: null, reproSteps: null, errorSummary: null, events: [], annotations: [],
    environment: null, saved: true,
  };
}

describe("starting a session keeps every saved ticket", () => {
  beforeEach(() => {
    localStorage.clear();
    clearAllSessions();
  });

  it("keeps 25 saved tickets, not the newest 20", () => {
    const sessions = getCachedSessions();
    for (let i = 1; i <= 25; i++) sessions.push(saved(i));
    flushPendingEvents();
    const sdk = TraceBug as unknown as Internals;
    const prevConfig = sdk.config;
    const prevSession = sdk.sessionId;
    sdk.config = { ...(prevConfig || {}), projectId: "p" } as Internals["config"];
    sdk.sessionId = null;
    try {
      sdk._startActiveSession();
    } finally {
      sdk.config = prevConfig;
      sdk.sessionId = prevSession;
    }
    flushPendingEvents();
    const kept = getAllSessions().filter((s) => s.saved).map((s) => s.sessionId);
    expect(kept).toHaveLength(25);
    expect(kept).toContain("saved_1");
  });
});
