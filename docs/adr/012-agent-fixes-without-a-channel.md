# ADR 012 — Agent fixes reach the ticket through a file

**Status:** Accepted 2026-12-02 (owner: "cover all the gaps" for 2.0.0; competitor review §7A item 4).
Builds on ADR 001 (no backend), 006 (MCP is stdio only), 011 (tickets live in the extension's storage).

## Context

A coding agent reads a TraceBug report through the MCP server and fixes the bug. The ticket in Home still says
"Open". Competitors with a cloud (Darnly's `mark_fixed`, Disbug's "mark resolved") close that loop through
their server. TraceBug has none, and the MCP server can't reach the extension:

- the MCP server is a stdio process that reads local files (ADR 006); it has no way into the browser;
- Native Messaging would need the `nativeMessaging` permission plus a host manifest installed on disk: a new
  permission and an install step, both refused;
- a localhost HTTP listener in the CLI breaks ADR 006 and opens a port any local process or page could call.

## Decision

1. **The agent writes, the person imports.** The MCP tool `mark_fixed(file, summary, files?)` writes one entry
   into `tracebug-fixes.json` **next to the report** (`src/agent-fixes.ts` `mergeFix`; append-only, capped). It is
   the only file the server ever writes. Nothing is sent anywhere.
2. **Home applies it.** Captures → **Import agent fixes…** opens a file picker (a plain `<input type="file">`: no
   permission, Firefox too). For each ticket named (ticket id = the report's `meta.sessionId`), the newest fix:
   status → **Dev done** unless it is already Dev done or later, and the agent's note (summary + files, stamped
   with the time) is appended to the description through the existing `tb:tickets:set-status` /
   `tb:tickets:set-description`. A re-import is a no-op (the stamp is already there). Tickets not in this
   browser are counted, never created.
3. **The file is data.** Ids, text and paths are validated and capped (`cleanFix`); the description is rendered
   escaped (`md-view.ts`), as everything in Home is.
4. **No `ask_user` tool.** The agent already talks to the user in its own chat; a tool for it adds nothing.

## Consequences

- One manual step (pick the file). The tool's answer names the file's path and the button, so the agent tells the
  user exactly what to do.
- The report folder must be writable by the agent's process (it is: the agent wrote the fix in a repo next to it,
  or the report is in Downloads).
- A later "pick the folder once" (File System Access API, handle kept in IndexedDB) can remove the step on Chrome
  without changing the file.
- **Since 2.1 (Verify fixes):** after the import, Home offers to replay the saved tests linked to the imported tickets
  (ADR 013's Replay, the existing ticket↔test links) and gives each ticket one result; Verified tickets move to QA ready
  only on the tester's click. No new channel, file or permission (`PLAN-verify-fixes.md`, `src/home/verify-ui.ts`).
