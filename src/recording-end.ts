// ── Why a recording ended (PLAN-qa-workflow P0 "recording health") ──────────
// A recording that stops by itself used to end in silence: the ticket opened
// and nothing said why (owner's H14: "why did my long recording stop?"). The
// recorder, the worker and the SDK now name the reason, and the ticket, the
// export and the MCP report carry it. Pure: the reasons and their words.

export type RecordingEndReason = "share-ended" | "tab-closed" | "recorder-closed" | "time-limit" | "error";

const REASONS: readonly RecordingEndReason[] = ["share-ended", "tab-closed", "recorder-closed", "time-limit", "error"];

export function isEndReason(x: unknown): x is RecordingEndReason {
  return typeof x === "string" && (REASONS as readonly string[]).includes(x);
}

/** One sentence for the ticket, the export and the agent. */
export function endReasonText(reason: RecordingEndReason, limitMinutes = 2): string {
  switch (reason) {
    case "share-ended": return "The recording stopped when screen sharing ended (Stop sharing in the browser's bar, or the shared window or screen closed).";
    case "tab-closed": return "The recording stopped because the recorded tab was closed.";
    case "recorder-closed": return "The recording stopped because TraceBug's recorder window was closed.";
    case "time-limit": return `The recording stopped at TraceBug's ${limitMinutes}-minute limit.`;
    case "error": return "The recording stopped because the browser's recorder failed.";
  }
}
