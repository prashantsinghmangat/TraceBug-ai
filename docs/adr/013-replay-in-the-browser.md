# ADR 013 — Replaying a saved test in the browser

**Status:** Accepted 2026-12-04 (owner: saved tests and Replay go in 2.0.0; owner approved the optional
`debugger` permission the same day). **Amended 2026-12-04:** Chrome refuses `debugger` as an optional permission, so
the Chrome build requires it (owner approved; decision 2). Builds on ADR 001 (no backend), 004 (MV3), 005 (zero dependencies), 006 (MCP is
stdio only), 011 (saved data lives in the extension's storage).

## Context

TraceBug records a session's actions and checks, and turns them into a Playwright test the user runs in their own
project. Testers asked for the loop inside TraceBug: save the recording as a test, press **Replay** after a fix,
see pass or fail, run it again, send a failure to their AI agent.

Replaying needs input the page accepts as a real user's:

- **Synthetic events from the page script** (`el.click()`, dispatched `input` events) are `isTrusted: false`.
  React-controlled inputs, payment fields, file pickers and anti-bot checks ignore or reject them. A replay would
  fail on sites where nothing is broken, and testers would stop trusting the result.
- **The `debugger` API** (Chrome DevTools Protocol) sends trusted mouse and keyboard input and reports console
  errors and failed requests for the tab. It is a manifest permission, and while attached Chrome shows its own
  "started debugging this browser" bar. Firefox has no equivalent extension API.
- **Playwright on the user's machine** is the most reliable, but needs Node and Playwright and a terminal. That is
  the existing export, not a button.

## Decision

1. **Saved tests are local data.** A test (steps, checks, start URL) and its runs live in the extension's
   IndexedDB beside the tickets (ADR 011). Nothing is uploaded.
2. **Replay uses the `debugger` API, as a required permission in the Chrome build.** The first plan was an optional
   permission requested from the Replay click. Chrome doesn't allow it: an unpacked load drops `debugger` from
   `optional_permissions` with a warning, and `chrome.permissions.request` fails with "Only permissions specified in
   the manifest may be requested" (measured 2026-12-04). So Chrome and Edge users see it at install, and people
   updating from 1.x must accept it before the extension runs again. The debugger is still used only during a run
   the user starts, on the tab that run opens. The service worker attaches to a new tab, runs the steps with `Input.*` commands, evaluates checks with
   `Runtime.evaluate`, and detaches when the run ends, fails or is stopped.
3. **Firefox keeps everything but Replay.** Feature detection (`chrome.debugger` absent) hides Replay and offers
   **Export as Playwright test**, which runs the same steps.
4. **Guards.** One replay at a time; `http(s)` only; a test replays on its own origin and asks before leaving it;
   a confirmation before replaying steps that pay, delete or send; values marked "asked at run" (passwords always)
   are kept in memory for the run, optionally in `chrome.storage.session`, never in page `localStorage`, the test,
   an export or an AI prompt.
5. **The agent loop stays file-based.** A failed run exports as a TraceBug `.html` the MCP server reads; the agent
   fixes; the person presses Replay. The MCP server gains no tool that runs anything (ADR 006, 012).

## Consequences

- A new required permission for Chrome and Edge: a broader install warning, existing users re-approve on update,
  and stricter store review; the listing must justify it.
- Chrome's debugging bar shows during every replay; the runner explains it.
- Replay reliability becomes a product promise: locator ranking is shared with the Playwright export, and real-site
  replays are measured before release.
- Firefox users get tests and export but not the button.
- Chrome detaches the debugger from a tab that shows another extension's frame (`target_closed`; attaching again
  fails with "Cannot access a chrome-extension:// URL of different extension"). Bug reporters, ad blockers and
  password managers inject such frames on every page. In the replay tab only, a page guard removes other extensions'
  frames before they load, and the worker re-attaches and retries the command that failed in the gap. A frame out of
  the guard's reach (closed shadow root) ends the run as Stopped with that cause named.

## Alternatives rejected

- **Synthetic page events** — no permission, works in Firefox, but false failures on the sites testers use most.
- **Terminal only** (`npx tracebug replay`) — reliable, but not the button testers asked for; the Playwright export
  already covers it.
- **A local helper or Native Messaging host** — a second install and the `nativeMessaging` permission (refused in
  ADR 012).
- **A cloud runner** — a backend (ADR 001).
