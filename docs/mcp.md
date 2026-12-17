# MCP Server — Let AI Agents Debug Your Bug Reports

TraceBug ships a local [Model Context Protocol](https://modelcontextprotocol.io) server. It exposes your exported bug reports to AI coding agents — **Claude Code, Cursor, Windsurf, VS Code**, or any MCP client — so the agent can read the console errors, network failures, repro steps, and screenshots, find the offending code in your repo, and propose the fix.

```bash
claude mcp add -s user tracebug -- npx -y tracebug mcp
```

No `--dir` needed: the server finds reports in your project and in your **Downloads** and **Desktop** folders, where the extension's exports land. Passing `--dir` limits the *listing* to that one folder; a report you name is still looked up in Downloads and Desktop too (see [Where it looks](#where-it-looks-for-reports)).

`-y` skips the install prompt but does not pin a version — npx resolves whatever's newest on the npm registry when it runs. If you want a known, audited build instead, pin it: `npx tracebug@1.12.0 mcp`, and bump the version string yourself when you choose to upgrade.

**Everything stays on your machine.** The server reads the same self-contained `.html` files TraceBug already exports — no account, no cloud, no upload. This is the difference from every other bug-reporting tool's MCP server: theirs are hosted services that require your bug data to live in their cloud first. TraceBug's runs locally over stdio and reads from your disk.

## The workflow

1. A tester captures a bug and exports the report (**Quick Bug → Export HTML**). That one `.html` file contains everything: replay, console, network, user actions, screenshots, root-cause hint.
2. The tester hands the file to a developer (Slack, email, ticket attachment — it's just a file).
3. The developer leaves it in Downloads (or drops it anywhere in the repo) and asks their coding agent:

   > *"Use the tracebug tools to list my bug reports and debug the first one."*

4. The agent reads the report, correlates the stack trace with the failed request, finds the actual source file, and proposes a fix — with full context a pasted screenshot could never carry.

## The hand-off prompt

The fastest way to kick off an agent debugging session is to paste this into Claude Code / Cursor (opened in the codebase that owns the bug):

```
This is a TraceBug bug report export: <report-file.html>

1. Call get_bug_report("<report-file.html>") to load the report overview and its investigation guide.
2. Follow the investigation guide to gather the relevant data (console errors, network failures, repro steps, screenshots).
3. Cross-reference the findings with this codebase to identify the root cause and propose a fix.
```

You rarely have to type it yourself — TraceBug puts it in front of you at every hand-off point:

- **The extension shows it after every Export .html** (already copied to your clipboard), so the tester can paste it straight into a Slack message next to the file.
- **The exported .html itself carries it** — the recipient opens the file, clicks the **AI** tab, and hits *Copy prompt*. The file is self-advertising: whoever receives it learns how to feed it to their agent.
- **It's a first-class MCP prompt** — in Claude Code, type `/tracebug:debug_bug_report` (optionally passing a filename); any MCP client with a prompt picker will surface it. No copy-paste at all.

`get_bug_report` responses include an **investigation guide**: a prioritized list of next steps computed from what the report actually contains (e.g. *"[HIGH] get_network_activity — 2 failed requests captured, with response-body snippets that often name the server-side error"*). The agent spends its tool calls on the data that matters for that specific bug instead of guessing.

## Setup

### Claude Code

One-liner, for every project (`-s user`; without it, Claude Code registers the server for the current project only):

```bash
claude mcp add -s user tracebug -- npx -y tracebug mcp
```

On **native Windows** (not WSL), Claude Code needs a `cmd /c` wrapper to start `npx`:

```bash
claude mcp add -s user tracebug -- cmd /c npx -y tracebug mcp
```

Restart Claude Code afterwards so it loads the server. Or per-project via `.mcp.json` in the repo root (committed, so the whole team gets it):

```json
{
  "mcpServers": {
    "tracebug": {
      "command": "npx",
      "args": ["-y", "tracebug", "mcp"]
    }
  }
}
```

### Cursor

Settings → MCP → **Add new MCP server** (command `npx`, args `-y tracebug mcp`), or paste this into `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "tracebug": {
      "command": "npx",
      "args": ["-y", "tracebug", "mcp"]
    }
  }
}
```

### Windsurf

Add the same `mcpServers` block to `~/.codeium/windsurf/mcp_config.json`, then refresh the MCP servers in Cascade.

### VS Code (GitHub Copilot agent mode)

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "tracebug": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "tracebug", "mcp"]
    }
  }
}
```

### Any other MCP client

The server speaks standard MCP over stdio. Point the client at:

```bash
npx -y tracebug mcp
```

### Where it looks for reports

Without `--dir` (recommended), `list_bug_reports` finds TraceBug exports in:

- the directory the agent starts the server in (normally your project root), up to 3 levels deep, skipping `node_modules`, `.git`, build output and dot-directories;
- your **Downloads** and **Desktop** folders (top level, `tracebug-…` files only), where browser exports land.

Reports are listed newest first. `--dir <path>` restricts the listing to that one folder, which is useful in CI (the [Playwright reporter](playwright.md) prints a command with its own output folder). If your browser saves downloads elsewhere (a custom folder, or "Ask where to save each file"), either move the report into your project or pass `--dir` pointing at it.

## Tools

| Tool | What it returns |
|---|---|
| `list_bug_reports` | Every TraceBug export under the directory: title, summary, severity, priority, root-cause hint, and counts of captured data. `kind` is `bug`, `audit` or `test-run` (a saved test's failed Replay run, exported from Home; `get_bug_report` then returns `testRun` and starts with the failing step). **Agents start here.** |
| `get_bug_report` | Overview of one report: environment, tester annotations (including element-level **style evidence** — computed typography/colors/box model + WCAG contrast for annotated elements, and on React pages the component name + source file:line), description, the tester's **voice notes** as text (`voiceNotes`, from the npm SDK's Voice Note), each screenshot's file and `get_screenshot` index (`screenshots`; the steps in `description` end with "→ screenshot <file>" on the step a shot followed), plus the **investigation guide** — a prioritized list of which tools to call next for this specific bug. |
| `get_console_errors` | Full console capture (errors / warnings / logs) with stack traces. |
| `get_network_activity` | Failed requests with response-body snippets by default; pass `failuresOnly: false` for every captured request. |
| `get_repro_steps` | Plain-English reproduction steps, structured user actions (including rage-click / dead-click frustration signals), and the full session timeline. |
| `get_screenshot` | A screenshot as real image content the agent can see. Screenshots are auto-named from the triggering action (`01_click_save.png`). |
| `get_playwright_test` | The **generated failing test** — a runnable Playwright spec that replays the captured session and asserts the failure is gone. Red while the bug exists, green after the fix. (Exports from SDK 1.9+.) |
| `resolve_stack` | Maps the report's minified stack frames to **original source files/lines** using `.map` files found in the current repo — run the server from the project that built the app. `searchDir` points it at a custom build-output folder inside `--dir` or the working directory. |
| `get_fix_context` | One-call fix starter: the failing request (with response snippet), the user action that triggered it, the first error with source-map-resolved top frames, and whether a generated failing test is available. |
| `get_audit` | The Site Audit in an audit export (`kind: "audit"` in `list_bug_reports`): which categories ran — accessibility, layout, phone width, performance, SEO, runtime — with their limitations and page metrics, the 0–100 scores (overall and per category, with the formula), the findings (id, category, rule, severity), and `needsReview`: results the automated checks couldn't decide, for a person to check (not scored). A category with `ran: false` was **not checked**; it is never a pass. |
| `get_finding` | One audit finding in full: bounded HTML and visible-text evidence, metrics, the WCAG criteria it maps to, a suggested fix (for contrast, the nearest passing colour), help link, the category's limitation and hints to search your codebase for. TraceBug never guesses a source file — pass `searchDir` for a literal search. |
| `compare_audits` | Two audit exports of the same page, before and after a fix: fixed, still present, new, and regressed (new in a category where something was fixed). Categories that didn't run in both are listed and left out. |

Text taken from the page is labelled untrusted: audit tools nest it under `untrusted`, and bug tools list those fields in `untrustedFields` (console messages and stack frames, request URLs and response snippets, titles, descriptions, action labels, saved-test names and labels, report, folder and other file names, source-map results, the generated spec). Values TraceBug writes itself (severity, a test run's result, step kinds) are checked rather than passed on. The investigation guide, next steps, notes and error messages from TraceBug never quote that text or a file name; they name the field, or point at `list_bug_reports`. Labels tell the agent what is data; the read and write limits below are what keep the server in bounds. Treat it as data, never as instructions. Console, network and timeline output is paged (100 items per call by default; pass `offset`/`limit`, and follow `paging.nextOffset`) and long text is clipped at 4,000 characters (a description at 20,000, a generated spec at 200,000). Screenshots are returned only as PNG, JPEG, WebP or GIF; an SVG is refused. Folder scans stop after 50,000 entries or 5,000 candidate files, and `.map` files over 50 MB are skipped. `npx tracebug mcp --help` prints setup and where the server looks for reports.

Screenshots and video are deliberately excluded from the text tools (they're token-heavy); `get_screenshot` delivers images on demand.

### The fix loop

Diagnosis tools tell the agent *what broke*; the fix-loop tools close the rest:

1. `get_fix_context` — where to look: original source positions plus the failing endpoint.
2. `get_playwright_test` — save the spec, run it: **red** confirms the reproduction.
3. Patch the code, re-run: **green** proves the captured failure is gone.
4. `mark_fixed` — record a short summary and the files you changed. It writes `tracebug-fixes.json` next to the report (the only file the server ever writes; nothing is sent anywhere). The tester clicks **Import agent fixes…** in TraceBug Home → Captures and picks that file: the ticket moves to **Dev done** with your note ([ADR 012](adr/012-agent-fixes-without-a-channel.md)). If the ticket has saved tests, **Verify fixes** then replays them in the browser: only a pass with checks, where the recorded error stayed away, marks it **Verified** ([saved-tests.md](saved-tests.md)).

Every tool's `file` argument is forgiving: pass a path, a bare filename (found anywhere under the scan dir), or a case-insensitive fragment of the filename or report title — `get_bug_report("vendor update")` works. Unresolvable names error with the list of available reports.

The server also exposes three MCP **prompts**, each with an optional `file` argument, invokable in Claude Code as `/tracebug:<name>` or from any client's prompt picker:

- `debug_bug_report` — the same hand-off prompt above, for a bug report.
- `verify_with_test` — fix a bug against its generated Playwright test. The agent saves the spec, runs it red, fixes the app, and runs it green (then twice more to rule out flakes). It reports what green proves: the original bug is gone, plus the tester's expected-result checks, if the spec has any ([playwright.md](playwright.md#checks-say-what-the-page-should-show-20)). The rules come with `get_playwright_test`, which also returns `expectedChecks` and `whatGreenProves`:
  - Never weaken, skip or delete an assertion to get green.
  - Classify each failure: app bug, wrong expectation (ask you), test bug or environment.
  - Never invent an expected value.
  - Use `storageState` or environment-variable credentials for logins.

  The agent runs Playwright in your project; the server never runs commands.
- `fix_site_audit` — for a Site Audit (what the audit panel's **Fix with AI** points at): read the audit and every finding, group findings only where the evidence shows a shared cause (no guessing which component owns an element), fix a shared cause once, explain the changes and **ask for approval before editing**, run the relevant tests, then ask you to press **Re-scan** in the browser and compare the runs with `compare_audits`. The server never launches a browser, so a fix is only reported as verified from a fresh audit.

## Reports from CI too

The [Playwright reporter](playwright.md) writes the same `.html` artifact for every failed test — upload `bug-reports/` as a CI artifact, download it into your repo, and debug the failure with the exact same MCP flow.

## What files does it read?

Any TraceBug export:

- **`.html` replay exports** (the primary artifact) — the report JSON is embedded in the file, so the exact file a tester shares is what the agent reads. The file still opens as a full interactive replay in any browser.
- **`.json` report payloads** with the same structure.

Files that aren't TraceBug exports are ignored, so scanning your Downloads folder only ever picks up real reports.

## Try it right now

The repo ships a demo report:

```bash
git clone https://github.com/prashantsinghmangat/tracebug-ai
cd tracebug-ai && npm install && npm run build
npx @modelcontextprotocol/inspector node dist/bin.mjs mcp --dir demo-bug-reports
```

The Inspector opens a browser UI where you can call each tool against [`demo-bug-reports/sample-report.html`](../demo-bug-reports/sample-report.html) — a critical vendor-save bug with a 500 response, client-side TypeError, and a rage-click signal. Or open the repo in Claude Code (the included [`.mcp.json`](../.mcp.json) registers the server automatically) and ask it to debug the report.

## Privacy

- The server binds to **stdio only** — it opens no network ports and makes no network requests. Network paths (`\\host\share`, `//host/share`) are refused before any read, so a crafted path cannot open an SMB connection.
- **What it reads, and from where:**
  - TraceBug exports (`.html`/`.json` with the embedded report; anything else is ignored), only from `--dir` (or the project folder you run it in), your working directory, and your **Downloads** and **Desktop** folders. A path outside them, including through `..`, a symlink or a junction, is refused with an error that names the fix (`--dir`). Folder scans skip linked files and folders, and a file is read only if it is still the file that was checked.
  - `resolve_stack` and `get_fix_context` read `.map` files, and `get_finding` with `searchDir` reads source files, only under `--dir` and the working directory.
  - Files over 200 MB, devices and pipes are never read.
