// The ticket's recording is sent to the worker in whole-base64 pieces
// (src/ticket-store-client.ts videoPieces), read one at a time.
import { describe, it, expect } from "vitest";
import { videoPieces, VIDEO_PIECE_BYTES, LARGE_VIDEO_BYTES } from "../src/ticket-store-client";

describe("videoPieces", () => {
  it("splits a data URL on base64 boundaries and joins back to the same bytes", async () => {
    const bytes = new Uint8Array(VIDEO_PIECE_BYTES + 1000).map((_, i) => i % 251);
    const b64 = Buffer.from(bytes).toString("base64");
    const p = videoPieces({ dataUrl: `data:video/webm;base64,${b64}`, mimeType: "video/webm", sizeBytes: bytes.length, durationMs: 1 });
    expect(p.total).toBe(2);
    const parts = [await p.piece(0), await p.piece(1)];
    expect(parts[0].length % 4).toBe(0);
    expect(Buffer.compare(Buffer.concat(parts.map((x) => Buffer.from(x, "base64"))), Buffer.from(bytes))).toBe(0);
  });

  it("reads a Blob slice by slice", async () => {
    const blob = new Blob([new Uint8Array(10).fill(7)], { type: "video/webm" });
    const p = videoPieces({ blob, mimeType: "video/webm", sizeBytes: 10, durationMs: 1 });
    expect(p.total).toBe(1);
    expect(Buffer.from(await p.piece(0), "base64")).toEqual(Buffer.from(new Uint8Array(10).fill(7)));
  });

  it("offers a trim above 50 MB, and pieces are whole base64", () => {
    expect(LARGE_VIDEO_BYTES).toBe(50 * 1024 * 1024);
    expect(VIDEO_PIECE_BYTES % 3).toBe(0);
  });
});
