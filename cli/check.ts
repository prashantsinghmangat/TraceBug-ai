// ── `npx tracebug check` — is the MCP server set up, and can it see reports? ──
// TraceBug's MCP server runs inside the agent, on this computer; the extension
// can't see it (no server, no channel — ADR 006, 012). This command answers the
// first-run question locally: which agents have TraceBug in their MCP config,
// and how many reports the server would find from here. It only reads.

import * as fs from "node:fs";
import * as path from "node:path";

export interface AgentConfigCheck {
  agent: string;
  /** The config files looked at, in order. */
  paths: string[];
  /** The one that mentions the TraceBug MCP server, if any. */
  found: string | null;
}

type ReadFile = (p: string) => string | null;

const readText: ReadFile = (p) => {
  try { return fs.readFileSync(p, "utf8"); } catch { return null; }
};

/** A config mentions TraceBug's server when it names `tracebug` and runs `mcp`. */
export function mentionsTraceBug(text: string | null): boolean {
  if (!text) return false;
  return /["'[\s.]tracebug["'\]\s=:]/i.test(text) && /\bmcp\b/i.test(text);
}

/** Where each agent keeps its MCP servers (user-wide, then this project). */
export function agentConfigPaths(home: string, cwd: string): Array<{ agent: string; paths: string[] }> {
  return [
    { agent: "Claude Code", paths: [path.join(home, ".claude.json"), path.join(cwd, ".mcp.json")] },
    { agent: "Cursor", paths: [path.join(home, ".cursor", "mcp.json"), path.join(cwd, ".cursor", "mcp.json")] },
    { agent: "VS Code", paths: [path.join(cwd, ".vscode", "mcp.json")] },
    { agent: "Windsurf", paths: [path.join(home, ".codeium", "windsurf", "mcp_config.json")] },
    { agent: "Codex", paths: [path.join(home, ".codex", "config.toml")] },
  ];
}

export function checkAgentConfigs(home: string, cwd: string, read: ReadFile = readText): AgentConfigCheck[] {
  return agentConfigPaths(home, cwd).map(({ agent, paths }) => ({
    agent,
    paths,
    found: paths.find((p) => mentionsTraceBug(read(p))) || null,
  }));
}

/** The lines the command prints (no colour codes: the caller adds them). */
export function checkReport(agents: AgentConfigCheck[], reports: string[], newest: { name: string; ageMs: number } | null): string[] {
  const lines: string[] = ["MCP server set up for:"];
  for (const a of agents) lines.push(a.found ? `  ✓ ${a.agent}  (${a.found})` : `  – ${a.agent}  not set up`);
  if (!agents.some((a) => a.found)) {
    lines.push("", "No agent has TraceBug yet. Claude Code:  claude mcp add -s user tracebug -- npx -y tracebug mcp",
      "Others (Cursor, VS Code, Windsurf, Codex): https://tracebug.dev/docs/mcp");
  }
  lines.push("", `Reports it can see from here: ${reports.length}`);
  if (newest) lines.push(`  newest: ${newest.name} (${ago(newest.ageMs)})`);
  if (!reports.length) {
    lines.push("  Export one from a TraceBug ticket (Export .html): the server looks in this folder, Downloads and Desktop.");
  }
  lines.push("", "Then ask your agent: \"list my TraceBug bug reports\". If it answers with them, it's connected.");
  return lines;
}

function ago(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
