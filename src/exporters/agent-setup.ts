// ── One-time MCP setup, per coding agent ───────────────────────────────────
// The prompt is the same for every agent; only "register the server" differs.
// Shared by the ticket's hand-off card (quick-bug.ts) and Home's Agent tab.
// `cmd` is exactly what gets copied, so it must paste as-is; `where` says
// where it goes. Kept out of agent-workflow.ts, whose text must stay free of
// backslashes (it is interpolated into the exported file's runtime).

import { CLAUDE_MCP_ADD } from "./agent-workflow";

export interface McpSetup {
  label: string;
  cmd: string;
  where: string;
}

const MCP_JSON = '{"mcpServers":{"tracebug":{"command":"npx","args":["-y","tracebug","mcp"]}}}';

export const MCP_SETUP: Record<string, McpSetup> = {
  claude: {
    label: "Claude Code",
    cmd: CLAUDE_MCP_ADD,
    where: "Run once in a terminal, then restart Claude Code. Native Windows: put cmd /c before npx.",
  },
  cursor: {
    label: "Cursor",
    cmd: MCP_JSON,
    where: "Paste into .cursor/mcp.json in the project (or ~/.cursor/mcp.json for every project).",
  },
  vscode: {
    label: "VS Code",
    cmd: 'code --add-mcp "{\\"name\\":\\"tracebug\\",\\"command\\":\\"npx\\",\\"args\\":[\\"-y\\",\\"tracebug\\",\\"mcp\\"]}"',
    where: "Run once in a terminal (Copilot agent mode).",
  },
  codex: {
    label: "Codex",
    cmd: "codex mcp add tracebug -- npx -y tracebug mcp",
    where: "Run once in a terminal, then start a new Codex session.",
  },
  windsurf: {
    label: "Windsurf",
    cmd: MCP_JSON,
    where: "Paste into ~/.codeium/windsurf/mcp_config.json, then refresh MCP servers in Cascade.",
  },
};
