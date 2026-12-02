// ── Early capture drain ───────────────────────────────────────────────────
// After a page change mid-capture the extension puts a small buffer into the
// new page as soon as it starts loading (tracebug-extension/early-capture.js),
// because the SDK itself only comes back once the page has fully loaded. This
// takes what the buffer caught, stops its hooks, and emits the entries as
// ordinary events with their original times — so errors from the page's own
// startup land in the ticket's timeline like any other.
//
// The buffer holds raw text from the page; the same capture-time scrubs as the
// live collectors apply here (token shapes, URL redaction, length caps).

import type { EventType } from "./types";
import { sanitizeTokenShapes } from "./sanitize/cloud-upload";
import { redactUrl } from "./url-hygiene";
import { capMessage } from "./collectors";

type Emit = (type: EventType, data: Record<string, unknown>) => void;

export interface EarlyEntry {
  type: string;
  message: string;
  stack?: string;
  source?: string;
  line?: number;
  column?: number;
  ts: number;
}

interface EarlyState {
  buf: EarlyEntry[];
  capped: boolean;
  stop: (() => void) | null;
}

const TYPES: ReadonlySet<string> = new Set(["console_error", "console_warn", "error", "unhandled_rejection"]);

/** Stop the page's early hooks and hand back what they caught (once). */
export function takeEarlyBuffer(win: Window = window): { entries: EarlyEntry[]; capped: boolean } {
  let state: EarlyState | undefined;
  try { state = (win as unknown as { __tbEarly?: EarlyState }).__tbEarly; } catch { /* cross-origin */ }
  if (!state || !Array.isArray(state.buf)) return { entries: [], capped: false };
  try { state.stop?.(); } catch { /* the hooks are best effort */ }
  const entries = state.buf.splice(0);
  try { delete (win as unknown as { __tbEarly?: EarlyState }).__tbEarly; } catch { /* non-configurable: harmless */ }
  return { entries, capped: !!state.capped };
}

/**
 * Turn buffered entries into events. Returns how many were emitted. Called
 * before the SDK's own console hooks attach, so the early hooks are already
 * gone and nothing is recorded twice.
 */
export function drainEarlyCapture(emit: Emit, win: Window = window): number {
  const { entries } = takeEarlyBuffer(win);
  let n = 0;
  for (const e of entries) {
    if (!e || !TYPES.has(e.type) || typeof e.message !== "string") continue;
    const error: Record<string, unknown> = {
      message: sanitizeTokenShapes(capMessage(e.message)),
    };
    if (typeof e.stack === "string" && e.stack) error.stack = sanitizeTokenShapes(capMessage(e.stack));
    if (e.type === "error") {
      if (typeof e.source === "string") error.source = redactUrl(e.source);
      if (typeof e.line === "number") error.line = e.line;
      if (typeof e.column === "number") error.column = e.column;
    }
    try {
      emit(e.type as EventType, { error, early: true, _ts: typeof e.ts === "number" ? e.ts : Date.now() });
      n++;
    } catch { /* one bad entry never blocks the rest */ }
  }
  return n;
}
