# Changelog

All notable changes to TraceBug are documented here.

## [2.1.0] - 2026-12-18

**Check your coding agent's fixes in one go.** Verify fixes replays every saved test linked to the tickets your agent fixed and tells you which are really fixed; saving a bug as a test now suggests what to check. No permission changes.

### Added

- **Verify fixes** (Chrome and Edge). After **Import agent fixes**, Home offers to replay every saved test linked to the fixed tickets, one after another, and gives each ticket one result: **Verified** only when its checks pass and the error the capture recorded stays away; **Still failing** with the failing step and **Send to AI**; or a plain "Steps ran" when a test checks nothing. Tests that click Pay, Delete or Send start unticked, values asked at run are asked once up front, and **Stop** ends the batch. Nothing moves on its own: one button moves the verified tickets to QA ready. A ticket's Tests section has the same **Verify the fix** button. Firefox lists the linked tests to export instead.
- **Suggested checks.** When you save a capture as a test, the review proposes up to three checks from the page you're on: the message that is showing, the page the flow ended on and the page heading. None is ticked; tick the ones that should hold after a fix and edit their text. Masked, hidden and token-like text is never suggested.
- **Ends on a page** check: a test can check the page the flow ends on (its path). Suggested in the review, added in Home with **+ Add a step → Check: page ends on**, run by Replay and exported to Playwright.

### Fixed

- A test now looks for the right recorded error. Failed requests that the same address later answered fine (wrong passwords before the right one) no longer count, and an uncaught error outranks a 4xx the app handled. Before, a test could look for the failed logins and call the real crash fixed.
- The report's Summary and "Possible cause" pick the same failure, so they name the crash instead of the failed logins before it. When the only failed requests later succeeded, the hint says so with low confidence.
- Steps name a field by its label ("Work email", "Coupon code"). Before, a field with no `name` or `id` was called "field", and a placeholder such as "e.g. SAVE10" was read as its name. A field labelled Password is masked even when it isn't a password input.
- Saving a test no longer types a field twice when the click after it also carried its value.
- A passing run lists any new errors or failed requests it saw, in Verify fixes and in the test's runs, instead of hiding them.
- A step whose element isn't on the page, with nothing else wrong, says the page probably didn't start as recorded, and Verify calls it **Couldn't run** instead of **Still failing**.
- A click that opens a record (`/orders/LS-24556`) waits for the route (`/orders/*`), so the test passes when the next run opens a different record. Tests saved earlier are matched the same way.

## [2.0.1] - 2026-12-16

**Security and reliability fixes for 2.0.0.** No new features. Update if you use the extension, the SDK or the MCP server.

### Security

- Pressing the browser's **Stop sharing** now sends the finished recording only to the tab that recorded it. Before, every open tab with TraceBug on could receive it.
- Exported `.html` reports escape captured page text properly. A page could log text that ran as script when the report was opened.
- The DOM replay inside an exported report no longer loads the captured site's images, fonts or styles from the web when opened (the export now blocks all remote loads).
- Replay won't type or click into a frame from another site, and a page can't fake which element has focus.
- Values asked for at run time never end up in a run's results or failure screenshot.
- Email and phone fields named only by their label are now redacted too.
- Tokens in URL paths are redacted in saved-test Playwright specs, run exports, repro steps and click text.
- The MCP server refuses network paths before touching the file.

### Fixed

- Re-saving a ticket can no longer delete its saved video if the upload fails or the tab closes.
- Replay stops with "The page stopped responding" instead of hanging, says "Couldn't open <url>" when the start page fails, and Home no longer shows a run that already ended.
- "Opened in Home" and "Removed" only show when that actually happened; failures say what went wrong instead of "storage is full".
- Settings and connection saves no longer overwrite each other after a failed read.
- Firefox wording no longer offers Replay (Chrome and Edge only); Firefox exports the Playwright test.
- Lower memory and storage use while capturing on busy pages.
- A recorded test now replays going back to a page with the browser's Back button or Escape as a "Go to" step. Before, it waited for that page after the last click and failed every run.
- When a run fails waiting for a page, the prompt for your AI agent says the test may be missing a step, instead of asking it to fix an app that isn't broken.
- For any failed saved-test run, Home's Send to AI prompt and the MCP server now ask your AI agent to say first whether it's an app bug, a wrong expectation, a test that needs editing in Home, or a setup problem. Before, it told the agent to fix the app every time.
- Recording a test no longer warns about canvas content: a test replays your clicks, not the picture.
- Short "Saved as test" notices stay on one line, and no longer cover the ticket's own "Open test in Home" button.

## [2.0.0] - 2026-12-08

**Home: your bugs in one place, never uploaded.** The extension gets a home page with every ticket saved in this browser, from every site, each one opening into Console, Network, Actions and an Agent tab that hands it to Claude Code, Cursor, VS Code, Codex or Windsurf. Saved tickets move out of the website's storage into TraceBug's own. Site Audits, connections, usage, an optional account and a getting-started list live there too. Captures can become **saved tests** that **Replay** in Chrome and Edge after a fix: a pass proves the bug is gone, and a failure goes straight to your AI agent. Inspect also learns React: it names the component and the file and line behind an element. No account is needed for any of it, and nothing leaves your browser unless you send it.

### Added

