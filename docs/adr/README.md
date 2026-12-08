# Architecture Decision Records

Short records of the decisions that shaped TraceBug, so future contributors
understand *why* — not just *what*. Format: context → decision → consequences.
New ADRs: copy the pattern, number sequentially, keep it under a page.

| # | Decision |
|---|----------|
| [001](001-local-first-no-backend.md) | Local-first, zero backend |
| [002](002-single-file-html-export.md) | The export is one self-contained `.html` file |
| [003](003-rrweb-dom-replay.md) | rrweb DOM replay instead of video-by-default |
| [004](004-manifest-v3.md) | Chrome extension on Manifest V3 |
| [005](005-zero-dependency-policy.md) | Zero runtime dependencies (hand-rolled MCP/ZIP/source-map) |
| [006](006-stdio-only-mcp.md) | MCP server is stdio-only |
| [009](009-free-account-for-site-audit.md) | A free account for Site Audit after 3 audits (amends 001 for the audit only) |
| [010](010-tracker-oauth-without-backend.md) | Tracker sign-in without a backend: public OAuth clients or a pasted token |
| [011](011-local-home-dashboard.md) | Home: a local dashboard, with saved tickets in the extension's storage (v2.0) |
| [012](012-agent-fixes-without-a-channel.md) | Agent fixes reach the ticket through a file (MCP `mark_fixed` → Home import) (v2.0) |
| [013](013-replay-in-the-browser.md) | Replaying a saved test in the browser (`debugger` permission, required in Chrome) (v2.0) |
