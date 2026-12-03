import type { Metadata } from "next";
import { ToolBugReportPage, type ToolBugReportData } from "@/components/ToolBugReportPage";
import { social } from "@/lib/social";

export const metadata: Metadata = {
  title: "Windsurf Bug Reports — give Cascade the real browser bug | TraceBug",
  description:
    "Give Windsurf's Cascade agent the bug context it needs: capture a browser session into one file it reads over MCP — console errors, network requests, replay, repro steps — then it reproduces and fixes the bug. Free, local-first.",
  alternates: { canonical: "/windsurf-bug-reports" },
  ...social("Windsurf Bug Reports — give Cascade the real browser bug", "One small config file connects TraceBug to Windsurf. Cascade reads the captured evidence over MCP and fixes the bug.", { url: "https://tracebug.dev/windsurf-bug-reports" }),
};

const data: ToolBugReportData = {
  tool: "Windsurf",
  slug: "windsurf",
  agentNote:
    "Windsurf's Cascade agent reads MCP servers from a global config file. Add the tracebug entry, refresh the servers in the Cascade panel, and Cascade can read every TraceBug export in your Downloads, Desktop or project folder.",
  setup: {
    kind: "json",
    label: "~/.codeium/windsurf/mcp_config.json",
    code: `{
  "mcpServers": {
    "tracebug": {
      "command": "npx",
      "args": ["-y", "tracebug", "mcp"]
    }
  }
}`,
  },
  setupDocPath: "/docs/mcp/windsurf",
};

export default function Page() {
  return <ToolBugReportPage data={data} />;
}
