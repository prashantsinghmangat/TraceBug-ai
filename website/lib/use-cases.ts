// Landing pages, one per search cluster (SEO audit 2026-12-03): what people
// type ("jira bug report chrome extension", "github issue from browser") and
// what TraceBug actually does for it. Every claim here must match
// docs/integrations.md and the extension; nothing aspirational.
// Rendered by components/UseCasePage.tsx; each URL has a tiny page.tsx.

export interface UseCase {
  slug: string;
  /** <title>, ≤ ~60 chars before " | TraceBug". */
  metaTitle: string;
  metaDescription: string;
  /** Breadcrumb / eyebrow label. */
  label: string;
  h1: string;
  intro: string;
  steps: { title: string; body: string }[];
  sections: { h2: string; paras?: string[]; bullets?: string[] }[];
  faq: { q: string; a: string }[];
  related: { href: string; label: string }[];
}

const EVIDENCE =
  "A replay of the session, console errors with stack traces, failed network requests, every click and input as numbered repro steps, the browser and screen size, and screenshots.";

export const USE_CASES: Record<string, UseCase> = {
  "github-issue-from-browser": {
    slug: "github-issue-from-browser",
    metaTitle: "Create a GitHub Issue from the Browser, with the Bug Attached",
    metaDescription:
      "Capture a browser bug and file it as a GitHub issue in two clicks: repro steps, console errors, failed requests and environment written for you. Free extension, no backend.",
    label: "GitHub issues",
    h1: "Create a GitHub issue from the browser, with the bug already written up",
    intro:
      "Reproduce the bug once with TraceBug running. It writes the GitHub issue for you: the repro steps, the console errors, the failed requests and the environment. Pick the repository, press Create. The call goes straight from your browser to GitHub; there is no TraceBug server in between.",
    steps: [
      { title: "Capture", body: "Click the TraceBug icon → Capture Bug (or Alt+B) and reproduce the bug. Stop when you're done." },
      { title: "Send to GitHub", body: "In Chrome, sign in once on GitHub's own page and install the TraceBug GitHub App on the repositories you choose. No token to create. On Firefox, paste a fine-grained personal access token." },
      { title: "Create", body: "Pick the repository, labels, assignee and milestone (remembered per site), check the title and body, then Create issue. The issue opens in a new tab." },
    ],
    sections: [
      {
        h2: "What lands in the issue",
        paras: [
          "A title from the bug, then the steps to reproduce in order, the console errors with their stack traces, the requests that failed with their status codes, and the browser, OS and viewport. A developer can read it without asking \"what did you click?\"",
          "GitHub's API can't attach files, so the issue says what was captured and never claims an attachment. After Create, Copy screenshot puts the screenshot on your clipboard to paste into a comment, and the full .html replay stays on your machine to share if needed.",
        ],
      },
      {
        h2: "Why not just open GitHub and type?",
        bullets: [
          "The evidence is captured, not remembered: the exact failing request, not \"the save button doesn't work\".",
          "Secrets are masked as they're captured: passwords, tokens, card numbers and secret URL parameters.",
          "A retry after a dropped connection finds the issue it already filed instead of creating a duplicate.",
          "The same report can go to your AI coding agent over MCP, so the issue and the fix start from the same evidence.",
        ],
      },
    ],
    faq: [
      { q: "Does TraceBug need access to all my repositories?", a: "No. In Chrome you install the TraceBug GitHub App only on the repositories you pick; it files issues only there. With a token, it can reach what the token allows: a fine-grained token with Issues read and write on the repositories you choose is enough." },
      { q: "Does my bug data go through a TraceBug server?", a: "No. TraceBug has no backend. The issue is created by a call from your browser to api.github.com." },
      { q: "Does it work with GitHub Enterprise Server?", a: "Not yet. TraceBug files issues on github.com." },
      { q: "Is it free?", a: "Yes. The extension is free and open source (MIT), and bug capture needs no TraceBug account." },
    ],
    related: [
      { href: "/blog/browser-bug-to-github-issue", label: "From a browser bug to a GitHub issue in two clicks" },
      { href: "/jira-bug-report", label: "Jira bug reports" },
      { href: "/linear-bug-report", label: "Linear bug reports" },
      { href: "/claude-code-bug-reports", label: "Let Claude Code fix the issue" },
    ],
  },

  "jira-bug-report": {
    slug: "jira-bug-report",
    metaTitle: "Jira Bug Report Extension: Screenshots, Console and Network Logs",
    metaDescription:
      "File a Jira bug report from the browser with repro steps, console and network logs, screenshots inline and the replay attached. Jira Cloud and Data Center, your own API token.",
    label: "Jira",
    h1: "Jira bug reports with the screenshots, logs and replay already attached",
    intro:
      "TraceBug records the bug while you reproduce it, then files it on your own Jira site in Jira's formatting: steps to reproduce, console errors, failed requests, environment, screenshots shown inline and the .html replay attached. Jira Cloud and Data Center 8+.",
    steps: [
      { title: "Connect once", body: "Settings → Integrations → Jira → Connect. Enter your site (your-team.atlassian.net or a Data Center address), your Atlassian email and an API token. The browser asks for access to that one site; the token is checked before it's saved." },
      { title: "Capture the bug", body: "Capture Bug (Alt+B), reproduce it, Stop. Turn on Events + Video if you want a screen recording too." },
      { title: "Send to Jira", body: "Pick the project, issue type (Bug first), priority, assignee and labels. Picks are remembered per site, so the next bug from the same app is two clicks." },
    ],
    sections: [
      {
        h2: "What the Jira issue contains",
        paras: [EVIDENCE, "Screenshots show inline in the description and the self-contained .html replay is attached (10 MB per file, 30 MB per issue), so whoever picks up the ticket can replay the session offline."],
      },
      {
        h2: "Built for QA teams that live in Jira",
        bullets: [
          "No copy-pasting console output or HAR files into the ticket.",
          "Fields the project's create screen doesn't have are left out and named; a required field TraceBug can't fill shows Jira's own message and an Open in Jira button.",
          "A retry after a dropped connection finds the issue it already filed instead of filing it twice.",
          "Not connected? Copy for Jira copies the same report as Jira markup to paste anywhere.",
        ],
      },
    ],
    faq: [
      { q: "Why an API token and not \"Sign in with Atlassian\"?", a: "Atlassian's app sign-in needs a client secret kept on a server, and TraceBug has no server. Your token stays in the extension's storage on your machine; the site you're testing never sees it." },
      { q: "Does it work with Jira Data Center?", a: "Yes, Data Center 8 and later: leave the email empty and paste a personal access token." },
      { q: "Is a TraceBug account needed?", a: "No. Bug capture and Send to Jira need no TraceBug account, and nothing passes through a TraceBug server." },
      { q: "Which version has Send to Jira?", a: "Send to Jira arrives in TraceBug 2.0.0. Earlier versions offer Copy for Jira (Jira markup)." },
    ],
    related: [
      { href: "/github-issue-from-browser", label: "GitHub issues from the browser" },
      { href: "/linear-bug-report", label: "Linear bug reports" },
      { href: "/blog/jira-bug-report-template", label: "A Jira bug report template, field by field" },
      { href: "/qa-bug-reporting-tool", label: "TraceBug for QA testing" },
      { href: "/blog/how-to-write-a-bug-report-developers-actually-read", label: "How to write a bug report developers read" },
    ],
  },

  "linear-bug-report": {
    slug: "linear-bug-report",
    metaTitle: "Linear Bug Reports from the Browser, Repro Steps Included",
    metaDescription:
      "Create a Linear issue from any web page with the repro steps, console errors and failed requests written for you. Free browser extension, your own Linear API key, no backend.",
    label: "Linear",
    h1: "Linear bug reports, written from what actually happened in the browser",
    intro:
      "Capture the bug, then Send to Linear. TraceBug writes the issue from the captured session: the steps to reproduce, the console errors, the failed requests and the environment. The issue's link stays on the saved ticket in TraceBug Home.",
    steps: [
      { title: "Connect Linear", body: "Settings → Integrations → Linear → Use an API key, and paste a personal API key from Linear → Settings → API. It's checked with Linear before it's saved." },
      { title: "Capture", body: "Capture Bug (Alt+B), reproduce the bug, Stop." },
      { title: "Send to Linear", body: "Pick the team (remembered per site), check the text, Create issue." },
    ],
    sections: [
      { h2: "What goes into the Linear issue", paras: ["The same text a GitHub issue gets: the bug as the title, numbered steps to reproduce, console errors with stack traces, failed requests with their status, and the browser, OS and viewport. " + "The full replay stays in one offline .html file you can share or hand to an AI agent."] },
      {
        h2: "Why teams use it",
        bullets: [
          "Engineers get a reproducible issue instead of \"it broke on checkout\".",
          "Passwords, tokens and card numbers are masked as they're captured.",
          "Each issue gets an id before it's sent, so a retry never creates a second one.",
          "The call goes from your browser to Linear; there is no TraceBug server in the path.",
        ],
      },
    ],
    faq: [
      { q: "Is there a one-click Linear sign-in?", a: "Linear's sign-in is built into the extension and turns on once TraceBug's Linear app is registered. Until then, connect with a personal API key; it works the same way." },
      { q: "Where is my API key stored?", a: "In the extension's own storage on your machine. The site you're testing can't read it." },
      { q: "Is it free?", a: "Yes. Free and open source (MIT); no TraceBug account needed to capture or send." },
    ],
    related: [
      { href: "/github-issue-from-browser", label: "GitHub issues from the browser" },
      { href: "/jira-bug-report", label: "Jira bug reports" },
      { href: "/screen-recording-bug-report", label: "Screen recording for bug reports" },
    ],
  },

  "screen-recording-bug-report": {
    slug: "screen-recording-bug-report",
    metaTitle: "Screen Recording for Bug Reports, with Console and Network Logs",
    metaDescription:
      "Record your screen for a bug report and get the console errors, network requests and repro steps alongside the video. Tab recording without the share dialog. Free, nothing uploaded.",
    label: "Screen recording",
    h1: "Screen recording for bug reports, with the console and network logs beside it",
    intro:
      "A video shows what happened; it doesn't show why. TraceBug records the screen and, at the same time, the console errors, the network requests and every click and input, so the developer gets the video and the evidence in one report.",
    steps: [
      { title: "Turn on video", body: "In the popup, set Capture Bug to Events + Video. Tab mode records the current tab with no \"Choose what to share\" dialog (Chrome); Desktop mode records any window or screen." },
      { title: "Record and narrate", body: "Reproduce the bug. Narrate with your microphone if you like, and blur sensitive areas before you start." },
      { title: "Stop and share", body: "Trim the recording, then export one .html report or send it to GitHub, Jira or Linear." },
    ],
    sections: [
      {
        h2: "Video plus the evidence a video can't show",
        paras: [EVIDENCE, "Even without video, the DOM replay rebuilds the session from the page itself, so most bugs need no recording at all."],
      },
      {
        h2: "Private by default",
        bullets: [
          "Recordings stay on your machine; nothing is uploaded to TraceBug.",
          "Blur any element before or during a recording.",
          "Recordings run up to 10 minutes, and a recording that stops by itself says why.",
          "On Firefox, recording goes through Firefox's own screen-share prompt (Firefox has no tab-capture API).",
        ],
      },
    ],
    faq: [
      { q: "Do I need to record video for every bug?", a: "No. Events-only capture already gives a replay of the page, the console, the network and the steps. Turn video on for visual or timing bugs." },
      { q: "Where are recordings stored?", a: "In your browser, with the saved ticket, and inside the exported report. Nothing goes to a TraceBug server." },
      { q: "Is it free?", a: "Yes, free and open source (MIT)." },
    ],
    related: [
      { href: "/blog/record-browser-tab-without-share-dialog", label: "Record a tab without Chrome's share dialog" },
      { href: "/blog/what-is-session-replay", label: "What is session replay?" },
      { href: "/compare/jam-alternative", label: "TraceBug vs Jam" },
    ],
  },

  "qa-bug-reporting-tool": {
    slug: "qa-bug-reporting-tool",
    metaTitle: "Bug Reporting Tool for QA Testing: Repro Steps Written for You",
    metaDescription:
      "A free bug reporting tool for manual and exploratory QA testing: captures repro steps, console and network logs, screenshots and video, then files GitHub, Jira or Linear issues.",
    label: "QA testing",
    h1: "A bug reporting tool for QA testers that writes the repro steps for you",
    intro:
      "Manual and exploratory testing finds the bug; writing it up takes longer than finding it. TraceBug records the session while you test and turns it into a report a developer can reproduce, then files it in the tracker your team uses.",
    steps: [
      { title: "Test as usual", body: "Press Alt+B and keep testing. TraceBug records clicks, typing, navigation, console output and network requests." },
      { title: "Review the ticket", body: "Stop, and the ticket is already filled: steps, errors, failed requests, environment. Annotate a screenshot or let \"Write it for me\" draft the title and expected/actual result." },
      { title: "File it", body: "Send to GitHub, Jira or Linear, or export one .html replay to attach anywhere. Saved tickets live in TraceBug Home with statuses." },
    ],
    sections: [
      {
        h2: "Everything a developer asks for, captured once",
        paras: [EVIDENCE],
      },
      {
        h2: "Also in the box",
        bullets: [
          "Site Audit: a 0–100 score for accessibility (axe-core WCAG), layout, phone width, speed and SEO, each finding with where it is and how to fix it.",
          "A failing Playwright test generated from the repro steps, so the fix can be verified.",
          "Home: every saved ticket from every site, searchable, with backup and restore. All local.",
          "Developers can hand the report to an AI coding agent over a local MCP server.",
        ],
      },
    ],
    faq: [
      { q: "Does the team need accounts?", a: "No. Bug capture needs no account and nothing is uploaded. Site Audit asks for a free account (just an email) after 3 audits." },
      { q: "Which browsers?", a: "Chrome, Edge, Brave and other Chromium browsers, and Firefox 128 and later." },
      { q: "Can testers without the extension report bugs?", a: "Developers can add the npm SDK (tracebug-sdk) to their own app to get the same capture inside it." },
    ],
    related: [
      { href: "/jira-bug-report", label: "Jira bug reports" },
      { href: "/blog/qa-bug-reporting-ai", label: "The QA workflow where bug reports get fixed by AI" },
      { href: "/docs/playwright", label: "Playwright tests from bugs" },
      { href: "/compare/frontend-bug-reporting-tool", label: "Automated frontend bug reporting" },
    ],
  },
};
