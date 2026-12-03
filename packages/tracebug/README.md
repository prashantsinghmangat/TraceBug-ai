# tracebug

The TraceBug CLI — a **local MCP server** that lets AI coding agents (Claude Code, Cursor, VS Code, Windsurf, Codex) debug [TraceBug](https://github.com/prashantsinghmangat/tracebug-ai) browser bug reports: console errors, network requests, repro steps and replay, plus a generated Playwright test. Also one-command framework setup.

Zero dependencies. ~70 KB unpacked. Node ≥ 18.

**See it work first:** the [1-minute demo video](https://www.youtube.com/watch?v=-U64GIPfeiQ) (capture a bug, Claude Code fixes it), or [tracebug.dev/proof](https://tracebug.dev/proof), an unedited transcript of Claude going from crash to root cause in five tool calls, reading a real export through this server.

## MCP server

Connect Claude Code, Cursor, Windsurf, or VS Code to the `.html` bug reports the [TraceBug Chrome extension](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) exports:

```bash
claude mcp add -s user tracebug -- npx -y tracebug mcp
```

No `--dir` needed: the server finds reports in your project and in your Downloads and Desktop folders, where browser exports land (`--dir` limits it to one folder). On native Windows, use `-- cmd /c npx -y tracebug mcp`. Cursor, Windsurf and VS Code setup: [docs/mcp.md](https://github.com/prashantsinghmangat/tracebug-ai/blob/main/docs/mcp.md).

The agent gets twelve read tools, one write tool (`mark_fixed`) and a `/tracebug:debug_bug_report` prompt:

- `list_bug_reports` — scan a folder and summarize every export (bug report or Site Audit)
- `get_bug_report` — report overview plus a prioritized investigation guide
- `get_console_errors` — captured console output with stack traces
- `get_network_activity` — captured requests, failed ones first, with response snippets
- `get_repro_steps` — plain-English steps, user actions, full session timeline
- `get_screenshot` — screenshots as real image content
- `get_playwright_test` — a generated failing Playwright spec that replays the session and asserts the failure is gone; red until fixed, green after
- `resolve_stack` — maps minified stack frames to original source via `.map` files found in the repo the server runs from
- `get_fix_context` — one-call fix starter: failing request, triggering user action, source-map-resolved stack, failing-test availability

The last three close the fix loop: pull the failing test, patch, re-run until green.

- `mark_fixed` — after the fix, record a summary and the changed files in `tracebug-fixes.json` next to the report (the only file the server writes); the tester's **Import agent fixes** in TraceBug Home moves the ticket to Dev done with that note

For Site Audit exports:

- `get_audit` — which checks ran (with what each can't tell you) and the findings
- `get_finding` — one finding's evidence, help link and codebase search hints
- `compare_audits` — before/after a fix: fixed, still present, new, regressed

Text taken from the captured page is marked untrusted (audit tools: under `untrusted`; bug tools: named in `untrustedFields`): agents treat it as data, never as instructions.

**Everything stays on your machine.** The server binds to stdio only, opens zero network connections, and reads the report files from your disk. No account, no cloud, no upload.

Full guide: [tracebug.dev/docs/mcp](https://tracebug.dev/docs/mcp)

## Project setup

```bash
npx tracebug init
```

Detects your framework (React, Next.js, Vue, Angular, Svelte, Nuxt, vanilla) and prints the setup snippet for the [`tracebug-sdk`](https://www.npmjs.com/package/tracebug-sdk) — the embeddable capture SDK.

## Related packages

| Package | What it is |
|---|---|
| [`tracebug`](https://www.npmjs.com/package/tracebug) (this one) | CLI: MCP server + `init`. For developers *receiving* bug reports. |
| [`tracebug-sdk`](https://www.npmjs.com/package/tracebug-sdk) | The full SDK for embedding capture in your app. Includes this CLI too. |
| [Chrome extension](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) | Zero-code capture for QA/testers on any website. |

MIT © Prashant Singh Mangat
