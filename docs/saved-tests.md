# Saved tests and Replay

Turn a captured bug into a test you can run again, in the browser, as often as you like. After a fix, press
**Replay**. A pass means the steps ran and every check you added held; it says the fix is right only when the test
has checks (the outcomes are in section 3b, Verify fixes). A failure tells you which step broke and can go
straight to your AI agent.

Extension only (2.0.0 and later). Replay runs in Chrome and Edge; in Firefox you keep the tests and export them
as Playwright specs. Design: [ADR 013](adr/013-replay-in-the-browser.md).

## 1. Save a capture as a test

1. Capture the bug as usual (popup or toolbar → interact → Stop), or press **Record a test** in Home → Tests (see
   below). On the recording bar, **Check** lets you say what the page should show (a total, a label, a message);
   each check becomes a step that the test verifies.
2. In the ticket, press **Save as test** (in the footer, or under **More**).
3. Review the steps:
   - rename the test, and change the **Start page** (it must stay on the same site);
   - change a typed value, or tick **Ask at each run** so Replay asks for it instead of saving it;
   - remove any step with ✕;
   - **+ Add a check**: the ticket hides, you pick an element and say what it should show, and the check is added
     after the last step (it is kept on the ticket too). This works on the page the bug was captured on.
   - **Suggested checks**: while the tab is still on the page the bug was captured on, the review proposes up to
     three checks from what the page shows now: a message that is showing (an alert, status line or toast), the page
     the flow ended on (**Ends on /checkout/done**, when it moved pages) and the page heading. None is ticked: tick
     the ones that should hold after a fix, and edit the text if part of it changes (an order number, a date).
     TraceBug never suggests a masked or hidden element, its own toolbar or a value that looks like a token, and
     never a check the test already has. Record a test doesn't suggest checks.

   The review warns you when the test has no checks (it would only prove the clicks still work), when it clicks
   something like Pay, Delete or Send, and when you type in a value TraceBug had hidden.
4. Press **Save**. The toast's **Open in Home** link takes you to the test. From then on the ticket's footer button
   reads **Open test in Home**; **More → Save as a new test** saves another copy.

A capture you already saved can become a test from Home too: open it and press **Save as test**. Its steps are
saved as a new test and the test's page opens, where you review them. Once saved, the button reads **Open test**.

The start page keeps the captured page's query (`?wcmmode=disabled`, `?lang=fr`): the same path without it can be a
different page. A query value TraceBug masked at capture is dropped, and you can change the start page in Home.

What a test keeps:

