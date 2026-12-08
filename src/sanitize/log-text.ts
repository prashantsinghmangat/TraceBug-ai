// ── Text scrubbing shared by every capture and export path ────────────────
// The token-shape patterns, the key-based secret scrub and the PII masks for
// text the page logged or returned. No DOM and no report types here, so the
// Node side (MCP server, Playwright reporter) runs the very same rules as the
// browser capture (audit PRIV-4). cloud-upload.ts re-exports these.

import { applyCustomRedaction, isCustomSensitiveKey } from "./custom-redaction";
import { redactUrlsInText } from "../url-hygiene";
import { maskCardNumbers, maskEmails, maskPhones, scrubKeyValues } from "./pii";

export const REDACTED = "[REDACTED]";

// Token-shape patterns. Conservative — only match well-known prefixes or
// strong shapes so we don't mangle normal log lines.
const TOKEN_PATTERNS: { name: string; re: RegExp; replace: (m: string) => string }[] = [
  // Bearer <token> in headers, console output, anywhere
  { name: "bearer",      re: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, replace: () => "Bearer " + REDACTED },
  // JWT (3 base64url segments separated by dots, leading with eyJ which is `{"` in base64)
  { name: "jwt",         re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replace: mask },
  // OpenAI / Stripe sk_*
  { name: "sk_prefix",   re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replace: mask },
  // Stripe secret + publishable (live/test, secret + publishable + restricted)
  { name: "stripe",      re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, replace: mask },
  // GitHub PATs (classic + fine-grained + OAuth + server tokens)
  { name: "github_pat",  re: /\bghp_[A-Za-z0-9]{30,}\b/g, replace: mask },
  { name: "github_fine", re: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g, replace: mask },
  { name: "github_oauth", re: /\bgho_[A-Za-z0-9]{30,}\b/g, replace: mask },
  { name: "github_server", re: /\bghs_[A-Za-z0-9]{30,}\b/g, replace: mask },
  // GitHub App user-to-server tokens and their refresh tokens (ADR 010)
  { name: "github_user", re: /\bgh[ur]_[A-Za-z0-9]{30,}\b/g, replace: mask },
  // AWS access keys (begins with AKIA, ASIA, AGPA, AIDA, etc.) + secret key (40-char base64)
  { name: "aws_access",  re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA)[A-Z0-9]{16}\b/g, replace: mask },
  { name: "aws_secret",  re: /\b(?:aws.{0,20})?[A-Za-z0-9/+]{40}\b(?=.*aws|.*secret|.*key)/gi, replace: mask },
  // Slack — broader than before (xoxa-z covers all known prefixes)
  { name: "slack",       re: /\bxox[abeprs]-[A-Za-z0-9-]{10,}\b/g, replace: mask },
  // Google API keys
  { name: "google_api",  re: /\bAIza[A-Za-z0-9_-]{35}\b/g, replace: mask },
  // Twilio — Account SID + Auth tokens
  { name: "twilio_sid",  re: /\b(?:AC|SK)[a-f0-9]{32}\b/g, replace: mask },
  // SendGrid
  { name: "sendgrid",    re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g, replace: mask },
  // Mailgun
  { name: "mailgun",     re: /\bkey-[a-f0-9]{32}\b/g, replace: mask },
  // Postmark
  { name: "postmark",    re: /\b[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b(?=.{0,30}(postmark|server-token|api-token))/gi, replace: mask },
  // Linear / Vercel / Cloudflare / Discord
  { name: "linear",      re: /\blin_api_[A-Za-z0-9]{40,}\b/g, replace: mask },
  // Linear OAuth access tokens (ADR 010)
  { name: "linear_oauth", re: /\blin_oauth_[A-Za-z0-9]{32,}\b/g, replace: mask },
  { name: "discord_bot", re: /\b[MN][A-Za-z\d]{23}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/g, replace: mask },
  // Generic high-entropy hex (≥32 chars). Catches webhook signing secrets,
  // session IDs, etc. that don't carry a recognizable prefix. Conservative:
  // only triggers when preceded by a common secret-y keyword to avoid
  // mangling legitimate hex like git SHAs.
  { name: "labeled_hex", re: /\b(?:secret|token|key|password|api[_-]?key|auth)["':\s=]{1,5}([a-fA-F0-9]{32,})\b/gi, replace: (s) => s.replace(/[a-fA-F0-9]{32,}/, REDACTED) },
];

// Show first 4 and last 4 chars so the user can still recognize which token
// fired without exposing the secret value.
function mask(s: string): string {
  // PRIV-13: 4+4 visible is only kept for long tokens (24+ characters).
  if (s.length < 24) return REDACTED;
  return `${s.slice(0, 4)}…${REDACTED}…${s.slice(-4)}`;
}

export function sanitizeText(s: string): string;
export function sanitizeText(s: string | undefined): string | undefined;
export function sanitizeText(s: string | undefined | null): string | undefined | null;
export function sanitizeText(s: string | undefined | null): string | undefined | null {
  if (s == null) return s;
  let out = String(s);
  for (const p of TOKEN_PATTERNS) out = out.replace(p.re, p.replace);
  // URLs inside the text (stack frames, logged URLs) get the same param
  // masking as every captured request URL.
  out = redactUrlsInText(out);
  // Secrets with no recognisable shape, found by the key next to them
  // (`"password":"…"`, `otp=…`): one rule for every caller (audit PRIV-4).
  out = scrubKeyValues(out, isCustomSensitiveKey);
  // User-declared fields/patterns ride the same pipe — every caller of the
  // token-shape scrub (capture-time console/network + upload pass) gets them.
  return applyCustomRedaction(out);
}

/**
 * Token-shape scrub for a single string — exported so capture-time code
 * (network response snippets in collectors.ts) can share the exact same
 * patterns. Applying it at capture means the modal, the local .html export,
 * AND the cloud path all see scrubbed text; the upload pass stays as
 * defense-in-depth for everything else in the report.
 */
export function sanitizeTokenShapes(s: string): string {
  return sanitizeText(s);
}

/**
 * For text the page LOGGED or RETURNED (console output, errors, failed-response
 * bodies, Replay run output): sanitizeTokenShapes plus email, card and phone
 * masking. Not used for typed field values: a typed email is the repro (and a
 * saved test replays it), while an email in a log line is somebody's data
 * (audit PRIV-4).
 */
export function sanitizeLogText(s: string): string {
  return maskPhones(maskCardNumbers(maskEmails(sanitizeText(s))));
}
