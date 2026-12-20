// ── Blog content layer ─────────────────────────────────────────────────────
// The ONLY module that knows where posts come from. Pages call getAllPosts()
// / getPostBySlug() and render — they never touch the storage.
//
// Today: posts live in the POSTS array below, content as markdown strings
// (headings ##, paragraphs, **bold**, `code`, ```fences```, [links](url)).
// Tomorrow: swap the function bodies for a fetch (Supabase table, CMS, MDX
// files — anything that returns this shape). Both functions are async NOW so
// that swap changes zero call sites.

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  /** ISO date, e.g. "2026-07-19" */
  date: string;
  readMinutes: number;
  tag: string;
  /** Hero image under /public — rendered above the post and used as its social card. */
  cover?: string;
  /** Markdown body — the storage format any future backend would use. */
  content: string;
  /** <title> for search results, 60 characters or fewer. Falls back to "title — TraceBug". */
  seoTitle?: string;
  /** Meta description for search results, 160 characters or fewer. Falls back to description. */
  seoDescription?: string;
  /** ISO date of the last real content change (dateModified, sitemap lastmod). */
  updated?: string;
  /** Questions people search for, answered in two or three sentences each.
   *  Rendered at the end of the post and emitted as FAQPage structured data. */
  faq?: Array<{ q: string; a: string }>;
}

