import type { Metadata } from "next";
import { ToolBugReportPage, type ToolBugReportData } from "@/components/ToolBugReportPage";
import { social } from "@/lib/social";

export const metadata: Metadata = {
  title: "VS Code Bug Reports — let Copilot's agent fix the browser bug | TraceBug",
  description:
    "Connect VS Code's agent mode to real browser bug reports over MCP: console errors, failed network requests, replay and repro steps from one captured file. One command to set up. Free, local-first.",
  alternates: { canonical: "/vscode-bug-reports" },
  ...social("VS Code Bug Reports — let the agent fix the browser bug", "One command adds TraceBug's MCP server to VS Code. Agent mode reads the captured evidence and fixes the bug.", { url: "https://tracebug.dev/vscode-bug-reports" }),
};

const data: ToolBugReportData = {
  tool: "VS Code",
  slug: "vscode",
  agentNote:
    "VS Code adds MCP servers from the command line (or from .vscode/mcp.json in a project). Run the command once, start the server when VS Code asks, and agent mode in Copilot Chat can read every TraceBug export in your Downloads, Desktop or project folder.",
  setup: {
    kind: "command",
    label: "Terminal — run once",
    code: `code --add-mcp "{\\"name\\":\\"tracebug\\",\\"command\\":\\"npx\\",\\"args\\":[\\"-y\\",\\"tracebug\\",\\"mcp\\"]}"`,
  },
  setupDocPath: "/docs/mcp",
};

export default function Page() {
  return <ToolBugReportPage data={data} />;
}
