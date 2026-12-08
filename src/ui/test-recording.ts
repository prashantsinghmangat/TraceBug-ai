// ── Record a test: Stop saves the steps as a test (ADR 013) ────────────────
// The popup's "Record test" card and Home's "Record a test" start an
// events-only capture flagged as a test recording (storage.ts
// EVENTS_CAPTURE_AS_TEST_KEY). On Stop the SDK calls saveRecordedTest instead
// of opening the ticket: the steps are saved as a test straight away (the
// store verifies the write), and a toast offers Open in Home and Save as
// ticket. The capture stays in the session list, so the ticket can still be
// filed from it; a ticket saved from it is linked to the test (fromSessionId).

import { getCachedSessions } from "../storage";
import { buildReport } from "../report-builder";
import { pickPrimaryFailure } from "../exporters/playwright-test";
import { testFromSession } from "../test-steps";
import { saveTestToStore, usesTestStore } from "../test-store-client";
import { showActionToast } from "./toast";

function openTicket(root: HTMLElement, sessionId?: string): void {
  void import("./quick-bug").then((m) => {
    if (!m.isQuickBugOpen()) return m.showQuickBugCapture(root, sessionId ? { sessionId } : undefined);
  }).catch(() => {});
}

/** Save the capture that just stopped as a test, then say so. Never throws. */
export async function saveRecordedTest(root: HTMLElement): Promise<void> {
  const session = getCachedSessions().slice().sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
  // The npm SDK has no test store: the ticket is the only place to go.
  if (!session || !usesTestStore()) { openTicket(root, session?.sessionId); return; }
  let failure: ReturnType<typeof pickPrimaryFailure> | undefined;
  try { failure = pickPrimaryFailure(buildReport(session)); } catch { failure = undefined; }
  const test = testFromSession(session, Date.now(), failure);
  if (!test) {
    showActionToast("Nothing to save as a test: no clicks or typing were recorded.", "Open ticket",
      () => openTicket(root, session.sessionId), root, { autoDismissMs: 12_000 });
    return;
  }
  const res = await saveTestToStore(test);
  if (!res.ok) {
    showActionToast(`The test couldn't be saved: ${res.error}`, "Open ticket",
      () => openTicket(root, session.sessionId), root, { autoDismissMs: null });
    return;
  }
  const id = res.test.id;
  // Show the saved test straight away: Home opens on it (review, Replay, Save as ticket).
  const openHome = () => {
    try { window.dispatchEvent(new CustomEvent("tracebug-open-home", { detail: "#test/" + encodeURIComponent(id) })); } catch { /* no bridge */ }
  };
  openHome();
  showActionToast(`Saved as test: ${res.test.name}`, "Open in Home", openHome, root, { autoDismissMs: 15_000, secondary: { label: "Save as ticket", onClick: () => openTicket(root, session.sessionId) } });
}
