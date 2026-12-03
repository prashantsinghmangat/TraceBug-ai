// ── Saved tickets in the extension's store (ADR 011) ───────────────────────
// In extension mode a saved ticket lives in the extension's IndexedDB, not in
// this page's localStorage. This module is the page side of that: it asks the
// worker (through the content script) to save, list, read and delete THIS
// site's tickets. The worker decides the site from Chrome's sender record, so
// nothing here can reach another site's tickets.
//
// The npm SDK (page mode) never calls the worker: usesTicketStore() is false
// and every caller keeps using src/storage.ts as before.
//
// A short-lived cache of the card list keeps the toolbar badge synchronous.
// It is refreshed after every save/delete and on demand.
// ─────────────────────────────────────────────────────────────────────────────

import { rpcCall } from "./ext-rpc";
import { isExtensionMode } from "./ext-transport";
import type { StoredSession } from "./types";

/** Card data for one saved ticket, as ticket-store.js returns it. */
export interface TicketMeta {
  id: string;
  origin: string;
  title: string;
  errorSummary: string;
  /** The page the bug happened on (environment.url). Absent on tickets saved before it was recorded. */
  url?: string;
  createdAt: number;
  updatedAt: number;
  savedAt: number;
  eventsCount: number;
  shotsCount: number;
  size: number;
  screenshotsDropped: boolean;
  thumbnail: string;
  /** The issue filed from this ticket (written by the worker after Create).
   *  `tracker` is "jira" or "linear"; absent = GitHub. */
  issue?: { url: string; ref: string; at: number; tracker?: "jira" | "linear" };
  /** The screen recording saved with the ticket (owner, 2026-12-01). Set by the
   *  worker only once every piece is stored. */
  video?: { mimeType: string; sizeBytes: number; durationMs: number; pieces: number; at: number; endReason?: string };
  /** Workflow status set from Home; absent = open. */
  status?: "open" | "in_progress" | "dev_done" | "qa_ready" | "uat_ready" | "closed";
  statusAt?: number;
}

export type TicketStoreCode =
  | "bad_origin" | "bad_ticket" | "too_large" | "conflict" | "storage_full"
  | "write_failed" | "unverified" | "not_found" | "rejected" | "unavailable" | "failed" | "bad_video";

export type StoreResult<T> = ({ ok: true } & T) | { ok: false; code: TicketStoreCode | "transport"; error: string };

const RPC_TIMEOUT_MS = 20000;

let _cache: TicketMeta[] | null = null;

/** True when saved tickets go to the extension's store. */
export function usesTicketStore(): boolean {
  return isExtensionMode();
}

async function call<T>(type: string, data?: unknown): Promise<StoreResult<T>> {
  try {
    const res = await rpcCall<StoreResult<T> | null>(type, data, RPC_TIMEOUT_MS);
    if (res && typeof res === "object" && "ok" in res) return res;
    return { ok: false, code: "transport", error: "No answer from the extension." };
  } catch (err) {
    return { ok: false, code: "transport", error: (err as Error)?.message || "No answer from the extension." };
  }
}

function emitChanged(): void {
  try { window.dispatchEvent(new CustomEvent("tracebug:tickets-changed")); } catch {}
}

/**
 * Save one ticket. Resolves ok only after the worker has read the ticket back
 * (ticket-store.js verifies every write), so a caller may show "Saved" on ok.
 */
export async function saveTicketToStore(session: StoredSession): Promise<StoreResult<{ meta: TicketMeta }>> {
  let snapshot: StoredSession;
  try {
    snapshot = JSON.parse(JSON.stringify(session));
  } catch {
    return { ok: false, code: "bad_ticket", error: "The ticket can't be stored." };
  }
  delete (snapshot as { inStore?: boolean }).inStore;
  const res = await call<{ meta: TicketMeta }>("tb:tickets:save", { ticket: snapshot });
  if (res.ok) {
    _cache = upsert(_cache, res.meta);
    emitChanged();
  }
  return res;
}

/** This site's saved tickets, newest first. Refreshes the cache. */
export async function listStoredTickets(): Promise<StoreResult<{ tickets: TicketMeta[] }>> {
  const res = await call<{ tickets: TicketMeta[] }>("tb:tickets:list");
  if (res.ok) _cache = Array.isArray(res.tickets) ? res.tickets : [];
  return res;
}

