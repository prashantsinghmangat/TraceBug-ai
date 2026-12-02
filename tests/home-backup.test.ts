// Home backup and restore (owner, 2026-12-01): the file format and its checks.
import { describe, it, expect } from "vitest";
import { readBackup, base64Pieces, restoreSummary, backupFilename, BACKUP_FORMAT } from "../src/home/backup";

const good = (extra: Record<string, unknown> = {}) => ({
  format: BACKUP_FORMAT, version: 1, exportedAt: 1,
  tickets: [{ origin: "https://shop.test", ticket: { sessionId: "t1", updatedAt: 5 }, status: "closed", ...extra }],
});

describe("readBackup", () => {
  it("accepts a TraceBug backup and keeps status, issue and video", () => {
    const r = readBackup(good({ issue: { url: "https://github.com/o/r/issues/1" }, video: { mimeType: "video/webm", sizeBytes: 3, durationMs: 1, data: "QUJD" } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tickets).toHaveLength(1);
    expect(r.tickets[0]).toMatchObject({ origin: "https://shop.test", status: "closed", video: { data: "QUJD" } });
  });

  it("refuses other files and newer formats", () => {
    expect(readBackup({ tickets: [] })).toMatchObject({ ok: false });
    expect(readBackup(null)).toMatchObject({ ok: false });
    expect(readBackup({ ...good(), version: 99 })).toMatchObject({ ok: false, error: expect.stringMatching(/newer/) });
  });

  it("leaves out unreadable tickets and non-web sites, and drops a bad video", () => {
    const f = good();
    f.tickets.push({ origin: "javascript:alert(1)", ticket: { sessionId: "x" } } as never);
    f.tickets.push({ origin: "https://a.test", ticket: {} } as never);
    f.tickets.push({ origin: "https://a.test", ticket: { sessionId: "ok2" }, video: { mimeType: "text/html", data: "QUJD" } } as never);
    const r = readBackup(f);
    expect(r.ok && r.tickets.map((t) => t.ticket.sessionId)).toEqual(["t1", "ok2"]);
    expect(r.ok && r.skipped).toBe(2);
    expect(r.ok && r.tickets[1].video).toBeUndefined();
  });
});

describe("helpers", () => {
  it("splits base64 on 4-character boundaries", () => {
    const p = base64Pieces("A".repeat(30), 10);
    expect(p.map((x) => x.length)).toEqual([8, 8, 8, 6]);
    expect(p.join("")).toBe("A".repeat(30));
  });
  it("summary and file name", () => {
    expect(restoreSummary({ restored: 3, withVideo: 1, kept: 2, failed: 0, skipped: 1 }))
      .toBe("Restored 3 tickets (1 with video) · 2 already here (kept as they are) · 1 unreadable, left out");
    expect(backupFilename(new Date(2026, 11, 2))).toBe("tracebug-backup-2026-12-02.json");
  });
});
