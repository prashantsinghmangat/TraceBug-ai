// ── One audit, as a line in Home's Site Audits log (ADR 011, Phase 5) ──────
// Audit runs live in the page's own tab (last-run.ts) and vanish with it, so
// Home keeps a small summary of each: where, when, which scan, the scores and
// how many findings of each severity. No finding text, selectors or page
// content: those stay in the run and in the exported file. The worker rebuilds
// this object field by field and adds the site from the sender, so nothing
// here is trusted on the way in.

import type { AuditCategory, AuditRunOf, AuditScan } from "./types";

export type AuditSeverity = "critical" | "serious" | "moderate" | "minor";

export interface AuditSummary {
  id: string;
  /** The run's URL, already masked by buildAuditRun (no query secrets). */
  url: string;
  scan: AuditScan;
  scannedAt: number;
  /** Overall score, null when no scored category ran. */
  overall: number | null;
  categories: Partial<Record<AuditCategory, number>>;
  /** Findings per severity in the run (after the cap) plus how many the cap left out. */
  counts: Record<AuditSeverity, number>;
  truncated: number;
}

const SEVERITIES: AuditSeverity[] = ["critical", "serious", "moderate", "minor"];

export function summarizeAudit(run: AuditRunOf<{ severity?: string }>): AuditSummary {
  const counts: Record<AuditSeverity, number> = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  for (const f of run.findings || []) {
    const s = f && (f.severity as AuditSeverity);
    if (SEVERITIES.includes(s)) counts[s]++;
  }
  const categories: Partial<Record<AuditCategory, number>> = {};
  for (const [k, v] of Object.entries(run.score?.categories || {})) {
    if (typeof v === "number") categories[k as AuditCategory] = Math.round(v);
  }
  return {
    id: run.id,
    url: run.url,
    scan: run.scan ?? "full",
    scannedAt: run.scannedAt,
    overall: typeof run.score?.overall === "number" ? Math.round(run.score.overall) : null,
    categories,
    counts,
    truncated: run.truncated || 0,
  };
}
