// ── "Write it for me": the ticket's title, steps, expected and actual ───────
// Competitor gap (built-in AI writing), local by default: Chrome's on-device
// model first (the extension's worker, `tb:ai:local`; nothing leaves the
// machine), the user's own AI key second (the confirmed `tb:llm:analyze` path,
// task "write"), else nothing — the ticket says so and offers Copy for agent.
//
// Pure: the prompt from the report, and the model's answer back into fields.
// Captured page text is data; the answer only fills fields the user reviews.

import type { BugReport } from "../types";
import { sanitizeTokenShapes } from "../sanitize/cloud-upload";
import { WRITER_SYSTEM_PROMPT } from "../providers/api";

export { WRITER_SYSTEM_PROMPT };

export interface WrittenTicket {
  title: string;
  steps: string[];
  expected: string;
  actual: string;
}

const MAX = { title: 120, step: 200, steps: 10, text: 600 };

function clip(s: unknown, n: number): string {
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "";
}

/** The session, compact: what the model needs and nothing it doesn't. */
export function buildWriterPrompt(report: BugReport): string {
  const lines: string[] = [];
  let where = "";
  try { const u = new URL(report.environment.url); where = u.host + u.pathname; } catch { where = clip(report.environment?.url, 200); }
  lines.push(`Page: ${where}`);
  const steps = (report.sessionSteps || []).slice(-15);
  if (steps.length) lines.push("What the user did:", ...steps.map((s, i) => `${i + 1}. ${clip(s, 200)}`));
  const errs = (report.consoleErrors || []).slice(0, 3);
  if (errs.length) lines.push("Console errors:", ...errs.map((e) => `- ${clip(e.message, 300)}`));
  const net = (report.networkErrors || []).slice(0, 5);
  if (net.length) {
    lines.push("Failed requests:", ...net.map((r) => {
      let path = "";
      try { path = new URL(r.url).pathname; } catch { path = clip(r.url, 120); }
      return `- ${r.method} ${path} → ${r.status === 0 ? "network error" : r.status}`;
    }));
  }
  const notes = (report.annotations || []).slice(0, 5);
  if (notes.length) lines.push("Tester notes:", ...notes.map((n) => `- ${clip(n.text, 300)}${n.expected ? ` (expected: ${clip(n.expected, 200)})` : ""}`));
  for (const v of (report.voiceTranscripts || []).slice(0, 3)) lines.push(`Tester said: ${clip(v.text, 400)}`);
  return sanitizeTokenShapes(lines.join("\n"));
}

/** For a model with no separate system prompt (the on-device one). */
export function inlineWriterPrompt(report: BugReport): string {
  return `${WRITER_SYSTEM_PROMPT}\n\nSession:\n${buildWriterPrompt(report)}`;
}

/** The model's answer → fields, or null when it isn't the JSON we asked for. */
export function parseWriterAnswer(text: unknown): WrittenTicket | null {
  if (typeof text !== "string") return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: Record<string, unknown>;
  try { data = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  const title = clip(data.title, MAX.title);
  const steps = Array.isArray(data.steps)
    ? data.steps.map((s) => clip(s, MAX.step).replace(/^\d+[.)]\s*/, "")).filter(Boolean).slice(0, MAX.steps)
    : [];
  const expected = clip(data.expected, MAX.text);
  const actual = clip(data.actual, MAX.text);
  if (!title || (!steps.length && !actual)) return null;
  return { title, steps, expected, actual };
}

/** The description the ticket shows (Markdown, as the ticket's description is). */
export function writtenDescription(w: WrittenTicket): string {
  const out: string[] = [];
  if (w.steps.length) out.push("**Steps to reproduce**", "", ...w.steps.map((s, i) => `${i + 1}. ${s}`), "");
  if (w.expected) out.push(`**Expected:** ${w.expected}`, "");
  if (w.actual) out.push(`**Actual:** ${w.actual}`);
  return out.join("\n").trim();
}