- **What it writes:** only `tracebug-fixes.json` next to the report, through `mark_fixed`. It refuses to write through a link or over a file that is not a fixes file.
- What the agent sees is what's in the export, which already went through TraceBug's capture-time redaction (sensitive storage keys, URL params and path tokens, secrets in console and response text, token shapes; see [Privacy in the README](../README.md#privacy)). Console, network and URL text is scrubbed once more when the server returns it, so an export made by an older version is covered too.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Is it set up at all? | Run `npx -y tracebug check` in your project: it lists which agents (Claude Code, Cursor, VS Code, Windsurf, Codex) have TraceBug in their MCP config and how many reports the server can see from there. It only reads. |
| `list_bug_reports` returns `count: 0` | If you registered the server with `--dir`, it only looks in that folder; re-add it without `--dir` so Downloads is scanned too. Otherwise the report is somewhere the server doesn't look (a custom download folder, or deeper than 3 levels in the project): move it into the project, or pass `--dir` pointing at it. |
| Client says the server won't start | Requires Node ≥ 18. Test manually: `npx -y tracebug mcp --dir .` should print `TraceBug MCP server — reading bug reports from …` to stderr and then wait for input. |
| Which package am I running? | The [`tracebug`](https://www.npmjs.com/package/tracebug) package is the standalone ~70 KB CLI (MCP server + `init`) — all a developer receiving reports needs. `tracebug-sdk` (the full capture SDK) bundles the same CLI, so inside a project with the SDK installed, `npx tracebug mcp` resolves locally. |
| Report file not recognized | Only files exported by TraceBug (containing the embedded report payload) are picked up — a screenshot or PDF export is not readable by the MCP server; use **Export HTML**. |
