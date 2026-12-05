// ── Home: back up and restore every ticket (owner, 2026-12-01) ──────────────
// Tickets live only in this browser's extension storage, so removing the
// extension removes them. A backup is one JSON file the user keeps; Restore
// reads it back. Pure helpers here (format, checks, summary), so the rules
// are unit-tested; app/sections do the I/O.
//
// Restore never deletes and never replaces a copy that is as new or newer
// (the worker's importTicket enforces that). Everything in a backup came from
// web pages and from a file the user picked: it is validated field by field
// here, and again by the worker and store.

export const BACKUP_FORMAT = "tracebug-backup";
export const BACKUP_VERSION = 1;

export interface BackupVideo { mimeType: string; sizeBytes: number; durationMs: number; data: string }
export interface BackupTicket {
  origin: string;
  ticket: Record<string, unknown> & { sessionId: string; updatedAt?: number };
  status?: string;
  issue?: { url: string; ref?: string };
  video?: BackupVideo;
}
/** A saved test as the test store keeps it (ADR 013). Its past runs aren't backed up. */
export type BackupTest = Record<string, unknown> & { id: string; origin: string; startUrl: string; steps: unknown[] };
/** `tests` arrived after version 1 shipped; it is optional, and older TraceBug ignores it. */
export interface BackupFile { format: string; version: number; exportedAt: number; tickets: BackupTicket[]; tests?: BackupTest[] }

export function backupFilename(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `tracebug-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}

function isOrigin(o: unknown): o is string {
  if (typeof o !== "string" || !o) return false;
  try { return new URL(o).origin === o && /^https?:$/.test(new URL(o).protocol); } catch { return false; }
}

/**
 * Check a parsed file. Returns the tickets that look right and how many were
 * left out; an error when it isn't a TraceBug backup at all.
 */
export function readBackup(parsed: unknown): { ok: true; tickets: BackupTicket[]; tests: BackupTest[]; skipped: number } | { ok: false; error: string } {
  const f = parsed as Partial<BackupFile> | null;
  if (!f || typeof f !== "object" || f.format !== BACKUP_FORMAT) return { ok: false, error: "This isn't a TraceBug backup file." };
  if (typeof f.version !== "number" || f.version > BACKUP_VERSION) return { ok: false, error: "This backup was made by a newer TraceBug. Update the extension first." };
  const hasTests = Array.isArray(f.tests) && f.tests.length > 0;
  if (!Array.isArray(f.tickets) && !hasTests) return { ok: false, error: "The backup has no tickets or tests." };
  const tickets: BackupTicket[] = [];
  let skipped = 0;
  for (const t of f.tickets || []) {
    const ok = t && typeof t === "object" && isOrigin(t.origin) && t.ticket && typeof t.ticket === "object"
      && typeof t.ticket.sessionId === "string" && t.ticket.sessionId.length > 0 && t.ticket.sessionId.length <= 128;
    if (!ok) { skipped++; continue; }
    const v = t.video;
    const video = v && typeof v.data === "string" && v.data.length > 0 && typeof v.mimeType === "string" && /^video\/(webm|mp4)/i.test(v.mimeType)
      ? { mimeType: v.mimeType, sizeBytes: Number(v.sizeBytes) || 0, durationMs: Number(v.durationMs) || 0, data: v.data }
      : undefined;
    tickets.push({ origin: t.origin, ticket: t.ticket, status: typeof t.status === "string" ? t.status : undefined, issue: t.issue, video });
  }
  // Tests: the shape only; the test store checks every field again on save.
  const tests: BackupTest[] = [];
  for (const t of (Array.isArray(f.tests) ? f.tests : []) as Partial<BackupTest>[]) {
    const ok = t && typeof t === "object" && typeof t.id === "string" && t.id.length > 0 && t.id.length <= 128
      && isOrigin(t.origin) && typeof t.startUrl === "string" && Array.isArray(t.steps) && t.steps.length > 0;
    if (ok) tests.push(t as BackupTest); else skipped++;
  }
  return { ok: true, tickets, tests, skipped };
}

/** Base64 pieces for the worker (whole base64: a multiple of 4 characters). */
export function base64Pieces(b64: string, pieceChars = 8 * 1024 * 1024): string[] {
  const step = Math.max(4, pieceChars - (pieceChars % 4));
  const out: string[] = [];
  for (let i = 0; i < b64.length; i += step) out.push(b64.slice(i, i + step));
  return out.length ? out : [""];
}

export interface RestoreCounts {
  restored: number; withVideo: number; kept: number; failed: number; skipped: number;
  /** Saved tests: restored, already here (kept as they are), and refused by the store. */
  tests?: { restored: number; kept: number; failed: number };
}

export function restoreSummary(c: RestoreCounts): string {
  const parts: string[] = [];
  parts.push(`Restored ${c.restored} ticket${c.restored === 1 ? "" : "s"}${c.withVideo ? ` (${c.withVideo} with video)` : ""}`);
  if (c.kept) parts.push(`${c.kept} already here (kept as they are)`);
  if (c.failed) parts.push(`${c.failed} couldn't be restored`);
  const t = c.tests;
  if (t && (t.restored || t.kept || t.failed)) {
    parts.push(`${t.restored} test${t.restored === 1 ? "" : "s"} restored${t.kept ? `, ${t.kept} already here` : ""}${t.failed ? `, ${t.failed} couldn't be restored` : ""}`);
  }
  if (c.skipped) parts.push(`${c.skipped} unreadable, left out`);
  return parts.join(" · ");
}
