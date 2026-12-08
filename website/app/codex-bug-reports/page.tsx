import type { Metadata } from "next";
import { ToolBugReportPage, type ToolBugReportData } from "@/components/ToolBugReportPage";
import { social } from "@/lib/social";

export const metadata: Metadata = {
  title: "Codex Bug Reports — give OpenAI Codex the real browser bug | TraceBug",
  description:
    "Give the Codex CLI the evidence for a browser bug over MCP: console errors, failed network requests, replay and repro steps from one captured file. One command to set up. Free, local-first.",
  alternates: { canonical: "/codex-bug-reports" },
  ...social("Codex Bug Reports — give Codex the real browser bug", "One command adds TraceBug's MCP server to Codex. It reads the captured evidence and fixes the bug.", { url: "https://tracebug.dev/codex-bug-reports" }),
};

const data: ToolBugReportData = {
  tool: "Codex",
  slug: "codex",
  agentNote:
    "The Codex CLI registers MCP servers with one command. Run it once and Codex can read every TraceBug export in your Downloads, Desktop or project folder.",
  setup: {
    kind: "command",
    label: "Terminal — run once",
    code: "codex mcp add tracebug -- npx -y tracebug mcp",
  },
  setupDocPath: "/docs/mcp",
};

export default function Page() {
  return <ToolBugReportPage data={data} />;
}
