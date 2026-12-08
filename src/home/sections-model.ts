// ── Home: Site Audits, Usage and Account, the data side (ADR 011, Phase 5) ──
// Pure, so the wording and the arithmetic are unit-tested without a DOM.

import { AUDIT_SCANS, type AuditCategory, type AuditScan } from "../audit/types";
import { formatSize, hostOf } from "./model";

/** One line of the worker's audit log (background.js cleanAuditSummary). */
export interface AuditLogEntry {
  id: string;
  origin: string;
  url: string;
  scan: AuditScan;
  scannedAt: number;
  overall: number | null;
  categories: Partial<Record<AuditCategory, number>>;
  counts: { critical: number; serious: number; moderate: number; minor: number };
  truncated: number;
}

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  accessibility: "Accessibility", ui: "UI", mobile: "Mobile", performance: "Performance", seo: "SEO", runtime: "Runtime",
};

export type Band = "good" | "fair" | "poor";
/** Same bands as the audit panel (src/audit/score.ts). */
export function band(score: number): Band {
  return score >= 90 ? "good" : score >= 50 ? "fair" : "poor";
}

export function scanLabel(scan: string): string {
  return (AUDIT_SCANS as Record<string, { label: string }>)[scan]?.label || "All checks";
}

/** Where the audit ran, without the masked query: host + path. */
export function auditPlace(e: Pick<AuditLogEntry, "url" | "origin">): { host: string; path: string; link: string } {
  try {
    const u = new URL(e.url);
    const ok = u.protocol === "http:" || u.protocol === "https:";
    return { host: u.host, path: u.pathname || "/", link: ok ? `${u.origin}${u.pathname}` : "" };
  } catch {
    return { host: hostOf(e.origin), path: "/", link: "" };
  }
}

export function findingsText(c: AuditLogEntry["counts"], truncated = 0): string {
  const total = c.critical + c.serious + c.moderate + c.minor + (truncated || 0);
  if (!total) return "No problems found";
  const parts = [
    c.critical ? `${c.critical} critical` : "",
    c.serious ? `${c.serious} serious` : "",
    c.moderate ? `${c.moderate} moderate` : "",
    c.minor ? `${c.minor} minor` : "",
  ].filter(Boolean);
  return `${total} problem${total === 1 ? "" : "s"}${parts.length ? ` · ${parts.join(", ")}` : ""}`;
}

export function categoryScores(e: Pick<AuditLogEntry, "categories">): { name: string; score: number; band: Band }[] {
  return (Object.keys(CATEGORY_LABELS) as AuditCategory[])
    .filter((k) => typeof e.categories[k] === "number")
    .map((k) => ({ name: CATEGORY_LABELS[k], score: e.categories[k] as number, band: band(e.categories[k] as number) }));
}

// ── Site Audit allowance (ADR 009) ──────────────────────────────────────────
export interface Permit { allowed: boolean; signedIn: boolean; remaining: number | null; free?: number }

export function allowanceText(p: Permit | null): string {
  if (!p) return "Couldn't read your Site Audit allowance.";
  if (p.signedIn) return "Unlimited Site Audits: you're signed in.";
  const free = p.free || 3;
  const left = Math.max(0, p.remaining ?? 0);
  if (left > 0) return `${left} of ${free} free audits left. Sign in (free) for unlimited.`;
  return p.allowed
    ? "Free audits used. Sign-in can't be reached right now, so audits keep working for a while."
    : "Free audits used. Sign in (free) for unlimited audits.";
}

// ── Usage ───────────────────────────────────────────────────────────────────
export interface UsageInput {
  tickets: number;
  ticketBytes: number;
  audits: number;
  /** navigator.storage.estimate() for the extension; null when unavailable. */
  estimate: { usage?: number; quota?: number } | null;
}

/** Average ticket size assumed before any ticket is saved. */
const TYPICAL_TICKET = 250 * 1024;

export function roomForTickets(u: UsageInput): number | null {
  const q = u.estimate?.quota, used = u.estimate?.usage;
  if (typeof q !== "number" || typeof used !== "number" || q <= 0) return null;
  const avg = u.tickets > 0 && u.ticketBytes > 0 ? u.ticketBytes / u.tickets : TYPICAL_TICKET;
  return Math.max(0, Math.floor((q - used) / Math.max(avg, 1024)));
}

export function roomText(n: number | null): string {
  if (n === null) return "This browser doesn't say how much room is left.";
  if (n >= 10000) return "Room for 10,000+ more tickets.";
  if (n === 0) return "No room for more tickets. Delete some to make space.";
  return `Room for about ${n.toLocaleString("en-US")} more ticket${n === 1 ? "" : "s"}.`;
}

export function storageText(u: UsageInput): string {
  const q = u.estimate?.quota, used = u.estimate?.usage;
  if (typeof q !== "number" || typeof used !== "number" || q <= 0) return `${formatSize(u.ticketBytes) || "0 KB"} of tickets`;
  return `${formatSize(used) || "0 KB"} used of ${formatSize(q)}`;
}

/** 0–100 for the meter; null without an estimate. */
export function usedPercent(u: UsageInput): number | null {
  const q = u.estimate?.quota, used = u.estimate?.usage;
  if (typeof q !== "number" || typeof used !== "number" || q <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((used / q) * 1000) / 10));
}