const POSTS: BlogPost[] = [
  {
    slug: "tracebug-2-0-replay-bug-reports",
    title: "TraceBug 2.0: your bug report is now a test you can replay",
    description:
      "Save a captured bug as a test, press Replay after the fix, and TraceBug runs it again in its own tab: Passed, or the step that failed and why, ready for Claude Code or Cursor. Plus Home, Jira and Linear, and nothing uploaded.",
    date: "2026-12-08",
    readMinutes: 5,
    tag: "Release",
    cover: "/blog/tracebug-2-0/hero.png",
    seoTitle: "TraceBug 2.0: replay a bug report after the fix",
    seoDescription:
      "Turn a captured browser bug into a test. Replay it after the fix: Passed, or the failing step with expected, actual, errors and a screenshot. Free, no account.",
    content: `
A bug report answers "what broke?". It doesn't answer the next question: **"is it fixed?"** Someone still has to open the page, click through the same steps and look. TraceBug 2.0 does that part for you.

## Capture once, replay after the fix

- **Capture** the bug as usual. On the ticket, press **Save as test**. TraceBug keeps the clicks, the typing, the page changes and the error the bug was recorded on. Add a **Check** ("Total contains $40.00") if you want it to prove something specific.
- **Fix** it, or let your AI agent fix it.
- **Replay.** Open Home, then **Tests**, and press **Replay**. TraceBug opens the start page in its own tab and does each step for real.

The result is **Passed**, or **Failed at step 6** with what was expected, what the page showed, the console errors seen during the run and a screenshot. **Send to AI** hands that failure to Claude Code, Cursor or your agent of choice; your agent can also read it over the local MCP server.

Prefer CI? **Export Playwright test** writes the same steps as a spec file.

## Home: every bug in one place

Every ticket you save, from every site, now lives in TraceBug's own storage (the site you're testing can't read it) and shows on one Home page: search, play the recording, open the console, network and actions, hand it to your agent, or create a **GitHub, Jira or Linear** issue. Your Site Audits, connections and storage use are there too.

## Private by default, still

- No account and no TraceBug server. Tickets and tests stay in your browser.
- Passwords, typed email addresses and phone numbers are never stored in a test. Replay asks for them at each run.
- Replay only acts on the test's own site. If a step lands on another site, it stops there.

## Honest limits

- **Replay runs in Chrome and Edge.** It uses Chrome's debugger so its clicks and typing are real input. In Firefox, export the test as Playwright instead.
- **Chrome shows "TraceBug started debugging this browser" on every tab while a run is going.** That bar is Chrome's own and extensions can't limit it to one tab. TraceBug controls only the Replay tab, and the bar goes away when the run ends.
- **Updating from 1.x asks you to approve the new permission once,** because Chrome only accepts the debugger permission at install.

## Try it

Install TraceBug for [Chrome](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) or [Firefox](https://addons.mozilla.org/firefox/addon/tracebug-bug-reports-for-ai/) (free, MIT open source), capture a bug, and press **Save as test**.

[Saved tests guide →](/docs#tests) · [Full changelog →](/changelog)
`.trim(),
    faq: [
      {
        q: "How do I check that a bug is fixed without clicking through it again?",
        a: "Capture the bug with TraceBug and save it as a test. After the fix, press Replay in Home: TraceBug repeats the steps in its own tab and says Passed, or which step failed, with what it expected and what the page showed.",
      },
      {
        q: "Does Replay work in Firefox?",
        a: "Not yet. Replay needs Chrome's debugger to send real input, so it runs in Chrome and Edge. In Firefox you can still save tests and export them as Playwright specs.",
      },
      {
        q: "Are my passwords stored in a saved test?",
        a: "No. Passwords, email addresses and phone numbers typed during the capture are never stored. Replay asks for them each time it runs.",
      },
    ],
  },
  {
    slug: "jira-bug-report-template",
    title: "A Jira bug report template that gets bugs fixed on the first read",
    description:
      "A copy-paste Jira bug report template, field by field: summary, steps, expected and actual, environment, console and network evidence, severity versus priority. Plus the fields teams fill in wrong.",
    date: "2026-12-03",
    readMinutes: 7,
    tag: "Bug reporting",
    seoTitle: "Jira Bug Report Template (Copy-Paste, Field by Field)",
    seoDescription:
      "A copy-paste Jira bug report template: summary, steps to reproduce, expected vs actual, environment, console and network logs, severity vs priority.",
    faq: [
      {
        q: "What fields should a Jira bug report have?",
        a: "Issue type Bug, a specific Summary, a Description with numbered steps to reproduce, expected and actual result, the environment, the console error and the failing network request, plus Priority, Component, Affects Version and Labels if your project uses them. Attach a screenshot or recording when the bug is visual.",
      },
      {
        q: "What is the difference between severity and priority in Jira?",
        a: "Severity is how bad the bug is for the user: a crash or data loss is high, a typo is low. Priority is how soon the team will fix it, which also depends on how many people hit it and what else is planned. Jira has a Priority field by default; teams that track severity usually add it as a custom field or a label.",
      },
      {
        q: "How do I write a good Jira bug summary?",
        a: "Name where it happens, what broke and the error if there is one, for example: Checkout: Place order does nothing, POST /api/orders 404. A summary like that can be searched for duplicates and triaged without opening the issue.",
      },
      {
        q: "Can I create a Jira issue from the browser automatically?",
        a: "Yes. A capture tool can fill the template for you. TraceBug records the steps, console errors and network requests while you reproduce the bug and, from version 2.0.0, files the issue on your Jira Cloud or Data Center site with screenshots inline and the replay attached, using your own API token.",
      },
    ],
    content: `
**The short version:** a Jira bug gets fixed fast when the developer can reproduce it without asking you anything. Put a specific summary, numbered steps, expected versus actual, the environment, the console error as text and the failing request in the issue. The template below has every field, ready to paste.

Jira is where most QA teams' bugs live, and it gives you a lot of fields. That's both the problem and the opportunity: a Jira bug can carry everything a developer needs, or it can be a one-line summary with "see screenshot" and five empty fields. The difference shows up a week later, as either a closed issue or a comment thread asking "which account were you using?"

This is the template we'd want to receive, field by field, with the reason each part is there.

## The template

Create the issue with **Issue type: Bug**, then fill it in like this. Delete any line you genuinely don't know rather than guessing.

\`\`\`
Summary:   [Where]: [what broke], [error if you saw one]
           e.g. Checkout: "Place order" does nothing, POST /api/orders 404

Description:

Steps to reproduce
1. Log in as a trial user on staging
2. Add any item to the cart
3. Apply coupon SAVE20
4. Click "Place order"

Expected result
The order confirmation page opens.

Actual result
Nothing visible happens. The button stays enabled.

Console
TypeError: Cannot read properties of undefined (reading 'total')
    at placeOrder (checkout.js:142:18)

Network
POST /api/orders → 404 (after step 4)

Environment
Chrome 142, Windows 11, 1920×1080, staging, trial account

How often
Every time (3 of 3 tries)

Priority:        High
Component:       Checkout
Affects version: 2.4.1
Labels:          regression, staging
Attachments:     screenshot, recording or replay
\`\`\`

## Field by field

**Summary.** It's the only thing most people read: on the board, in search results, in the triage meeting. Use the pattern *where, what broke, error*. "Checkout: Place order does nothing, POST /api/orders 404" can be searched for duplicates and assigned without opening the issue. "Checkout broken" or "URGENT" can't.

**Steps to reproduce.** Start from somewhere the developer can also start: which deployment, which kind of account, which page. Number every action, and write typed input exactly: \`SAVE20\` and \`save20\` have been the entire bug more than once. If it takes more than eight steps, say which ones matter.

**Expected and actual result.** Two short paragraphs. This is where misunderstandings show up early: sometimes the answer is "that's by design", and it's cheaper to learn that in triage than after an hour of debugging.

**Console.** Paste the error as text, not a screenshot of it. Text can be searched in the codebase, and it keeps the stack frame that points at the file and line (\`checkout.js:142\` above). Open DevTools (F12), right-click the red error, copy it whole.

**Network.** If DevTools' Network tab shows a red request, its method, path and status is often the diagnosis. A large share of "button does nothing" bugs are a request failing quietly behind the button. Add when it happened, relative to your steps.

**Environment.** Browser and version, OS, screen size, deployment and account type. Jira has an optional *Environment* field; if your project shows it, put this there, otherwise keep it in the description so it's never hidden.

**How often.** "3 of 3" and "1 of 10" are different bugs: one is a debugging session, the other needs logs from the time it happened. A count is worth more than "sometimes".

**Attachments.** A screenshot for visual bugs, a recording for timing bugs. A HAR file or a replay is better still, because a developer can inspect it instead of watching it. Keep files small enough for your Jira's attachment limit.

## Severity is not priority

Jira gives you a **Priority** field out of the box. Teams often use it to mean two different things, and the triage meeting pays for it.

- **Severity** is the impact on the user: data loss or a crash in checkout is high; a misaligned icon is low.
- **Priority** is when the team will fix it: severity, plus how many users hit it, plus what else is planned this sprint.

A severe bug on a page nobody uses can wait; a minor bug on the signup page might not. If your team tracks both, add severity as a custom field or a label (\`sev-1\` to \`sev-4\`) and let the person who plans the sprint own Priority.

## The fields teams fill in wrong

- **Several bugs in one issue.** One gets fixed, the issue gets closed, the others are lost. One bug per issue; link related ones with *relates to*.
- **"See screenshot"** as the whole description. The screenshot shows *what*, never *why*, and it can't be searched.
- **Affects version left empty.** Without it, nobody can tell a regression from an old bug.
- **Steps written the next day.** Memory drops the step that mattered. If you can't file it now, at least copy the console error now.
- **Secrets in the issue.** Tokens, passwords and real customer data end up in pasted logs and HAR files. Remove them before you attach anything.

## Filling the template without typing it

Everything above is transcription: watching a browser and writing down what it did. It's slow, and it's where most mistakes come from.

[TraceBug](/jira-bug-report) fills the template for you. Press Capture Bug, reproduce the bug, Stop: the steps, the console errors with stack traces, the failed requests and the environment are already written, and passwords, tokens and card numbers are masked as they're captured. From version 2.0.0, **Send to Jira** files it on your own Jira Cloud or Data Center site with your API token: pick the project, issue type, priority, assignee and labels, and the screenshots show inline with the \`.html\` replay attached. Without a Jira connection, **Copy for Jira** copies the same report as Jira markup. It's free and open source, and nothing goes through a TraceBug server.

Try it on a deliberate bug first: the [live sandbox](https://tracebug.dev/try.html) has two waiting.

## Keep reading

- [How to write a bug report developers will actually read](/blog/how-to-write-a-bug-report-developers-actually-read)
- [Bug reporting for QA teams whose developers use AI agents](/blog/qa-bug-reporting-ai)
- [Jira bug reports with screenshots, logs and replay attached](/jira-bug-report)
`.trim(),
  },
  {
    slug: "browser-bug-to-github-issue",
    title: "From a browser bug to a GitHub issue in two clicks, with no token and no backend",
    description:
      "TraceBug 1.14 files GitHub issues from the bug ticket: sign in once with a code on GitHub's own page, pick a repository, Create. Your picks are remembered per site. Nothing goes through a TraceBug server.",
    date: "2026-11-27",
    readMinutes: 4,
    tag: "GitHub",
    seoTitle: "Browser bug to GitHub issue in two clicks — TraceBug 1.14",
    seoDescription:
      "File a GitHub issue with console errors, failed requests and repro steps straight from your browser. One-time sign-in, no token, no backend. Free Chrome extension.",
    content: `
Most bug reports die between "I saw it" and "it's in the tracker". You take a screenshot, open GitHub, pick the repo, try to remember what you clicked, paste the console error if you thought to open DevTools. By then half the evidence is gone.

TraceBug already captured that evidence: the replay, console errors, failed requests and your steps, in one local file your AI agent can read. **1.14 adds the last step: file it on GitHub without leaving the page.**

## How it works

- **Capture.** Install the extension for [Chrome](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) (free) and capture a bug as usual.
- **Connect once.** Open the ticket's **GitHub** tab and press **Connect GitHub**. TraceBug copies a short code and opens GitHub's own page: paste it, **Authorize**, choose the repositories TraceBug may use. The window closes itself.
- **File it.** Pick the repository, labels (**bug** is ticked by default), assignee and milestone, then **Create issue**.

**Issue #N created** links the new issue. Next time on the same site your repository and labels are already filled in, so it's two clicks.

## No token, and no server in the middle

TraceBug signs in with a GitHub App using GitHub's device flow, which needs no client secret. That means there is no TraceBug backend holding your sign-in: the extension talks to GitHub directly from your browser. The sign-in renews itself (GitHub's tokens last 8 hours) and stays in the extension, out of reach of the site you're testing. You choose which repositories the app can see, and **Disconnect** links GitHub's page to revoke it there too.

The page you're testing can't read the panel or your sign-in, and **Create issue** only arms once the panel is really visible.

## What lands in the issue

A clean title, the steps you took, the console errors and failed requests, the environment, and the last action in words. No severity prefix, no filler.

## Honest limits

- **Sign-in is Chrome-only for now.** On Firefox, use a GitHub personal access token: TraceBug checks it with GitHub before saving and tells you what's wrong if it can't file issues.
- **GitHub's API can't attach files.** After Create you get **Copy screenshot** (paste it into a comment) and **Download recording**. The issue body says what was captured instead of promising attachments.
- **GitHub Enterprise Server isn't supported.**
- **Linear and Slack** still work with your own API key or webhook.

## And your AI agent still gets everything

Export the report and Claude Code, Cursor or Windsurf read it through the local MCP server:

\`\`\`
claude mcp add -s user tracebug -- npx -y tracebug mcp
\`\`\`

The issue is for your team, the report is for your agent. Both come from the same capture.

[Integrations guide →](/docs)
`.trim(),
    faq: [
      {
        q: "Do I need a GitHub personal access token?",
        a: "Not in Chrome. You connect once with a short code on GitHub's own page and choose which repositories TraceBug may use. In Firefox, or if you prefer, a personal access token works too.",
      },
      {
        q: "Does TraceBug see my GitHub account or code?",
        a: "No. There is no TraceBug server. The extension talks to GitHub directly from your browser, only to the repositories you chose, and only to list labels and create the issue you confirm.",
      },
      {
        q: "Can it attach the screenshot or recording to the issue?",
        a: "GitHub's API doesn't allow file attachments, so after creating the issue TraceBug offers Copy screenshot to paste into a comment, and downloads for the screenshot and recording.",
      },
    ],
  },
  {
    slug: "site-audit-for-ai-coding-agents",
    title: "Audit any page, then let your AI agent fix what it found",
    description:
      "TraceBug 1.12 adds Site Audit: accessibility, layout, phone-width, performance and SEO checks on the page you're on, a 0–100 score, and a report Claude Code or Cursor can read over MCP — then re-run to see what was fixed.",
    date: "2026-11-13",
    readMinutes: 5,
    tag: "Site Audit",
    seoTitle: "Site Audit for AI coding agents — TraceBug 1.12",
    seoDescription:
      "Free browser audit for accessibility (axe-core, WCAG 2.2), layout, mobile, performance and SEO. Hand the findings to Claude Code or Cursor over MCP. Free.",
    content: `
Most audit tools end with a list. You read it, open your editor, and start translating "Elements must meet minimum color contrast ratio thresholds" into the one CSS rule you need to change. That last step is where the time goes — and it's exactly the step an AI coding agent is good at, if it gets the evidence.

TraceBug 1.12 adds **Site Audit**: check the page you're on, get a score and one finding per real problem, then hand the findings to your agent and re-run to see what actually got fixed.

## Run it

Install the extension for [Chrome](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) or [Firefox](https://addons.mozilla.org/firefox/addon/tracebug-bug-reports-for-ai/) (free, no account), open any page, click the TraceBug icon and press **Audit this page**. The panel docks beside the page, so **Locate** scrolls to each element without closing the list.

Four scans, pick one or run all:

- **Auto Review** — broken layout and images, sideways scroll, errors, failed requests, dead and rage clicks.
- **Accessibility** — axe-core 4.11 (WCAG 2.0–2.2, A and AA) plus a keyboard pass: removed focus outlines, focus hidden under a sticky header, positive \`tabindex\`.
- **Performance & SEO** — this load's TTFB, LCP, CLS and main-thread blocking, heavy and render-blocking files, oversized images, title/description/canonical, social tags, JSON-LD, robots.txt and sitemap.
- **Phone width** — a hidden 390 px frame of the same page, reporting only what breaks there and not at your width.

## What a finding looks like

Every finding is grouped by rule ("Low contrast · 15 elements") and says what's wrong, what was found vs. what's required, the WCAG criterion, and how to fix it. Contrast findings go one step further: they suggest the nearest text colour that passes, re-checked after rounding — \`#b45309\` → \`#ad5009\` on \`#f4eae4\`, not "make it darker".

Each run gets a 0–100 score per category and overall. The formula is one click away in the panel; checks that didn't run are shown as "Not run" and never scored.

## Hand it to your agent

Two ways:

1. **Copy for AI** — tick the findings you want, paste one prompt into any chat or agent. Rule, element, measured values and fix for each, with page text marked as data.
2. **MCP** — click **Export report** and register the local server once:

\`\`\`
claude mcp add -s user tracebug -- npx -y tracebug mcp
\`\`\`

Your agent gets \`get_audit\`, \`get_finding\` (evidence plus search hints into your repo) and \`compare_audits\`. Fix, re-run the audit, export again, and \`compare_audits\` tells the agent what was fixed, what's still there, what's new and what regressed. That last part is the point: the agent verifies against the page, not against its own confidence.

## Honest limits

- **One page at a time.** It's not a crawler.
- **Lab values.** Performance numbers come from this load in your browser, not real-user data.
- **Automated checks can't prove accessibility.** The score is not a WCAG conformance grade, and the panel only states failures — never a "pass" automation can't back. What axe can't decide goes in "Needs a person to check", unscored.
- **Phone width needs framing.** Sites that forbid being framed show "Not run" with the reason.

## Why it's local

The audit runs in your browser and never clicks, types or submits anything. The report is a file on your disk; the MCP server reads it from there. Nothing is uploaded, and it's MIT-licensed. The only requests the audit makes go to the audited site itself: its \`/robots.txt\` and sitemap, and one more hidden, phone-width load of the page for the mobile check. Newer extension versions ask for a free email sign-in after 3 audits; the account holds your email only, never your audits or pages.

[Full Site Audit guide →](/docs#audit)
`.trim(),
    faq: [
      {
        q: "Is TraceBug Site Audit free?",
        a: "Yes. It's part of the free Chrome and Firefox extension. Newer versions ask for a free email sign-in after 3 audits (no password, and the account never sees your audits). The audit runs in your browser and uploads nothing.",
      },
      {
        q: "How is it different from Lighthouse?",
        a: "Both use axe-core for accessibility. TraceBug adds a keyboard pass, a phone-width check, layout and runtime findings, suggested fixes per element, and a report your AI coding agent can read over MCP and re-check after a fix. Its accessibility score is stricter: the same rule failing on more elements costs more.",
      },
      {
        q: "Can Claude Code or Cursor fix the findings?",
        a: "Yes. Copy the findings as one prompt, or export the report and let the agent read it through the local TraceBug MCP server, fix the code, then compare the before and after audits.",
      },
    ],
  },
  {
    slug: "record-browser-tab-without-share-dialog",
    title: "Record a browser tab for a bug report, without Chrome's share dialog",
    description:
      "TraceBug 1.11.5 records the current tab in one click: no \"Choose what to share\" dialog, your microphone included, and the video saved on your machine next to the console and network log. How it works and when it can't.",
    date: "2026-11-01",
    readMinutes: 5,
    tag: "Product",
    cover: "/blog/tab-recording/hero.jpg",
    content: `
Recording a bug in Chrome usually goes like this: click record, Chrome opens **"Choose what to share"**, you pick the tab out of a list of thumbnails, you tick "Also share tab audio", and only then does recording start. Four steps before you've shown anyone anything — and the bug you were about to reproduce has often gone away by then.

TraceBug 1.11.5 removes those steps. Pick **Tab**, press **Capture Bug**, and the tab you're on starts recording. No dialog, no list of windows.

![TraceBug's popup with Events + Video and Tab selected: "Records this tab — no share dialog"](/blog/tab-recording/popup-tab-mode.png)

## What changed in 1.11.5

- **Tab recording just starts.** No permission prompt, no "Choose what to share" dialog. Tab is now the default on Chrome (if you had picked Desktop yourself, it stays Desktop).
- **Your voice is in the video.** Turn the microphone on and your narration is recorded together with the tab's own sound. Before this release, Tab recordings kept the tab audio and silently dropped the mic.
- **A quick Stop no longer saves an empty video.** Chrome's recorder writes nothing for its first few seconds; TraceBug now waits until there is video to save.
- **When Tab can't record, it tells you why** and falls back to the normal share dialog instead of failing.

The full list is in the [changelog](/changelog).

## How it works (and why other tools ask for the same permission)

Chrome has an extension API, \`chrome.tabCapture\`, that can hand a recorder the stream of one tab directly — no screen picker involved. It's the same API Jam and BetterBugs use for their tab recording; both declare the \`tabCapture\` permission in their manifests.

Chrome is strict about it, and that strictness is the privacy guarantee:

- It only works on a tab **where you opened the extension** (clicked its icon or used its shortcut). An extension can't quietly record some other tab.
- If you navigate that tab to **another site**, Chrome withdraws it. Open TraceBug from its toolbar icon on the new site and it works again. Moving around within the same site is fine.
- It needs the permission **at install time**. We first tried asking for it only when you pressed Start — but Chrome never lets a permission granted that way record the tab you granted it on, so the dialog came back anyway. That's why 1.11.5 asks up front, and why existing Chrome users see a one-time "TraceBug needs new permissions" prompt after the update.

**Desktop** mode is unchanged: it still opens Chrome's share dialog, because recording a window or your whole screen should always be your explicit choice. **Firefox** has no tab-capture API, so on Firefox TraceBug offers Desktop only.

## Where the recording goes: nowhere you didn't send it

This is the part that's different from cloud bug recorders. The video never goes to a TraceBug server — there isn't one. It's stored in your browser, next to everything else the capture collected:

- a replay of the clicks, inputs and page changes,
- the console errors with their stack traces,
- the network requests, including the one that failed,
- screenshots, and the video with your narration.

![The exported TraceBug report: replay, console, network and actions in one offline .html file](/blog/tab-recording/report.png)

When you're done, export it as **one self-contained .html file** that opens offline in any browser, or send it to GitHub, Linear or Slack with your own token. If you work with an AI coding agent, \`npx tracebug mcp\` lets Claude Code, Cursor or Windsurf read the whole report straight from your disk — [here's how that works](/blog/give-claude-code-browser-context).

## Try it

1. Install TraceBug for [Chrome](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) or [Firefox](https://addons.mozilla.org/firefox/addon/tracebug-bug-reports-for-ai/) (free, MIT open source, no account).
2. Open the page with the bug and click the TraceBug icon.
3. **Capture Bug** → **Events + Video** → **Tab**, turn on the mic if you want to talk it through, and start.
4. Reproduce the bug, press Stop, export.

No bug handy? The [live sandbox](https://tracebug.dev/try.html) has a checkout page with two bugs planted on purpose.
`.trim(),
  },
  {
    slug: "how-to-write-a-bug-report-developers-actually-read",
    title: "How to write a bug report developers will actually read (template included)",
    description:
      "Most bug reports get bounced back with questions, not fixed. A working template, the five details that let a developer reproduce your bug on the first try, and the mistakes that get reports ignored.",
    date: "2026-07-19",
    readMinutes: 6,
    tag: "Bug reporting",
    cover: "/blog/bug-report-template/hero.png",
    seoTitle: "How to Write a Bug Report Developers Read (Template)",
    seoDescription:
      "A copy-paste bug report template and the five details that let a developer reproduce your bug on the first try: steps, console, network, environment.",
    updated: "2026-11-11",
    faq: [
      {
        q: "What should a good bug report include?",
        a: "A specific title, numbered steps from a known starting point, expected versus actual behaviour, the console error as text, the failing network request (method, path, status), the environment (browser, OS, deployment, account type) and how often it happens. Those seven items let a developer reproduce the bug in one attempt.",
      },
      {
        q: "How do I write a good bug report title?",
        a: "Use the pattern: where, what broke, and the error if you saw one. For example: Checkout, Place order does nothing, TypeError in console. A title like that can be searched, triaged and deduplicated without opening the ticket.",
      },
      {
        q: "How do I report a bug I cannot reproduce every time?",
        a: "Say exactly how often it happened, for example 1 of 5 tries, and include everything captured from the time it did: the console error, the failing request and when it happened. An intermittent bug with evidence from one occurrence is far easier to chase than one described from memory.",
      },
      {
        q: "Should I attach a screenshot or the console error text?",
        a: "Both, but the text matters more. A screenshot shows what the page looked like. The console error as text can be pasted into a code search, and it keeps the stack frame that points at the file and line.",
      },
      {
        q: "How long should a bug report be?",
        a: "Short enough to read in under a minute: a title, four to eight numbered steps, two lines for expected and actual, the pasted error, one line for the failing request and one for the environment. One bug per report.",
      },
    ],
    content: `
**The short version:** a bug report gets fixed fast when a developer can reproduce it on the first try. That takes seven things: a specific title, numbered steps, expected versus actual, the console error as text, the failing request, the environment, and how often it happens. The template below has all seven.

Somewhere right now, a developer is reading a bug report that says "login doesn't work" and quietly moving it to the bottom of the pile. Not because they don't care — because there's nothing in it they can act on. No steps, no error, no environment. Fixing it starts with a round of questions, and the bug sits in limbo until the answers come back.

I've been on both sides of this. I've bounced vague reports back to testers, and I've written a few embarrassing ones myself. The difference between a report that gets fixed today and one that gets fixed next sprint is almost never the severity of the bug. It's whether the developer can **reproduce it on the first try**.

## What actually happens to your report

Here's the part nobody tells reporters: when a developer picks up your ticket, the first thing they do is try to make the bug happen on their machine. If they can, the fix is usually close. If they can't, everything stops. They'll ask you for steps, wait a day for your reply, try again, fail again because your staging account has different data than theirs, and by Friday the ticket has five comments and zero progress.

So the entire job of a bug report is this: get the developer to a reproduced bug in one attempt. Everything below serves that goal.

## The template

Copy this, fill it in, delete what you genuinely don't know:

\`\`\`
Title: [where] — [what broke] — [error, if you saw one]
  e.g. Checkout — "Place order" does nothing — TypeError in console

Steps (exact, from a known starting point):
1. Log in as a normal user (trial account)
2. Add any item to the cart
3. Apply coupon "SAVE20"
4. Click "Place order"

Expected: order confirmation page
Actual:   nothing visible happens; error appears in console

Console: paste the FULL error text here (not a screenshot of it)
Network: POST /api/orders → 404
Environment: Chrome 138, Windows 11, staging, trial account
How often: every time (3 of 3 tries)
\`\`\`

That last line matters more than people think. "Every time, 3 of 3" and "once, can't repeat it" are completely different bugs to a developer — one is a debugging session, the other is a stakeout.

![The anatomy of a bug report a developer can act on](/blog/bug-report-template/anatomy.webp)

## The five details that do the heavy lifting

**Numbered steps from a known starting point.** "Go to checkout" hides ten decisions — logged in as whom, cart containing what, arrived from which page. Start from somewhere the developer can also start from, and number every click. If a step involves typed input, include the exact text; "SAVE20" versus "save20" has been the entire bug more than once.

**Expected versus actual.** Two short lines. This is the fastest way to expose the bugs that turn out to be misunderstandings — sometimes the answer is "that's intended behavior," and it's much cheaper to learn that in triage than after an hour of code archaeology.

**The console error as text.** Not a screenshot of the text. A screenshot can't be copied into a code search, gets blurry, and always seems to crop the one line that matters — the stack frame pointing at the file. Right-click the error in the console, copy, paste the whole red block.

**The failing request.** If the Network tab shows anything red, the method, path, and status code — \`POST /api/orders → 404\` — is often the diagnosis. Half of all "button does nothing" bugs are a request failing silently behind the button.

**Environment.** Browser and version, OS, which deployment (production? staging?), and what kind of account. Bugs that "only happen for trial users on staging" are described by exactly those words.

## The mistakes that get reports bounced

A title like "app broken" or "URGENT!!!" tells the developer nothing and reads as noise. "Sometimes it fails" without a count reads as "I tried once." Three bugs stuffed into one report guarantees two of them get lost when the ticket closes. And writing the report tomorrow from memory produces steps that don't reproduce — if you can't file it now, at least paste the console error somewhere now.

## The honest shortcut

Everything above is transcription work: you watching a browser and writing down what it did. Humans are slow and unreliable at this, which is why the average bug report takes twenty minutes to write and still comes back with questions.

The alternative is capturing instead of describing. [TraceBug](https://tracebug.dev) is a free extension that records what actually happened — the session replay, every console error with its stack trace, every network request, and a millisecond timeline of your clicks — into one \`.html\` file that opens offline. The report above, the one with the coupon and the 404? A real capture of it is [what an AI agent debugged in five tool calls](/proof), no human explanation attached.

Try it on a fake bug first: the [live sandbox](https://tracebug.dev/try.html) has two intentional ones waiting. Total cost of a perfect report: two clicks.

## Keep reading

- [Bug reporting for QA teams whose developers use AI agents](/blog/qa-bug-reporting-ai)
- [What session replay is, and what it can and cannot show](/blog/what-is-session-replay)
- [Turn a bug report into a failing Playwright test](/blog/failing-playwright-test-from-bug-report)
`.trim(),
  },
  {
    slug: "what-is-session-replay",
    title: "What is session replay? (It's not a screen recording)",
    description:
      "Session replay records the DOM, not pixels — that's why a replay is a few hundred kilobytes, lines up with your console and network logs to the millisecond, and can mask passwords before they're ever stored.",
    date: "2026-07-19",
    readMinutes: 5,
    tag: "Under the hood",
    cover: "/blog/session-replay/hero.png",
    content: `
"Session replay" sounds like someone screen-recorded the user. It isn't, and the difference is the whole reason the technique works.

A video of a browser is pixels: megabytes per minute, un-inspectable, and whatever was on screen — passwords included — is burned in forever. A session replay is **data**: a snapshot of the page's DOM plus a timestamped stream of every mutation, click, scroll, and input that followed. To watch it, a player rebuilds the page and re-applies those events in order. You're not watching a film of the bug. You're watching the bug's DOM happen again.

The open-source engine behind most of this — including TraceBug — is [rrweb](https://github.com/rrweb-io/rrweb), which has quietly become the standard way to serialize what a browser session did.

![A screen recording stores pixels; a session replay stores DOM events with timestamps](/blog/session-replay/dom-vs-video.webp)

## Why data beats video

**Size.** DOM events compress absurdly well. A minute of interaction that would be a 50 MB screen recording is typically a few hundred kilobytes gzipped. Small enough to attach to a ticket, email, or Slack message like a normal file.

**Precision.** Every event carries a millisecond timestamp. That means the replay can be lined up exactly against the console log and the network log: the user clicked "Place order" at 00:00.44, and the POST failed at 00:00.46. Video gives you "somewhere around the middle, I think."

**Inspectability.** Because the replay is a real DOM, you can pause it and look at the actual state of the page — what class that button had, whether the form value was really set. Try pausing a video and asking it what's inside an element.

**Privacy by construction.** A recorder that works at the DOM level can mask input fields *at capture time* — the password is replaced before it's ever written to the event stream. A video can't unsee what was on screen; the pixels either got recorded or they didn't.

## The honest catch

DOM recording has edges. Canvas and WebGL render outside the DOM, so a game or a chart library that paints to canvas replays as a blank box or a sparse snapshot. Cross-origin iframes are sealed off by the browser itself. And a replay shows what the client did — it's evidence about the frontend, not proof of what your server was thinking. For most web app bugs none of this matters; for the exceptions, the console and network logs riding alongside the replay carry the diagnosis anyway.

## Where replay fits in a bug report

A replay on its own answers one question: *what did the user actually do?* That's the question people answer worst from memory — nobody remembers that they double-clicked, or that they edited the coupon field twice. But the full picture needs three streams: the replay (what they did), the console (what broke), and the network (what failed). The value is in the correlation — same timeline, three witnesses.

That's the design behind [TraceBug](https://tracebug.dev)'s export: one self-contained \`.html\` file holding all three, gzip-compressed, viewable offline in any browser with no player to install and no account to make. Nothing is uploaded anywhere — the capture happens in your browser and lands on your disk, which for session data isn't a feature so much as a requirement.

## See one instead of reading about one

The [live sandbox](https://tracebug.dev/try.html) has intentional bugs. Trigger one, capture it, open the export — the replay, console, and timeline are all in the file. If you want to see what a machine makes of that evidence, [an AI agent debugged one of these captures in five tool calls](/proof), unedited.
`.trim(),
  },
  {
    slug: "mcp-server-example-bug-reports",
    title: "A practical MCP server example: let Claude read bug reports from your disk",
    description:
      "A concrete Model Context Protocol example you can run in one command: a local, stdio-only MCP server that gives Claude Code, Cursor, or Windsurf read tools over exported bug reports — with a real transcript of the result.",
    date: "2026-07-19",
    readMinutes: 5,
    tag: "AI debugging",
    cover: "/blog/mcp-example/hero.png",
    content: `
Most MCP explainers stop at the elevator pitch — "it's a standard way to give AI models tools" — and then show you a weather API. Accurate, but it doesn't tell you what MCP feels like when it's actually useful. Here's a concrete example you can run in one command, doing a job that's genuinely annoying without it: getting a browser bug's evidence into a coding agent.

## The problem it solves

When a bug happens in a browser, the evidence is scattered: an error in the console, a failed request in the network tab, a sequence of clicks nobody wrote down. The usual way this reaches Claude or Cursor is you, copy-pasting fragments into chat — losing the stack trace's formatting, forgetting the request that failed, summarizing the steps from memory. The agent reasons about your paraphrase instead of the bug.

[TraceBug](https://tracebug.dev) captures all of that into a single \`.html\` file on your disk. The MCP server is the missing bridge: it lets the agent read those files itself.

## What the server actually is

One process, launched by your agent, speaking MCP over stdio:

\`\`\`
npx -y tracebug mcp
\`\`\`

There's no daemon, no port, no account, and — worth saying explicitly — no network. The server opens zero connections; it reads report files from your disk and answers the agent through stdin/stdout. When the agent session ends, the process dies. By default it auto-discovers exports in your Downloads and Desktop folders; \`--dir ./bug-reports\` pins it to a project folder instead.

![The whole pipeline is local: agent ↔ MCP server ↔ bug-report files on your disk](/blog/mcp-example/architecture.webp)

## The tools the agent gets

Nine read-only tools. \`list_bug_reports\` finds every export and returns titles and summaries. \`get_bug_report\` returns one report's full evidence along with a prioritized investigation guide — which errors to look at first, which requests failed. Then \`get_console_errors\`, \`get_network_activity\`, \`get_repro_steps\`, \`get_screenshot\`, \`resolve_stack\` and \`get_fix_context\` let it drill into each stream, and \`get_playwright_test\` hands it a failing test to check the fix. Read-only matters: the agent can investigate anything and break nothing.

## What it looks like in practice

We published [the unedited transcript](/proof) of a real session: Claude starts knowing only that a report exists somewhere, calls \`list_bug_reports\`, pulls the report, reads the console errors and the network log, and lands on the root cause — a coupon code missing from a lookup object, crashing a \`.discount\` property read — in **five tool calls**. Nobody explained the bug to it. The evidence was enough.

## Hook it into your agent

Each tool wants the config in a slightly different place, so there's a short page per tool: [Claude Code](/docs/mcp/claude-code) (one CLI command), [Cursor](/docs/mcp/cursor) (a JSON file in \`.cursor/\`), and [Windsurf](/docs/mcp/windsurf) (Cascade's MCP config). All three boil down to "run \`npx -y tracebug mcp\` for me."

## If you're building your own MCP server

Steal the shape, not the code: **local files in, read-only tools out** is the friendliest first MCP pattern there is. No auth to design, no side effects to fear, no state to corrupt — and the agent gets superpowers over data it previously couldn't see at all. The hard part of agent context isn't transport, it's having evidence worth reading. Capture that well and the MCP part is almost boring.
`.trim(),
  },
  {
    slug: "give-your-ai-agent-the-bug",
    title: "Stop pasting screenshots into Claude — give your AI agent the actual bug",
    description:
      "AI coding agents are only as good as their evidence. How to hand Claude Code, Cursor, or Windsurf a complete bug report — replay, console, network, repro steps — through a local MCP server, in two minutes.",
    date: "2026-07-19",
    readMinutes: 6,
    tag: "AI debugging",
    cover: "/blog/agent-evidence/hero.png",
    content: `
AI coding agents are only as good as their evidence. Paste a screenshot of a broken checkout into a chat and the model gets pixels: no stack trace, no failing request, no idea what the user clicked. It will guess — confidently — and you'll spend the next twenty minutes correcting the guesses.

The fix isn't a smarter prompt. It's better evidence. Here's the two-minute setup that hands Claude Code, Cursor, or Windsurf everything a human debugger would want: the session replay, console errors with stack traces, failed network requests, and a millisecond-resolution timeline of what the user actually did.

## Step 1 — Capture the bug (2 clicks)

Install the TraceBug extension for [Chrome](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj) or [Firefox](https://addons.mozilla.org/firefox/addon/tracebug-bug-reports-for-ai/) (free, no account) or add \`tracebug-sdk\` to your app. When a bug happens: start a capture, reproduce it, click capture. TraceBug records the DOM session, console, and network locally — nothing is uploaded anywhere.

## Step 2 — Export one file

Click **Export replay (.html)**. You get a single self-contained file — replay, errors, requests, timeline, environment — that opens offline in any browser. Typically under a megabyte thanks to gzip-compressed DOM events.

## Step 3 — Register the MCP server (once, ever)

\`\`\`
claude mcp add -s user tracebug -- npx -y tracebug mcp
\`\`\`

That's the whole setup. The server runs locally and auto-discovers exports in your Downloads and Desktop folders — no paths to configure. Cursor and VS Code users: the hand-off card in TraceBug shows the equivalent one-liner for each tool.

## What the agent can do now

Your agent gets nine read-only tools, starting with \`list_bug_reports\` and \`get_bug_report\` (which includes a prioritized investigation guide), then \`get_console_errors\`, \`get_network_activity\`, \`get_repro_steps\` and more. It reads the evidence, cross-references your codebase, and starts from the actual failing line instead of a guess.

We ran this exact flow and published the unedited transcript: **five tool calls from crash to root cause**, including the stack trace that named the file and line, and the diagnosis that followed. [Read the real transcript →](/proof)

## No MCP? There's a chat path too

If you just want to paste into a chat window, don't upload the replay file — it's built for browsers and MCP, not context windows. Use **AI report (.html)** or **Download report (.md)** from the More menu instead: a few KB of structured plain text that fits any model's context.

## Why local matters

The whole pipeline — capture, export, MCP server — runs on your machine. Bug reports contain your app's DOM, your network payloads, your users' sessions. With TraceBug that evidence goes from your browser to your disk to your agent, and nowhere else. It's MIT-licensed open source; audit it.
`.trim(),
  },
  {
    slug: "jam-dev-alternatives",
    title: "7 Jam.dev alternatives for bug reporting in 2026 (an honest comparison)",
    description:
      "Jam is a great tool — but it's not the only way to capture browser bugs. A frank tour of BetterBugs, Bird Eats Bug, Marker.io, BugHerd, Userback, Replay.io, and TraceBug: what each is actually for, and when to pick it.",
    date: "2026-07-30",
    readMinutes: 9,
    tag: "Comparisons",
    cover: "/blog/jam-alternatives/hero.jpg",
    content: `
Full disclosure before anything else: I build [TraceBug](https://tracebug.dev), which appears on this list. I'll declare the bias, keep the claims checkable, and tell you when a competitor is genuinely the better pick — because recommending the wrong tool to keep you on my site would be a bad trade for both of us.

Jam.dev earned its popularity honestly. One click, and a bug report with console, network, and a replay lands in a shareable link. If you're evaluating alternatives, it's usually for one of four reasons: **price** (per-seat cloud tools add up), **privacy** (your bug captures contain your app's data, and they're on someone else's servers), **workflow fit** (you want the bug to land in front of an AI coding agent, not a dashboard), or **audience** (your reporters are clients, not QA engineers). Different reasons point at different tools — so instead of a feature table that flattens everything, here's what each tool is actually *for*.

## 1. TraceBug — when the bug's next stop is an AI coding agent

Mine, so judge accordingly. TraceBug captures the same evidence class as Jam — DOM replay, console errors, network requests, screenshots, screen recording — but packages it as **one self-contained .html file on your machine** instead of a cloud link. No account, no upload, no telemetry.

The reason it exists: the bug report's most important reader in 2026 often isn't a human. TraceBug ships a local MCP server (\`npx tracebug mcp\`) so Claude Code, Cursor, or Windsurf can read the full report — replay included — and start fixing. Every report also embeds a **generated Playwright test** that fails while the captured error is still there, so you can check the fix.

![The TraceBug ticket, captured in Firefox — auto-titled with root cause, console, and the failing request](/blog/jam-alternatives/ticket-modal.jpg)

**Pick TraceBug when:** you (or your team) debug with AI agents, you can't ship session data to a third-party cloud, or you want the whole workflow free and open source (MIT).
**Pick something else when:** you need hosted team links and cross-device history today — TraceBug's reports are files you share yourself. ([Full comparison →](/compare/jam-alternative))

## 2. BetterBugs — when you want Jam's model with more capture knobs

BetterBugs is the closest like-for-like Jam alternative: browser extension, cloud workspace, console + network + replay attached to every report, Slack and Jira routing. Its capture options are discoverable and QA-friendly, and teams that live in a shared workspace get exactly that.

**Pick BetterBugs when:** you want the Jam workflow with a different price/feature mix and a hosted team space.
**Pick something else when:** privacy or local-first matters — captures live in their cloud, and sharing needs an account. ([TraceBug vs BetterBugs →](/compare/betterbugs-alternative))

## 3. Bird Eats Bug — when instant replay for non-engineers is the point

Bird Eats Bug pioneered the "your recording already includes the technical data" pitch, and it's still excellent at it. Support and success teams who'd never open DevTools produce reports engineers can act on.

**Pick Bird when:** your reporters are non-technical and a hosted link is how your org shares.
**Pick something else when:** you want the evidence to stay local, or you want the report to feed an agent + a failing test rather than a viewer. ([TraceBug vs Bird Eats Bug →](/compare/bird-eats-bug-alternative))

## 4. Marker.io — when your reporters are clients, not colleagues

Marker.io is really a **client-feedback router** for agencies: reviewers annotate the live site, feedback lands in your PM tool, and status updates flow back to the reporter without them ever seeing Jira. That two-way loop is the product, and nothing else here does it as well.

**Pick Marker.io when:** agencies + client review cycles describe your life.
**Pick something else when:** you need deep technical evidence — an annotated screenshot won't tell your developer (or your agent) which request failed. ([TraceBug vs Marker.io →](/compare/marker-io-alternative))

## 5. BugHerd — when feedback should be pinned to the page like sticky notes

BugHerd's model is spatial: reporters click the broken element, the note pins to it, and everything flows into a kanban board. For visual QA on websites — especially with guest reporters — it's delightfully simple.

**Pick BugHerd when:** the task board *is* your triage process and reporters are non-technical.
**Pick something else when:** the bug is behavioral rather than visual — you'll want the console and network story, not a pin. ([TraceBug vs BugHerd →](/compare/bugherd-alternative))

## 6. Userback — when you're collecting feedback, not just bugs

Userback has grown into a full feedback platform: surveys, feature requests, roadmaps, portals where end users track what they asked for. Bug capture is one feature among many.

**Pick Userback when:** you want one place for *all* user sentiment, of which bugs are a slice.
**Pick something else when:** you specifically need developer-grade bug evidence — that's a different job. ([TraceBug vs Userback →](/compare/userback-alternative))

## 7. Replay.io — when the bug is so gnarly you need time travel

Replay.io is the deepest tool on this list and the least comparable: it records the entire JavaScript runtime, so you can inspect any variable at any point in time, after the fact. For the once-a-quarter impossible bug, nothing else comes close.

**Pick Replay.io when:** you're a developer chasing a non-reproducible runtime bug and you're willing to record in their browser.
**Pick something else when:** you need everyday, twenty-second captures QA can do on any site. ([TraceBug vs Replay.io →](/compare/replay-io-alternative))

## The one question that picks your tool

Ask where the bug report's journey **ends**:

- In a **PM tool, reported by clients** → Marker.io or BugHerd
- In a **team dashboard, shared by link** → Jam, BetterBugs, or Bird Eats Bug
- In a **feedback backlog next to feature requests** → Userback
- In a **time-travel debugging session** → Replay.io
- In front of a **developer or an AI coding agent, with everything needed to fix it** → TraceBug

![After export, TraceBug hands the report straight to Claude Code or Cursor over MCP](/blog/jam-alternatives/ai-handoff.jpg)

If that last line is you, the fastest way to check is not this article: [try the live sandbox](https://tracebug.dev/try.html) — a page with intentional bugs and the real widget running. Capture one, export the .html, and drop it in front of your agent. The whole loop takes under two minutes, costs nothing, and nothing you capture leaves your machine.
`.trim(),
  },
  {
    slug: "give-claude-code-browser-context",
    title: "How to give Claude Code full browser context for a bug (stop typing 300-word descriptions)",
    description:
      "Claude Code can't see your browser. When a UI bug happens, you become its eyes — badly. What coding agents actually need to fix a browser bug, how to assemble it by hand, and how to capture all of it in one click.",
    date: "2026-07-31",
    readMinutes: 7,
    tag: "AI debugging",
    cover: "/blog/claude-code-context/hero.jpg",
    seoTitle: "Give Claude Code Full Browser Context for a Bug",
    seoDescription:
      "Claude Code cannot see your browser. The five things an AI coding agent needs to fix a UI bug, and how to capture them in one click over MCP.",
    updated: "2026-11-11",
    faq: [
      {
        q: "Can Claude Code see my browser?",
        a: "Not by default. Claude Code reads your code and runs commands, but it does not see the console, the network tab or what you clicked. It needs that evidence handed to it, either pasted in by you or through an MCP server that exposes it.",
      },
      {
        q: "What does an AI coding agent need to fix a browser bug?",
        a: "Five things: the console error with its stack trace, the failing network request and its response, the exact sequence of user actions, the state of the page when it broke, and the environment (browser, viewport, URL). With those it can trace the failure to a file and line. Without them it guesses.",
      },
      {
        q: "How do I connect TraceBug to Claude Code?",
        a: "Run claude mcp add -s user tracebug -- npx -y tracebug mcp once in a terminal, then restart Claude Code. The server finds exported reports in your project, Downloads and Desktop folders. On native Windows, put cmd /c before npx.",
      },
      {
        q: "Does TraceBug upload my bug report anywhere?",
        a: "No. The report is one .html file on your machine, and the MCP server is a local process that reads that file from disk. There is no account and no backend.",
      },
      {
        q: "Does this work with Cursor and Windsurf?",
        a: "Yes. Both support MCP. Add the tracebug server to their mcpServers config with the command npx and the arguments -y tracebug mcp, and the agent gets the same tools.",
      },
      {
        q: "How is this different from Chrome DevTools MCP or Playwright MCP?",
        a: "Those give an agent a live browser to drive. TraceBug gives it a recorded report of a bug that already happened, often in someone else's session: a tester, a PM or a customer. They work well together: the report says what went wrong, and the live browser confirms the fix.",
      },
    ],
    content: `
**The short version:** Claude Code cannot see your browser, so it fixes UI bugs from whatever you type. Give it the console error, the failing request, the exact steps, the page state and the environment, and it stops guessing. You can paste those in by hand, or capture them once and let the agent read them over MCP.

Here's a loop every Claude Code and Cursor user knows by heart. A button in your app stops working. You open the agent and type: *"When I click Place Order on checkout, nothing happens. Sometimes there's an error in the console. Can you fix it?"*

The agent — which is genuinely good at code — starts guessing. It greps for the button handler. It asks what the console said. You alt-tab, reproduce the bug, squint at the console, paraphrase the error. It asks about the network tab. Another alt-tab. Fifteen minutes in, you're the world's slowest JSON API between your browser and your agent, and the agent still has a foggy, secondhand picture of what happened.

The problem isn't the agent. **The problem is that your agent can't see the browser.** Everything it knows about the bug arrives through your typing.

## What an agent actually needs

When a human debugs a browser bug, they look at five things almost immediately. Your agent needs exactly the same five — it just can't gather them itself:

1. **The console error, verbatim** — the full text with the stack, not "there was a TypeError somewhere."
2. **The network story** — which request fired, with what payload, and what came back. Half of all "frontend" bugs are a failing API call wearing a UI costume.
3. **The exact action sequence** — what was clicked, in what order, with what typed input. "I clicked around and it broke" is not reproducible.
4. **The DOM state** — what the page actually looked like when it broke, not what the JSX says it should look like.
5. **The environment** — browser, viewport, URL, and route. "Works on my machine" lives in this gap.

Give an agent those five things and something remarkable happens: it stops guessing. It reads the failing request, finds the handler, connects the console stack to a file and line, and proposes a fix grounded in what *actually happened* — usually on the first try.

## The manual way (works today, costs ~10 minutes per bug)

You can assemble this by hand, and if you do nothing else, this checklist will improve your agent sessions immediately:

\`\`\`
1. Reproduce the bug with DevTools open
2. Console tab → right-click the error → Copy → paste as text (never a screenshot)
3. Network tab → find the failing request → Copy → Copy as cURL, plus the response body
4. Write the exact steps: numbered, from a known starting point, with typed values
5. Note browser + URL + viewport
6. Paste all of it into the agent in one message
\`\`\`

This works. It's also ten minutes of secretarial work per bug, you'll skip it when you're in a hurry, and the one detail you omit is reliably the one that mattered.

## The one-click way

This is the exact problem [TraceBug](https://tracebug.dev) exists to solve (disclosure: I build it). The browser extension captures all five evidence types as the bug happens — DOM replay, console, network, action timeline, environment — and packages them into one self-contained \`.html\` file on your machine. Nothing uploads anywhere.

![The captured ticket: auto-titled with the failing request, console, network, and repro timeline attached](/blog/claude-code-context/ticket.jpg)

Then the hand-off, which is the part built specifically for agents: TraceBug ships a local MCP server —

\`\`\`
claude mcp add -s user tracebug -- npx -y tracebug mcp
\`\`\`

— and after that, Claude Code reads the report *directly*. Not a summary you typed: the actual console errors, the actual failed request with its response body, the repro steps, resolved stack frames when source maps are available. One MCP tool, \`get_fix_context\`, hands the agent a fix-starter in a single call: the failing request, the user action that triggered it, and the first error with its top frames.

There's a verification step too: every report embeds a **generated Playwright test** that replays the session. When the capture caught an error, the test fails until that error is gone, and any checks you added for what the page should show fail on a wrong result. The agent runs it, patches the code, runs it again. The fix isn't just "looks plausible" — it's checked against what was captured. ([More on that here](/blog/failing-playwright-test-from-bug-report).)

If you use chat instead of an agent — claude.ai, ChatGPT — don't upload the replay file; it's built for browsers and MCP, not context windows. TraceBug's **AI report (.html)** export is a few KB of structured plain text made exactly for pasting into a chat.

## Try the loop in two minutes

The [live sandbox](https://tracebug.dev/try.html) has a checkout page with intentional bugs and the real widget running. Capture one, export it, and hand it to your agent. The first time Claude fixes a bug from evidence it gathered itself — no typing, no alt-tabbing, no paraphrased stack traces — the 300-word bug description era ends on the spot.

## Keep reading

- [Claude Code setup for the TraceBug MCP server](/docs/mcp/claude-code)
- [Report bugs to Cursor with the evidence attached](/blog/report-bugs-to-cursor)
- [How to write a bug report developers will actually read](/blog/how-to-write-a-bug-report-developers-actually-read)
`.trim(),
  },
  {
    slug: "failing-playwright-test-from-bug-report",
    title: "Turn a bug report into a failing Playwright test — automatically",
    description:
      "A bug report tells you something broke. A failing test proves when it's fixed. How TraceBug generates a runnable Playwright spec from a captured browser session — red while the bug exists, green after the fix — and why that changes AI-assisted debugging.",
    date: "2026-07-31",
    readMinutes: 6,
    tag: "Playwright",
    cover: "/blog/playwright-from-bug/hero.jpg",
    content: `
Every bug fix ends with the same slightly awkward question: *how do we know it's actually fixed?* Usually the answer is "the person who reported it clicked around again and it seemed fine." That's a vibe, not a verification — and with AI agents writing more of our fixes, vibes are not enough. An agent will happily declare victory on a patch that compiles.

There's an old discipline for this: **write a failing test first.** Reproduce the bug as an assertion, watch it fail, fix the code, watch it pass. Almost nobody does it for reported bugs, because translating "the order button doesn't work" into a runnable test is twenty minutes of tedious locator archaeology.

So [TraceBug](https://tracebug.dev) does the translation automatically (disclosure: I build it). Every captured bug report embeds a generated Playwright spec that replays the session and asserts the captured failure is gone.

## What the generated test contains

TraceBug already captured everything a test needs: the exact click/input sequence, the request that failed, the console error that fired. The generator turns that into a spec:

\`\`\`ts
import { test, expect } from '@playwright/test';

// Captured with TraceBug — free, local-first bug reports
// Generated from bug report: "Place order" Action — API POST Returns 404
//
// This test REPRODUCES the captured bug — expect it to FAIL until the bug
// is fixed, then pass. Point BASE_URL at your running dev server.

test('replays the captured session and asserts the failure is gone', async ({ page }) => {
  // ...navigates to the captured route, replays each action in order,
  // then asserts:
  //  - the captured endpoint (POST /api/orders) no longer fails
  //  - the captured console error is no longer thrown
});
\`\`\`

Three details in the generation matter more than they look:

**Locator preference is stability-ordered.** Each replayed action targets \`data-testid\` first, then \`id\`, then \`aria-label\`, then role + accessible name, and only falls back to the captured CSS selector last — so the test survives a refactor better than a recorded macro would.

**The assertions target the captured failure, not a screenshot.** The spec collects failed requests and asserts *the specific endpoint that broke* stops failing, and that the captured console error stops being thrown. It's asserting the bug, not the pixels.

**Redacted input stays redacted.** If the captured session involved sensitive typed values, they arrive in the test as \`TODO\` placeholders with a comment — the capture-time masking carries through to the artifact.

## Why this is bigger with an AI agent in the loop

Hand an agent a bug report and a failing test together, and the debugging session gets a *definition of done*:

1. Agent reads the report over MCP (console, network, replay — [the full-context story](/blog/give-claude-code-browser-context))
2. Agent runs the spec → **red**, reproducing the exact captured failure
3. Agent patches the code
4. Agent runs the spec → **green**

Step 4 is the difference between "the agent says it's fixed" and "the fix is proven against the failure that was actually captured." It also leaves something behind: commit the spec, and this bug has a permanent regression guard in CI. The bug report stops being a disposable artifact and becomes part of the test suite.

## Getting one

Three ways, all free: the **Download failing test (.spec.ts)** item in the ticket's More menu, embedded inside every exported \`.html\` replay, or via the MCP tool \`get_playwright_test\` if your agent wants to fetch it itself. Run it like any spec:

\`\`\`
npx playwright test bug-place-order-404.spec.ts
\`\`\`

The fastest way to see the loop end-to-end: capture a bug on the [live sandbox](https://tracebug.dev/try.html) — it has intentional bugs for exactly this — export the test, and watch it fail for the right reason. Then fix the sandbox's bug if you like. The test will tell you when you're done, which is more than most bug reports ever did.
`.trim(),
  },
  {
    slug: "betterbugs-alternatives",
    title: "6 BetterBugs alternatives for bug capture in 2026 (picked by workflow, not features)",
    description:
      "BetterBugs is a capable Jam-style capture tool — but the right alternative depends on where your bug reports end up: a team dashboard, a client's PM tool, or an AI coding agent. An honest tour of Jam, Bird Eats Bug, Marker.io, BugHerd, Userback, and TraceBug.",
    date: "2026-07-30",
    readMinutes: 7,
    tag: "Comparisons",
    cover: "/blog/betterbugs-alternatives/hero.jpg",
    content: `
Disclosure first: I build [TraceBug](https://tracebug.dev), which is on this list. Bias declared; claims kept checkable; each tool gets an honest "pick it when."

BetterBugs sits in the same family as Jam.dev: a browser extension that captures screenshots and recordings with console and network logs attached, feeding a cloud workspace with Slack and Jira routing. If it's not quite fitting, the useful question isn't "what has more features" — it's **where do your bug reports end up?** Different destinations, different winners.

## 1. Jam.dev — the category's default

The most polished version of the capture-to-cloud-link workflow, with a mature extension and broad integrations. If you're leaving BetterBugs but staying in the same model — hosted links, team workspace — Jam is the obvious candidate. Trade-offs are the model's, not the product's: captures live in their cloud, and the free tier has limits. ([I've written a full tour of the Jam alternatives here](/blog/jam-dev-alternatives).)

**Pick Jam when:** you want the smoothest hosted capture-and-share loop.

## 2. TraceBug — when the report's destination is an AI coding agent

Mine. Same evidence class — DOM replay, console, network, screenshots, screen recording — but the output is **one self-contained .html file on your machine**, not a cloud link. No account, no upload, free and open source (MIT).

The differentiators are about what happens *after* capture: a local MCP server lets Claude Code or Cursor read the report directly and start fixing, and every report embeds a [generated Playwright test](/blog/failing-playwright-test-from-bug-report) to check the fix against the captured failure. If your bugs end up in front of an agent — or your compliance posture can't accept session data on third-party servers — this is the fit. If you need hosted team links today, it isn't (yet): reports are files you share yourself. ([Full comparison →](/compare/betterbugs-alternative))

**Pick TraceBug when:** AI-agent debugging or local-first privacy is the point.

## 3. Bird Eats Bug — when non-engineers do the reporting

The friendliest capture flow for support and success teams: hit record, and the technical data rides along invisibly. Reports arrive as hosted links engineers can actually act on. Cloud-based, per-seat. ([Comparison →](/compare/bird-eats-bug-alternative))

**Pick Bird when:** your reporters would never open DevTools and hosted links are how your org shares.

## 4. Marker.io — when reporters are clients

A different job entirely: website feedback from *clients* routed into your PM tool, with status flowing back to them automatically. Agencies live on this loop. It won't give a developer (or an agent) deep technical evidence — that's not its job. ([Comparison →](/compare/marker-io-alternative))

**Pick Marker.io when:** agency + client review cycles describe your week.

## 5. BugHerd — when feedback belongs pinned to the page

Reporters click the broken element; the note pins to it; everything lands on a kanban board. Wonderfully simple for visual QA with guest reporters. Behavioral bugs — where the story is in the console and network — need a different tool. ([Comparison →](/compare/bugherd-alternative))

**Pick BugHerd when:** the task board is your triage process.

## 6. Userback — when bugs are one slice of all feedback

A full feedback platform — surveys, feature requests, roadmaps, user portals — where bug capture is one feature among many. If you want a single system for everything users tell you, that breadth is the appeal; if you want developer-grade bug evidence, it's the compromise. ([Comparison →](/compare/userback-alternative))

**Pick Userback when:** you're consolidating all user sentiment in one place.

## The routing table

- Reports end in a **hosted team workspace** → Jam or Bird Eats Bug
- Reports come **from clients into your PM tool** → Marker.io or BugHerd
- Reports live **next to feature requests and surveys** → Userback
- Reports land **in front of a developer or AI agent with everything needed to fix them** → [TraceBug](https://tracebug.dev/try.html)

Whichever you pick, insist on one thing: the report must let its reader reproduce the bug on the first try. That property — not the logo on the tool — is what gets bugs fixed.
`.trim(),
  },
  {
    slug: "report-bugs-to-cursor",
    title: "How to report bugs to Cursor so it fixes them on the first try",
    description:
      "Cursor is brilliant at code and blind to your browser. The difference between a five-round guessing session and a first-try fix is what you paste into that first message. Here's what works — manually, and with one click.",
    date: "2026-08-01",
    readMinutes: 6,
    tag: "AI debugging",
    cover: "/blog/report-bugs-to-cursor/hero.jpg",
    content: `
Cursor has read your entire repo. It knows your components, your API routes, your naming conventions. And the moment a browser bug appears, all of that goes to waste — because the one thing Cursor *can't* read is what just happened in your browser.

So the session starts like this: *"the checkout button is broken."* Cursor, blind, does the only thing it can: pattern-matches on your code. It finds three plausible suspects, rewrites one, and asks you to try again. It's not hallucinating out of malice — it's debugging with no evidence, which is what we'd call guessing if a human did it.

## The first message decides the whole session

There's a sharp asymmetry in agent debugging sessions: **context added in the first message is worth five times the same context added in message six.** By message six, the agent has already committed to a theory and generated code around it. Front-load the evidence and the theory forms around reality instead.

For a browser bug, the first message needs five things — the same five a human debugger checks first:

- the console error, **as text, with the stack**
- the network request that failed, with its response body
- the exact click/input sequence that triggered it
- what the DOM actually showed
- browser, URL, and route

## The manual version

Paste this shape into Cursor and watch the difference:

\`\`\`
Bug: clicking "Place order" does nothing on /checkout

Steps: logged in → added item → applied coupon "SAVE20" → clicked Place order
Console: TypeError: Cannot read properties of undefined (reading 'status')
         at OrderSummary (OrderSummary.tsx:42)
Network: POST /api/orders → 404 (response: {"error":"route not found"})
Env: Chrome 150, /checkout?step=payment, viewport 1280x800
\`\`\`

With that, Cursor doesn't grep-and-guess. It goes to \`OrderSummary.tsx:42\`, sees the code expects a response the 404 never delivered, and fixes both the missing route handling and the unguarded property access. First try. The evidence did the aiming; the agent did the coding.

## The one-click version

Assembling that block by hand takes ten minutes you won't spend when it's the fourth bug of the day. [TraceBug](https://tracebug.dev) (disclosure: I build it) captures all five evidence types automatically — DOM replay, console, network, action timeline, environment — into one local \`.html\` file, and hands it to Cursor through a local MCP server:

\`\`\`
Add to .cursor/mcp.json:
{"mcpServers":{"tracebug":{"command":"npx","args":["-y","tracebug","mcp"]}}}
\`\`\`

![After export, the hand-off card gives you the exact prompt to paste into Cursor](/blog/report-bugs-to-cursor/handoff.jpg)

From then on the workflow is: capture the bug → export → paste the generated one-line prompt into Cursor. The agent calls \`get_bug_report\` and \`get_fix_context\` itself and reads the *actual* evidence — not your summary of it. Nothing uploads anywhere; the MCP server reads the file from your own disk.

Two extras that specifically suit Cursor's strengths: the report resolves minified stack frames through your source maps when available, so the agent lands on real files and lines — and it embeds a [generated Playwright test](/blog/failing-playwright-test-from-bug-report), so Cursor can check the fix instead of just asserting it.

## Try it on a real bug

The [live sandbox](https://tracebug.dev/try.html) has intentional bugs and the real capture widget. Break the checkout, capture it, hand the file to Cursor, and compare the session to your last "the button is broken" conversation. More on the general pattern: [how to give Claude Code full browser context](/blog/give-claude-code-browser-context) — everything there applies to Cursor identically.
`.trim(),
  },
  {
    slug: "debug-react-bugs-with-ai",
    title: "Debugging React bugs with AI: why your agent guesses, and how to make it stop",
    description:
      "React's most common bugs — undefined props, stale state, effects firing at the wrong time — are exactly the ones AI agents struggle to fix from a description alone. What each bug class needs as evidence, and how to capture it.",
    date: "2026-08-01",
    readMinutes: 7,
    tag: "React",
    cover: "/blog/debug-react-bugs-with-ai/hero.jpg",
    content: `
Ask an AI agent to fix a React bug from a one-line description and you'll usually get a very confident rewrite of the wrong thing. Not because the model is bad at React — it's arguably better-read in React than any of us — but because React's most common bugs are *runtime* bugs, and the agent only sees your *code*.

The gap between "what the code says" and "what actually happened at runtime" is precisely where React bugs live. Here are the four classes that dominate real apps, and what each one needs as evidence before an agent can fix it rather than guess at it.

## 1. The undefined-property TypeError

*"Cannot read properties of undefined (reading 'status')"* — the most common React crash in existence. The code renders \`order.status\`; somewhere upstream, \`order\` arrived undefined.

**What the agent needs:** the stack (which component, which line) *plus the network story*. Nine times out of ten the undefined traces back to an API response that wasn't what the code expected — an error object instead of data, an empty 200, a 404 the fetch never checked. Without the network evidence, the agent's fix is a defensive \`?.\` that hides the bug. With it, the agent fixes the *cause*: the failed request and the missing error path.

## 2. State that doesn't update (or updates one render late)

The classic stale-closure family: a click handler reads old state, a callback captures a variable from three renders ago, a list doesn't re-render after a mutation because the reference didn't change.

**What the agent needs:** the *exact action sequence with timing*. "Clicked Add, then immediately clicked Save, and the count showed the old value" is diagnosable — the agent can trace which closure captured what and when. "The count is sometimes wrong" is not. This is where a captured click-by-click timeline beats any prose description a human will realistically write.

## 3. Effects firing at the wrong time

Double-fetches from an effect, a subscription that outlives its component, an infinite render loop from an unstable dependency. The code *looks* right; the sequence of executions is wrong.

**What the agent needs:** the console and network in *chronological order* interleaved with user actions. Two identical fetches four milliseconds apart tell an agent "unstable dependency or missing cleanup" instantly. The order of events IS the evidence — which is why a screenshot, which flattens time, rarely helps with this class.

## 4. "It renders wrong" (hydration mismatches, conditional-render gaps)

The state was fine, the data was fine, and the DOM is still wrong: a hydration warning, a component that vanished, a modal that rendered behind the page.

**What the agent needs:** the actual DOM at the failure moment — not the JSX, which describes intent, but what React actually committed. A DOM replay lets the agent inspect the real element tree, classes, and inline styles at the exact broken frame.

## Capturing all four evidence types at once

You could gather each of these by hand per bug class — or capture everything, every time. That's the approach [TraceBug](https://tracebug.dev) takes (disclosure: I build it): a browser extension that records the DOM replay, console, network, and action timeline together, packaged as one local \`.html\` file your agent reads over a local MCP server. It works with any framework — React, Next.js, Vue, Svelte, plain HTML — because it captures at the browser level, not through React internals.

The React-specific payoff is that the four bug classes above stop needing different workflows. Undefined prop? The failing request is in the report. Stale state? The action timeline is in the report. Effect storm? The chronological console/network feed is in the report. Wrong render? The DOM replay is in the report. Capture once; the evidence for whichever class it turns out to be is already there — plus a [generated Playwright test](/blog/failing-playwright-test-from-bug-report) so the agent can check the fix.

The [live sandbox](https://tracebug.dev/try.html) has an intentional TypeError of exactly the class-1 variety waiting for you. Capture it, hand it to [Claude Code](/blog/give-claude-code-browser-context) or [Cursor](/blog/report-bugs-to-cursor), and watch the difference evidence makes.
`.trim(),
  },
  {
    slug: "qa-bug-reporting-ai",
    title: "The QA workflow where your bug reports get fixed by AI (before standup)",
    description:
      "QA captures the bug once, with everything attached. The developer's AI agent reads it and starts fixing. A practical workflow for QA teams working with AI-assisted developers — including Sentry mode, the arm-once-capture-all-day trick.",
    date: "2026-08-01",
    readMinutes: 7,
    tag: "QA",
    cover: "/blog/qa-bug-reporting-ai/hero.jpg",
    content: `
Something changed on the developer side of the bug-report handoff, and most QA workflows haven't caught up with it yet: **the first reader of your bug report is increasingly an AI coding agent.** The developer receives your ticket, opens Claude Code or Cursor, and pastes your report in. Whatever you wrote is now the agent's entire knowledge of the bug.

This raises the bar and lowers it at the same time. Lowers it: you no longer need to write beautiful prose — agents don't care about prose. Raises it: agents are *ruthlessly* literal about missing evidence. A human developer fills gaps with intuition ("she probably means the staging env"). An agent fills gaps with guesses, and the fix comes back wrong. Which means the QA report that gets bugs fixed in 2026 is the one that's **complete**, not the one that's well-written.

## What "complete" means now

For an agent to fix a browser bug on the first pass, the report needs: the console error as text, the failing network request with its response, the exact click-by-click steps, the DOM state at the failure, and the environment. Writing all of that by hand for every bug is a part-time job — which is exactly why it doesn't happen, and why tickets bounce back with questions.

The practical answer is to stop *writing* reports and start *capturing* them. [TraceBug](https://tracebug.dev) (disclosure: I build it) is a free browser extension built around that idea: click Capture, reproduce the bug, and everything — DOM replay, console, network, screenshots, your steps — lands in one ticket you review and export. No account; nothing uploads; works on any site including staging environments behind logins.

## The Sentry-mode trick: arm once, capture all day

Here's the workflow detail that changes daily QA life. You don't know when the bug will happen — so recording on demand means the bug you just saw is already gone.

TraceBug's rolling mode fixes the timing problem: start one recording at the beginning of your test session and leave it running. It keeps a rolling buffer — bounded, not an ever-growing file — and when a bug appears, you snapshot **that moment** into a ticket and keep going. One arm-up in the morning; every bug of the day captured with full evidence, none of them requiring you to reproduce anything twice.

Each ticket gets your human layer on top: annotated screenshots (arrows, highlights, blur for sensitive data), a typed title and steps, priority. The evidence is automatic; the judgment is yours.

## The handoff that makes developers love QA

Export options map to wherever your team lives — GitHub issue, Jira, Linear, or the self-contained \`.html\` replay file. Two things in the export matter specifically for AI-assisted teams:

**The replay file is agent-readable.** The developer's agent reads it over a local MCP server — actual console errors, actual failed requests, your exact steps — instead of a paraphrase. Your capture becomes the agent's evidence, unfiltered.

**Reports with captured actions embed a failing Playwright test.** Generated from your captured session, it fails while your bug exists and passes when it's fixed. You've not only reported the bug — you've shipped the verification for it. When the fix lands, the test tells everyone it's real. ([How that works →](/blog/failing-playwright-test-from-bug-report))

The result, on teams that run this loop: QA captures at 4:50pm, the developer's agent reads it at 9am, and the fix — checked against your captured test — is in review before standup. The bounce-back questions ("what browser? can you get the console?") disappear, because the answers were captured before anyone thought to ask.

## Try the loop without installing anything on your app

The [live sandbox](https://tracebug.dev/try.html) is a checkout page with intentional bugs. Run the workflow end to end: arm a session, trigger the coupon bug, snapshot it, annotate, export. Ten minutes, and you'll know whether this fits your team. The extension is free and open source — and if your compliance team asks where the data goes, the answer that makes that meeting short is: nowhere. It stays on your machine.
`.trim(),
  },
];

/** All posts, newest first. Async so a future backend swap is signature-compatible. */
export async function getAllPosts(): Promise<BlogPost[]> {
  return [...POSTS].sort((a, b) => b.date.localeCompare(a.date));
}

/** One post by slug, or null. */
export async function getPostBySlug(slug: string): Promise<BlogPost | null> {
  return POSTS.find((p) => p.slug === slug) ?? null;
}