export async function getStoredTicket(id: string): Promise<StoreResult<{ meta: TicketMeta; ticket: StoredSession }>> {
  return call<{ meta: TicketMeta; ticket: StoredSession }>("tb:tickets:get", { id });
}

export async function deleteStoredTicket(id: string): Promise<StoreResult<object>> {
  const res = await call<object>("tb:tickets:delete", { id });
  if (res.ok || res.code === "not_found") {
    if (_cache) _cache = _cache.filter((m) => m.id !== id);
    emitChanged();
  }
  return res;
}

// ── The ticket's recording (owner, 2026-12-01) ─────────────────────────────
/** Raw bytes per piece: a multiple of 3, so every piece is whole base64. */
export const VIDEO_PIECE_BYTES = 6 * 1024 * 1024;
/** Above this, Save offers to trim first. Never a limit. */
export const LARGE_VIDEO_BYTES = 50 * 1024 * 1024;

export interface VideoSource { blob?: Blob; dataUrl?: string; mimeType: string; sizeBytes: number; durationMs: number; endReason?: string }

function blobPieceBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** The recording as base64 pieces, read one at a time (a long video never
 *  sits in memory twice as one string). */
export function videoPieces(src: VideoSource): { total: number; piece(i: number): Promise<string> } {
  if (src.blob && src.blob.size > 0) {
    const blob = src.blob;
    const total = Math.max(1, Math.ceil(blob.size / VIDEO_PIECE_BYTES));
    return { total, piece: (i) => blobPieceBase64(blob.slice(i * VIDEO_PIECE_BYTES, (i + 1) * VIDEO_PIECE_BYTES)) };
  }
  const b64 = (src.dataUrl || "").replace(/^data:[^,]*,/, "");
  const step = (VIDEO_PIECE_BYTES / 3) * 4;
  const total = Math.max(1, Math.ceil(b64.length / step));
  return { total, piece: async (i) => b64.slice(i * step, (i + 1) * step) };
}

/**
 * Save the ticket's recording next to it, piece by piece. Resolves ok only
 * when the worker has checked every piece is stored. The ticket itself is
 * already saved; a failure here leaves it saved without video.
 */
export async function saveTicketVideo(
  id: string, src: VideoSource, onProgress?: (fraction: number) => void,
): Promise<StoreResult<{ meta?: TicketMeta }>> {
  let pieces: { total: number; piece(i: number): Promise<string> };
  try { pieces = videoPieces(src); } catch { return { ok: false, code: "failed", error: "The video couldn't be read." }; }
  let last: StoreResult<{ done?: boolean; meta?: TicketMeta }> = { ok: false, code: "failed", error: "No video." };
  for (let i = 0; i < pieces.total; i++) {
    let data: string;
    try { data = await pieces.piece(i); } catch { return { ok: false, code: "failed", error: "The video couldn't be read." }; }
    if (!data) return { ok: false, code: "failed", error: "The video is empty." };
    last = await call<{ done?: boolean; meta?: TicketMeta }>("tb:tickets:video-put", {
      id, i, total: pieces.total, data, mimeType: src.mimeType || "video/webm",
      sizeBytes: src.sizeBytes, durationMs: src.durationMs,
      // Why it stopped by itself (recording-end.ts), kept for Home's export.
      ...(src.endReason ? { endReason: src.endReason } : {}),
    });
    if (!last.ok) return last;
    onProgress?.((i + 1) / pieces.total);
  }
  if (last.ok && last.meta) { _cache = upsert(_cache, last.meta); emitChanged(); }
  return last.ok && last.done ? { ok: true, meta: last.meta } : { ok: false, code: "unverified", error: "The video could not be saved." };
}

export async function storedTicketUsage(): Promise<StoreResult<{ count: number; bytes: number }>> {
  return call<{ count: number; bytes: number }>("tb:tickets:usage");
}

/** The last list seen, or null before the first one. Synchronous, for badges. */
export function cachedStoredTickets(): TicketMeta[] | null {
  return _cache;
}

/** Tests only. */
export function resetTicketStoreCacheForTests(): void {
  _cache = null;
}

function upsert(list: TicketMeta[] | null, meta: TicketMeta): TicketMeta[] {
  const rest = (list || []).filter((m) => m.id !== meta.id);
  return [meta, ...rest].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
