// A recording that started before the ticket's capture used to be hidden from
// the ticket without a word (owner, 2026-12-01: "the recording is not visible
// in the ticket"). getUnattachedVideo surfaces it; attachedVideoAt attaches it.
import { describe, it, expect, beforeEach } from "vitest";
import { getSessionVideo, getUnattachedVideo } from "../src/report-builder";
import { replaceLastVideoRecording, clearVideoRecording } from "../src/video-recorder";
import type { StoredSession } from "../src/types";

const T = 1_800_000_000_000;
const session = (id: string, createdAt: number, extra: Partial<StoredSession> = {}): StoredSession => ({
  sessionId: id, projectId: "p", createdAt, updatedAt: createdAt, errorMessage: null, errorStack: null,
  reproSteps: null, errorSummary: null, events: [], annotations: [], environment: null, ...extra,
});

describe("a recording from before this capture", () => {
  beforeEach(async () => {
    clearVideoRecording();
    if (!(globalThis.URL as any).createObjectURL) (globalThis.URL as any).createObjectURL = () => "blob:x";
    if (!(globalThis.URL as any).revokeObjectURL) (globalThis.URL as any).revokeObjectURL = () => {};
    await replaceLastVideoRecording({ blob: new Blob([new Uint8Array(100)], { type: "video/webm" }), durationMs: 60000, mimeType: "video/webm", comments: [], startedAt: T });
  });

  it("belongs to a capture that began around it", () => {
    expect(getSessionVideo(session("now", T + 5000))).not.toBeNull();
    expect(getUnattachedVideo(session("now", T + 5000))).toBeNull();
  });

  it("is offered to a later capture instead of vanishing, and attaches on request", () => {
    const later = session("later", T + 5 * 60000);
    expect(getSessionVideo(later)).toBeNull();
    expect(getUnattachedVideo(later)?.startedAt).toBe(T);
    later.attachedVideoAt = T;
    expect(getSessionVideo(later)?.startedAt).toBe(T);
    expect(getUnattachedVideo(later)).toBeNull();
  });

  it("isn't offered again once its own capture was saved as a ticket", () => {
    const later = session("later", T + 5 * 60000);
    const owner = session("owner", T - 1000, { saved: true });
    expect(getUnattachedVideo(later, [owner, later])).toBeNull();
    const unsavedOwner = session("owner", T - 1000);
    expect(getUnattachedVideo(later, [unsavedOwner, later])?.startedAt).toBe(T);
    const elsewhere = session("other", T + 60000, { attachedVideoAt: T, inStore: true });
    expect(getUnattachedVideo(later, [elsewhere, later])).toBeNull();
  });
});
