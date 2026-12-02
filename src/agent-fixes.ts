// ── Agent fixes: the two-way loop without a server (ADR 012) ────────────────
// A coding agent that fixed a bug calls the MCP tool `mark_fixed`. The MCP
// server is a stdio process reading local files; it can't reach the extension
// (no backend, no native messaging). So it writes what it did into
// `tracebug-fixes.json` next to the report, and Home's "Import agent fixes"
// reads that file (the user picks it), sets each ticket to Dev done and adds
// the agent's note to its description. The ticket id IS the report's
// `meta.sessionId`.
//
// Pure and shared: the CLI (cli/mcp-server.ts) writes with mergeFix, Home
// (src/home/app.ts) reads with parseFixes. Everything from the file is data:
// capped, typed, and rendered as text.

export const FIXES_FILE = "tracebug-fixes.json";
export const FIXES_FORMAT = "tracebug-fixes";
export const FIXES_VERSION = 1;

const MAX_SUMMARY = 2000;
const MAX_FILES = 50;
const MAX_PATH = 300;
const MAX_ENTRIES = 500;
const ID_RE = /^[\w.-]{1,128}$/;

export interface FixEntry {
  /** The ticket id = the report's meta.sessionId. */
  id: string;
  /** What the agent changed and why, in a few sentences. */
  summary: string;
  /** Files the fix touched (repo-relative). */
  files: string[];
  /** The report's title, so a person reading the file knows which bug. */
  title: string;
  /** When it was recorded (ms). Also what makes a re-import a no-op. */
  at: number;
}

interface FixesFile {
  format: string;
  version: number;
  fixes: FixEntry[];
}

function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "";
}

/** One entry, rebuilt key by key; null when it isn't one. */
export function cleanFix(raw: unknown): FixEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && ID_RE.test(r.id) ? r.id : "";
  const summary = cleanText(r.summary, MAX_SUMMARY);
  const at = typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? Math.floor(r.at) : 0;
  if (!id || !summary || !at) return null;
  const files = Array.isArray(r.files)
    ? r.files.map((f) => cleanText(f, MAX_PATH)).filter((f) => f && !/[\n<>]/.test(f)).slice(0, MAX_FILES)
    : [];
  return { id, summary, files, title: cleanText(r.title, 300), at };
}

/** The fixes in a file's text, newest last; [] for anything that isn't one. */
export function parseFixes(text: string): FixEntry[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return []; }
  const f = data as Partial<FixesFile> | null;
  if (!f || f.format !== FIXES_FORMAT || !Array.isArray(f.fixes)) return [];
  return f.fixes.map(cleanFix).filter((x): x is FixEntry => !!x).slice(-MAX_ENTRIES);
}

/** The file's new text with `entry` added (an older fix for the same ticket is kept: history). */
export function mergeFix(existing: string | null, entry: FixEntry): string {
  const clean = cleanFix(entry);
  if (!clean) throw new Error("A fix needs the report's id, a summary and a time.");
  const fixes = existing ? parseFixes(existing) : [];
  fixes.push(clean);
  const out: FixesFile = { format: FIXES_FORMAT, version: FIXES_VERSION, fixes: fixes.slice(-MAX_ENTRIES) };
  return JSON.stringify(out, null, 2) + "\n";
}

/** The line that marks a fix as already added to a description (dedupes re-imports). */
export function fixStamp(entry: FixEntry): string {
  return `Fix recorded ${new Date(entry.at).toISOString()}`;
}

/** The Markdown added to the ticket's description. Text only: Home renders it escaped. */
export function fixNote(entry: FixEntry): string {
  const files = entry.files.length ? `\n\nFiles changed:\n${entry.files.map((f) => `- \`${f.replace(/`/g, "'")}\``).join("\n")}` : "";
  return `**Fixed by your coding agent** (${fixStamp(entry)})\n\n${entry.summary}${files}`;
}

/** The description with the note appended, or null when it's already there. */
export function withFixNote(description: string, entry: FixEntry): string | null {
  const d = typeof description === "string" ? description : "";
  if (d.includes(fixStamp(entry))) return null;
  return (d.trim() ? d.replace(/\s+$/, "") + "\n\n---\n\n" : "") + fixNote(entry);
}

/** The newest fix per ticket: what an import applies. */
export function latestPerTicket(fixes: FixEntry[]): FixEntry[] {
  const by = new Map<string, FixEntry>();
  for (const f of fixes) {
    const cur = by.get(f.id);
    if (!cur || f.at >= cur.at) by.set(f.id, f);
  }
  return [...by.values()];
}
