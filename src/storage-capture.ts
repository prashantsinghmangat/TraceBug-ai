// ── Web Storage snapshot ──────────────────────────────────────────────────
// Captures localStorage + sessionStorage at report-build time. Values under
// sensitive-looking keys (or that look like tokens) are redacted here, at the
// source, so secrets never enter the report object in the first place. Every
// other value is scrubbed INSIDE as well (sanitize/pii.ts): emails anywhere,
// personal-data and secret fields in JSON, embedded token shapes. The
// cloud-upload sanitizer (sanitize/cloud-upload.ts) runs a second pass for
// defense-in-depth.

import { StorageEntry, StorageSnapshot } from "./types";
import { isCustomSensitiveKey } from "./sanitize/custom-redaction";
import { scrubStoredValue } from "./sanitize/pii";
import { sanitizeTokenShapes } from "./sanitize/cloud-upload";

// Cap per storage area so a page with thousands of keys can't bloat the report.
const MAX_ENTRIES_PER_AREA = 50;
// Cap individual value length — full tokens/blobs aren't useful for debugging.
const MAX_VALUE_LEN = 300;

// Keys whose values are masked outright. Conservative — matches the spirit of
// the network/query redaction in collectors + sanitize/cloud-upload.
const SENSITIVE_KEY = /token|secret|auth|password|passwd|pwd|jwt|session|api[_-]?key|access|refresh|credential|private/i;

// Value shapes that are almost certainly credentials regardless of key name.
const SENSITIVE_VALUE = /^(eyJ[A-Za-z0-9_-]{10,})|(sk-[A-Za-z0-9]{16,})|(gh[pousr]_[A-Za-z0-9]{20,})|(Bearer\s+)/;

// TraceBug's own bookkeeping keys (sessions, drafts, toolbar position, theme).
// They're about the SDK, not the app under test — pure noise in a bug report.
const INTERNAL_KEY = /^tracebug[_-]/i;

// Cookie values are opt-in (config.captureCookieValues): document.cookie holds
// every non-HttpOnly cookie of the host, most of them unrelated to the bug.
let _cookieValues = false;

/** Set from TraceBug.init (captureCookieValues); reset on destroy. */
export function setCookieValueCapture(on: boolean): void {
  _cookieValues = on;
}

const isSecretName = (k: string) => SENSITIVE_KEY.test(k) || isCustomSensitiveKey(k);

/** Mask personal data and tokens inside a value whose key looked harmless.
 *  `redacted` is true when anything was masked, so the UI shows the lock. */
function scrubInside(value: string): { value: string; redacted: boolean } {
  const scrubbed = sanitizeTokenShapes(scrubStoredValue(value, isSecretName));
  return { value: scrubbed, redacted: scrubbed !== value };
}

const cap = (v: string) => (v.length > MAX_VALUE_LEN ? v.slice(0, MAX_VALUE_LEN) + "…" : v);

function maskValue(raw: string): string {
  if (!raw) return "";
  // PRIV-13: below 24 characters, 4+4 visible would be a third or more of
  // the secret, so nothing is kept.
  if (raw.length < 24) return "[REDACTED]";
  // Keep first/last 4 so a tester can recognize which value it is.
  return `${raw.slice(0, 4)}…${raw.slice(-4)} [REDACTED]`;
}

function readArea(area: Storage): { entries: StorageEntry[]; truncated: number } {
  const entries: StorageEntry[] = [];
  let truncated = 0;
  let len = 0;
  try {
    len = area.length;
  } catch {
    // Accessing storage can throw (disabled, sandboxed, SecurityError).
    return { entries, truncated: 0 };
  }
  for (let i = 0; i < len; i++) {
    let key: string | null = null;
    let value = "";
    try {
      key = area.key(i);
      // Skip before reading: tracebug_sessions can be megabytes.
      if (key == null || INTERNAL_KEY.test(key)) continue;
      value = area.getItem(key) ?? "";
    } catch {
      continue;
    }
    if (entries.length >= MAX_ENTRIES_PER_AREA) {
      truncated++;
      continue;
    }
    const sensitive = SENSITIVE_KEY.test(key) || SENSITIVE_VALUE.test(value) || isCustomSensitiveKey(key);
    let outValue: string;
    let redacted = false;
    if (sensitive) {
      outValue = maskValue(value);
      redacted = true;
    } else {
      // Scrub BEFORE capping, so a cut never leaves half an email behind.
      const inner = scrubInside(value);
      outValue = cap(inner.value);
      redacted = inner.redacted;
    }
    entries.push(redacted ? { key, value: outValue, redacted: true } : { key, value: outValue });
  }
  return { entries, truncated };
}

// Cookies visible to page JS (document.cookie never exposes HttpOnly ones —
// which is exactly the boundary we want: HttpOnly cookies are auth material).
function readCookies(): { entries: StorageEntry[]; truncated: number } {
  const entries: StorageEntry[] = [];
  let truncated = 0;
  let raw = "";
  try {
    raw = document.cookie || "";
  } catch {
    return { entries, truncated };
  }
  if (!raw) return { entries, truncated };
  for (const part of raw.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1);
    if (INTERNAL_KEY.test(key)) continue;
    if (entries.length >= MAX_ENTRIES_PER_AREA) {
      truncated++;
      continue;
    }
    if (!_cookieValues) {
      entries.push({ key, value: "", valueOmitted: true });
      continue;
    }
    const sensitive = SENSITIVE_KEY.test(key) || SENSITIVE_VALUE.test(value) || isCustomSensitiveKey(key);
    if (sensitive) {
      entries.push({ key, value: maskValue(value), redacted: true });
    } else {
      const inner = scrubInside(value);
      entries.push(inner.redacted ? { key, value: cap(inner.value), redacted: true } : { key, value: cap(value) });
    }
  }
  return { entries, truncated };
}

/**
 * Snapshot the current page's Web Storage with sensitive values redacted.
 * Safe to call in any context — returns empty arrays if storage is unavailable.
 */
export function captureStorageSnapshot(): StorageSnapshot {
  const snapshot: StorageSnapshot = { local: [], session: [] };
  if (typeof window === "undefined") return snapshot;

  try {
    const ls = readArea(window.localStorage);
    snapshot.local = ls.entries;
    if (ls.truncated > 0) snapshot.localTruncated = ls.truncated;
  } catch {
    /* localStorage unavailable */
  }
  try {
    const ss = readArea(window.sessionStorage);
    snapshot.session = ss.entries;
    if (ss.truncated > 0) snapshot.sessionTruncated = ss.truncated;
  } catch {
    /* sessionStorage unavailable */
  }
  try {
    const ck = readCookies();
    if (ck.entries.length > 0) snapshot.cookies = ck.entries;
    if (ck.truncated > 0) snapshot.cookiesTruncated = ck.truncated;
  } catch {
    /* cookies unavailable */
  }
  return snapshot;
}
