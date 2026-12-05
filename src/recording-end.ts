// ── Why a recording ended (PLAN-qa-workflow P0 "recording health") ──────────
// A recording that stops by itself used to end in silence: the ticket opened
// and nothing said why (owner's H14: "why did my long recording stop?"). The
// recorder, the worker and the SDK now name the reason, and the ticket, the
// export and the MCP report carry it. Pure: the reasons and their words.

/**
 * How long one recording may run (owner, 2026-12-02: 10 minutes). It was 2
 * minutes for a cloud-share upload cap, with cloud share switched off, and it
 * restarted on every page: long recordings stopped "for no reason" (H14). A
 * ticket's video over 50 MB gets a trim offer on Save, so size stays in hand.
 */
export const RECORDING_LIMIT_S = 600;

export type RecordingEndReason = "share-ended" | "tab-closed" | "recorder-closed" | "time-limit" | "error" | "masked";

const REASONS: readonly RecordingEndReason[] = ["share-ended", "tab-closed", "recorder-closed", "time-limit", "error", "masked"];

export function isEndReason(x: unknown): x is RecordingEndReason {
  return typeof x === "string" && (REASONS as readonly string[]).includes(x);
}

/** Why a capture has no video when part of the page is masked (blurred, or marked
 *  private by the site). Shown on stop and when a video capture is refused. */
export const MASKED_VIDEO_TEXT = "No video: part of the page is masked (blurred or marked private), and a video can't hide it. The steps, console, network, screenshots and the replay are kept, with the masked parts hidden.";

/** One sentence for the ticket, the export and the agent. */
export function endReasonText(reason: RecordingEndReason, limitMinutes = RECORDING_LIMIT_S / 60): string {
  switch (reason) {
    case "share-ended": return "The recording stopped when screen sharing ended (Stop sharing in the browser's bar, or the shared window or screen closed).";
    case "tab-closed": return "The recording stopped because the recorded tab was closed.";
    case "recorder-closed": return "The recording stopped because TraceBug's recorder window was closed.";
    case "time-limit": return `The recording stopped at TraceBug's ${limitMinutes}-minute limit.`;
    case "error": return "The recording stopped because the browser's recorder failed.";
    // PRIV-7: video cannot hide a masked area, so the video is not kept at all.
    case "masked": return MASKED_VIDEO_TEXT;
  }
}