- **Saved tests.** Turn a capture into a test you can run again. **Save as test** on the ticket, or on a saved
  capture in Home, keeps its clicks, typing, choices and checks; **Record a test** in Home → Tests records a new
  flow. You review the steps first: drop one, change a typed value or the start page, or add a check. Passwords and
  other hidden fields are never stored: they are asked at each run. Tests live in Home → **Tests**, never uploaded.
  There you rename a test, edit or remove steps, **+ Add a step** (a click, typing, a check, a page), or export it
  as a Playwright test. Once a ticket is saved as a test, its button reads **Open test in Home**.
  **Record test** in the popup (and Home's Record a test) saves the steps as a test the moment you press Stop and
  opens it in Home, where **Save as ticket** opens the ticket in the tab you recorded in (the page's toast offers it
  too). A ticket's page in Home lists its tests, and **Link test** links any saved
  test of that site to it.
  Steps find their element again more often: ids a chart library or framework makes up on each load are left out
  (older tests with one still work), a step whose position on the page moved still finds it when only one element
  fits, chart parts are named after their label, a click lands on the spot you clicked, and the start page keeps
  the page's query (`?wcmmode=disabled`). The test also remembers the error the capture caught, so it stays red
  while that error happens. Home's backup now includes saved tests, and Restore brings them back.
- **Replay a saved test (Chrome and Edge).** Press **Replay** on a test in Home. TraceBug opens the start page in a
  tab of its own (one tab, reused; closed when the run passes) and does each step for real: it clicks, types and picks, then checks what you said the page should show.
  You see each step as it runs, and you can Stop. A stopped run says why: you pressed Stop, Chrome's debugging bar
  was cancelled, or the replay tab was closed or taken over by another debugger. Replay keeps working when another
  extension adds its own frame to the page (Chrome otherwise takes the debugger away): it removes those frames in
  the replay tab and re-attaches. The result is **Passed** (**Passed (no checks)** when the test checks nothing
  on the page, so a run that only clicked through isn't mistaken for proof), or **Failed at step N** with what was
  expected and what the page showed, the console errors and failed requests seen during the run, and a screenshot.
  Steps are ticked up to the one that failed. Run it as often as you like; the last 20 runs are kept. Replay asks
  for "asked at each run" values before the first run and keeps them only in that tab, or until the browser closes
  if you tick Remember. It warns before a test that
  pays, deletes or sends. Replay needs one new permission in Chrome and Edge, `debugger`: Chrome
  shows it when you install or update (Chrome doesn't let extensions ask for it later), and TraceBug uses it only
  while a replay you started runs, on the tab that replay opens. While a replay runs, Chrome shows "TraceBug started debugging this browser"; Cancel on that
  bar stops it. Firefox has no such API: there Home offers the Playwright export instead.
- **Send a failed run to AI.** A failed run in Home (not a stopped one) has **Send to AI** (Claude Code, the Claude app, claude.ai,
  ChatGPT, or Copy prompt for Cursor and others) and **Export run (.html)**. The prompt names the step that failed,
  what was expected and what the page showed, every step with ✓/✗, and the errors seen during the run, and asks the
  agent to fix the app, never the check. Claude Code gets the run as a file in Downloads: the MCP server lists it as
  `kind: "test-run"`, and `get_bug_report` starts with the failing step (screenshot, console errors, failed requests
  and the Playwright test work as for a bug report). Values asked at run are never in it. After the fix, press
  Replay: a pass confirms it.
- **Screenshots are tied to the step they show.** A screenshot from the recording bar (or the toolbar while
  tracking) is named after your last action, such as `02_click_Pay.png`, and the repro steps in the ticket, the
  export, GitHub and Jira issues and the AI prompt end that step with "→ screenshot 02_click_Pay.png". An
  **Events only** capture with screenshots now gives an agent each step and the picture of what it led to. MCP
  `get_bug_report` lists each screenshot's file and its `get_screenshot` index.
- **Record & Replay: checks that say what the page should show.** While you capture, press **Check** on the
  recording bar, click an element, and pick what it should do: its text contains or is exactly a value, a field's
  value is a value, or it is visible. The Playwright test made from the ticket (**More ▾ → Download failing test**,
  the export, and `get_playwright_test`) now asserts each check at the moment you made it, so it also fails on a
  silent bug such as a wrong total, not only when an error is thrown. The ticket's Actions tab lists your checks,
  lets you remove one, and has **+ Add a check** for after the capture has stopped. The test labels its two parts,
  "Original bug is gone" and "Expected behaviour", and its header says how many checks it has (with none, it says
  green only proves the error is gone). It warns when the replayed flow pays, deletes or sends, and flags CSS-only
  locators. Password and secret fields only allow "is visible": their value is never copied into a test.
  SDK: `TraceBug.addCheck(target, kind, expected?)`. MCP: `get_playwright_test` returns `expectedChecks`,
  `whatGreenProves` and rules for the agent (never weaken an assertion to get green, never invent an expected
  value), and the new **`verify_with_test`** prompt runs the loop: save the test, run it red, fix, run it green.
- **Send to Jira** (extension; Jira Cloud and Data Center). Connect Jira in Settings → Integrations with your site,
  your Atlassian account email and an API token (Data Center: your site and a personal access token). TraceBug checks
  the token against your site before saving it, and your browser asks once to let TraceBug reach that one site; no
  other permission is added. Then **Send to Jira** on the ticket (or **Create issue** in Home) opens the Create panel:
  pick the project, the issue type (Bug first), priority, assignee and labels. The issue is filed in Jira's own
  formatting, with the screenshots and the .html replay attached (up to 10 MB each). If a project needs a field
  TraceBug doesn't fill in, the panel shows Jira's own message and an **Open in Jira** link; fields the project's
  create screen doesn't have (priority, labels, assignee) are left out and named. A retry after a dropped connection
  finds the issue it already filed instead of filing it twice. The issue link is kept on the saved ticket in Home.
  The token stays in this browser and goes only to your Jira site. There is no "Sign in with Atlassian": Atlassian's
  sign-in for apps needs a secret only a server can keep, and TraceBug has no server.
- **Write it for me** (ticket). Fills the title, the steps, what you expected and what happened, from what was
  captured. It uses Chrome's on-device AI where your Chrome has it, so nothing leaves your computer; otherwise your
  own AI key (the same confirmation as AI analysis). **Undo** puts your text back.
- **Your coding agent can close the loop.** After it fixes a bug, the MCP tool `mark_fixed` records a short summary
  and the files it changed in `tracebug-fixes.json` next to the report (the only file the MCP server writes).
  Home → Captures → **Import agent fixes…** moves each ticket to **Dev done** with that note. `npx tracebug check`
  shows which coding agents have TraceBug set up and which reports it can see.
- **Share link** (Home). A secret GitHub Gist with the ticket's .html replay, in your own GitHub: a link to paste
  anywhere, stored by GitHub, never by TraceBug. Needs a classic GitHub token with the `gist` scope for now.
- **Report a problem** (Home, and the popup's footer): what happened, what you expected, and TraceBug's scrubbed
  diagnostics (shown before anything opens), as a prefilled GitHub issue or an email you send yourself.
- **Your first capture, guided.** Opened from TraceBug, the demo page shows three steps that tick as you go.
- **Linear gets the same issue text as GitHub** (no severity prefix in the title, one footer), and its issue link
  is kept on the saved ticket like GitHub's and Jira's.
- **Errors from the very first scripts of a page** are caught on sites you've given TraceBug access to (it starts
  listening before the page's own scripts run, in the captured tab only).
- The "Send to agent" card leads with Claude Code and Copy; other apps are under **More**.
- **Settings looks like Home**: the same full-width layout, with the sidebar flush left, and the same menu (Share
  TraceBug and Report a problem included).
- **Home's Getting started list folds away**: its header shows a progress ring, the next step and "N of 6 done";
  the chevron opens and closes the list, and Home remembers which.
- **Site Audit accuracy is measured every release**: fixture pages with planted problems and clean look-alikes, scored
  for precision and recall per category (all 1.00 today), plus W3C's before/after accessibility demo (33 findings
  before the repair, 2 after). See docs/site-audit.md, "How accurate is it?".
- **A recording that stops by itself says why**: Stop sharing in the browser's bar, the recorded tab closed, the
  recorder window closed, the recorder failed, or TraceBug's time limit. The ticket says it when it opens, and the
  export, the GitHub/Jira text and the agent's `get_bug_report` carry it. The limit is now **10 minutes** (it was 2,
  left over from a cloud upload cap), counted from when the recording started, also across page changes.

- **Home: every saved ticket in one place** (extension). The popup's new Home
  button, or the toolbar's **Saved tickets** button, opens a page with every ticket saved in this
  browser, from every site, and **Save Ticket** opens the ticket you just saved there in a new tab. A ticket's
  **screen recording is saved with it** and plays in Home (and rides in Home's Export); a recording over 50 MB gets
  an offer to trim it first, never a limit. Each card shows a picture (the first screenshot, or a frame of the
  video) with badges for how many screenshots it has and how long its video is; click anywhere on a card to open
  it. Give each ticket a **status** (Open, In progress, Dev done, QA ready, UAT ready, Closed), shown on its card
  and filterable. A ticket's description reads as formatted text, with **Edit markdown** to change it. Buttons
  use icons (Export, Delete, Open site; the agents' own marks in the Agent tab). The ticket on the page has a Home
  button, and drawing during a recording fades after 3 seconds by default (switch it off on the toolbar).
  **Back up and restore:** Usage writes every ticket (with videos, if you like) to one file and restores it, here or
  in another browser; a restore never deletes or replaces a newer copy. Captures also has a count per status that
  filters, sorting, **bulk actions** (tick cards to set their status, export or delete them together), a "Seen in N
  tickets" badge for the same error filed more than once, **Rename**, .md and AI report exports, and a clean-up of
  closed tickets nobody has touched in 30 days: filter by site and date, search title, site, page URL or error, open a ticket to see its
  steps, screenshots and environment, export it as an .html replay, or delete it. Nothing leaves the browser.
  A ticket opens in tabs: **Info**, **Console** (filter to errors or warnings), **Network** (filter to failures),
  **Actions** and **Agent**, which gives the one-time MCP setup line for Claude Code, Cursor, VS Code, Codex or
  Windsurf, exports the report and copies a prompt that names it. **Copy for agent** copies the whole report as
  text, and **Create GitHub issue** opens the Create panel right on Home (Firefox: TraceBug's Create window); the
  issue's number then shows on the ticket and its card.
  Home also has **Site Audits** (a summary of each audit run in this browser: site, page, score per category,
  problem counts, plus how many free audits are left; no page content is kept), **Connections** (your issue
  trackers, and a setup card for each coding agent), **Usage** (storage used and room left for tickets) and
  **Account** (optional sign-in, which only lifts the Site Audit limit).
  **Share TraceBug** has WhatsApp, LinkedIn, X, Email and Copy link buttons (a link to the website, never your
  reports), also in the popup's footer. A dismissible **Getting started** list in Home's sidebar ticks off saving a
  ticket, running a Site Audit, connecting GitHub, setting up your AI agent and sharing, worked out from this browser
  only. Settings now shows Home's sections in its sidebar, and its Account section moved to Home.
- **Inspect names the React component.** On a React page, Inspect (and element annotations) now show which
  component rendered the element and, in a dev build, the file and line it was written on:
  `<ProfileCard> in <Settings> · src/components/ProfileCard.tsx:42`. It rides in the ticket, the GitHub issue, the
  exported report and MCP, where the agent is told to open that file first (`get_fix_context` lists it under
  `componentFiles`). Only names and locations are read, never props or state, and paths are cut to the project
  folder. Production builds and non-React pages simply get nothing extra.
- **Copy for agent.** Point at elements in Inspect, type a note for each (Enter saves it), then **Copy N for
  agent**: the notes, selectors, components, styles and contrast warnings go to the clipboard as markdown, ready to
  paste into Claude Code, Cursor or any agent. No ticket needed. Annotate mode's banner has the same button.
- **Layout hints in Inspect.** The tooltip and the style snapshot point out spacing that adds up across nested
  boxes (`left: 40px = 16px padding (.profile) + 24px padding (.card)`) and an element cut off by an
  `overflow: hidden` ancestor. They travel with the element into the ticket, the issue, the export and MCP.

### Changed (popup)

- **A smaller popup.** Each action is one slim row with a short tag (Capture bug · Events or Video · tab,
  Screenshot · Visible or Crop · 3s); the longer description is the button's tooltip. Tickets and Inspect sit side
  by side. The footer is a row of icons, which also fixes the popup's right edge being cut off (seven text links
  were wider than the popup). The theme button moved to Settings, and the tip box shows only when TraceBug is
  loaded on the tab or no shortcut is set; the shortcut tip is now on the Screenshot button's tooltip.
- **The toolbar's Track button is the same capture as Events only.** It opens the floating recording bar
  (screenshot, draw, blur, Check), records the DOM replay, and its Stop files the ticket. Before, it tracked
  events with no bar, so you could not take a screenshot or add a check while tracking.
- **Clearer reports when a request is blocked.** A request that never completed (status 0) is no longer called
  the root cause with high confidence; the hint says it is usually an ad blocker, being offline or CORS. Analytics
  calls a site sends through its own domain (Statsig's `/v1/rgstr`) count as noise. The same failed request
  repeated is one step and one network line with a count (×18), and page names leave out IDs ("C page", not
  "C 6b1107e7-… page"). Screenshot names use an element's first line, as its step does, and a request with no
  recorded method reads "(method unknown)".

### Changed (Site Audit and AI agents)

- **Open the AI agent's app.** Open in Claude (Site Audit), the ticket's AI prompt and Home's new **Send to agent**
  menu offer **Claude Code** (opens it in a terminal with the prompt filled in), the **Claude desktop app**, Claude
  on the web, ChatGPT, and Copy. From Home, Claude Code also gets the report saved to Downloads and a prompt naming
  it. Your browser asks before opening an app; Claude Code links work once you've sent a message in `claude`.
- **Out of free audits:** the result stays on screen, but Export report, Copy for AI, Open in Claude and Fix with
  AI need the free account (just your email). Bug capture and its exports never do.
- **After signing in** you land on Home's Account page.
- **Home uses the whole window,** with a fixed sidebar, one row of filters, and status counts next to Select all;
  a ticket's status, site and date share one line.

### Fixed

- **Replay and redirects.** A site that redirects (e.g. `/configuration` to `/configuration/general`) no longer
  fails a saved test at the hop: a recording now waits for where the redirect lands, and Replay accepts a hop the
  page passed through, or one the site now skips when the next step waits for where it lands.
- **Icons stay outlined on every site.** A page that styles all SVGs (app.netlify.com does) turned TraceBug's
  outline icons into solid shapes; the toolbar, recording bar and panels now keep their own icon styles.
- **One set of controls while recording.** The side toolbar hides while the recording bar is up (the bar has
  the screenshot, annotate, blur, note and Stop buttons) and comes back when the recording stops.
- **One Replay tab.** Running a test again reuses the tab of the last run instead of opening another; a passed run
  closes its tab, a failed or stopped one stays open so you can see where it stopped.
  Home now explains that Chrome's "started debugging this browser" bar shows on every tab by Chrome's design,
  while TraceBug controls only the Replay tab.
- **"Saved as test" and other prompts are readable again.** The prompt with buttons came out centered and squeezed
  into a narrow column; its text now sits on the left, the box widens to fit, and on a narrow window the buttons
  move under the text.
- **Icon buttons get their real name in a test.** A click on an icon inside a button or link (GitHub's toolbars)
  was named "svg"; it now uses the button's own name, such as "Copy branch name".
- **MCP: text from a report is marked as data, and only files that were checked are read.** An export is a file
  someone else can make, so the agent is told which fields came from it, including names chosen by whoever made
  the file. Marked now: `get_fix_context`'s stack frames (function names and file names, which the page
  controls, also clipped), the request method, environment, a saved test's id, site and labels, report, folder,
  screenshot, spec and source-map file names, source-map results, and `mark_fixed`'s ticket id and file. Values
  TraceBug writes itself are checked instead of passed on: severity, priority, a test run's result, step kinds and
  statuses, numbers and times, audit category names. TraceBug's own text (the investigation guide, spec steps,
  next steps, notes, error messages) never quotes report text or file names: it names the field, or counts and
  points at `list_bug_reports`; React file locations must be project-relative. Folder scans no longer follow a
  linked file, a file is read only if it is still the one that was checked, and `mark_fixed` writes next to the
  report's real location. Marking tells the agent; the read and write limits are what keep it in bounds.
- **Masked and blurred areas stay out of everything captured.** Anything marked `tb-mask`, `tb-block` or
  `data-tb-mask`, including what you blur, is now a solid box in every screenshot (toolbar, recording bar, region,
  and the screenshot of a failed Replay run); before, page screenshots showed it in full and extension screenshots
  only blurred. A click, check, inspect or annotation on it records no text, label or link, and the masked part of
  a larger element's text becomes `[masked]`. The DOM replay now really masks blurred text (it was recorded in
  clear) and leaves out images inside masked areas. A hidden dropdown no longer records which option was picked.
  A video can't hide a masked area, so video now stops at one: it doesn't start while anything is masked (you get a
  capture without video and are told why), and a mask that appears during a recording stops it and leaves the whole
  video out. Masking works from the moment it is applied; tickets and exports saved before this version are not
  changed.
- **A page can't take a screenshot of itself through TraceBug.** The extension takes a screenshot for the page only
  right after you click or type on it, or when you asked from the popup or the shortcut. Before, a page script
  could get a picture of its own tab at any time, including embedded frames from other sites it can't read itself.
- **Settings from versions before 1.11 are no longer imported from a site.** Those versions kept tracker tokens and
  the AI key in the site's own storage, where the site could also write them, so a site could plant a tracker that
  TraceBug would then send your bugs to. TraceBug now deletes them there and Settings names the site; re-enter
  anything you still need in Settings.
- **rrweb 2.3.1 (DOM recording and replay).** The PostCSS copy that rrweb builds into its own files is now 8.5.32
  (was 8.4.38), past its published advisories, including the `</style>` escaping fix for replayed CSS. The recorder
  also stops leaking observers on stop and no longer records iframes masked with `tb-block`.
- **Long recordings play with their real length in Home and in the export.** A browser recording carries no length
  in its header, so both showed a live-style progress bar until the file had been scanned. They now find the length
  first and start at 0:00, like the ticket's player. The export's "Paused at the error" note now stays until you
  press play (it vanished after 2.5 s, so the video looked like it had just stopped), and Home and its export now
  say why a saved recording stopped (e.g. the 10-minute limit).
- **UI polish.** Dropdowns share one look on every TraceBug page (Chrome draws the open list in TraceBug's colours;
  Firefox keeps its own). The integrations grid on Home no longer turns solid crimson on hover or focus. Jira's site
  and email fields match the other fields. More room between the Captures heading and Import agent fixes, around
  Report a problem's buttons and under the Share link note.
- **Voice Note's privacy wording.** It said speech is recognised "by the browser's built-in" speech API. In Chrome
  and Edge the browser sends your voice to Google's or Microsoft's speech service; the Voice Note dialog and the
  privacy page now say so. TraceBug never receives the audio and keeps only the text.
- **Exports of image-heavy pages are a fraction of the size.** The replay stored each page image as a lossless
  PNG at full size; a shop page exported at 37 MB. Images are now stored as WebP (2.1 MB for the same page).
- **Console errors keep being recorded when the page swaps `console.error`.** Some ad and consent scripts put
  back the browser's own `console.error` mid-capture, and every later error went missing. After a page change
  mid-capture, console capture now restarts as soon as TraceBug is back on the page, not seconds later.
- **Errors a page logs while it loads, mid-capture, reach the ticket.** After a page change TraceBug only came back
  once the whole page had loaded, ads and images included, so errors from the page's own startup were lost. A small
  buffer now goes into the page as soon as it starts loading and hands its errors to TraceBug when it arrives,
  in the right place on the timeline. A script in the page's `<head>` can still run before it.
- **A recording no longer disappears from the ticket.** A recording that started before the ticket's capture (the
  page changed, or a new capture began, mid-recording) used to be hidden without a word. The ticket now says a
  recording isn't attached and offers **Attach to this ticket** or **Download it**.
- **Exported reports with no video or screenshot** (a Site Audit, say) no longer show an empty "No screenshots
  captured" box; the tabs get that room.

- **Saved tickets past the 20th no longer disappear.** Starting a new capture kept only the 20 newest saved
  tickets, so saving a 21st silently deleted the oldest. Every saved ticket is now kept until you delete it.

- **No false contrast warnings on containers.** The contrast check now measures the element that actually holds the
  text (the element itself, or its one text child such as a button's `<span>`). A card with several text blocks no
  longer gets a "fails AA" verdict computed from its own colour.

### Changed

- **Tighter page limits in the extension.** A site's scripts can add a saved test but no longer change an existing one, and can't open TraceBug tabs or turn TraceBug off unless you just clicked or typed on the page. Masked values show their first and last 4 characters only when the secret is long (24+ characters).
- **Typed email addresses and phone numbers are no longer recorded.** Email and phone fields (by type, name or
  `autocomplete`) are stored as `[REDACTED]` in steps, form submits and checks, like passwords. A saved test asks
  for these values when it runs.
- **Extension: saved tickets move to TraceBug's own storage.** A ticket saved
  from the extension is stored by the extension, not in the website's storage: the site can no longer read it,
  and it no longer shares the site's ~5 MB. "Saved" still appears only after the save is checked. If the
  extension can't be reached, the ticket is saved on the page as before (without its video). Tickets saved earlier move into
  TraceBug's storage the next time you open that site; a ticket that can't be moved stays saved on the page and
  still shows in the list. The npm SDK is unchanged.

- **One look across the extension.** The popup, Settings, the welcome page, the sign-in window, the bug ticket on
  the page, the exported .html report, the Create panel, the send-confirmation window and Firefox's recording
  window now share one set of colours, type and corners.
  Coral marks the main action on each screen (**Capture Bug** in the popup, **Create issue**, filled buttons and
  switches); other icons are grey and keyboard focus shows a blue ring. The send-confirmation window now follows
  light mode and the ticket's theme instead of always being dark.

- **Store name and summary.** The extension is now "TraceBug: Bug Reporting & Screen Recorder", and its summary
  names the trackers it files to (GitHub, Jira, Linear) and the logs it captures.

## [1.14.0] - 2026-11-27

**Send bugs straight to GitHub.** Connect GitHub once with a short code on GitHub's own page (no token to create), choose the repositories TraceBug may use, and file issues from a **GitHub** tab inside the ticket: repository, labels and assignee, then **Create issue**. Your picks are remembered per site, so the next bug is two clicks. Sign-in is Chrome-only for now; Firefox (and anyone who prefers it) uses a GitHub personal access token. Linear and Slack work as before. GitHub Enterprise Server isn't supported.

### Added

- **Connect GitHub without a token** (Chrome). **Connect GitHub** copies a short code and opens a small GitHub window: paste it, **Authorize**, then choose the repositories for the **TraceBug App** GitHub App, all in the same window, which closes itself when GitHub is done. The panel shows where you are (**1 Sign in · 2 Choose repositories**); if the app is already installed it's one step. The sign-in renews itself (GitHub's tokens last 8 hours). No backend and no client secret: TraceBug talks to GitHub directly from your browser.
- **A GitHub tab in the ticket** (Chrome), next to Info · Actions · Console · Network · AI. It holds the Create panel: a type-to-search repository picker, labels as coloured chips (the ones you picked listed first, **bug** ticked by default), assignee and milestone, and **Create issue** (or Ctrl+Enter / ⌘+Enter). **Issue #N created** links the issue, which also opens in a new tab (Settings → **Open the issue after creating**). Switching tabs keeps what you picked. The site you're testing can't read the panel or your tokens, and **Create issue** only arms once the panel is really visible. If a site blocks the panel, a separate TraceBug window opens instead (Firefox always uses the window).
- **Copy or download the screenshot after Create.** GitHub's API can't attach files, so **Issue #N created** offers **Copy screenshot** (paste it into a comment on the issue), **Download screenshot** and, with a recording, **Download recording**. The issue body says what was captured instead of promising attachments.
- **Remembered per site.** The repository, labels, assignee and milestone you last used on a site come back next time. Stored in the extension by site origin only (never in the page), not from private windows, at most 200 sites. **Forget remembered choices** is in Settings.
- **The awkward GitHub cases, in plain words.** Single sign-on organisations get "Authorise TraceBug for <org>" with GitHub's link; an install waiting for an organisation owner says so; archived repositories and ones with Issues off are marked unavailable; a repository the app isn't on links to its access settings; a rate limit says when to try again; an expired or revoked sign-in shows **Reconnect GitHub** and keeps your choices. None of these lose your ticket.
- **Failed creates keep everything.** The panel keeps your choices and offers **Retry**; after a dropped connection, Retry checks whether the issue was already filed instead of filing it twice.
- **A personal access token works too.** **Use a personal token instead** checks the token with GitHub before saving it and names what's wrong (rejected, missing `repo` scope, a fine-grained token without Issues: Read and write). One GitHub connection at a time: a sign-in and a token replace each other after asking. **Disconnect** says what it removed and links GitHub's page to revoke it there too.
- **Default tracker and an integrations hub.** The ticket's button sends to your default tracker (**Send to GitHub**, **Send to Linear** or **Send to Slack**) and reads **Connect a tracker** when nothing is connected; it updates the moment you connect or disconnect, in any tab. The popup's header has a plug icon for your connections (with a warning dot when one needs attention) and a gear for Settings.
- **The script-tag SDK's "issue created" toast** links the issue number.

### Changed

- **A new Settings page.** A sidebar with **Integrations**, **AI Debugger**, **Recording**, **Privacy**, **Account** and **Help**. Connected trackers show how they're connected, a default repository or team you can type to search, and a ⋯ menu (choose repositories, switch between sign-in and a token, Disconnect); others are tiles under **Add a tracker**. An **Auto / Light / Dark** theme switch, shared with the popup. Settings no longer need a repository or team typed in: the destination is picked when you file, and an existing setup keeps working.
- **GitHub issue text is cleaner.** No severity prefix in the title (it's a line in the body), one footer, no "TL;DR" filler, and the last action in words.
- **The confirmation window waits up to 10 minutes for a tracker send** (was 2). AI analysis keeps 2 minutes.

### Fixed

- **A screenshot ticket (Alt+B, the popup or the toolbar) no longer leaves the toolbar showing ■ tracking**, so ✕ closes TraceBug in one click.
- **No error card for "ResizeObserver loop completed with undelivered notifications."** It's a browser notice, not a page bug; it still appears in Console.
- **No focus ring after a click** on buttons that take focus when a screen opens; keyboard users keep the ring.

### Security

- **Captured text hides GitHub App and Linear sign-in tokens** (`ghu_`, `ghr_`, `lin_oauth_`), alongside the token shapes it already masked.
- **New optional permissions, never asked at install:** access to `https://github.com/*` (GitHub's sign-in and install pages), asked when you connect GitHub; and `identity` (Chrome), reserved for a tracker sign-in that opens a browser window (Linear, not switched on in this release). Nothing changes for people who don't connect.

## [1.13.0] - 2026-11-16

> Drawing while you record, a rebuilt screenshot editor, video trim, Site Audit that remembers its last result and hands off to your agent, and the growth-audit fixes (capture first in the popup, MCP setup on the welcome page).

### Added

- **Draw on the page while you record.** The ✎ on the recording bar opens a drawing toolbar under it: pen, box, ellipse, arrow, line, text, highlighter and eraser, six colours, undo/redo/clear and fade. Shapes stay anchored to the page as it scrolls and are never part of the DOM replay. Keys 1–8 pick a tool (shown in the tooltips); Esc puts the pen down.
- **Trim the recording in the ticket.** Handles under the video pick the part to keep; **Cut** re-records that range. The trim lives in the page only (a reload brings back the full recording) and works on strict sites too (GitHub and others whose security policy blocks in-page video): there the cut runs inside TraceBug's own player.
- **Screenshot editor, rebuilt.** Select and move, pen, box, ellipse, arrow, line, text, marker, numbered steps, pixelate and eraser, with sizes, undo/redo and copy. Saves at full resolution.
- **Fix with AI in the audit panel.** One click downloads the whole audit and copies one line, "Fix the latest TraceBug site audit.", for a coding agent that has the TraceBug MCP server. The message names the file and offers setup ("Agent not set up?") without claiming the agent is connected, which the page can't know; if the copy or the download fails, it says so. Copy for AI stays for agents without MCP.
- **Site Audit: a free account after 3 audits** (extension only; ADR 009). The first 3 audits need nothing; then the panel asks for a free account — your email and a 6-digit code on an extension page (`signin.html`), no password, never a form on the audited site. Results you already have stay on screen and exportable; only a new scan asks. Bug capture, exports, tickets, MCP, the npm SDK and the CLI never need an account. The account stores your email only (never audits, pages or URLs); news and Pro offers only if you tick a separate, unticked box. If sign-in can't be reached, audits stay open for an hour. The popup's person icon (shown once you're signed in or out of free audits) shows whether you're signed in and how many free audits are left, with Sign in, Sign out and Delete account; the welcome page offers an optional sign-in you can skip.
- **Optional product updates by email.** After your 2nd saved ticket or export, the popup asks once whether you want a say in what TraceBug does next. Typing an email signs you up (a confirm email first, then at most one email a month, one-click unsubscribe); usage counts are sent only if you tick that box. "No thanks" ends it for good; closing it lets it ask once more, at most.
- **The audit remembers its last result.** Opening Site Audit again (popup or toolbar) shows this page's last result instead of scanning, with when it ran and a **Re-scan** button. The result is kept per page and scan in the tab's session storage, so it survives a reload: fix the code, reload, Re-scan, and the panel shows the old and new score side by side (for example `56 → 100 +44`, coloured by band) above what was fixed, still there, new or regressed.
- **Open in Claude** in the audit panel: copies the selected findings as a fix prompt and opens a new Claude chat with it (prefilled when it fits in a link; otherwise the prompt is on your clipboard, also for Claude Code, Cursor or the Claude desktop app).
- **`fix_site_audit` MCP prompt** (`/tracebug:fix_site_audit` in Claude Code), beside `debug_bug_report`: read every finding with its evidence, group findings only where the evidence shows a shared cause, fix a shared cause once, ask before editing, run the tests, then verify from a fresh browser audit (Re-scan + `compare_audits`), never from the edit itself.
- **Connect your AI agent from the welcome page.** A new step 4 shows the one-line MCP setup command, with a macOS/Linux ↔ Windows switch.
- **`tracebug mcp --help`** prints setup for each agent (including the Windows `cmd /c` form) and where reports are looked for, instead of starting the server. `tracebug --version` works; an unknown command exits with an error.

### Changed

- **A ticket under review no longer closes by accident.** A click on the background leaves it open; ✕ or Esc on an unsaved ticket asks first (Keep editing, Close, or Save and close). A ticket you close without saving stays at the top of **Saved tickets** on the toolbar, with **Reopen**, until your next capture.
- **The popup leads with Capture Bug**, then Screenshot, then Audit this page.
- **MCP bug tools say which fields are page text.** Every bug tool result names its untrusted fields (`untrustedFields`, `untrustedNote`), so an agent treats captured page text as data, never as instructions.
- **Large reports page instead of flooding the agent.** Console errors, network activity and the repro timeline return 100 rows by default (`offset`/`limit`, up to 500) with a `paging` block saying what's left; very long messages, stacks and URLs are clipped.
- **Ticket readability.** The description reads as text (Markdown on click); the Info tab folds environment, storage and capture gaps into sections; network status is readable in the light theme. The floating toolbar keeps its orientation when dragged and after a reload.
- **Store summary** now leads with capture: "Record a browser bug: replay, console and network in one offline file your AI agent (Claude Code, Cursor) can fix. Free, no upload."

### Fixed

- **Firefox: video is off by default.** Firefox has no Tab mode, so video on meant a screen-share prompt on every capture. Existing Firefox users who never changed the setting get it turned off once; a choice you made is never touched.
- **Personal data inside stored values is masked.** Storage keys with innocent names (an analytics SDK's `{"visitor":{"email":…,"first_name":…}}`) put names and emails into tickets, exports and MCP output. Personal-data fields inside JSON values are now masked, and email addresses are masked anywhere in a stored value.

### Security

- **Firefox data-collection consent.** The Firefox build declares no required data collection; the optional email (Site Audit sign-in, update list) and usage counts are asked for at the moment you send them (Firefox 140+).
- Sign-in: a locked address gets no new code and a "try again in N minutes" message; one-time-code sends are limited per address and per day.

## [1.12.0] - 2026-11-12

> Site Audit (plan: `docs-internal/research/site-audit-quality-plan.md`): check the page you are on, re-run to see what changed, and hand the audit to a coding agent.

### Added

- **Site Audit.** The popup's **Audit ▾** menu offers All checks, **Auto Review** (broken layout and images, errors, failed requests, dead and rage clicks), **Accessibility Audit** (axe-core plus a keyboard pass: positive `tabindex`, focus landing on invisible elements, CSS that hides the focus outline) and **Performance & SEO**; the panel switches between them. It checks the page you are on for accessibility (axe-core 4.11, WCAG 2.0–2.2 A/AA), layout (sideways scroll and its cause, overlapping or clipped elements, images without size, broken images), performance (this load's TTFB, FCP, LCP, CLS, page weight, large and render-blocking files — lab values, not real-user data), SEO (title, description, canonical, h1, noindex, viewport) and errors seen in the capture. Each check says what it can't tell you, and a check that could not run shows "Not run", never "no issues". **Re-run audit** shows what was fixed, what is still there, what is new and what regressed. axe-core is a separate packaged file loaded only when you run an audit.
- **Audit score.** Every run gets a 0–100 score per category and overall, coloured green (90+), amber (50–89) or red (below 50). The formula is one click away: each distinct problem takes a share of what's left — critical 20%, serious 12%, moderate 6%, minor 2% — and a quarter more per extra element, up to double. Checks that didn't run are never scored. It's computed from every finding, including any left out of the list, and it's not a WCAG conformance grade. Calibrated on ten public sites: gov.uk 94–100, MDN 76, GitHub 50, Hacker News 24.
- **Fewer, better findings.** Tested against ten public sites, the audit now reports half as many findings, and what it drops was noise: text hidden for screen readers or skip links reported as "cut off", custom checkboxes reported as invisible focus, Tailwind `focus:outline-none` + `focus:ring` and `:focus:not(:focus-visible)` reported as a missing outline, card links reported as label-in-name failures, overlaps where both controls still get their clicks, images whose CSS already reserves the space, and dev-server bundle sizes on localhost. An overlap is now only reported when the covered control really can't be clicked, and controls inside a hidden (opacity 0) menu are no longer checked. Errors and dead clicks are only reported for the page being audited (not one visited earlier in the same session), and the accessibility result says which colour theme it checked, so a light/dark site gets a run in each.
- **Audit panel docks to the side and stays open.** It sits beside the page (right or left, your choice), so **Locate on page** scrolls to the element and highlights it without closing the list. It can be minimised to a small tab showing the score, and **dragged anywhere by its header** — the spot is remembered, and dropping it at the left or right edge docks it again. The floating toolbar has an **Audit** button that opens and closes it. In the popup, **Audit this page** is now the first, largest card (one click runs all checks; the arrow opens the four scans, each with an icon), above Capture Screenshot and Capture Bug. The header shows the score, a WCAG line that only states failures ("WCAG A/AA: 2 criteria fail" — never a "pass" automated checks can't prove), counts by severity (critical / high / medium / low, click to filter), how many accessibility rules passed, and per-category scores you can click to filter. Findings are grouped by rule ("Low contrast · 15 elements"), each with what's wrong, a Found / Required table, the WCAG criterion, how to fix it, and every element with Locate and Copy selector.
- **Copy for AI.** Tick the findings you want and copy them as one fix prompt for Claude Code, Cursor or any coding agent: rule, WCAG criterion, element, measured values and fix for each, with page text marked as data.
- **Every finding says how to fix it and where it is**, with its WCAG criterion (e.g. "1.4.3 Contrast (Minimum)"). Contrast findings show the measured colours and the nearest text colour that passes (for example `#b45309` → `#ad5009` on `#f4eae4`); the suggested colour is re-checked so it never misses the ratio.
- **Site Audit docs.** A full guide (`docs/site-audit.md`), an "Audit a page" section in the website docs, a Site Audit tab on the home page, the API reference for `runAudit`, `showAuditPanel`, `exportAudit` and `compareAudits`, and `docs/AGENT-BRIEF.md`, a one-page brief to hand any AI agent working on or with TraceBug.
- **More accessibility checks:** Label in Name (WCAG 2.5.3, axe's own rule, off by default in axe) and a fixed or sticky header that can hide focused elements (WCAG 2.4.11).
- **More SEO and performance checks**, chosen by comparing against Rank Math, Seobility, SEOptimer and DotPlus on the same page and keeping only what they got right: social preview tags (missing `og:image`, `og:title`/`og:description`, relative `og:image`, no `twitter:card`), structured data that doesn't parse or has no `@type`, **robots.txt blocking the page** (critical — the audit reads this site's `/robots.txt`, and `/sitemap.xml` only if robots.txt names no sitemap), no sitemap, images with 4× more pixels than even a retina screen needs, and JPEG/PNG over 100 KB that WebP/AVIF would shrink (using the type the server really sent, so image CDNs aren't misreported). It still doesn't flag `alt=""` on decorative images, which all four of those tools wrongly report as missing alt text.
- **Scores checked against Lighthouse 12.8** on ten public sites. Added **main-thread blocking** (Total Blocking Time, computed the way Lighthouse does, for the page load only; Chrome-based browsers): heavy-script pages like Stripe and Shopify had read 94 and 80 for performance with no blocking check. Layout shift (CLS) is now the worst burst of shifts, as web-vitals and Lighthouse define it, not the sum over the whole visit (Shopify read 0.577; Lighthouse reads 0, and so do we now). Accessibility scores stay stricter than Lighthouse on purpose: the same rule failing on more elements costs more.
- **Phone width.** All checks and Auto Review now also check the page at 390 px wide — in a hidden, same-site frame, so you don't have to resize your window — and report only what goes wrong there and not at your current width: the page scrolling sideways (WCAG 1.4.10 Reflow), elements wider than the screen, cut-off text, covered buttons, and scrolling boxes keyboard users can't reach (WCAG 2.1.1). It's a second page load, which the panel says; sites that forbid framing show "Not run" with the reason, never "no problems". On tracebug.dev it finds the two code blocks that scroll only on phones.
- **Needs a person to check.** What axe couldn't decide on its own (text over an image or gradient, an `aria-label` on a plain `<span>`) is listed in a collapsed section with the reason, the WCAG criterion and each element to locate — never counted as a failure and never in the score. It's in the exported report and in MCP `get_audit` as `needsReview`.
- **Text that fades in on scroll is no longer silently skipped.** The audit says how much text was invisible when checked, and **Scroll the page and re-run** reveals it, checks it, and puts you back where you were.
- **Audit reports for coding agents.** **Export report** downloads the audit as the usual self-contained `.html` (it opens on an Audit tab). The MCP server reads it with three new tools: `get_audit`, `get_finding` (evidence and search hints, optionally searched literally in your repo) and `compare_audits` (before/after a fix). Text from the audited page is marked `untrusted` so agents treat it as data. `list_bug_reports` now says whether a file is a bug or an audit. `get_audit` includes the scores and their formula; `get_finding` includes the WCAG criteria and the suggested fix.

## [1.11.6] - 2026-11-10

> Evidence integrity (plan: `docs-internal/business/positioning.md` Part 3, developed as "1.12") and fewer dead ends between a captured bug and an AI fix (`docs-internal/plans/done/minimum-click-workflow.md`).

### Added

- **A report-quality benchmark gates every release.** `e2e/report-quality.e2e.mjs` captures five bugs on a small shop with the real extension (a crash followed by an unrelated click, a 422 after a quantity change, a wrong total with no error, a 404 followed by an unhandled rejection, a clean session) and checks each report against an answer key: the action named in the title, only real failures, the response body, the order of events, no invented cause, the evidence block, prompt size, and no secret anywhere in the report, prompt, `.html` or replay. It runs in `node scripts/check.mjs --full`. Its first run found the three leaks fixed below.

- **Every report says what it captured, what it didn't, and what it lost.** An "Evidence" block lists what was captured (actions, errors, requests, screenshots, replay, video), what is never captured (request/response bodies beyond 200 characters of a failed response, headers, iframe and canvas content, successful asset loads, console levels that were off), what was masked, and what was dropped (evicted early events, console output past 50 per level, video past the 2-minute limit, replay of earlier pages, failed responses with no body). It appears in the ticket's Info tab, the exported `.html`, the Fix with AI prompt ("Evidence coverage") and the MCP `get_bug_report` (`evidence`), whose investigation guide lists the gaps. "No errors captured" now adds "the capture is incomplete, so an error may have been missed" when early events were dropped or console capture was off.

### Fixed

- **Only real failures are reported as failures.** A request with status 0 was "failed" everywhere, but status 0 also means three things that aren't failures: a browser timing record whose status isn't exposed (every Firefox row, and cross-origin rows without `Timing-Allow-Origin`), a fetch or XHR the app aborted, and an opaque `no-cors` response. Each became "API … failed with Network Error" at **high** confidence, sending the reader and the AI after a failure that never happened. Aborted and opaque requests are now tagged at capture, timing rows keep "status unknown", and one rule (`src/request-status.ts`) decides failure for the report, title, summary, root-cause hint, timeline, repro steps, AI prompt and MCP. The Network tabs show "aborted", "opaque" or "—" instead of a red ERR, and `get_network_activity` explains each.
- **The clicks that lead up to a bug are no longer pushed out.** A session keeps its newest events and drops the oldest, and the browser's timing records of every image, font and fetch were filling that space while you reproduced the bug, so the clicks that caused it could be the first thing dropped. During a capture, a fetch/XHR is now recorded only by its wrapper (which has the method and status; the timing copy was always discarded later anyway), and an image, script or font only when it failed or was slow, the same rule page-load requests already followed.
- **Typing right before a click is recorded before the click.** A typed value is recorded 300 ms after the last keystroke, so clicking "Apply" quickly put the click ahead of the value it applied, and a value typed just before Stop or leaving the page was lost. Pending typing is now written out the moment you press a mouse button or Enter, leave the page, or stop.
- **Tokens in the page URL no longer leak through error stacks.** An inline script's stack frames carry the page URL, query string included, so `?access_token=…` reached the report, the AI prompt and the exported file. Sensitive params are now masked in every URL inside captured text (stacks, console messages, response snippets) and in the error's source URL; the frame's line and column are kept.
- **Hidden form fields are out of the DOM replay.** Masking inputs covered typed values but not an `<input type="hidden">`'s value, so CSRF tokens rode into every replay. Hidden inputs' values are now dropped from snapshots and later changes.
- **The browser's favicon request is never one of the report's failures.** A missing `/favicon.ico` counted as a failed request in the evidence block and the exports. It stays in the Network tab.
- **Reports see the newest events.** Events are written to storage about a second after they happen, and the repro steps built on an error (and a report built right after a click) read storage, so the click that triggered the bug could be missing. Reads now include unwritten events, and the repro steps are rebuilt from the session's events each time a report is built instead of reusing the copy frozen at the first error.
- **Failed responses survive a reload.** The first 200 characters of a failed response lived only in memory, so they were gone after a reload and from every saved ticket. They are now stored on the request itself.
- **Storage is shown as it was when the bug happened.** The localStorage / sessionStorage / cookie snapshot was read when the report was built, so a saved ticket reopened days later showed that day's storage. It is now taken at the first error (or when the capture stops) and kept with the session.
- **The report URL is the page the bug happened on.** It was the page the capture started on, so a bug two pages in was reported under the landing page. The URL is now the page of the first failure (or the last page visited), and the Info tab adds "Started on" when they differ.
- **Page-load requests carry their real time.** Requests from before the capture were all stamped with the moment the capture started; they now keep when they actually ran.
- **The recommended MCP setup no longer hides your reports.** Every published setup command carried `--dir ./bug-reports`, which turns off the server's search of Downloads and Desktop, so a report just exported from the extension gave `count: 0`. The docs, both READMEs, the website, the exported file's AI tab and the hand-off prompt now use `claude mcp add -s user tracebug -- npx -y tracebug mcp` (`-s user` makes it work in every project; native Windows gets a `cmd /c` note). `--dir` is documented as "limit to one folder".
- **No more "Restored draft" with the previous bug's title.** The ticket saved its untouched auto-filled title as a draft on close, so the next capture within the hour opened under the old title. Drafts are now saved only when you actually edit, and a successful Export replay or .zip clears them.
- **The in-page toolbar's Record follows your Tab / Desktop choice.** In the extension it always asked for Desktop, so every toolbar recording opened the share picker even with Tab mode set up. It now uses the popup's stored choice (Desktop on Firefox, which has no tab capture).
- **The welcome page copies the real setup command.** It offered a bare `npx tracebug mcp`, which only waits on stdin. The Alt+B shortcut is described as what it does (screenshot + ticket), not "start a capture".
- **Fix with AI uses the ticket as you edited it.** It sent the auto-generated title and ignored your description; it now applies your title, and an edited description is included as "Reporter's description".
- **The title and summary name the action that caused the bug.** Both used the session's last action, so a coupon crash followed by a click on "Place order" was titled "Place order Fails" and summarized "thrown when clicking Place order". They now use the last action before the first error or failed request, with a neutral title when nothing came before it. Found in the first playground run, where Claude Code had to point out the mismatch.
- **The root-cause hint for "Cannot read properties of undefined" no longer prescribes optional chaining.** It now says to find out why the value is missing (a config entry, a failed request, a wrong key) and to add a guard only where the value can really be absent. "Add `?.`" is the fix that silences the crash ("SAVE20 applied — NaN% off") instead of fixing it.
- **A capture where nothing failed says so instead of inventing a cause.** With no error and no failed request, the root-cause hint claimed "Click on 'Place order' did not trigger any observable effect" without checking anything, right after the click had visibly placed an order. It now reads "No errors or failed requests were captured — last action was clicking 'Place order'" and points at the reporter's description. The Fix with AI prompt shows a "No errors captured" section in place of a cause, and the MCP investigation guide tells the agent to read the description or ask what looked wrong, and marks the generated test as low value for such a report. No error is not proof of no bug: a wrong total throws nothing, which is what the description is for.
- **Slow typing is one step, not five.** A field's value is recorded after each 300 ms pause, so typing a coupon produced `Type "SA"`, `Type "SAV"`, … `Type "SAVE20"` in the repro steps and five `fill()` calls in the generated test. Consecutive typing in the same field (no click, navigation or error in between) now collapses to its final value: `Type "SAVE20" in "coupon"`.
- **A clean capture's title says so:** `No errors captured: Click "Apply coupon" → …` instead of `Session: …`, with repeated actions shown once.
- **"Dead click" now means a re-click, not a pause.** A click was flagged dead whenever the next captured event came more than 1.5 s later, so stopping to read a message marked a working button as dead and raised the agent's guide to "[HIGH] … where the user got stuck". It now takes a second click on the same element 1.5–8 s later.
- **The timeline lists each request once.** The browser's Resource Timing copy of a fetch showed up as a second, method-less row (" /api/orders → 201"); the timeline now drops it the way the Network tab already did.
- **One workflow in every agent prompt.** The hand-off card, the exported file's AI tab, the MCP `/tracebug:debug_bug_report` prompt and Fix with AI said different things (one "propose a fix", one "implement the fix", only one mentioned the generated test). They now share `src/exporters/agent-workflow.ts`: gather the evidence, find the root cause, explain the fix, ask for approval before editing, add or update a regression test, run it red → green.
- **`get_playwright_test` explains a missing test correctly** (no replayable actions, or a pre-1.9 export) and its run steps now include installing Playwright, starting the dev server and setting `BASE_URL`, so a spec doesn't silently test the captured staging site.

- **The exported report has the new look.** The `.html` replay was still on the old indigo theme with a bug-emoji logo; it now uses the coral palette in light and dark, the prompt logo, and dark text on coral buttons.
- **One setup command everywhere.** The hand-off prompt and the exported file’s AI tab still said `claude mcp add tracebug …` (current project only) while the card above them said `claude mcp add -s user tracebug …`. All three now use the same user-scoped command.
- **Copied GitHub issues and Jira tickets no longer repeat themselves.** When the description box still held its auto-filled summary, it was printed above the full generated body, so the cause, actions, steps and environment appeared twice. The description is included only when you wrote or edited it.
- **The AI prompt’s “recent successful calls” are API calls.** It listed script, style and image loads (`similar-menu.js → 200`), which tell an agent nothing; those are left out now.
- The AI prompt no longer points at a “cloud link” for screenshots; it says they are in the exported .html report.
- **The in-page panels get their theme again.** Since 1.11.3 the theme was applied before TraceBug’s UI existed on the page, so none of its colours reached it: the ticket’s More menu was see-through over the panel behind it, and the UI fell back to hard-coded dark colours whatever theme was chosen. The theme is now applied once the UI is mounted (light by default; the ticket’s theme button switches it).
### Changed

- **Private by default, everywhere a report goes.** Before, the page URL kept its query string in local exports and the AI prompt (only the cloud upload masked it), form submits kept hidden fields such as CSRF tokens, a token pasted into a plain field was kept as typed, voice notes were not scrubbed, and the storage snapshot listed the value of every cookie on the host (on `localhost`, other local apps' too). Now: one URL redactor masks sensitive query **and fragment** params (`#access_token=…`) in request URLs, the page URL, link hrefs, form actions and the DOM replay; form submits leave hidden fields out and say how many; typed values, form values and voice notes get the same token-shape scrub as console output; cookies are listed **by name only** unless `captureCookieValues: true`. The Evidence block says "cookie values (names only)", "N hidden form fields" and "HttpOnly cookies and IndexedDB" under Not captured, and counts tokens masked in typed values.
- **`maxEvents` defaults to 500 (was 200), and dropped events are counted.** The session records how many of its oldest events were evicted (`droppedEvents`), including when full browser storage forces a trim, so a report can say its lead-up is incomplete.
- **New look.** The in-page toolbar, ticket, settings, player and welcome pages and the popup use a coral accent on a dark theme, and the popup’s Auto theme follows your system setting.
- **The "Open in your AI agent →" link after an export stays until you dismiss it** (it vanished after 8 s, and with it the only way to the setup card).
- **`list_bug_reports` returns the newest report first**, so "debug the latest report" means the latest.
- **Setup card:** the Cursor snippet is now valid JSON you can paste, a Windsurf tab is added, and each tab says where its snippet goes.
- Copy: the popup subtitle names the surface ("Records a window or screen" in Desktop mode); the Tab/Desktop switch no longer flashes Desktop on open; the AI tab no longer claims keys live in `localStorage`; quickstart button names match the UI.

## [1.11.5] - 2026-11-01

> Tab recording that just starts: no permission prompt, no "Choose what to share" dialog, and your voice in the video. See `docs-internal/research/recording-architecture-proposal.md`.

### Changed

- **Tab recording starts straight away, with no prompt and no share dialog.** Open TraceBug on a tab, choose Events + Video, press Capture Bug: the tab records. Desktop still opens Chrome's share dialog, for a window or your whole screen. In 1.11.3–1.11.4 Tab asked for permission the first time, and even after you allowed it, that first tab still showed the share dialog: Chrome only records a tab without the dialog if TraceBug already had the permission when you opened it there.
- **Chrome now asks for the tab-recording permission at install, not later.** `tabCapture` is a required permission. The install screen (and, for existing users, Chrome's prompt after this update) lists "Read and change all your data on all websites". **Existing Chrome users: Chrome turns TraceBug off after this update until you approve it** in the extensions menu. Nothing is recorded until you press Start, and recordings stay on your device. The "Record current tab" card in TraceBug settings is gone, because the permission can't be removed separately any more.
- **Tab is the default recording mode on Chrome**, unless you chose Desktop. Firefox has no way to record a tab without the dialog, so it shows Desktop only.

### Fixed

- **Your microphone is in Tab recordings.** With the mic on, a Tab recording kept the tab's sound and dropped your voice: the browser's recorder keeps only the first audio track. The tab's sound and your microphone are now mixed into one track. This also fixes Desktop recordings where you ticked "Share tab audio" with the mic on. Muting the mic during a recording still works.
- **Stopping a recording in its first few seconds no longer saves an empty video.** The browser's recorder writes nothing for about the first 3 seconds, so an early Stop produced a ticket with a blank video. An early Stop now keeps recording until there is video to save, up to a few seconds longer.
- **When Tab recording can't start, TraceBug says why.** It falls back to the share dialog and names the reason: Chrome doesn't allow recording this page directly (for example after you moved to another site, so open TraceBug from its toolbar icon again), or the one-time recording link expired.
- **No more "TrustedHTML" errors on sites like YouTube.** On pages that enforce Trusted Types, TraceBug's toolbar worked, but every update logged an error under the extension's Errors in `chrome://extensions`. It now uses its own Trusted Types policy first.

## [1.11.4] - 2026-10-31

> Reports an AI agent can act on: the real error instead of `"{}"`, the value a button acted on, and no favicon noise. Found by recording the demo video (`marketing/demo-video/`), where Claude Code first fixed the wrong thing.

### Added

- **A click records the values its button acted on.** Clicking a button or link now records the values in the fields of the same form (or, without a form, the nearest section holding a field), so the steps read `Click the "Apply coupon" button (coupon = "SAVE20")`, and the generated Playwright test fills those fields before clicking. Before, a value typed before the capture started, or autofilled, never reached the report, and the agent had to guess which code was applied. A value already shown by a `Type "…"` step is not repeated. Stricter than typed input: password, email, phone, card (`autocomplete="cc-*"`), one-time-code, hidden and sensitive-named fields are left out entirely, at most 5 fields, values capped and token-scrubbed.

### Fixed

- **Failed page assets no longer appear as repro steps or AI-prompt leads.** A `favicon.ico` 404 was listed as reproduction step 1 and as a network failure in the AI prompt. Failed favicons, images, fonts and analytics beacons are now left out of both (the prompt notes how many were omitted); the Network tab and HAR export still show every request.
- **`console.error(err)` is captured with the error's message and stack.** An `Error` passed to `console.error` (the usual `catch (err) { console.error(err) }`) was serialized with `JSON.stringify` and landed in the report as `"{}"` with no stack, so an AI agent reading the report had nothing to go on. It is now recorded as `TypeError: …` with its stack trace.
- **The auto-generated title names a caught-and-logged error.** A session whose only error was logged (nothing thrown uncaught) got a generic "Session: …" or "Empty Session" title; it now gets an error title such as `"Apply coupon" Action Fails — TypeError`.
- **Plugin `onReport` and `onExport` hooks now fire.** Both were documented in `docs/api-reference.md` but never called. `onReport` runs at the end of report building; `onExport` runs before every text export is downloaded (the `.html` export also covers the `.zip` and the cloud-share copy). A plugin that throws or returns the wrong type is skipped with a console warning instead of breaking the report or export.
- **Firefox: a recording without the microphone is no longer lost.** Stopping it opened a ticket with no video, while the recorder window kept saying "Recording" and Firefox kept sharing the screen. Firefox gives screen recordings no tab audio, so with the mic off there was no audio track, yet the recorder still asked for an audio codec, and Firefox's recorder then saves nothing and never finishes stopping. The recorder now asks for an audio codec only when there is audio, and a stop finishes within 5 seconds even if the browser never confirms it. The npm SDK's in-page recorder had the same issue in Firefox and is fixed too.
- **A recording without a microphone shows a crossed-out mic on the recording bar.** It used to show a dimmed normal mic, which on the dark bar still looked like audio was being recorded. The tooltip now says to turn on "Include microphone" before starting.

### Changed

- **The extension injects 42% less code into each page you capture** (3.45 MB → 1.99 MB). axe-core, used only by the `scanPage()` API and never by the extension itself, is no longer in the extension's bundle. The npm SDK and the script-tag build still include it, so `scanPage()` works there as before.

### Security

- **Website: Next.js 14.2.5 → 14.2.35, and the unused image optimizer is turned off** (`images: { unoptimized: true }`; nothing on the site uses `next/image`). This closes two critical advisories in the optimizer (GHSA-2xp9, GHSA-2464). The browser extension and the npm packages were not affected.

## [1.11.3] - 2026-10-28

> Jam-style "record this tab" with no browser share picker, plus a real fix for the HUD mic-mute button that 1.11.2 left disabled on purpose. See `docs-internal/research/capture-flow-1.11.3.md`.

### Added

- **A Tab | Desktop switch in Record options.** Tab asks once for the optional `tabCapture` permission (Chrome shows "Read and change all your data on all websites" — the same wording as the existing all-sites permission) and then records the current tab directly, with no "Choose what to share" dialog. Desktop keeps today's picker. Decline the Tab prompt, or use Firefox (no equivalent API there), and it falls back to Desktop automatically, with a one-line notice. Settings shows the grant with a Remove button, the same as the all-sites permission.
- **The HUD's mic-mute button now actually works during a tab/desktop recording in the extension.** It was wired to a stream the page never owned since 1.11.2 restored video (Bug 4, `docs-internal/plans/done/video-1.11.1.md`) and rendered disabled rather than dead; it now forwards mute/unmute to the offscreen recorder over a new `tb:rec:mic-mute` message (which the content script now lets through; before, every mute was silently dropped there and the recording kept the mic).
- **Pick which microphone records.** Once the mic is allowed, the popup and TraceBug settings both list your microphones; the recorder uses the one you chose and falls back to the system default if it has been unplugged.
- **The popup's Microphone row always shows its state** (off, not allowed yet, on with the chosen device, or blocked). Turning it on for the first time goes straight to the Microphone card in TraceBug settings and asks the browser there, one click instead of three; the explanation box now appears only when the mic is blocked.
- **Mic toggle on the start countdown.** With a start delay set, a video recording's 3-2-1 overlay has a mic on/off switch, the last chance to catch a forgotten mic before recording starts.
- **Screenshot options in the popup: Visible or Crop, now or after 3s/5s.** New SDK method `TraceBug.prepareScreenshot({ crop, delaySec })`; `runRecordCountdown()` now resolves `true`/`false` and takes an optional `{ withMicrophone }`, read back with the new `getCountdownMicChoice()`.

### Fixed

- **TraceBug works on sites that enforce Trusted Types** (`require-trusted-types-for 'script'`, e.g. stitch.withgoogle.com). Every toolbar, HUD and ticket-modal render threw there, so the dashboard failed to mount and the ticket never opened after a capture. All in-page HTML now goes through one helper (`src/ui/helpers.ts`, `setInnerHTML`) that uses TraceBug's own Trusted Types policy when the page requires one, and degrades instead of crashing where even that is blocked.
- **"This site runs its own TraceBug" no longer appears on ordinary sites.** After the extension's background worker restarted (idle timeout, or an extension reload), the next click could mistake TraceBug's own surviving toolbar for a site's built-in one and refuse to start. The worker now restores what it knew about the tab before deciding, and — closing the gap the first fix left — a page-side marker also survives an extension reload or update itself, which clears the worker's memory entirely while the tab stays open.
- **The REC badge no longer gets stuck.** It stayed on after stopping a video recording, after navigating into a site that runs its own TraceBug, after canceling the screen-share picker or declining macOS's Screen Recording permission, and — now also fixed — after canceling "blur sensitive areas first" or pressing Esc during the start-delay countdown. Every one of these now correctly tells the worker nothing started, instead of leaving the badge lit and the popup reporting "Capturing…" with no way to stop it short of reloading the tab.
- **Closing the tab you are recording no longer loses the recording.** In Tab mode the recorder never noticed its tab was gone, so nothing was saved and the hidden recorder page stayed open. Closing the tab now stops and saves the recording.
- **The capture bar no longer shows a Pause button that didn't pause** in the extension. It looked paused while the recording and timer kept running, so it is gone there until pausing really works; the npm SDK keeps it.
- **The popup knows a capture is already running.** Reopening it mid-capture showed the idle Capture Bug button, and clicking it silently ended the running capture. It now reads "Capturing…" and points to Stop in the on-page bar.
- **TraceBug is no longer invisible on a page with a strict `style-src` CSP** (nonce-based, no `unsafe-inline` — confirmed on a claude.ai artifact page and Outlook on the web). The extension now injects TraceBug's CSS with `chrome.scripting.insertCSS`, which the page's CSP doesn't govern; the npm SDK's `<style>` elements carry the page's nonce when one is visible. Separately — and this was the one actually making the UI disappear — inline `style="..."` attributes (how most of the toolbar/HUD/modal are positioned) survive the same CSP too: TraceBug now re-applies them through the CSSOM after they're inserted, which isn't subject to the same restriction.
- **The REC badge no longer sticks after stopping from the on-page toolbar's own Record button** (separately from the HUD's Stop button, fixed above) — it took a different code path that never told the worker the capture had ended.
- **The HUD's mic-mute button actually mutes now, in every case.** The extension's RPC allowlist was missing the mic-mute message type, so every mute/unmute click was silently rejected and the recording kept the microphone regardless of what the button showed.
- **Tab mode: three fixes to the no-picker recording path.** Selecting Tab and granting its permission now sticks without having to reopen the extension and select it again. A Tab recording that can't actually start in Tab mode (permission not yet visible to the extension) now says so instead of silently opening the picker it was supposed to avoid. A recording that ends up with no audio at all (no microphone, no tab/system audio) now says so instead of shipping silently.

### Changed

- A tab recording made in Tab mode keeps going through a same-origin navigation in that tab (the stream is bound to the tab, not the page); it still ends on a cross-origin navigation, same as before.
- **Console and Actions are separate stories.** Console shows console output only; Actions shows only what the user did (clicks, typing, selects, submits, navigation) plus recording start/stop, in time order. Network and error rows no longer repeat across both. A bare `new TypeError()` or an empty `console.warn()` shows in Console again instead of being dropped.
- **Info and Network values no longer wrap one character per line** in a narrow window; a cramped row scrolls sideways instead.
- **The popup is reorganized into cards.** Capture Bug and Screenshot each have a chevron that shows their options; each card's subtitle says what a click will do. Diagnostics and redaction settings moved to TraceBug settings.

## [1.11.2] - 2026-10-23

> Correctness, plus screen recording is back. Most of this came out of a full product-flow audit (`docs-internal/research/product-review.md`): small fixes that make each control do what it says. Video was paused for 1.11/1.11.1 while four bugs in the extension's offscreen-recorder seam got fixed — see `docs-internal/plans/done/video-1.11.1.md`.

### Added

- **Screen recording is restored in the extension.** Turn on "Record video too" in Record options to also capture a tab, window or screen alongside the console, network and replay that every capture already records. If you had it on before 1.11, your setting was kept and comes back on its own.
- **The toolbar icon shows a red "REC" badge while a capture is running** on that tab, distinct from the green "ON" badge that only meant the SDK was loaded — so the icon alone confirms something is being recorded, even if the on-page HUD is out of view.

### Fixed

- **The extension no longer gets stuck in page mode on sites that use the npm SDK** (`tracebug-extension/tracebug-sdk-ext.js`, `tracebug-init.js`, `background.js`) — a site that embedded its own copy of TraceBug and initialised it first won the shared `window.TraceBug` global, so the extension's own setup was silently dropped: tracker sends fell back to clipboard copy and the settings link went nowhere. The extension now injects a separate build under its own global and never adopts the page's. The package is also ~700 KB smaller, because the unused page-mode bundle is no longer shipped in it.
- **One TraceBug interface per page** — on a site whose own TraceBug toolbar is already showing, the extension now steps aside instead of trying to mount a second one. The popup says *"This site runs its own TraceBug"*, and `Alt+B` shows the same sentence on the page.
- **Tracker buttons say what they do** — "Send to GitHub" when a token is configured in the extension (a confirmation window opens, not a GitHub tab), "Open in GitHub" for the npm SDK's prefilled-issue link, "Copy GitHub Issue" otherwise. Linear and Slack follow the same rule.
- **The ticket Summary skips noise requests** — a failed `/favicon.ico` (or similar) that fired before the real API failure no longer headlines the Summary while Possible Cause, one line below, names the real one.
- **A configured GitHub button no longer reads "Copy GitHub Issue"** in the extension — and clicking it could send for real under that label.
- **The error toast no longer offers "Capture Bug" during a capture** — the capture already running covers that error; Stop stays the one way to end it.
- **Changing or removing a self-hosted Ollama address releases the old site access** instead of leaving the previous host's permission behind.

### Changed

- **No more hand-off dialog after every export.** The confirmation now carries a one-line *"Open in your AI agent →"* link; the MCP setup it used to force on every export opens only when you click it.
- **"Keep capturing across sites" is gone from the popup.** It asked for access to every site but bought only one saved click — a capture ends when you leave its site either way. If you granted that access in an earlier version, TraceBug settings now shows it with a **Remove** button. Nothing in TraceBug asks for it any more.
- **A new welcome page**: three steps (pin, capture, hand it to your AI agent), the `npx tracebug mcp` command with a Copy button, your real capture shortcut (`⌥` on a Mac), and Firefox-specific pinning instructions.

## [1.11.1] - 2026-10-19

> Capture fixes. A tester's ticket came back reading "1 screenshot attached · 0 events"; every cause was reproduced in a real browser and is written up in `docs-internal/research/capture-architecture.md`. Screen recording is still paused and now returns in 1.11.2 — these fixes matter to everyone, and holding them for video would delay them.

### Fixed

- **Network requests are no longer listed twice** (`src/network-dedupe.ts`) — every `fetch`/XHR was recorded once by TraceBug's wrappers and again by the browser's Resource Timing buffer. The duplicate also claimed `GET`, because Resource Timing does not expose the method, so a failing `POST` appeared alongside a request that never happened. A real export carried 112 rows for 75 distinct paths. The two sources are now paired on the resolved URL and the request start, and the wrapper's row wins; images, scripts and CSS are untouched.
- **A method TraceBug could not determine is shown as "—"** instead of being guessed as `GET`. Only initiators where `GET` is a fact (images, scripts, CSS, fonts, media) are labelled.
- **The page load before a capture is reported again** (`src/collectors.ts`) — the backfill ran once while no session was armed, marked every entry "seen", and the drain at capture start then skipped the whole page load. Pre-capture requests that **failed or took over a second** now appear, tagged as "before capture". Firefox has no `responseStatus`, so only the slow ones can be listed there (`docs/compatibility.md`).
- **Typing in rich editors is captured** — ProseMirror, Lexical, Slate, Quill and TipTap are `contenteditable`, not `<input>`, so everything typed into a chat composer, comment box or document editor was dropped. It now runs the same redaction and the same length cap as a form field: an editor labelled like a password masks like one, and the true length is still reported.
- **A capture no longer comes back after you leave a site** — capture state lived in each site's own storage, so moving to another site ended the capture in silence and returning resurrected it, timer still counting. The extension itself now decides whether a capture is running, survives a service-worker restart, and the page you land on says: *"Capture ended when you left `<host>` … go back to `<host>` to open its ticket."*
- **"Add page shot" sits next to Download again** instead of stranded mid-row.

### Privacy

- **The DOM replay now masks sensitive rich-text editors** (`src/replay-masking.ts`). rrweb's `maskAllInputs` covers `<input>`/`<textarea>` only, so an editor's text was recorded in full — including text the event capture had already redacted.
- **Mask patterns now apply to replay text.** They previously reached console output, network bodies and error text only, while the popup described them as "masked anywhere in captured text". The wording in the popup and `docs/chrome-extension.md` now names exactly where they do and do not run.

### Changed

- **The capture HUD says what it is**: "Replay, not video" beside the dot, and a live `N events · M requests` tally that counts what the ticket will contain. A page producing nothing shows zero in amber while it is still fixable.
- **A warning when the page's content sits in embedded frames.** Clicks, typing, console and network inside a frame are not captured; that stays true in 1.11.x deliberately, because injecting into every frame would mean recording inside payment and identity frames. See `docs/adr/008-extension-owns-the-session.md` for how v2.0 fixes it properly.
- **"Keep capturing across sites" now describes what it does**: TraceBug follows you to other sites so a capture is one click away there; a capture itself still ends when you leave the site it started on.

## [1.11.0] - 2026-10-13

> Launch-readiness release. Phase 2: integration tokens and the AI key move out of the websites you test and into the extension's own storage (2a), and every send to GitHub, Linear, Slack or an AI provider now happens inside the extension, behind a confirmation you see first (2b).

### Security

- **⚠️ Rotate your tokens.** If you configured GitHub, Linear, Slack or an AI key before 1.11, **revoke and re-create it**, then enter the new one in TraceBug settings. Earlier versions stored these in each website's own `localStorage`, where any script on that site could read them.
- **Tokens and API keys are no longer stored on the pages you test** (`src/ext-transport.ts`, `src/integrations/tracker-client.ts`, `src/ai/llm-client.ts`) — in extension mode they live in `chrome.storage.local`. The extension's SDK runs in the host page's main world, so page `localStorage` was readable by the site under test. The page-world code now never receives a secret: the getters return nothing in extension mode, and "is GitHub configured?" is answered from a non-secret boolean snapshot the content script pushes in, so nothing had to become async.
- **Secrets are no longer typed into the page either** (`tracebug-extension/options.html`, `options.js`) — there is a new **TraceBug settings** page (`options_ui`, opens in a tab, Chrome + Firefox). The old in-page forms both collected tokens inside the host page's DOM *and* pre-filled them as attribute values, so a page script could read a stored token the moment the modal opened. The in-page modal now links to settings instead. Saved values are never echoed back into a field — the page shows a "Configured" pill.
- **Old page-stored keys are migrated automatically** (`tracebug-extension/secret-migration.js`) — when TraceBug next runs on a site that still holds `tracebug_integrations` / `tracebug_ai_config` (or the legacy `tracebug_ai_key`), they are moved into extension storage and deleted from the site. If extension storage already holds a config, the existing one is kept and settings shows a one-time notice naming the site whose older token was dropped, so nothing disappears silently.

- **Provider calls no longer run in the page** (`src/providers/api.ts`, `tracebug-extension/background.js`, `provider-bridge.js`) — GitHub, Linear, Slack and the AI providers are called by the extension's background worker, which reads the token from its own storage. Previously every call was a `fetch()` from the page's main world, so a site that had replaced `window.fetch` could read the `Authorization` header even when it could not read the stored token. The page now hands over the report **content only** — no repository, team, channel, webhook, base URL or key — and an unexpected field is rejected rather than ignored, at both the content script and the worker.
- **Every send to GitHub, Linear or Slack is confirmed first** (`tracebug-extension/confirm-send.html`) — a window the extension owns shows which site asked, where it is going, the title and the **full** report body, and warns when the body contains a remote image (a read receipt for whoever hosts it) or an @mention (those notify real people). Nothing is sent until you click Send; Cancel, closing the window and a two-minute timeout all send nothing. A send cancelled this way no longer falls back to the copy/prefill path — it just stops. Approving is accepted only from that window, never from a page.
- **AI analysis is approved per site, then rate limited** — the first analysis on a site asks once and is remembered (revocable under "Sites allowed to run AI analysis" in TraceBug settings); after that each site is capped at 10 analyses a minute, so a page cannot quietly spend your API credits.
- **Slack delivery is now confirmed for real** (`src/providers/api.ts`) — with access to `hooks.slack.com` the worker is not bound by page CORS, so it reads Slack's actual reply instead of assuming success. A rejected webhook now says why (`invalid_payload`, `no_service`) instead of showing a bare "✓ Sent to Slack".
- **Provider failures read as sentences** — 401, 403, 404, 422, rate limits and network failures become plain messages ("GitHub rejected the token. Re-create it and enter the new one in TraceBug settings."), keeping the provider's own wording where it helps.

### Permissions

- **Added `optional_host_permissions`** for `api.github.com`, `api.linear.app`, `hooks.slack.com`, `api.openai.com`, `api.anthropic.com`, `localhost` and `127.0.0.1` — requested from TraceBug settings when you save that integration, and only the one host it talks to. Optional host permissions add **no install warning** and do not disable the extension for existing users.
- **Added the `alarms` permission** — the send confirmation times out after two minutes, and that timer has to survive the service worker being shut down mid-decision. `alarms` triggers no install warning.
- **Site access is now optional: the install warning is gone** (`tracebug-extension/build/manifest.base.json`) — `<all_urls>` moved from `host_permissions` to `optional_host_permissions`, so a fresh install asks for **no permissions at all** instead of "Read and change all your data on all websites". Capture on the page you are looking at rides `activeTab`, granted by your own click. TraceBug asks for site access only for the thing that genuinely needs it — continuing to capture after you navigate to another site — from the popup, with the reason stated first. Declining is fine: capture keeps working on the current page and says so. **Existing users keep the access they already granted** (`docs/testing/upgrade-host-permission.md` is the test that proves it).
- **A custom Ollama base URL now works** (`tracebug-extension/options.js`, `background.js`) — saving an Ollama provider pointed at any host requests access to that one address, instead of refusing anything that was not `localhost` or `127.0.0.1`. Only a URL that is not parseable HTTP is still rejected, and it says so in the settings page rather than at send time.
- The keyboard shortcut (`Ctrl/Cmd+Shift+B`) keeps capturing the page you are on without any site access — it is a page-level shortcut inside TraceBug, so it cannot ask for a permission itself. When access has been withheld it now says that the capture covers this page only, and where to allow more.

### Changed

- **A new install's capture no longer asks to share your screen** (`src/index.ts`, `tracebug-extension/popup.js`) — **Capture Bug** now records the console, the network, your clicks and an interactive **DOM replay**, with no screen-share picker and no operating-system permission. Previously the first thing a brand-new user met was Chrome's "Choose what to share" dialog, before they had seen TraceBug do anything. **Screen recording is paused in this release** while we finish it — it is back in 1.11.1. If you had it on, your setting is remembered and comes back with it; you will not have to choose again. The npm SDK records video as before.
  - The DOM replay is what lands in the exported `.html` in place of the video: tens or hundreds of KB of inspectable DOM events instead of tens of MB of opaque WebM. A report from an events-only capture carries everything a video report does except the pixels.
  - The capture now survives navigation by default, which the video path could not always do, and the on-page HUD comes back on the new page with its timer still running. One limitation worth knowing: the DOM replay covers the page the capture ends on, while the console, network and action timeline span every page you crossed.
  - The HUD drops Pause and the microphone (there is nothing to pause or mute) and keeps Stop, Screenshot, Draw and Blur. Blur is not a video-only tool: it masks the element's text in the DOM replay too.

- **One line before your browser asks what to share** (`src/ui/pre-record.ts`) — the share dialog is the browser's own, it offers three surfaces, and it says nothing about which one a bug report wants. Picking "Entire screen" records your whole desktop and picking the wrong tab records the wrong page, neither of which can be undone afterwards. TraceBug now explains it first, and the wording matches the dialog you are about to see: "already set to this tab — choose Share" when Capture is **Current tab**, "pick this tab" when it's **Desktop / window**.
- **"Having trouble?" in the popup, with nothing phoning home** (`tracebug-extension/diagnostics.js`) -
  **Copy diagnostics** puts TraceBug's version, your browser and OS, the permissions you've granted and
  TraceBug's own recent internal errors on your clipboard. **Report a TraceBug bug** opens a prefilled
  GitHub issue you read and submit yourself. Neither sends anything: there is no upload path in that
  file at all. No URLs, no page content, no stored values and no captured data go in - error messages
  and stack traces are scrubbed of hostnames, file paths, emails, tokens and long number runs, stack
  frames are reduced to TraceBug's own code, and a provider origin you added yourself is counted rather
  than named.
- **A big export warns you before you wait for it** (`src/ui/quick-bug.ts`) - if the estimate is over
  20 MB the modal says so and names GitHub's 25 MB attachment limit, with one click to **Export without
  video** (keeping the report, console, network and screenshots) or to download the recording
  separately.
- **A canvas page says what the replay can't show** (`src/replay-fidelity.ts`) - on pages that draw
  their content in a `<canvas>` (charts, maps, WebGL), the interactive replay renders an empty space,
  because recording canvas pixel-by-pixel would make captures enormous. TraceBug now says so **when the
  capture starts**, while turning on video is still an option, instead of leaving you to discover it in
  the report. Console, network and your clicks are unaffected.
- **"Jira" is now "Copy for Jira"** - it copies the report as Jira markup for you to paste. It never
  filed anything, and the old label implied it did.
- **Issues you file carry one credit line, and you can turn it off** (`src/integrations/issue-signature.ts`)
  - GitHub, Linear and Slack bodies end with "Reported with TraceBug". It is one line, it links to the
  listing, and **Issue credit: on/off** in the export menu removes it - an issue body gets written into
  someone else's tracker and stays there, so that has to be your call. Slack posts previously ended with
  an unlinked "Reported via TraceBug"; that is now the same single line, linked.
- **The TraceBug line in an exported report can be turned off** (`src/exporters/html-template.ts`) - the
  footer of an exported `.html` now links straight to the extension listing rather than the marketing
  site, so someone who receives your report can install it in one step. And because exports get
  attached to public issues and sent to clients, **Export footer: on/off** in the export menu removes
  it entirely.
- **An optional, once-or-twice review ask** (`src/ui/review-ask.ts`) - after your third exported report,
  in a later session than your first, a small card asks whether TraceBug saved you time. Dismiss it and
  it asks once more, much later; dismiss that and it never asks again. No ratings on display, no
  counts, no incentives, and nothing is gated on answering.
- **A blocked page now tells you which page** (`tracebug-extension/popup.js`, `page-support.js`) - the
  "can't run here" panel shows the host and path above the explanation, with an icon that matches the
  reason. When TraceBug has no site access it cannot see the URL, so the card is left out rather than
  showing an empty row.
- **Uninstalling asks one optional question** (`website/app/bye`) - removing TraceBug opens a short page
  with seven reasons, an optional note, and a Skip that is as easy to click as Send. The link carries
  the version number and nothing else, which the page says in plain text.
- **Updating tells you what changed, without taking over a tab** (`tracebug-extension/popup.js`) - after
  an update the popup shows a short "What's new" card the next time you open it, with a "Got it" that
  dismisses it for good. No new tab, no page stealing focus while you were doing something else. A fresh
  install never sees it: it gets the welcome page instead.
- **A bundled welcome page, so first run works offline** (`tracebug-extension/welcome.html`) — installing
  used to open `tracebug.dev/try.html` in a new tab, which meant the first thing you ever saw of TraceBug
  depended on your connection. The welcome page now ships inside the extension: pin it to the toolbar,
  try it on the bug playground, and your capture shortcut — showing the key your browser actually bound,
  or an easy way to set one if it bound nothing. It also says plainly what a capture can see, and what
  never leaves your machine. The playground is still one click away, as step 2.
- **The exported replay says which page it covers** (`src/exporters/html-template.ts`) — the heading
  on a DOM-replay export now reads "Replay of the last page (/checkout/payment)" instead of just
  "Replay". The console, network and action lists beside it span every page the capture crossed, so
  a recipient — usually not the person who captured it — could reasonably read a bare "Replay" as
  covering all of them and conclude the earlier pages had nothing on them. A screen recording does
  keep rolling across navigations, so the video export is unchanged, and so is the timeline
  scrubber's own label.
- **Your video setting is remembered for 1.11.1** (`tracebug-extension/popup.js`, `background.js`) —
  screen recording is paused in the extension this release, but the preference it would use is kept,
  not cleared. If you had video on, it comes back on. That required moving the setting into the
  extension's own storage: it lived in each popup's page storage, which the part of TraceBug that
  handles installs and updates cannot read, so "chose not to record video" and "has never been
  asked" were the same missing value.
- **"Capture: Current tab" steers the npm SDK only, and the extension now says so** (`tracebug-extension/offscreen.js`, `docs/chrome-extension.md`) — in the extension the share dialog always shows the full tab/window/screen choice. It cannot do otherwise: the recorder runs in an offscreen document, and the browser hint for "record the current tab" means *the tab of the page that asked*, which an offscreen document does not have. An earlier 1.11 build tried to pass that hint anyway and broke recording outright. The docs no longer describe the SDK's behaviour as if it were the extension's.

### Fixed

- **A browser blocked by macOS no longer looks like you changed your mind** (`src/capture-errors.ts`, `tracebug-extension/offscreen.js`) — if your browser is not enabled under **System Settings → Privacy & Security → Screen Recording**, `getDisplayMedia` fails with the same error name as closing the share dialog, and TraceBug reported both as "cancelled". There was no way to find out that the fix was in System Settings. It now reads the error text to tell them apart, says where the setting is, mentions the part everyone misses (the browser has to be quit and reopened), and offers a **Capture without video** button that gets you the capture you came for. On the popup's capture path this failure used to be entirely silent — no dialog, no capture, no message at all.
- **A blocked page now says which kind of blocked, and offers a way out** (`tracebug-extension/page-support.js`, `popup.js`) — the popup's "Can't run on this page" panel used to be a dead end that also missed three real cases: the Chrome Web Store and the other add-on galleries (the page a brand-new user most likely has open), `file://` pages when "Allow access to file URLs" is off, and the built-in PDF viewer. Each one now gets its own sentence plus a single button — **Try it on a demo page**, **Open extension settings** or **Reload tab**.
- **The capture shortcut now works on any tab, from a cold start** (`tracebug-extension/manifest.json`, `background.js`) — it used to be a keydown handler inside the injected TraceBug, so it did nothing until you had already started TraceBug on that tab, which is not what the quickstart said. It is now a real browser shortcut, **`Alt+B`** by default, and it captures the current tab whether or not TraceBug is running there. `Ctrl+Shift+B` is not the default because Chrome will not give it up — it toggles the bookmarks bar, and `Alt+Shift+B` focuses it, so Chrome silently leaves both unbound. `Ctrl+Shift+B` still opens Quick Bug once TraceBug is on the page.
- **Nothing hardcodes the shortcut any more** (`tracebug-extension/popup.js`, `src/ext-transport.ts`) — the popup tip and the in-page tip show whatever key your browser has bound, and offer **Set a shortcut** when there is none. Rebind or clear it at `chrome://extensions/shortcuts` (Firefox: Add-ons → Manage Extension Shortcuts). If you rebind it onto `Ctrl+Shift+B`, one press still opens Quick Bug once, not twice.
- **An extension update no longer destroys a recording in progress** (`tracebug-extension/background.js`) — `runtime.onUpdateAvailable` was not handled at all, so an auto-update landing mid-recording tore down the worker and the recorder together, and the video only exists in the recorder's memory until the stop finalizes it. TraceBug now holds the update until the recording has ended and been saved, then applies it. With nothing recording it applies right away.
- **A tab left open across an extension update works again** (`tracebug-extension/background.js`, `content-script.js`) — the worker now pings the page before dispatching anything, and repairs a tab that does not answer. Previously the dead copy of TraceBug on such a tab could not be reached, the orphan errors were suppressed on purpose to keep the page's console clean, and the dispatch failure was swallowed, so every popup action on that tab did nothing at all and said nothing. The repair replaces the **bridge only** when the page still has a running TraceBug, so no second toolbar appears; if the tab still cannot be reached, the popup says "Reload this tab to capture" and offers the button.
- **An action that fails explains itself in English** (`tracebug-extension/page-support.js`) — raw browser strings like "Cannot access contents of the page…" or "Receiving end does not exist" are mapped to a sentence with a next step attached, and the ones carrying an instruction take over the popup instead of flashing past in a 2.5-second toast. An unrecognised error is shown verbatim rather than replaced with a vague catch-all.
- **Error and warning rows in the Actions tab say what happened** (`src/action-chips.ts`) — an error row showed the literal text `[object Object]`, and a `console.warn` row showed only the word "Warning" with no content. Collectors emit the text nested as `data.error.message`; the Actions builder was reading `data.message` and stringifying the error object when that came up empty. It now shows the message, falls back to the error name (a `TypeError` with no message is still worth reading), and never stringifies an object.

## [1.10.1] - 2026-07-29

> Store-readiness release: fixes from a Chrome Web Store-style review — permission minimization, a hardened page↔extension bridge, and four real extension-lifecycle bugs the happy path had been hiding.

### Fixed

- **Removed the unused `tabs` permission** — the extension never needed it (every `chrome.tabs.*` call rides `activeTab` or host permissions), and it added a "Read your browsing history" install warning for nothing.
- **Page→extension bridge is now allowlisted** — page scripts can only relay the six `tb:rec:*` recording verbs; previously a page could relay arbitrary message types (including `CAPTURE_SCREENSHOT`, reading the tab's pixels back without a consent prompt).
- **`tb:rec:started` now actually reaches the page** — it was broadcast via `runtime.sendMessage`, which never delivers to content scripts, so the HUD-mount fallback, the mic-missing toast, and the slow-picker recovery (2-min cap + DOM replay re-arm) were dead code end-to-end. Background now fans it out per-tab like the auto-stop broadcast.
- **Service-worker hydration race** — a mutating event that *woke* the worker (tab close, toolbar ✕, auto-stop) could persist blank state over every tab's saved state, and the in-flight hydration read could then resurrect the stale snapshot. All mutating paths now await hydration, and a dirty flag makes fresh writes win.
- **Firefox recorder-window id survives event-page restarts** — previously a restart mid-recording meant closing the popup never ended the recording on-page, passive probes reported "not recording", and the next start opened a second window.
- **The recorder host is closed after every recording on both browsers** — Chrome's offscreen document (exempt from auto-teardown) used to hold the full base64 recording in memory until browser close; recovery is served from `chrome.storage.local` instead.
- **`minimum_chrome_version: 116`** declared — Chrome ≤108 used to install the extension and silently fail to record.

## [1.10.0] - 2026-07-29

> The Firefox release: the extension now ships for Firefox 128+ from the same source as Chrome, with honest handling of every platform difference (gesture-gated screen picker, opt-in site access, no tab audio). Also makes locally saved tickets eviction-proof with storage insights, and hardens both flows with fixes from a full multi-agent review — including a cross-browser Sentry-mode bug where 📸 captures could attach a stale video.

### Added

- **Firefox extension** (`tracebug-extension/build/build-ext.mjs`, `background.js`, `offscreen.*`) — the extension now builds and packages for Firefox (115+) from the same source as Chrome. Firefox has no offscreen API, so the recorder page runs in a small popup window instead; because Firefox's `getDisplayMedia` requires a user gesture *in that document*, the popup shows a **Share screen** button that opens the native picker (Chrome's invisible flow is unchanged). Closing the recorder popup mid-recording tears the on-page HUD down cleanly. `npm run zip:ext` now also produces the AMO upload zip (`tracebug-firefox-v<version>.zip`), and the Firefox manifest declares `data_collection_permissions: none` — TraceBug collects nothing.
- **Saved tickets are eviction-proof** (`src/storage.ts`, `src/ui/quick-bug.ts`, `src/compact-toolbar.ts`) — tickets saved with **Save Ticket** now live until explicitly deleted: storage-pressure eviction and session rotation only ever touch unsaved sessions, saves are verified before "Saved" is shown (with a screenshot-dropping fallback that's committed only on success and marked on the ticket card), and a warning fires at ~90% storage usage — before saves start degrading, not after. The Saved Tickets list is un-capped (scrollable) and gains per-ticket sizes, a storage meter with a room-for-≈N-more estimate, one-click **Export** (.html replay), and a two-click delete confirm. Storage-pressure incidents are counted locally (`TraceBug.getStorageStats()`, never transmitted) as the decision gate for the future IndexedDB migration.

### Fixed

- **Sentry-mode 📸 Capture could attach a stale or missing video** (cross-browser) — the capture reply told the page to fetch the clip from storage, but the capture was never persisted there; each rolling capture now persists before replying (`tracebug-extension/offscreen.js`).
- **Firefox parity hardening** — Xray-safe content-script→page events (`cloneInto`), one-time host-permission request at the first capture (Firefox treats site access as opt-in), injection failures surface in the popup instead of a false success, screenshots capture the requester's window (not whichever window has focus), recordings persist via direct `chrome.storage.local` when available (no multi-MB IPC round-trip), the recorder popup never opens for passive probes and closes itself after stop/cancel, clipboard writes no longer throw unhandled activation errors after async exports, and a recording recovered via broadcast (slow picker) re-arms the 2-minute cap and DOM replay.
- **Saved-ticket storage engine** — a refused write (storage full of saved tickets) is now side-effect-free (no in-memory event loss), re-saving an already-saved ticket can't un-save it, `deleteSession` preserves un-flushed data when freeing space, storage warnings are throttled (one per incident, not one per second), and failed flushes back off instead of re-serializing every second.

## [1.9.0] - 2026-07-22

> The fix-loop release: the report stops being evidence an agent *reads* and becomes something it *iterates against* — run the generated failing test, patch, re-run until green. Also ships inspect mode (design-QA style evidence), pre-recording blur, an extension redaction UI, and a full production-audit hardening pass (bounded recording memory, capped console capture, modal focus trap, faster source-map resolution, e2e in CI).

### Added

- **Generated failing Playwright test** (`src/exporters/playwright-test.ts`) — every export now embeds a runnable spec that replays the captured session (locator preference: `data-testid` → id → aria-label → role+name → captured CSS selector) and asserts the captured failure is gone: failed requests are collected and the specific endpoint must stop failing; console errors must stop being thrown. Red while the bug exists, green after the fix. Redacted input values become `TODO` placeholders with a comment. Available three ways: **Download failing test (.spec.ts)** in the Quick Bug More menu, embedded in the `.html` export payload, and via the MCP `get_playwright_test` tool. New SDK exports: `generatePlaywrightTest`, `playwrightTestFilename`. Input/select events now also capture a stable CSS selector (clicks already did).
- **Source-map stack resolution** (`cli/source-map.ts`, MCP `resolve_stack`) — maps the report's minified stack frames (`assets/index-ab12.js:1:43210`) to original source files/lines using `.map` files discovered in the repo the MCP server runs from. Dependency-free V3 decoder (base64 VLQ, ~150 lines) keeps the published CLI at zero runtime dependencies. `searchDir` targets a custom build-output folder.
- **MCP tool `get_fix_context`** — one-call fix starter: the failing request with response snippet, the user action that triggered it, the first error with source-map-resolved top frames, and whether a generated failing test is available. The investigation guide now routes agents to the new tools; the server exposes nine tools total.
- **Extension UI for redaction rules** (`tracebug-extension/popup.*`, `content-script.js`, `tracebug-init.js`) — the popup gains a collapsible **🛡 Redaction rules** section (field names + regex patterns, validated on save) so extension users get the 1.8.0 `redact` config without writing code. Rules sync via `chrome.storage.sync` and reach the page-world SDK through `<html data-tb-redact>` (the same bridge as the CSP-proof player URL); a MutationObserver pushes edits into an already-running SDK live via `setRedactRules`.
- **Blur is element-level now — click to blur/unblur** (`src/ui/blur-tool.ts`) — rebuilt from drag-rectangles to Traeco-style element picking: hover highlights, click applies `filter: blur(12px)` **to the element itself**, click again unblurs, Undo on the arming bar removes the last. Because the blur is part of the element's own rendering it moves in the same paint as the content — it physically cannot lag behind scrolling (the old viewport-fixed boxes exposed the text during fast scrolls, and even frame-tracked overlays trail by a frame). Blurred elements also get `tb-mask`, so the rrweb DOM replay masks their text, not just the video pixels. Blurs persist through the recording and are restored (original inline filters preserved) when it stops. HUD blur icon changed from an ambiguous cloud to the standard droplet.
- **Pre-recording options — blur first, then roll** (`src/ui/pre-record.ts`, `TraceBug.prepareRecording()`, extension popup) — the popup gains a **⚙ Record options** panel (persisted): capture surface (current tab / desktop picker), start delay (3s/5s with an on-page 3-2-1 countdown overlay), and **Blur before recording** — activates the existing blur tool *before* capture starts, with a floating "● Start recording / Cancel" bar, so sensitive areas are redacted with real backdrop blur from the very first frame (cancel clears the boxes). Options flow popup → background → content script → `prepareRecording({ blurFirst, delaySec, surfaceMode, withMicrophone })`, which is also public SDK API. The in-recording HUD already had pause/mic/screenshot/draw/blur — this closes the pre-roll gap.
- **Inspect mode — style evidence for design-QA bugs** (`src/inspect-mode.ts`, `src/style-evidence.ts`) — "the button looks wrong" now ships with the receipts. A DevTools-style inspect mode (extension popup → **Inspect element**, or `TraceBug.activateInspectMode()`): hover paints the box-model highlight (margin/padding/content tint) plus a tooltip with the computed-style summary; click attaches the element to the report as an `inspect` annotation carrying a **curated ~20-property style snapshot** — typography, colors as hex, box model, layout — plus a **WCAG text-contrast verdict** (ratio + AA pass/fail, large-text aware). Existing annotate-mode annotations capture the same evidence. Surfaced everywhere: expandable "Styles" block on modal annotation cards, an **Element Evidence** section in generated GitHub issues, the export's Description panel, and structured `elementAnnotations` in the payload so MCP agents get it from `get_bug_report` (the investigation guide points visual bugs at it — diff captured styles against the design tokens in the repo). Deliberately *not* a site-explorer (palette/assets/responsive is VisBug's job) — this exists so visual bugs are fixable from evidence. New exports: `captureStyleEvidence`, `formatStyleSummary`, `contrastRatio`, `cssColorToHex`, `activateInspectMode`/`deactivateInspectMode`/`isInspectModeActive`.

## [1.8.0] - 2026-07-21

> The launch-feedback release — every feature here traces to a Product Hunt comment. **Visible, configurable redaction** (a masked-values summary in the export flow, app-specific `redact` rules for PII the token patterns can't know), `console.info` capture with warn/info rendered properly in the repro timeline, a **`.zip` export** because GitHub issues accept `.zip` but reject `.html`, and **issue actions inside the exported report** so the file's recipient can file the ticket, not just read the evidence.

### Added

- **Redaction summary — the pipeline is finally visible** (`src/redaction-summary.ts`, `src/ui/quick-bug.ts`, `src/exporters/html-replay.ts`) — the export modal footer and the exported report's Info tab now show exactly what the sanitizers masked, e.g. `🛡 3 sensitive values auto-masked (1 token, 2 URL params)`, counted by category (tokens, URL params, form fields, storage values) by scanning the built report for the `[REDACTED]` markers. Omitted at zero — pattern matching can't promise a clean bill of health. New SDK exports: `summarizeRedactions`, `formatRedactionSummary`.
- **Configurable redaction rules** (`src/sanitize/custom-redaction.ts`, `redact` in `TraceBugConfig`) — declare app-specific PII the built-in token shapes can't know about: `redact.fields` (name-based, case-insensitive substring — covers form/input names, storage keys, URL query params, and JSON/urlencoded keys inside console output and response snippets) and `redact.patterns` (custom regexes masked anywhere in captured text). Applied at capture time on top of the built-in masking; counted in the auto-masked summary; invalid patterns are skipped so a typo can't break capture. New exports: `setRedactRules`, `RedactRules`.
- **`console.info` capture + warn/info in the repro timeline** (`src/collectors.ts`, `src/timeline-builder.ts`) — info was previously not captured at any level; it now rides the `"warnings"` tier (error + warn + info). Warn/info/log events render as their message in the timeline (`⚠` / `ℹ` prefixes) instead of a raw JSON dump. Each non-error level is capped at the first 50 calls per session, and TraceBug's own `[TraceBug]` diagnostics are never captured.
- **Download .zip (attach to GitHub)** (`src/exporters/zip-export.ts`, More menu) — the same offline replay wrapped in a `.zip`, because GitHub issues accept `.zip` attachments by drag-and-drop but reject bare `.html`. Zero-dependency ZIP writer (~150 lines): `CompressionStream("deflate-raw")` when available, STORE fallback, CRC-32, UTF-8 names. Generated GitHub issues now end with a **Full Repro Replay** section telling the reporter to drag the `.zip` in. New exports: `exportSessionAsZip`, `buildZipBlob`.
- **Issue actions in the exported report** (`src/exporters/html-template.ts`, `src/exporters/html-replay.ts`) — the file's recipient is usually the person who files the ticket, but the viewer was read-only. The header now has **Open GitHub issue** (prefilled `github.com/…/issues/new` URL, shown when the exporter configured `githubRepo`) and **Copy issue markdown** (fully offline, pastes into any tracker). Both are precomputed at export time — zero issue-builder code ships in the viewer, and the markdown derives from the already-redacted report. Token-based integrations deliberately stay out of the shareable file. `HtmlReplayOptions.githubRepo` added.
- **Official MCP Registry metadata** (`packages/tracebug/server.json`, `mcpName` in the CLI package) — the `tracebug` npm package now carries the registry's verification marker and a `server.json` for `mcp-publisher publish` under `io.github.prashantsinghmangat/tracebug`.
- **Marketing screenshot pipeline** (`e2e/marketing-screenshots.mjs`) — Playwright script that drives the live sandbox (record → trigger bugs → Quick Bug modal → region screenshot → export) and screenshots the exported viewer, producing current-build product shots on demand.

### Changed

- **Severity is labeled as machine-classified** — the modal Info tab, exported Info rows, and the viewer's header badge tooltip now say **"Severity (auto)"**; the modal's Priority dropdown placeholder shows the severity-derived suggestion (`Priority (auto: Medium)`) with a tooltip clarifying it isn't exported unless explicitly picked. Auto severity kept being mistaken for a tester's triage call.
- **Docs match the shipped `captureConsole` default** (`docs/api-reference.md`, `docs/configuration.md`, `docs/bug-reporting.md`) — the default has been `"all"` since 1.7.0 but the docs still claimed `"errors"`; the tier table now includes `console.info` and the per-level caps, and the privacy section gained a full **"what gets redacted"** table with honest limitations.

### Fixed

- **Unbounded rrweb buffer during long recordings (OOM risk)** (`src/rrweb-recorder.ts`) — the DOM-replay event array had no cap, so a multi-hour "record all day" session could accumulate hundreds of MB and crash the tab before export. rrweb now emits a fresh full snapshot every ~2 minutes (`checkoutEveryNms`), and the buffer is trimmed back to the most recent full snapshot past a soft cap (with a hard ceiling as a floor guarantee) — the retained tail always stays replayable. `wasDomBufferTrimmed()` reports when a session was windowed. Pure `trimEventBuffer()` is unit-tested.
- **Console/error messages could bloat the report (and drop on circular refs)** (`src/collectors.ts`) — captured console arguments and error messages/stacks are now capped at 10 000 chars (`…[truncated]`), so a single `console.error("x", hugeObject)` can't retain a multi-MB string in the event buffer and localStorage. The new `formatConsoleArgs` is also circular-safe: a logged circular object degrades to `[unserializable]` instead of throwing and silently dropping the whole event.
- **Quick Bug modal now traps focus** (`src/ui/quick-bug.ts`) — Tab / Shift+Tab cycle within the dialog instead of escaping to the inert page behind it (WCAG 2.4.3 / 2.1.2). Escape-to-close and focus-restore-on-close were already present; this completes the modal's keyboard semantics. `trapModalTab` / `getFocusableElements` are unit-tested.
- **CI now runs the browser e2e suite** (`.github/workflows/ci.yml`) — an `e2e` job builds the real SDK bundle and runs the headless Playwright checks (blur tracking, pre-record flow, inspect mode) so regressions in the most complex recorded flows are caught automatically. The e2e scripts are now path-portable (were hardcoded to a local absolute path).
- **Unified sensitive-query-param detection** (`src/url-hygiene.ts` `isSensitiveParamName`) — the capture-time URL redactor and the upload sanitizer kept two separate key lists that had drifted (one caught `sig`/`signature`, the other `session`/`sid`/`csrf`/`pwd`; each under-redacted what the other caught). Both now share one matcher that is a strict superset of both — neither path ever redacts less than before.
- **Faster source-map resolution** (`cli/source-map.ts`) — a map's `mappings` are now decoded once and cached (per map object), and the map-file path cache is module-scoped across calls. Previously every stack frame re-decoded every mapping line up to its target and re-walked the repo for the bundle — seconds on a large map with a deep repo; now one decode + an O(segments-in-line) lookup. `clearSourceMapCache()` added for long-lived servers.
- **Light-mode muted text meets WCAG AA** (`src/theme.ts`) — `--tb-text-muted` was `#82828C` (3.8:1 on white, fails AA for normal text); now `#75757E` (4.56:1).
- **Long standard recordings warn past 1 GB** (`tracebug-extension/offscreen.js`) — a multi-hour non-rolling recording accumulates all chunks in the offscreen document; it now logs a one-time warning past 1 GB advising rolling mode (the default), rather than silently growing. No hard cap — truncating the video could lose the bug.
- **Unified "is this our UI element?" check for the mode tools** (`src/dom-helpers.ts`) — annotate, blur, and inspect each carried a near-identical ancestor walk with drifted prefix sets; they now share one `isTraceBugUiElement`. Deliberately matches only widget prefixes (`tracebug-`/`bt-` ids, `tracebug-`/`tb-qb`/`tb-hud`/`tb-rs` classes, `data-tracebug`) and **not** bare `tb-`, because `tb-mask`/`tb-block` are redaction markers applied to host-page content — a broad match would treat a blurred element as our own UI and break second-click-to-unblur (caught by e2e, locked in by a test). The capture-path check in collectors is intentionally left separate — broadening it could drop host events.
- **`init()` split into named phases** (`src/index.ts`) — the ~250-line `init()` was extracted into six private phase methods (`_validateConfig`, `_applyThemeFromConfig`, `_wireQuickBugConfig`, `_buildEmit`, `_startCollectors`, `_mountDashboardIfEnabled`, `_restoreVideoSessionOnInit`) with the orchestrator now ~80 lines. Pure internal refactor — no public-API or behavior change (verified: 303 unit tests + all e2e green). The `TraceBugSDK` facade split flagged in the audit stays deferred to a major version.
- **Tokens logged to the console reached the offline export unmasked** (`src/collectors.ts`) — the token-shape scrub ran at capture only for network response snippets; console messages and error stacks were scrubbed only on the cloud-upload path, which the offline `.html` export never runs. `sanitizeTokenShapes` now applies at capture to console error/warn/info/log messages and to `window.onerror` / unhandled-rejection messages and stacks — a logged `Bearer`/JWT can no longer enter the report object at all.
- **`console_warn`/`console_log` rendered as truncated JSON in the timeline** (`src/timeline-builder.ts`) — they fell into the default `JSON.stringify` case instead of showing the message.

## [1.7.0] - 2026-07-17

> The launch-polish release. A full **Slate Indigo rebrand** across every surface (widget, exports, extension, website — with "Trace", the pixel-sprite mascot), the exported replay slims down ~3–4× via gzip, issue-tracker exports file **real** GitHub/Linear/Slack items with your own token, and the website gains a live sandbox running the actual SDK plus a 15-second real-capture demo video. Zero lint warnings, dead code removed, adoption friction audited and fixed.

### Added

- **Slate Indigo brand + "Trace" the pixel mascot** (`src/theme.ts`, `website/`, `tracebug-extension/`) — one palette across all five token surfaces (widget, replay export, AI export, extension popup, website): slate-tinted near-black neutrals, a single refined indigo accent (`#6366F1`), green reserved strictly for success. New 8-bit mascot appears in the website flow diagram, 404, footer, hero headline (as the blinking caret), and the extension's "can't run here" state — crisp at every size because it *is* pixels. All icons (favicon, extension, apple-touch) regenerated.
- **Live sandbox — the real widget on the website** (`website/public/try.html`) — a checkout page with two intentional bugs (a TypeError and a failing `POST`) running the actual IIFE SDK bundle. Visitors trigger a bug, capture it with the real toolbar, and export a genuine self-contained report. Linked from the demo section; the extension opens it as the first-install welcome tab.
- **Real demo video** (`website/public/tracebug-demo.webm`) — a 15-second captioned screen recording of TraceBug catching a live crash on the sandbox (recorded by scripting the real product with Playwright, so re-cuts are a script run). Embedded in the website demo section with lazy mount, reduced-motion handling, and a poster fallback; replaces the scripted walkthrough iframe and the stale README GIF.
- **MCP tool picker on the hand-off card** (`src/ui/quick-bug.ts`) — the post-export card now shows the one-time setup command for **Claude Code / Cursor / VS Code** with per-tool copy, instead of assuming Claude Code.
- **First-install welcome** (`tracebug-extension/background.js`) — installing the extension opens the live sandbox with a tailored "try your first capture" banner instead of nothing.
- **`npm run zip:ext`** — reproducible Chrome Web Store upload zip, versioned from `package.json` into `releases/`.
- **Website: flow diagram, changelog page, and motion polish** — a Userback-style "everything connects" section with measured SVG beams; a `/changelog` page rendered from this file at build time; a self-assembling hero report card (events stream in, skeletons hand off to the root-cause box); cursor-spotlight cards; OS-level dark-mode auto-detect; a DevTools console easter egg.
- **html2canvas fallback for script-tag consumers** (`src/screenshot.ts`) — when the lazy `import("html2canvas")` can't resolve (no bundler — e.g. the IIFE bundle on a plain page), the SDK now picks up a page-provided `window.html2canvas` UMD global, so screenshots work outside bundled apps and the extension.
- **Real issue-tracker integrations (BYO-token)** (`src/integrations/tracker-client.ts`) — the GitHub / Linear / Slack export buttons now create a **real** issue/message via the provider's API using the user's own token, instead of only prefilling a URL or copying markdown. The call goes **directly from the browser to the provider** — token in `localStorage`, no OAuth, no TraceBug backend — the same privacy pattern as the BYO-key AI Debugger. GitHub uses a PAT (`POST /repos/{owner}/{repo}/issues`), which also **lifts the ~6–8 KB URL-prefill truncation cap** (the full report body travels in the request body); Linear uses a personal API key (GraphQL `issueCreate`, returns the issue URL + identifier); Slack uses an incoming webhook (fire-and-forget). A **🔗 Configure integrations** modal (More menu) stores per-provider tokens; when a provider is configured its export button files for real, otherwise it falls back to the existing URL/copy flow. Jira Cloud is intentionally excluded (CORS-blocked for browser XHR) and stays copy-markup. New SDK exports: `createTrackerIssue`, `createGitHubIssue`, `createLinearIssue`, `sendSlackMessage`, `getIntegrationsConfig`/`setIntegrationsConfig`/`clearIntegrationsConfig`, `hasIntegration`. (`src/ui/quick-bug.ts`, `tests/tracker-client.test.ts` — 11 tests)
- **Self-contained DOM replay export (rrweb)** (`src/rrweb-recorder.ts`, `src/exporters/html-replay.ts`, `src/exporters/html-template.ts`) — **Export .html** now embeds an interactive **DOM replay** instead of the multi-MB base64 video. rrweb records a full DOM snapshot plus incremental mutation events (KB, not MB); the exported `.html` inlines rrweb's Replayer runtime and reconstructs the page in a sandboxed `<iframe>`, scaled-to-fit, with a play/seek control bar and click-to-seek from the Console/Network/Events rows. Inputs are masked and `.tb-block`/`.tb-mask` respected; `inlineImages` embeds images so the replay is genuinely offline (no requests back to the original site). The Replayer runtime is regenerated by `npm run gen:rrweb` (a `prebuild` hook, gitignored). Falls back to the screenshot gallery if the Replayer or `DecompressionStream` is unavailable.
- **Compressed replay stream** (`gzipToBase64` in `html-replay.ts`; `inflateRrweb` in `html-template.ts`) — the rrweb event stream is gzip-compressed via the browser-native `CompressionStream` and base64-embedded (`rrwebEventsGz`), then inflated at load with `DecompressionStream`. Repetitive DOM JSON compresses ~8–12×, cutting a typical replay file ~3–4× (measured 2.96 MB → 0.87 MB) with a byte-exact round-trip. No bundled compression library. The **Export .html** button's size estimate reflects the compressed size.
- **Export for AI (.html)** (More menu; `generateAiHtml`/`exportReportAsAiHtml` in `src/exporters/ai-prompt.ts`) — a tiny (~5 KB) **text-only** HTML report for users who want to paste/upload a report into a chat (Claude/ChatGPT) without MCP. Renders the same capped/deduped structured content as the `.md` export — no rrweb runtime, no DOM blob, no base64 media — so it fits well under a chat's context limit. HTML-escaped throughout.

### Changed

- **`npx tracebug init` is now honest and actually useful** (`cli/bin.ts`) — it no longer claims to "set up" the project or print "Done! ready" when it only echoes a snippet. It now states plainly that it prints (doesn't install/edit), and — the real value — **leads with the framework gotcha** developers actually trip on: the Next.js App-Router `"use client"` + `useEffect` requirement, Nuxt's `.client.ts` SSR rule, and Svelte's `onMount`. All snippets now include the dev-only `enabled: "auto"` flag with an explainer. Website "CLI setup" tab updated to match.
- **shadcn (new-york) UI re-skin** — the injected widget (`src/theme.ts`), the exported replay viewer (`src/exporters/html-template.ts`), the AI export (`src/exporters/ai-prompt.ts`), and the extension popup (`tracebug-extension/styles.css`) all now share the website's brand palette (now the Slate Indigo palette — indigo-500 primary, slate near-black dark, hairline borders, 10/12/16 radii). Buttons match new-york variants (glow primary, `active` press, `focus-visible` rings via `--tb-ring`); the Quick Bug modal is a `rounded-2xl` card. Hardcoded off-palette colors in the draw/annotate tools were tokenized.
- **`prebuild` hook regenerates the rrweb runtime** — `src/exporters/rrweb-runtime.generated.ts` is gitignored and rebuilt by a `prebuild` step wired into all `build*` scripts, so a fresh clone builds cleanly.
- **Zero lint warnings** — cleared all 177 (`no-explicit-any` ×116, `no-unused-vars` ×61) with real types, not suppressions: proper axe-core/DOM/Web-Speech typings, small interfaces for provider API responses, `unknown` + narrowing for genuinely dynamic values. No `eslint-disable`, no `as any`. `DrawRegion` now officially includes the pen shape it always stored.
- **Dead code removed** — the cut v1 onboarding tour machinery (the surviving logo pulse now actually injects its keyframe — it silently never animated before), six dead toolbar functions and write-only state, orphaned website components, stale release zip, and the pre-rebrand `docs/demo.gif`.
- **Adoption audit fixes** — `npx tracebug` help pointed at a dead domain; the README's Chrome Web Store badge was a broken URL; docs led with `--dir` while the homepage taught the zero-config MCP form; the popup now surfaces the `Ctrl+Shift+B` shortcut and explains the mic toggle; `example-app/` gained a README; the website sandbox SDK copy is auto-synced by every build.

### Fixed

- **The exported replay no longer shows TraceBug's own UI** (`src/rrweb-recorder.ts`) — rrweb was recording the injected widget (`#tracebug-root`, the compact toolbar) and the blank draw canvas into the DOM stream, so they rendered on top of the user's page in the exported `.html` replay (an empty box + the floating toolbar). A `blockSelector` now excludes TraceBug's own overlay UI from the capture while keeping the draw **SVG** overlay, so the replay shows only the user's page + the annotations.
- **Pen drawing is smooth, not laggy** (`src/draw-mode.ts`) — freehand strokes re-stroked the *entire* growing path on every pointer move (O(n²), so it got laggier the longer you drew) and were raw polylines. Now each move draws only the newest segment (O(1)) and all strokes are quadratic-smoothed (canvas, the committed render, and the SVG replay path).
- **Pen/draw annotations now appear in the exported replay** (`src/draw-mode.ts`) — during a recording, freehand pen strokes and shapes are drawn on a `<canvas>`, which rrweb's DOM replay can't capture (`recordCanvas` is off), so they showed in the modal's video preview but vanished from the exported `.html` DOM replay. Each committed shape is now **mirrored as an SVG element** in the page DOM with the same appear→fade lifecycle, so rrweb records it as ordinary DOM mutations and the annotations replay at the exact moment they were drawn — no file-size cost, no `recordCanvas`.
- **Event capture no longer stops on full-page navigation** (`src/index.ts`, `src/storage.ts`, `src/compact-toolbar.ts`) — the **Track session** (events-only) capture now survives clicking a link to another page. A persisted **capture mode** (`tracebug_active_capture_mode`) lets the SDK resume an event-only session on the next page (keeping one session id across the whole flow) while still finalizing a *video* session whose tab-share Chrome ended. Also: durable flush on `pagehide`/`visibilitychange:hidden` (bfcache-safe), no duplicate `session:start` per navigation, and the toolbar's tracking state is restored after the load.
- **MCP server finds reports with zero setup** (`cli/mcp-server.ts`, `cli/bin.ts`) — `get_bug_report` (and the other `get_*` tools) now resolve a report by bare filename or fragment from the user's **Downloads/Desktop** folders — where browser exports land — in addition to `--dir`. Previously the copy-pasted hand-off prompt failed unless the server was pointed at the download folder. Shared folders are shallow-scanned and name-prefiltered (`tracebug-*`) to stay fast. `list_bug_reports` widens to those folders only when the server started **without** an explicit `--dir` (an explicit `--dir` stays scoped to that folder). The generated hand-off prompt (`generateMcpPrompt`) drops the `--dir` requirement. (`src/exporters/ai-prompt.ts`, `tests/mcp-server.test.ts`)

## [1.6.0] - 2026-07-09

> The agent-workflow release. Three ways to get a bug in front of an AI — and none of them phone home: **failed Playwright tests** become the same agent-ready `.html` reports (upload as a CI artifact), **BYO-key LLM analysis** runs browser-direct against Anthropic/OpenAI/Ollama with your key never leaving the page, and **HAR export** hands you your network capture as a standard file you own. Built on the v1.5 local MCP foundation.

### Added

- **HAR export** (`src/exporters/har-export.ts`) — a new **🌐 Export HAR** button in the Quick Bug modal writes the captured network activity as a standard HAR 1.2 (HTTP Archive) file that opens in Chrome/Firefox DevTools, Charles, Fiddler, and Postman. Reshapes the request/response data TraceBug already captures (method, url, status, timing, query string parsed into name/value pairs, failed-response bodies with a guessed mime type) into the spec — no new capture, no dependency. Spec-optional fields we don't capture (headers, cookies) are emitted as empty arrays / `-1` sentinels per the HAR schema, so the output validates. New SDK exports `buildHar` (pure) and `exportSessionAsHar` (build + download). Jam markets "everything a HAR offers" but ships no HAR export — this owns that axis. Docs: `docs/har-export.md`. (`src/ui/quick-bug.ts`, `tests/har-export.test.ts` — 8 tests)
- **AI Debugger — BYO-key LLM analysis** (`src/ai/llm-client.ts`) — the AI tab can now run real LLM root-cause analysis using the user's own API key (Anthropic / OpenAI / local Ollama). The call goes **directly from the browser to the provider** — no TraceBug backend — and the key is stored only in `localStorage`. The prompt (the same structured one the "copy prompt" flow builds) is scrubbed of secret token shapes via the existing sanitizer before it leaves the page; screenshots/video are never sent. The model returns markdown (Root cause / Evidence / Where to look / Suggested fix / Edge cases), rendered inline. Replaces the "coming soon" stub with a real provider+key+model config modal (migrates the legacy `tracebug_ai_key` bare-key storage). New SDK exports: `runLLMAnalysis`, `buildAnalysisPrompt`, `getAIConfig`/`setAIConfig`/`clearAIConfig`/`hasAIKey`, `DEFAULT_MODELS`, `ANTHROPIC_MODEL_CHOICES`, `PROVIDER_LABELS`. Completes the "private AI debugging" story (local heuristic + local MCP + BYO-key LLM). Docs: `docs/ai-debugger.md`. (`src/ui/quick-bug.ts`, `tests/llm-client.test.ts` — 11 tests)
- **Playwright reporter** (`tracebug-sdk/playwright`) — every failed test writes a self-contained TraceBug `.html` report to `outputDir` (default `bug-reports/`): assertion error + Playwright code snippet, `test.step()`/`pw:api` timeline as repro steps and timeline events, failure screenshots from attachments, project metadata, and a local root-cause hint (5xx → high, 4xx/page error → medium, assertion-only → low). Optional `traceBugPage` fixture adds page console, uncaught errors, network requests with failed-response bodies, and navigations (attached only on failure, 500-entry caps). Reports are written only for the final retry; the reporter can never fail the run; output is verified readable by the MCP server (fuzzy title lookup + investigation guide). Zero runtime deps — the module imports nothing from `@playwright/test` (structural types), so it builds and tests without Playwright installed. New `./playwright` subpath export, Node-side tsup entry, and `tsconfig.node.json` for typechecking Node code (`cli/`, `src/reporters/`). Docs: `docs/playwright.md`. (`src/reporters/playwright.ts`, `tests/playwright-reporter.test.ts` — 5 tests)

## [1.5.0] - 2026-07-08

> The MCP release: TraceBug exports become agent-ready. `npx -y tracebug mcp` gives Claude Code / Cursor / VS Code read access to every exported bug report — fully local, zero network connections.

### Added

- **Standalone `tracebug` npm package** — new ~24 KB, zero-dependency CLI package (`packages/tracebug`) publishing just `bin.mjs` (MCP server + `init`), so a developer who only *receives* bug reports runs `npx -y tracebug mcp` without pulling the full SDK. `tracebug-sdk` still bundles the same CLI; `npm run build:cli` generates the package's bin from `dist/bin.mjs`. (`packages/tracebug/`, `cli/bin.ts` version lookup now supports both layouts)
- **MCP server** — `npx -y tracebug mcp [--dir <path>]` starts a local [Model Context Protocol](https://modelcontextprotocol.io) server so AI coding agents (Claude Code, Cursor, Windsurf, VS Code) can read exported bug reports and debug from them. Six tools: `list_bug_reports`, `get_bug_report`, `get_console_errors`, `get_network_activity`, `get_repro_steps`, `get_screenshot` (returns real image content). Reads the self-contained `.html` exports directly (the embedded `tb-data` payload) — fully local, stdio-only, zero network connections, zero new dependencies (the JSON-RPC loop is hand-rolled). Includes a demo report (`demo-bug-reports/sample-report.html`) and a pre-configured `.mcp.json` so a fresh clone works with Claude Code out of the box. Docs: `docs/mcp.md`. (`cli/mcp-server.ts`, `cli/bin.ts`, `tests/mcp-server.test.ts`)
- **Investigation guide** — `get_bug_report` now returns a prioritized "what to fetch next" list computed from what the report actually contains (e.g. `[HIGH] get_network_activity — 2 failed requests captured…`), so agents spend their tool calls on the data that matters for that specific bug. Network leads when the root-cause hint blames a request; console leads otherwise; screenshots are promoted to a primary source when no errors were captured. (`cli/mcp-server.ts`)
- **Forgiving report resolution** — every MCP tool's `file` argument now accepts a path, a bare filename found anywhere under the scan dir, or a case-insensitive fragment of the filename or report title; unresolvable names error with the list of available reports. (`cli/mcp-server.ts`)
- **`debug_bug_report` MCP prompt** — the server now advertises the `prompts` capability with one prompt (optional `file` argument): the standard hand-off ("load the report, follow its investigation guide, cross-reference the codebase, propose a fix"). In Claude Code: `/tracebug:debug_bug_report`. (`cli/mcp-server.ts`)
- **Agent hand-off prompt in the extension** — after every **Export .html**, the Quick Bug modal shows the paste-into-Claude-Code/Cursor prompt for that export (auto-copied to the clipboard) with a link to the MCP setup guide. New `generateMcpPrompt()` exported from the SDK. (`src/ui/quick-bug.ts`, `src/exporters/ai-prompt.ts`)
- **Agent hand-off prompt in the export itself** — the exported `.html` viewer's AI tab now carries a "Debug with a coding agent (MCP)" card with the same prompt and a copy button, so whoever receives the file learns how to feed it to their agent. The filename is recovered from the `file://` URL at view time, so the prompt survives renames. The shipped demo report (`demo-bug-reports/sample-report.html`) was regenerated as a full viewer export, so it demos both the interactive replay and the agent card. (`src/exporters/html-template.ts`)
- **Website: /docs/mcp page** — `docs/mcp.md` is now on the website as a full docs page (workflow, hand-off prompt, Claude Code/Cursor/VS Code setup, tools reference, privacy, troubleshooting), linked from the docs TOC, a promo card on `/docs`, the footer Resources column, and the sitemap. (`website/app/docs/mcp/page.tsx`)

## [1.4.0] - 2026-07-06

> The hardening pass that made Phase 1 (fully offline) production-ready.

### Production hardening & bug-fix pass (July 2026)

#### Security

- **Removed committed Supabase credentials**: `website/.env.local` untracked from git; `.gitignore` now covers `.env.local` / `.env.*.local`. Keys must be rotated (they remain in git history).
- **`cloudEndpoint` validation** — new `src/cloud-endpoint.ts` with `resolveCloudEndpoint()`: HTTPS enforced (plain HTTP only for localhost), `javascript:`/`data:`/malformed URLs rejected with fallback to the production endpoint. Applied in the auth bridge constructor, all SDK call sites, share-link exporter, and the Quick Bug modal. Unit-tested.
- Chrome extension manifest: explicit `content_security_policy` for extension pages.

#### Fixed

- **Stale video bundled into unrelated exports / fresh video missing from the modal.** The global last-recording had no session binding and the ownership check existed only in the modal. New shared `getSessionVideo()` gate in `report-builder.ts` (recording must start after the session was created, 10 s transport grace) used by both `buildReport()` and the modal; the toolbar record flow now arms the session *before* capture starts; historical tickets strip the video explicitly. (`src/report-builder.ts`, `src/compact-toolbar.ts`, `src/ui/quick-bug.ts`)
- **Modal video played only a few seconds of long recordings.** Chrome MediaRecorder WebM lacks a duration header; the player now forces Chrome to compute the real duration (seek-past-end workaround) when the reported duration is Infinity/short. (`src/ui/quick-bug.ts`)
- **`iframe-bridge.ready()` could hang forever and leak a message listener** when the bridge iframe never loaded — added a 20 s timeout that unmounts, cleans up, and allows retry. (`src/auth/iframe-bridge.ts`)
- **`deleteSession()` silently dropped up to 1 s of pending events** from surviving sessions — pending flush now runs before the read. (`src/storage.ts`)
- **`Uncaught (in promise) Error: No tab with id`** spam from the extension service worker — badge API promises are now awaited inside the try/catch. (`tracebug-extension/background.js`)
- Clipboard copy failures now show "✗ Copy failed" instead of failing silently (`src/dashboard.ts`); "Fix with AI" button no longer renders white-on-white on hover in light theme; six ESLint errors fixed (emoji regex `u` flags, stray expression, extra semicolon); `pushScreenshot()` side-path now respects the 50-screenshot memory cap.

#### Changed

- **Exports now carry the user's edited title and description**; the description renders below the Replay (matching the ticket modal) instead of hiding in a tab. Notes and Description tabs removed from the export viewer (tabs: Info / Console / Network / Actions / AI / Events).
- **Tester-assigned priority is surfaced everywhere**: 🚩 priority chip in the export header next to the auto-severity badge; priority flows user → session → report → all exports.
- **Cookies captured** (non-HttpOnly only) alongside localStorage/sessionStorage with the same redaction rules; shown in the modal Info tab and export, scrubbed again by the cloud sanitizer.
- Info tab cleanup: TraceBug's own `tracebug_*` storage keys filtered at capture, empty env rows dropped, per-row storage icons removed, explicit "Web storage — empty on this page" state.
- Ticket modal: description editor open by default; Notes tab renders only when the session has annotations.
- CI now runs ESLint and the test suite on every push/PR; `package.json` declares `engines: node >=18`.

### Cloud sharing portal (Phase 6)

The local `.html` export still works exactly as before — this is an **optional** sharing layer on top of it. Local-first stays the product's spine.

#### Added

- **`TraceBug.shareReport()`** — uploads the bug report to TraceBug's cloud and returns a public URL like `https://tracebug.dev/share/<id>`. Recipient opens it in a browser without installing anything. (`src/exporters/share-link.ts`)
- **Sign-in via Supabase magic link** — `TraceBug.signIn()` / `TraceBug.signOut()` / `TraceBug.getCurrentUser()`. Auth happens in a hidden iframe pointed at `tracebug.dev/sdk-bridge`, so the customer's site never sees the auth token. (`src/auth/iframe-bridge.ts`, `website/app/sdk-bridge/page.tsx`)
- **🔗 Share link button** in the Bug Ticket modal next to "📦 Export .html". Shows inline spinner during upload; opens the public viewer in a new tab on success. (`src/ui/quick-bug.ts`)
- **Per-user quotas**: 5 active video shares + 10 active screenshot shares, max 5 screenshots per share, 50 MB upload cap. Enforced both client- and server-side. (`website/lib/quotas.ts`)
- **Screenshot trim picker** — when a report has more than 5 screenshots, a modal lets the user choose which 5 to upload (numbered selection, max-cap, grid view). Cancel preserves local report unchanged. (`src/ui/screenshot-trim-modal.ts`)
- **2-min video duration cap for cloud uploads** with warnings at 1:30 and 1:55, auto-stop at 2:00. Local recording stays uncapped if `shareReport()` is never called. (`src/video-recorder.ts`)
- **Pre-upload sanitization** — strips `Authorization` headers, password fields, and common token shapes (JWT, OpenAI `sk-`, Stripe, GitHub PAT, AWS keys, Slack tokens, Google API keys) from network logs, console output, and URLs before anything leaves the browser. Local download path keeps the unsanitized original. (`src/sanitize/cloud-upload.ts`)
- **Dashboard at `/dashboard`** — Jam.dev-style sidebar + grid layout with quota bars, real thumbnail previews (320×180 JPEG generated from the first screenshot or video frame at upload time), Copy / Extend +14d / Delete actions, video / screenshot filters, search. (`website/app/dashboard/*`)
- **Public viewer at `/share/[token]`** — no login required. Server fetches via service-role client with 5-min signed download URLs; renders report in sandboxed `<iframe srcdoc>`. OG tags so links unfurl in Slack/Teams. (`website/app/share/[token]/page.tsx`)
- **14-day default retention**, user-extendable +14d per click. Nightly `pg_cron` soft-deletes expired rows; hourly Netlify cron purges Storage objects. (`website/supabase/migrations/0001_initial.sql`, `website/app/api/cron/purge-expired/route.ts`)
- **Chrome extension popup gets a cloud account block** — shows signed-in email + quota (`🎥 X/5 · 📸 Y/10`), Sign-in button when out, dashboard link, sign-out. Reads endpoint from `chrome.storage.local.tracebug_cloud_endpoint` (default: production). (`tracebug-extension/popup.{html,js}`)
- **CORS middleware** echoes `Access-Control-Allow-Origin` for `chrome-extension://` and `moz-extension://` origins on `/api/*`. (`website/middleware.ts`)
- **`docs/SHARE-PORTAL-PLAN.md`** — the full design spec for the cloud sharing portal (architecture, quotas, RLS, files-changed, deployment, security checklist).
- **`docs/PROJECT-CONTEXT.md`** — single-doc orientation for agents/contributors picking up the project cold.

#### Database

- New table `public.sessions` with RLS policies (`sessions_select_own` / `_insert_own` / `_update_own` / `_delete_own`).
- New Storage RLS on `storage.objects` for the `reports` bucket — users can only PUT/GET/DELETE under their own `<user_id>/` folder.
- New `pg_cron` job `tracebug-expire-shares` runs daily at 03:00 UTC.

#### Internal

- Refactored `src/exporters/html-replay.ts` to extract `buildReplayPayload()` so the local download and cloud upload paths share the same assembly logic — touching one updates both.
- Fixed pre-existing bug in `src/video-recorder.ts` where in-page recordings were silently dropped: `isUsableRecording()` required a `dataUrl` that the in-page path never generated. Now FileReader-encodes the blob → base64 dataUrl before stashing.
- Fixed pre-existing bug where browser-native "Stop sharing" didn't trigger the toolbar UI reset (only the SDK's own Stop button did). The in-page `track.ended` handler now fires `_onAutoStop` callback too.
- Fixed pre-existing build break in `src/exporters/html-template.ts` where unescaped backticks inside a comment inside a template literal confused esbuild.

### Phase 5 — Console tab → unified event feed

### Phase 5 — Console tab → unified event feed

#### Changed

- **Console tab is now a unified, chronological event feed** (matches Jam.dev's mental model). One scrollable story per session: console logs of every level, page navigations, network errors, user clicks/inputs/selects/submits, and video start/stop markers — all merged and sorted by timestamp.
- **Six category-filter pills** above the list — `All` / `Console` / `Page navigations` / `Network errors` / `User activity` / `Video` — with live counts. Pills hide categories that have zero entries. Existing search input + "Errors only" toggle still apply.
- **Per-row layout**: 48 px elapsed-time gutter (`m:ss`) | 24 px SVG category icon | message text + optional collapsed stack trace. Replaces the old card-style log entries.
- **Category-aware coloring**: navigation rows tinted info-blue, network errors tinted error-red, console errors red text, console warnings amber, video markers in accent.
- **Mirrored in the HTML export** ([src/exporters/html-template.ts](src/exporters/html-template.ts)) — viewers reviewing an exported `.html` see the same unified feed with the same six pills and same filter behavior.

### Phase 4 — Video recording stabilization

#### Fixed

- **Empty `video` field in exports.** Multi-MB recording dataUrls were silently truncated by `chrome.runtime.sendMessage` (it drops responses >10 MB or so). The exported HTML had everything except the video bytes. Now the offscreen writes the recording into `chrome.storage.local` via the background service worker (which always has storage access), the content-script reads it back, and re-attaches the dataUrl to the page-side response. IPC carries metadata only. (`tracebug-extension/offscreen.js`, `background.js`, `content-script.js`)
- **`dataUrlToBlob` rejected valid base64.** Splitting on the first `,` was wrong because mime types can contain commas (e.g. `video/webm;codecs=vp9,opus`). Switched to splitting on the literal `;base64,` marker. The `atob` failure was the actual root cause of every previous empty-video export and the `NotSupportedError` on play. (`src/video-recorder.ts`)
- **`tb:rec:auto-stopped` broadcast dead-coded.** The generic `tb:rec:*` handler in `background.js` was registered before the dedicated auto-stop handler, so the latter never ran. Reordered so `tb:rec:auto-stopped` matches first. (`tracebug-extension/background.js`)
- **`content-script.js` re-injection crashed** with `SyntaxError: Identifier 'REC_DATA_KEY' has already been declared`. Wrapped the whole script in a `window.__TRACEBUG_CS_LOADED__` guard so re-injection is a no-op. (`tracebug-extension/content-script.js`)
- **Double share-picker.** Two concurrent `startVideoRecording` calls both passed the `isActive()` check (recorder doesn't exist yet — `getDisplayMedia` is in flight) and showed the picker twice. Added `_startInFlight` coalescing on both SDK and offscreen sides. (`src/video-recorder.ts`, `tracebug-extension/offscreen.js`)
- **Recording lost on page reload.** When the recording tab navigated and Chrome ended the share, the SDK's reinit cleared the stale `sessionId` flag but didn't recover the finalized recording. Added a recovery path that pulls `_lastBuiltRecording` from the offscreen on init. (`src/index.ts`)
- **Auto-stop finalize race.** The video track's `ended` event and the `MediaRecorder`'s `stop` event raced; the early bail on `isActive()` could miss the broadcast. Removed the bail and added `_autoStopBroadcast` dedup so finalize fires exactly once regardless of which signal arrives first. (`tracebug-extension/offscreen.js`)
- **In-modal play threw `NotSupportedError`.** `v.play()` returns a Promise that rejects on no-supported-sources, and the surrounding sync `try/catch` couldn't catch it. Added a `.catch()` that falls back to event-only timeline playback. (`src/ui/replay-scrubber.ts`)

#### Changed

- **Switched from silent `chrome.tabCapture` to `getDisplayMedia` picker.** Tab capture's silent-record path failed on many sites (cross-origin, sandboxed iframes, `chrome://` URLs) and produced recordings the modal couldn't play back. The picker is more reliable, lets the user record any tab / window / screen, and the `surfaceSwitching: "include"` option keeps the recording alive through tab navigation. (`tracebug-extension/offscreen.js`)
- **Recording HUD now has a "Draw" button** that toggles the existing draw-mode (rect / ellipse / redact, 5 colors) while recording continues. HUD slides down to `top: 64px` so it doesn't collide with the draw toolbar. (`src/ui/recording-hud.ts`)
- **`hydrateRecording` is non-throwing.** Even if `atob` fails for any reason, the recording is still returned with the dataUrl preserved, so the export still embeds the video. (`src/video-recorder.ts`)
- **`isUsableRecording` gate.** `revokeAndStash` no longer overwrites a real recording with an empty stub. The auto-stop broadcast and manual stop both go through this check before storing. (`src/video-recorder.ts`)
- **Manifest:** added `unlimitedStorage` permission for large recordings. (`tracebug-extension/manifest.json`)

### Phase 3 — UI overhaul + parity work

#### Added

- **Minimal popup** with one hero CTA ("Capture Bug Now") plus secondary "Record session" / "View tickets" buttons. The old toggle + 6 quick-action grid + active-sites list are gone. Three actions, three clicks max from "I see a bug" to "report filed".
- **Lazy SDK injection** — the SDK no longer loads until the user clicks a popup action. No persistent allowlist, no auto-inject on page load. Tracking is fully opt-in per session. (`tracebug-extension/background.js`, `popup.js`)
- **Silent tab capture (later replaced — see Phase 4)** — initial implementation used `chrome.tabCapture.getMediaStreamId` to avoid the share picker. Phase 4 reverted this to `getDisplayMedia` for reliability.
- **Quick Bug modal tabbed layout** — two-pane (replay left, tab strip right) with `Info | Console | Network | Actions | AI | Notes` tabs. Each renders real data from the BugReport. Theme toggle (🌗) in header. (`src/ui/quick-bug.ts`)
- **Action chips** — Actions tab renders chips with verb + HTML element preview (`<button class="play-btn" type="button"> +1 more`) and theme-aware syntax coloring. New module `src/action-chips.ts`, new `BugReport.actionChips` field. Text exports (GitHub/Jira/markdown) still use plain `sessionSteps[]`.
- **Full network capture** — Network tab shows ALL requests, not just failures. New `NetworkRequestEntry` type + `BugReport.networkRequests` field. Color-coded 2xx/3xx/4xx/5xx/err status badges. (`src/types.ts`, `src/report-builder.ts`)
- **Linear integration** — `src/linear-issue.ts` opens `https://linear.app/new?title=...&description=...` with prefilled markdown.
- **Slack export** — `src/slack-export.ts` returns Slack-flavored text (`*bold*`, code blocks, `>` quotes) for clipboard paste.
- **Redact (blur) tool** — third shape type in draw mode, solid hatched block, no comment prompt. (`src/draw-mode.ts`, `src/types.ts`)
- **HTML export tabbed layout + dual-theme** — standalone replay file mirrors the modal layout with `Info | Console | Network | Actions | AI | Notes | Events | Description` tabs. Both palettes embedded as CSS variables; auto-switches via `prefers-color-scheme`, manual override via in-header 🌗 toggle saved per file in `localStorage`. (`src/exporters/html-template.ts`, `src/exporters/html-replay.ts`)
- **Theme toggle in modal header** — cycles ☀ light → 🌙 dark → 🌗 auto. Per-origin preference saved in `localStorage.tracebug_theme_pref`, picked up on next SDK init. (`src/ui/quick-bug.ts`, `src/index.ts`)
- **Smarter dashboard search** — `renderFilteredSessions()` now also matches click text, input values, aria-labels, repro steps, request URLs — not just sessionId + errorMessage. (`src/dashboard.ts`)

#### Changed

- **Theme palette refresh** — softer zinc + violet ramps replacing navy + cyan. New syntax-highlighting tokens (`--tb-code-tag`, `--tb-code-attr-name`, `--tb-code-attr-val`, `--tb-code-text`, `--tb-code-bg`) so HTML element previews adapt to light/dark. Default mode changed from `"dark"` to `"auto"`. (`src/theme.ts`, `src/index.ts:254`)
- **Modal CSS polish** — more generous padding, real hover backgrounds (button lifts instead of dimming opacity), pill badges (border-radius 999px), refined focus rings, custom theme-aware scrollbar, larger radii, `-0.01em` letter-spacing on titles. (`src/ui/quick-bug.ts` — `_injectStyles()`)
- **Popup enable flow no longer reloads** the tab. SDK injects in-place via `chrome.scripting.executeScript`. User keeps current page state. (`tracebug-extension/popup.js`, `background.js` — `INJECT_SDK_NOW` handler)
- **Badge now reflects "SDK loaded on tab"** rather than "site enabled". Clears automatically on tab reload (since `injectedTabs` is wiped). (`tracebug-extension/background.js`)
- **"Jam" references removed** from all source comments. 17 mentions replaced with neutral wording.

#### Removed

- Persistent enabled-sites allowlist (`getEnabledSites` / `saveEnabledSites` / `isSiteEnabled` / `toggleSite` and the `TOGGLE_SITE` / `CHECK_SITE` message handlers).
- Auto-injection on page navigation.
- Popup's 6 quick-action buttons (Annotate / Draw / Screenshot / PDF Report / GitHub Issue / Jira Ticket) — they duplicated the on-page toolbar.
- Popup's Enable / Disable toggle row — replaced with informational hint.

#### Known issues

- `console.error` wrapper (in `src/collectors.ts:collectErrors()`) adds a frame at the top of every console.error stack trace once the SDK is loaded. Trace shows `tracebug-sdk.js` as the topmost frame; the actual caller is the line below. Fix candidates: install the wrapper only during active recording, add `//# sourceURL=` magic comment, or default `captureConsole` to `"none"`.

### Added — Sentry Mode (Rolling Video Buffer)

A "Capture this moment" recording flow inspired by NVIDIA Shadowplay / OBS replay buffer. The user arms a session once, then files multiple bug tickets from a single screen-share — no need to re-pick the screen.

- **New module: `src/video-recorder.ts`** — wraps `getDisplayMedia` + `MediaRecorder`. Supports two modes:
  - `mode: "rolling"` (default) — recording continues across captures; `captureRollingBuffer()` snapshots the in-progress recording into a finished `VideoRecording` while the screen-share keeps running.
  - `mode: "standard"` — classic record-then-stop flow.
- **New module: `src/ui/recording-hud.ts`** — floating pill with pulsing red dot, elapsed timer, "captures taken" counter, comment input (timestamped to recording time, Enter to save), 📸 Capture button (rolling mode only), and ⏹ Stop. Defensive CSS injected with `!important` to defeat host-page resets (Tailwind preflight, etc.).
- **Auto-capture on error** — when an unhandled error fires *and* a rolling session is armed, the existing error toast offers "Capture with video" instead of "Capture bug." One click captures the buffer + opens the ticket modal.
- **Smart Stop** — if the user already filed tickets via Capture, Stop ends silently with a toast. If no captures were taken, Stop opens the modal with the full recording (preserves the simple one-shot flow).
- **Public API:**
  - `TraceBug.startVideoRecording({ mode?, withMicrophone?, onStatus? })`
  - `TraceBug.stopVideoRecording(): Promise<VideoRecording | null>`
  - `TraceBug.captureRollingBuffer(): Promise<VideoRecording | null>`
  - `TraceBug.isVideoRecording()` / `isRollingMode()` / `getCaptureCount()`
  - `TraceBug.getLastVideoRecording()`
  - `downloadVideoRecording(rec, filename?)` (named export)
- **Toolbar:** new red Record button (between Region Screenshot and the right edge). Only enabled when the browser supports `getDisplayMedia`.
- **Exports updated:** GitHub issue, Jira ticket, and PDF report now include a "Screen Recording" section listing the auto-downloaded `.webm` filename, duration, file size, and any timestamped comments. Every export action auto-downloads the `.webm` alongside screenshots.
- **Comments reset on capture** — each ticket gets its own set of timestamped comments. Comments accumulate during the recording; capturing snapshots them into the recording and clears the buffer for the next bug.

### Added — Auto-Scanner (Phase 2)

A magnifying-glass toolbar button that runs six in-browser detectors in parallel and surfaces findings as severity-bucketed issues. Each issue offers Locate (flash the offending element), File Ticket (pre-fills the Quick Bug modal), and Dismiss.

- **New runtime dep: `axe-core@4.11.4`** — ~1.4 MB, lazy-loaded via `import("axe-core")` so the base bundle stays light. Only loaded the first time `scanPage()` is called. Extension IIFE bundle grew from 770 KB → 2.17 MB.
- **New module: `src/scanner/index.ts`** — orchestrator. Runs all detectors in parallel via `Promise.all` + per-detector catch wrapper (one failure doesn't block the others). Concurrent `scan()` calls are coalesced. Issues live in memory only — each scan is a fresh run, results clear on reload.
- **New module: `src/scanner/helpers.ts`** — shared selector builder (id → data-testid → tag+nth-of-type chain), severity coercion, ID generator.
- **Detectors** (one file each in `src/scanner/detectors/`):
  - **`a11y.ts`** — axe-core, restricted to WCAG 2.0/2.1 A+AA rules (skips noisy `best-practice`). Multi-element violations roll into one issue with a `(+ N more)` suffix.
  - **`broken-images.ts`** — `<img>` where `naturalWidth === 0 && complete === true`.
  - **`mixed-content.ts`** — `http://` resources on HTTPS pages. Covers `img`, `script`, `iframe`, `link[rel=stylesheet|preload|prefetch|manifest|icon]`, `audio`, `video`, `source`, `embed`, `object`.
  - **`session-data.ts`** — three detectors that classify already-collected session data: `console-error` (deduped by message), `failed-request` (4xx/5xx/network-error with response snippets), `slow-api` (successful requests over 2s).
- **New module: `src/ui/issues-panel.ts`** — modal grouped by severity. Defensive CSS with `!important` rules. Locate scrolls into view + outlines the element with a 2.4s purple flash. File Ticket pre-fills the Quick Bug modal via the new `prefilledTitle` / `prefilledDescription` options on `showQuickBugCapture()`.
- **New types in `src/types.ts`:** `Issue`, `IssueDetector` (`"axe-a11y" | "broken-image" | "mixed-content" | "console-error" | "slow-api" | "failed-request"`), `IssueSeverity` (`"critical" | "serious" | "moderate" | "minor"`).
- **Public API:**
  - `TraceBug.scanPage(): Promise<ScanResult>`
  - `TraceBug.showIssuesPanel({ rescan? })` — runs a fresh scan first by default
  - `TraceBug.getIssues({ includeDismissed? })`
  - `TraceBug.dismissIssue(id)` / `undismissIssue(id)` / `clearIssues()`
  - `TraceBug.getIssue(id)` / `getIssueCounts()` (severity-bucketed counts)
  - Named exports: `scan`, `getIssues`, `dismissIssue`, etc.

### Changed — UX Cleanup (v1.0 polish pass)

The toolbar grew to 10 buttons over multiple feature releases. Many overlapped or competed for attention. This release cuts the noise so the daily-use surface is just **capture, scan, record**.

- **Toolbar reduced from 10 → 6 elements:** Logo · ⚡ Quick Bug · 🔍 Scan · 📷 Screenshot · ⬚ Region · 🔴 Record. Removed: standalone recording-state dot, Annotate button, Draw button, Annotation List button + badge, Settings card button, Help button.
- **Quick Bug modal exports reduced from 5 → 3:** Open in GitHub · Copy as GitHub · Copy as Jira. Removed: Copy as Plain Text (GitHub markdown is pasteable anywhere), Download Screenshots (every export already auto-downloads them).
- **First-run onboarding tour removed.** Most users skipped it. Logo pulse retained as a subtle "we're here" hint; button tooltips are the only discovery aid.
- **Source files retained for all cut features.** `src/element-annotate.ts`, `src/draw-mode.ts`, `src/onboarding.ts`, `src/pdf-generator.ts` still ship in the bundle and remain accessible programmatically — `TraceBug.activateAnnotateMode()`, `TraceBug.activateDrawMode()`, `TraceBug.downloadPdf()`, `replayOnboarding()`. Only the default UI surface changed.
- **`shortcuts.annotate` and `shortcuts.draw` config keys retained** in the `TraceBugConfig` type for backwards compatibility. They're now no-ops since the corresponding toolbar buttons aren't mounted.
- **Build artifacts:** Extension IIFE 2.17 MB (axe-core dominates). npm DTS 32 KB. All 74 tests pass.

### Added — Freemium Plan

Local-only Free/Premium split. No backend, no auth, no payment. Plan is a flag in `chrome.storage.local` / `localStorage`. Free users get the full bug-reporting workflow; premium unlocks polish features.

- **New module: `src/plan.ts`** — `getPlan()`, `isPremium()`, `setPlan()`, `hydratePlan()`, `FREE_LIMITS`. Plan exposed on the SDK singleton and as named exports.
- **New module: `src/ui/upgrade-modal.ts`** — minimal centered modal with a placeholder "Upgrade — Coming Soon" CTA and a dev-only toggle for flipping the plan flag locally.
- **Gates:**
  - **Screenshots** — free users capped at 2 per ticket (`FREE_LIMITS.screenshots`). Both `takeScreenshot()` and `takeRegionScreenshot()` return `null` and show the upgrade modal at the cap. Toolbar buttons enforce the same.
  - **PDF export** — `TraceBug.downloadPdf()` opens upgrade modal; no PDF is generated.
  - **Jira ticket** — `TraceBug.getJiraTicket()` returns `null` and opens upgrade modal. The Quick Bug modal renders the Jira button as `🔒 Jira Ticket (Premium)` (muted) for free users; premium gets the blue `🎫 Copy as Jira Ticket`.
  - **Advanced metadata** — `consoleErrors` and `networkErrors` arrays in the generated report are blanked out for free users. Capture still happens (cheap); only the export is redacted.
  - **Custom branding** — new `companyName` config option, ignored on free. On premium, every export is prefixed with `> _Reported via TraceBug — {companyName}_`.
- **UI surfaces:**
  - Toolbar settings card now shows a `Free Plan` / `✨ Premium` badge next to the screenshot count (clickable; opens upgrade modal). Screenshot count line shows `N / 2` cap on free.
  - Quick Bug modal footer shows the same badge alongside "Draft auto-saved".
- **Dev toggle** — the upgrade modal exposes a small `Dev: enable Premium` button so testers can flip the flag without redeploying. Persists across sessions.
- **Backwards compat:** `getJiraTicket()` and `downloadPdf()` previously always succeeded for any caller; they now return `null` / open the modal for free users. Existing premium-equivalent flows (programmatic `generateGitHubIssue`, etc.) are unchanged.

(The full free/premium gate spec lives in internal docs; all gates are currently dormant — everything is free.)

### Changed — Ticket-First Capture Flow

Screenshot capture is no longer an instant download. Captured shots accumulate in the active **bug ticket**; downloads happen only when the user exports the ticket.

- **Toolbar Screenshot button** — captures a full-viewport screenshot and stores it in the ticket. Toast: "Added to ticket · N screenshots". No file is written to disk.
- **Toolbar Region Screenshot button** — same flow: drag-to-crop, store in the ticket, no download.
- **`TraceBug.stopRecording()`** — pauses recording **and** auto-opens the ticket-review modal so the user sees every step + every screenshot before exporting.
- **Ticket-review modal** (the renamed Quick Bug modal — title is now "Bug Ticket — Review & Export"):
  - Renders **all** screenshots in the active ticket as a numbered thumbnail strip below the primary preview.
  - Click any thumbnail to swap it into the primary preview.
  - Header shows screenshot count (e.g. "3 screenshots attached · download/copy includes all screenshots").
- **Bulk export** — every export action (Open in GitHub, Copy as GitHub Issue, Copy as Jira Ticket, Copy as Plain Text, Download Screenshots) downloads **every** screenshot in the ticket, staggered 120ms apart so the browser doesn't drop concurrent downloads.
- Toast labels updated to reflect the count, e.g. "✓ Copied as Jira Ticket · downloading 3 screenshots".

### Added — Region Screenshot (Snipping Tool)

- **`TraceBug.takeRegionScreenshot()`** — drag-to-select-area screenshot. Shows a fullscreen overlay with a translucent dim layer; user drags a rectangle; the cropped PNG is pushed to `getScreenshots()`. Press `Esc` to cancel.
  - Reuses the existing `captureScreenshot()` pipeline, so it inherits `chrome.tabs.captureVisibleTab` in extension context and the html2canvas fallback in plain-SDK context — no new dependencies.
  - Crops via canvas with DPR-aware scaling (`naturalWidth / window.innerWidth`).
  - Returns `null` if the user presses `Esc` or selects a region smaller than 5×5 px.
  - New module: `src/region-screenshot.ts`
  - New export: `captureRegionScreenshot`
- **Toolbar button** — a corner-square icon next to the existing camera, tooltip "Region Screenshot — drag to select, added to ticket".
- Overlay carries `data-tracebug="region-overlay"` so the existing `isTraceBugElement` filter ignores its own clicks.

### Added — Recording Aliases

- **`TraceBug.startRecording()`** — alias for `resumeRecording()`. Semantic only; behavior is unchanged.
- **`TraceBug.stopRecording()`** — calls `pauseRecording()` **and** auto-opens the ticket-review modal. The modal flow above is the only behavioral difference from `pauseRecording()`.

## [1.3.0] - 2026-04-13

### Added — Debugging Assistant

- **🔍 Root Cause Hint Engine** — every report now leads with a one-line, confidence-tiered cause hint. Deterministic, no AI APIs.
  - `HIGH` — when a failed network request is present: `"API POST /orders failed with 500 after clicking 'Place Order'"`
  - `MEDIUM` — when only a runtime error is present: `"TypeError suggests undefined/null data — the response or upstream value was likely missing"`
  - `LOW` — click without downstream signal: `"Click on 'Submit' did not trigger any observable effect"`
  - Injected at the top of GitHub issues, Jira tickets, PDF reports, and the Quick Bug modal
  - New exports: `generateRootCauseHint(report)`, `formatRootCauseLine(rc)`
  - New type: `RootCauseHint { hint, confidence }`
- **🧠 Smart Bug Summary** — one-sentence TL;DR derived from network + error + click + page signals. Rendered as a blockquote on GitHub, a `{panel}` on Jira, and an indigo banner on PDF.
  - Example: `"API POST /orders failed with 500 when clicking 'Place Order' button on /checkout"`
  - New export: `generateSmartSummary(report)`
- **🧩 Session Steps** — last ~10 user actions converted to plain-English strings (`"Clicked 'Edit' button"`, `"Navigated to /checkout"`). FIFO queue. Injected as a numbered list in all exports.
  - New export: `generateSessionSteps(events)`
- **🎯 Clicked Element snapshot** — structured `{ tag, text, selector, id, ariaLabel, testId, page }` for the last click before the bug. Surfaced as a `**User clicked:**` line in exports.
  - New export: `extractClickedElement(events)`
  - New type: `ClickedElementSummary`

### Added — Network Failure Capture

- **Response body snippets** — first 200 chars of every failed `fetch` or `XHR` response, captured asynchronously after the response returns (never blocks the request).
  - Rendered as a collapsible `<details>` block in GitHub, `h4. Response Snippets` on Jira, monospace blocks in PDF
  - Fetch path clones the response and reads text on a microtask tick — the caller gets the response unchanged
  - XHR path reads `responseText` on `loadend` only for `status >= 400 || status === 0`
- **Last-10 failures ring buffer** — in-memory FIFO, ~2KB steady state, cleared on `destroy()` and on "Clear All Data"
  - New export: `getNetworkFailures()` and `TraceBug.getNetworkFailures()`
  - New types: `NetworkFailure`, `NetworkErrorEntry` (with optional `response` field)

### Fixed — Session & Data Integrity

- **Clear All Sessions was silently undone by the pending flush** — after clicking "Clear All Data", the next event re-wrote the stale in-memory cache back to localStorage. Now `clearAllSessions()` cancels any pending flush and drops the cache before wiping storage.
- **Deleted sessions could resurrect themselves** — `deleteSession(id)` now invalidates the cache; pending flushes can't re-save the deleted row.
- **Race between flush queue and mutator writes** — `updateSessionError`, `addAnnotation`, `saveEnvironment` previously read from localStorage, ignoring newer events in the pending cache; their writes then overwrote the cache on flush. All three now read through the cache and call `scheduleFlush()`.
- **Network failure buffer leaked across cleared sessions** — `buildReport()` now filters buffer entries by `timestamp >= session.createdAt` so a fresh session cannot inherit failures from a cleared one.

### Changed

- **"Clear All Data" now actually clears everything** — sessions + screenshots + voice transcripts + element annotations + annotation badges + network failure buffer. Applied to both the dashboard panel's Clear button and the compact toolbar's settings card. Confirm dialog updated to list what's being wiped.
- **Every report starts with root cause + TL;DR** — GitHub issues, Jira tickets, PDF reports, and Quick Bug modal descriptions all lead with these two lines so a reader understands the bug without scrolling.

## [1.2.0] - 2026-04-09

### Added — API
- **`TraceBug.quickCapture()`** — one-shot bug capture flow: screenshot + auto-filled modal + 1-click copy to GitHub/Jira/Text. Keyboard shortcut: `Ctrl+Shift+B`. Cuts bug reporting from ~7 clicks to 2.
- **`TraceBug.setUser({ id, email, name })`** — identify users for session attribution, persisted in localStorage
- **`TraceBug.getUser()` / `TraceBug.clearUser()`** — query and clear identified user
- **`TraceBug.markAsBug()`** — flag current session as a bug (adds `isBug: true`)
- **`TraceBug.getCompactReport()`** — 2-sentence Slack-friendly summary of the session
- **`TraceBug.getErrorCount()` / `TraceBug.exportSessionJSON()`** — CI/CD integration helpers
- **`TraceBug.use(plugin)` / `TraceBug.removePlugin(name)`** — plugin registration API
- **`TraceBug.on(event, callback)`** — subscribe to lifecycle hooks (session:start, error:captured, screenshot:taken, report:generated, etc.)
- **`TraceBugUser` type** exported
- **`takeScreenshot({ includeAnnotations })`** option — capture page with annotation badges visible

### Added — Features
- **Theme system** — dark/light/auto themes with 45+ CSS custom property design tokens, follows `prefers-color-scheme` in auto mode
- **Configurable toolbar position** — `toolbarPosition: 'right' | 'left' | 'bottom-right' | 'bottom-left'`
- **Draggable toolbar** — drag to any position, persisted in `tracebug_toolbar_pos` localStorage key
- **Mobile FAB mode** — viewport < 768px collapses toolbar to a single floating action button; panel becomes full-width bottom sheet
- **First-run onboarding** — 4-step tooltip tour shown once, "?" help button on toolbar to replay
- **Console capture levels** — `captureConsole: 'errors' | 'warnings' | 'all' | 'none'` (new event types: `console_warn`, `console_log`)
- **Tab-based session detail** — Overview / Timeline / Errors / Export tabs with sticky header (bug title + severity badge)
- **Session search & filter** — search by error message, URL, or session ID; filter by all/errors/healthy
- **Session auto-naming** — sessions named by primary page (e.g., "Login Session")
- **Toast notifications** — visual feedback for actions with aria-live announcements for screen readers
- **Clickable annotation badges** — numbered badges on annotated elements open a popover with intent, severity, and comment
- **Screenshots in annotation list panel** — alongside element annotations and draw regions, with inline previews and per-item download
- **Screenshot auto-download** — screenshots and "Save Annotated" auto-download PNG files to the user's system
- **Extension screenshot via `chrome.tabs.captureVisibleTab`** — replaces html2canvas in the Chrome Extension for CORS-safe captures
- **CLI tool** — `npx tracebug init` auto-detects framework (React, Next.js, Vue, Angular, Svelte, Nuxt, vanilla) and prints setup snippet
- **Custom keyboard shortcuts** — `shortcuts: { screenshot, annotate, draw }` config option

### Added — Website & SEO
- **Chrome Web Store publication** — one-click install at `chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj`
- **Cross-browser support docs** — Chrome, Edge, Brave, Opera (Chrome Web Store); npm SDK for Firefox/Safari
- **4 programmatic SEO pages** — `/compare/sentry-alternative`, `/compare/logrocket-alternative`, `/compare/bugsnag-alternative`, `/compare/frontend-bug-reporting-tool`
- **Sitemap.xml + robots.txt** via Next.js metadata API
- **JSON-LD structured data** (SoftwareApplication schema) in root layout
- **Per-page metadata** — unique title/description/OG for docs page
- **OG image** — PNG via Next.js ImageResponse route (replaces SVG that social platforms couldn't render)
- **Security headers** — X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, Referrer-Policy in `next.config.js`
- **Scroll-reveal animations** — IntersectionObserver-based with `prefers-reduced-motion` respect
- **Mobile-responsive comparison table** — card layout on `< md` viewports

### Added — Infrastructure
- **Config validation** — runtime checks on `init()` (projectId required, maxEvents/maxSessions must be positive); invalid values warn and fall back to defaults
- **OSS infrastructure** — CONTRIBUTING.md, CHANGELOG.md, `.github/ISSUE_TEMPLATE/` (bug_report.md, feature_request.md), `.github/workflows/ci.yml`
- **README badges** — npm version, monthly downloads, GitHub stars, MIT license
- **`ui/` module directory** — extracted dashboard helpers (`helpers.ts`, `toast.ts`, `index.ts`) from the 2000-line `dashboard.ts`

### Fixed
- **Global error boundary** — entire `init()` body + all collectors + dashboard mount wrapped in try/catch; SDK never crashes host app
- **Resilient fetch/XHR wrappers** — original function ALWAYS called even if tracking throws; handles Request objects, URL objects, strings
- **Footer privacy link** — changed from `#` to `/privacy`
- **Docs page metadata** — unique title/description instead of falling back to root layout

### Changed
- All UI components migrated from hardcoded colors to CSS custom properties (`var(--tb-*)`)
- Collectors hardened with try/catch — never break host app event handling
- `html2canvas` pinned to exact version `1.4.1` (removed caret range)

## [1.1.1] - 2026-03-12

### Initial Public Release
- Session recording (clicks, inputs, navigation, API calls, errors)
- Screenshot capture with annotation editor (rectangles, arrows, text)
- Voice bug descriptions via Web Speech API
- Element annotation mode (click elements to attach feedback)
- Draw mode (rectangles/ellipses on live page)
- GitHub Issue and Jira Ticket export (one-click copy)
- PDF report generation
- Auto-generated reproduction steps
- Auto bug title and flow summary
- Environment detection (browser, OS, viewport, device, connection)
- Privacy: passwords, credit cards, SSNs, tokens auto-redacted
- Framework noise filtering (Next.js, Webpack, Vite, Turbopack)
- Chrome Extension (Manifest V3, CSP-safe injection)
- npm package with ESM + CJS + IIFE + TypeScript declarations
