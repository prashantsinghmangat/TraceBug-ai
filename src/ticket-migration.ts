// ── Moving saved tickets into the extension's store (ADR 011, step 3) ──────
// Tickets saved before 2.0, or saved on the page because the extension could
// not be reached, sit in this site's localStorage with `saved: true`. In
// extension mode each page load hands them to the store, one site at a time
// (a page can only reach its own site's tickets, so each site migrates when
// it is next visited).
//
// The invariant (docs/ticket-flow.md): a saved ticket never disappears. So a
// local ticket stops being `saved` only after the worker has verified the
// store's copy. Then it becomes an `inStore` working copy, which the normal
// trimming of unsaved sessions removes later. Any refusal leaves it saved on
// the page, still listed, and the next load tries again.
// ─────────────────────────────────────────────────────────────────────────────

import { getAllSessions, markSessionInStore } from "./storage";
import { usesTicketStore, saveTicketToStore, listStoredTickets } from "./ticket-store-client";

export interface MigrationResult {
  /** Tickets now in the store whose local copy became a working copy. */
  moved: number;
  /** Tickets left saved on the page (refused, too large, or not tried). */
  kept: number;
  /** Why the run stopped early, if it did (the store is unreachable or full). */
  stopped?: string;
}

let _running: Promise<MigrationResult> | null = null;

/** Codes after which trying the next ticket is pointless on this load. */
const STOP_CODES = new Set(["transport", "unavailable", "rejected", "storage_full"]);

/**
 * Move this site's locally saved tickets into the extension's store. Safe to
 * call more than once: concurrent calls share one run, and a ticket already
 * in the store (as new or newer) is not written again.
 */
export function migrateSavedTicketsToStore(): Promise<MigrationResult> {
  if (!usesTicketStore()) return Promise.resolve({ moved: 0, kept: 0 });
  if (_running) return _running;
  _running = run().finally(() => { _running = null; });
  return _running;
}

async function run(): Promise<MigrationResult> {
  const local = getAllSessions().filter((s) => s.saved && !s.inStore);
  if (local.length === 0) return { moved: 0, kept: 0 };

  const listed = await listStoredTickets();
  if (!listed.ok) return { moved: 0, kept: local.length, stopped: listed.code };
  const inStore = new Map(listed.tickets.map((m) => [m.id, m]));

  let moved = 0;
  for (let i = 0; i < local.length; i++) {
    const s = local[i];
    const existing = inStore.get(s.sessionId);
    // The store already has this ticket as new or newer (a save from another
    // tab, or an earlier run that couldn't update the page): don't overwrite.
    if (existing && (existing.updatedAt || 0) >= (s.updatedAt || 0)) {
      markSessionInStore(s.sessionId);
      moved++;
      continue;
    }
    const res = await saveTicketToStore(s);
    if (res.ok) {
      markSessionInStore(s.sessionId);
      moved++;
      continue;
    }
    // Never drop screenshots to force a move: a too-large ticket stays saved
    // on the page, where it already fits.
    if (STOP_CODES.has(res.code)) return { moved, kept: local.length - moved, stopped: res.code };
  }
  return { moved, kept: local.length - moved };
}
