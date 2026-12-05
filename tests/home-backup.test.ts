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

describe("readBackup: saved tests", () => {
  const test = (extra: Record<string, unknown> = {}) => ({ id: "tst_1", origin: "https://shop.test", startUrl: "https://shop.test/cart", name: "Pay", steps: [{ kind: "click", label: "x" }], ...extra });

  it("keeps the tests a backup carries, and leaves out unreadable ones", () => {
    const r = readBackup({ ...good(), tests: [test(), test({ id: "" }), test({ origin: "file://" }), test({ steps: [] })] });
    expect(r.ok && r.tests.map((t) => t.id)).toEqual(["tst_1"]);
    expect(r.ok && r.skipped).toBe(3);
  });

  it("reads a backup made before tests were included (no tests key)", () => {
    const r = readBackup(good());
    expect(r.ok && r.tests).toEqual([]);
  });

  it("accepts a backup with tests and no tickets", () => {
    const r = readBackup({ format: BACKUP_FORMAT, version: 1, exportedAt: 1, tickets: [], tests: [test()] });
    expect(r.ok && r.tests).toHaveLength(1);
    expect(readBackup({ format: BACKUP_FORMAT, version: 1, exportedAt: 1, tests: [] })).toMatchObject({ ok: false });
  });

  it("the summary counts tests", () => {
    expect(restoreSummary({ restored: 1, withVideo: 0, kept: 0, failed: 0, skipped: 0, tests: { restored: 2, kept: 1, failed: 0 } }))
      .toBe("Restored 1 ticket · 2 tests restored, 1 already here");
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
