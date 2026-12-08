// ── Cloud-upload sanitization ─────────────────────────────────────────────
// Runs on a BugReport right before it's serialized into an HTML blob for
// cloud upload. Goal: strip secrets that may have been captured incidentally
// in network response snippets, console output, or URL query strings, so they
// never leave the user's machine.
//
// Scope: text fields only. Screenshots and video frames are NOT scanned —
// users who screenshot a password input will share that screenshot. Document
// this limitation in the share-modal copy.

import type { BugReport, ContextData, StorageEntry } from "../types";
import { isCustomSensitiveKey } from "./custom-redaction";
import { isSensitiveParamName } from "../url-hygiene";
// The text rules live in log-text.ts (no DOM, no report types) so the Node side
// shares them; re-exported here for the browser callers.
import { REDACTED, sanitizeText } from "./log-text";
export { sanitizeLogText, sanitizeTokenShapes } from "./log-text";

function sanitizeUrl(url: string): string {
  if (typeof url !== "string" || url.length === 0) return url;
  try {
    // Try to parse — if not absolute, treat as path with query.
    const isAbs = /^[a-z][a-z0-9+.-]*:/i.test(url);
    const u = new URL(isAbs ? url : `http://_placeholder_${url.startsWith("/") ? "" : "/"}${url}`);
    let changed = false;
    u.searchParams.forEach((_v, k) => {
      // Shared matcher with the capture path (url-hygiene) — no list drift.
      if (isSensitiveParamName(k) || isCustomSensitiveKey(k)) {
        u.searchParams.set(k, REDACTED);
        changed = true;
      }
    });
    if (!changed) return sanitizeText(url);
    const out = isAbs ? u.toString() : u.pathname + u.search + u.hash;
    return sanitizeText(out);
  } catch {
    return sanitizeText(url);
  }
}

// Returns a new sanitized BugReport. The original object is not mutated, so
// the local download / export-to-html path keeps the unsanitized version.
export function sanitizeReportForUpload(report: BugReport): BugReport {
  // structuredClone is Safari 15.2+ / Firefox 94+. The JSON round-trip
  // fallback is fine here: BugReport is plain data (no Dates/Maps/Blobs —
  // video carries dataUrl strings, not Blob refs, through this path).
  const out: BugReport =
    typeof structuredClone === "function"
      ? structuredClone(report)
      : (JSON.parse(JSON.stringify(report)) as BugReport);

  if (out.consoleErrors) {
    out.consoleErrors = out.consoleErrors.map((e) => ({
      ...e,
      message: sanitizeText(e.message),
      stack: sanitizeText(e.stack ?? undefined),
    }));
  }
  if (out.consoleLogs) {
    out.consoleLogs = out.consoleLogs.map((e) => ({
      ...e,
      message: sanitizeText(e.message),
      stack: sanitizeText(e.stack ?? undefined),
    }));
  }
  if (out.networkErrors) {
    out.networkErrors = out.networkErrors.map((e) => ({
      ...e,
      url: sanitizeUrl(e.url),
      response: sanitizeText(e.response ?? undefined),
    }));
  }
  if (out.networkRequests) {
    out.networkRequests = out.networkRequests.map((e) => ({
      ...e,
      url: sanitizeUrl(e.url),
      response: sanitizeText(e.response ?? undefined),
    }));
  }
  if (out.steps) out.steps = sanitizeText(out.steps);
  if (out.summary) out.summary = sanitizeText(out.summary);
  if (out.title) out.title = sanitizeText(out.title);
  if (Array.isArray(out.sessionSteps)) out.sessionSteps = out.sessionSteps.map((s) => sanitizeText(s));
  if (out.actionChips) {
    out.actionChips = out.actionChips.map((c) => ({
      ...c,
      target: sanitizeText(c.target ?? undefined),
      detail: sanitizeText(c.detail ?? undefined),
    }));
  }
  if (out.storage) {
    // Storage values are already key-redacted at capture; run the token-shape
    // pass too as defense-in-depth before they leave the machine.
    const scrub = (entries: StorageEntry[]) =>
      entries.map((e) => ({ ...e, value: sanitizeText(e.value) }));
    out.storage.local = scrub(out.storage.local || []);
    out.storage.session = scrub(out.storage.session || []);
    if (out.storage.cookies) out.storage.cookies = scrub(out.storage.cookies);
  }
  if (out.environment?.url) out.environment.url = sanitizeUrl(out.environment.url);
  if (out.context && typeof out.context === "object") {
    const ctx: ContextData = {};
    for (const [k, v] of Object.entries(out.context)) {
      ctx[k] = typeof v === "string" ? sanitizeText(v) : v;
    }
    out.context = ctx;
  }

  return out;
}