- The start page and each step: click, type, pick an option, tick or untick a box, go to a page, wait for a page,
  and your checks (an element's text or value, that it is visible, or the page the flow ends on: its path, not the
  query). Each element is found the way a person would describe it (test id, id, label, name, role and
  text, then a selector). Ids a page makes up on every load (chart libraries such as Highcharts, React's `:r3:`) are
  left out, a chart part is named after its label or title, and a click remembers the spot you clicked, so Replay
  clicks there and not the middle of a large box.
- A page change a click caused becomes "wait for a page". One you made with the browser's Back or Forward
  button, the Escape key, or a click TraceBug couldn't name becomes "go to a page", so Replay goes there itself.
- The error the capture caught, if any (a failed request or a console error). A run fails if that error
  happens again, so a test recorded on a bug stays red until the bug is fixed.
- **Never** a masked value. Passwords, tokens and other fields TraceBug masked at capture become steps marked
  **asked at run**: Replay asks you for a value each time and doesn't save it.

**Record a test.** Open the page and choose **Record test** in the TraceBug popup (or Home → Tests → **Record a
test** → type the start page → **Start recording**; Home asks once for access to that site and opens it in a new
tab). The recording bar reads **Recording test**. Click through the flow, add checks with **Check**, then press
Stop: the steps are saved as a test right away, with no review, and Home opens on the test so you can check it,
rename it, edit a step or press Replay. Its **Save as ticket** switches to the tab you recorded in and opens the
ticket for the same capture, if you also want to file it (the page's own toast offers the same, and **Open in Home**
if Home didn't open, e.g. when you stopped from the popup). That ticket then shows **Open test in Home**. The list button next to **Record test** in the popup opens your saved tests.

**Tests and tickets.** A ticket's page in Home has a **Tests** section: the test saved from that capture, and any
other test you link to it with **Link test** (for example, ticket 1121 and the "Checkout" test). **✕** unlinks. A
test's page lists the tickets it is linked to. Links are only made in Home; the website can't change them.

Tests live in the extension's own storage (IndexedDB `tracebug-tests`), separate from tickets. The website you
test can't read them, and nothing is uploaded. Home → Usage → **Back up tickets and tests** saves them in the backup
file with your tickets, and **Restore** brings them back (a test already here is kept as it is; past runs aren't
included).

## 2. The Tests section in Home

Home → **Tests** lists every saved test with its site, step count and last result. Open one to:

- change the name or the **Start page**, edit a step's value, or mark it **Ask at each run** (**Save changes**
  keeps the edits, **Discard** drops them);
- remove a step, or **+ Add a step**: a click, typing, picking an option, ticking a box, a check (the element contains
  some text, or is visible, or the page the flow ends on), or a page to go to or wait for. Name the element with a CSS selector (`#save`,
  `button.primary`) or the words on it, and choose where the step goes;
- **Export Playwright test**: the same steps as a `.spec.ts` to run in your project (`npx playwright test`);
- **Open start page**, or go to the **Original capture** it was saved from;
- see past runs, newest first (the last 20 are kept);
- **Delete** the test (press twice).

## 3. Replay (Chrome and Edge)

Replay uses Chrome's **debugger** permission. Chrome doesn't let an extension ask for it later, so TraceBug's Chrome
and Edge build includes it: you accept it when you install or update to 2.0.0. Chrome words its warning broadly,
because the API could control any tab. TraceBug uses it only while a replay you started is running, only on the tab
that replay opens, and lets go when the run ends.

Press **Replay** on a test.

1. If the test has steps asked at run, enter their values. They stay in that Home tab until you close it, so
   **Run again** doesn't ask again. Tick **Remember until the browser closes** to keep them for other Home tabs
   and reloads too: they go to the browser's session storage (not to disk, not into the test) and are gone when
   the browser closes or the test is deleted. If you change which steps are asked, Replay asks again. If the test clicks Pay, Delete, Send or similar, a warning says so: replay
   against a test or staging site, not production.
2. TraceBug opens the start page in its own Replay tab and does each step for real. Home shows which step is
   running, with **Stop**. Running a test again reuses that tab; a passed run closes it, a failed or stopped one
   stays open so you can see where it stopped.

   While it runs, Chrome shows "TraceBug started debugging this browser" at the top of **every** tab. That is
   Chrome's own notice: it appears whenever any extension uses the debugger, and no extension can limit it to one
   tab. TraceBug attaches only to the Replay tab, never to your other tabs, and lets go when the run ends, so the
   notice goes away then. **Cancel** on it also stops the run.
3. When it ends, Home comes back to the front with the result:
   - **Passed**: every step ran and every check held. A test with no checks shows **Passed (no checks)**: it only
     proves the steps still run (and that the recorded error didn't come back), so add a check;
   - **Failed at step N**: why (not found, hidden, disabled, covered by another element, a check that didn't hold,
     or the recorded bug happening again), what was expected and what the page showed, the console errors and
     failed requests seen during the run, and a screenshot. The steps are ticked up to the one that failed;
   - **Stopped**, with why: you pressed Stop, Chrome's debugging bar was cancelled, the replay tab was closed,
     another tool took over its debugger, or another extension's frame blocked it (below);
   - **Couldn't finish** (for example the page never loaded).

A run fails if a step leaves the test's site. Each step waits up to 10 seconds for its element (5 for a check),
and for the page to go quiet after a click.

**Other extensions in the replayed tab.** Chrome won't let an extension control a tab that shows another
extension's frame, and some extensions (bug reporters, ad blockers, password managers) add one to every page. In
the tab Replay opens, TraceBug removes such frames before they load and carries on. If one is out of its reach,
the run stops with "Another extension kept putting its own frame into the page": turn that extension off for the
site, or replay in a browser profile without it.

## 3b. Verify fixes: replay every test linked to the fixed tickets (Chrome and Edge)

After your coding agent fixes bugs and you **Import agent fixes…** (Home → Captures), Home says how many of the fixed
tickets have linked tests: "3 fixed tickets have 4 linked tests". Press **Verify fixes**:

1. A short card lists each linked test with a tick box. A test that clicks Pay, Delete or Send starts **unticked**,
   with a warning: tick it only on a test or staging site. A test with no checks says a pass can't verify the fix.
   Values asked at each run (passwords…) are asked here, once, for every test.
2. **Start** replays the ticked tests one after another in the Replay tab. **Stop** ends the whole batch: the running
   test stops and the rest don't start.
3. Each ticket gets one result, the worst of its tests:

| Result | When |
|---|---|
| **Verified** | Every test passed, each has at least one check, and the error the capture recorded didn't come back |
| **Checks passed** | Passed with checks, but the capture had no console or network error to look for |
| **The recorded error is gone** | Passed and the error stayed away, but nothing on the page was checked |
| **Steps ran** | Passed with no checks and nothing to look for: the steps ran, the fix isn't verified |
| **Still failing** | A test failed: the step, expected and got, with **Send to AI** and **Export run** |
| **Couldn't run** | A test wasn't ticked, was stopped, or couldn't start. Also when a click or typing step's element wasn't on the page and nothing else went wrong: the page most likely didn't start as it did when you recorded (signed in, items in a cart, saved data), so the run says nothing about the fix. Add steps that set that state up first. |

A pass with no checks is never called Verified: add a check to the test (**+ Add a step**) so a pass means something.

A pass never hides other problems: any error or failed request during a passing run is listed under the test as
**new errors** (none of them is the recorded error, or the run would have failed), and a Verified ticket with new
errors says so. Look at them before you move it to QA ready.

**Which error a test looks for.** When you save a capture as a test, TraceBug picks the error it recorded: a server
failure (5xx, no response) first, then an uncaught error (the one the ticket's title names), then a 4xx, then an error
the app only logged. A request the same address later answered fine (a wrong password before the right one) never
counts. The test page shows the pick under **Bug it was recorded on**.

**Pages with a record id.** A click that opens a record (`/orders/LS-24556`) is saved as **Wait for /orders/\***: `*`
stands for any one part of the address, because the next run creates other records. The **Ends on** suggestion does the
same. An address you type yourself is checked exactly as written; type `*` for a part that changes.

Nothing moves on its own. When tickets are Verified, **Move N verified tickets to QA ready** moves them (only tickets
still in Dev done). **Run again** opens the card again. A ticket's **Tests** section has the same button,
**Verify the fix**, for that ticket alone. Each run is saved with its test, as a single Replay is; nothing else is
stored. In Firefox, Home lists the linked tests instead: open each one and export it as a Playwright test.

## 4. Send a failed run to AI

A failed run (or one that couldn't finish) has two buttons; a stopped run has nothing to fix, so it has neither:

- **Send to AI**: Claude Code, Claude (desktop app or web), ChatGPT, or **Copy prompt** for Cursor and any other
  agent. The prompt names the failing step, expected vs got, every step with ✓/✗, and the errors seen during the
  run. It asks the agent to say first whether it's an app bug, a wrong expectation, a step to edit or re-record in
  Home, or a setup problem, and never to weaken, skip or delete a check.
  For Claude Code, TraceBug also saves the run to Downloads as `tracebug-test-run-<name>-<time>.html`. The
  [MCP server](mcp.md) lists it as `kind: "test-run"`, and `get_bug_report` starts with the failing step;
  `get_screenshot`, `get_console_errors`, `get_network_activity` and `get_playwright_test` work as for a bug report.
- **Export run (.html)**: the same file, to attach or keep. It opens offline and loads nothing from the network.

Values asked at run are never in the prompt or the file. When the agent says it's fixed, press **Replay**.

## Firefox

Firefox has no debugger API for extensions, so the Firefox build doesn't ask for it and Home shows no Replay
button. Save as test, the Tests section and **Export Playwright test** work the same; run the spec with
`npx playwright test`.


## Limits

- One replay at a time. At most 300 steps per test.
- Replay drives one tab of the site the test was recorded on. It doesn't follow pop-ups or other sites, upload
  files, or handle sign-in through another site. If the page goes to another site during a run, the run fails
  at that step and nothing more is clicked or typed there.
- A value TraceBug masked at capture can't be replayed from the recording: mark it asked at run and type it each
  time.
