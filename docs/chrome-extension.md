# Chrome Extension

The TraceBug Chrome Extension lets non-developers (QA, PMs, support) capture bugs on **any website** — no code changes required.

## Install from Chrome Web Store

**[Install TraceBug](https://chromewebstore.google.com/detail/fdemmibikigigkfjngclmdheeajhdgaj)** — one-click, works immediately.

## Browser Compatibility

| Browser | Supported | How to install |
|---------|-----------|----------------|
| Chrome  | Yes | Chrome Web Store |
| Edge    | Yes | Chrome Web Store (Edge runs Chrome extensions) |
| Brave   | Yes | Chrome Web Store |
| Opera   | Yes | Install "Install Chrome Extensions" add-on first, then Chrome Web Store |
| Firefox | Yes (128+) | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/tracebug-bug-reports-for-ai/) |
| Safari  | No | Use the npm SDK |

## Install from Source (Developers)

```bash
git clone https://github.com/prashantsinghmangat/tracebug-ai
cd tracebug-ai && npm install && npm run build
```

Then in `chrome://extensions/`:
1. Enable **Developer mode** (top-right)
2. Click **Load unpacked** → select `tracebug-extension/`

After code changes, run `npm run build` and click the **reload** icon on the TraceBug card.

## Usage

The extension popup lists its actions in this order:

| Action | What it does |
|--------|--------------|
| **Audit this page** (first, largest) | Runs every Site Audit check on the current page and opens the audit panel docked beside it: a 0–100 score, findings with fixes, Locate, Copy for AI and Export report. The arrow opens the four scans (All checks, Auto Review, Accessibility Audit, Performance & SEO). Never clicks or types; reads robots.txt and sitemap.xml and loads the page once more, hidden, at phone width. Guide: [site-audit.md](site-audit.md). |
| **Capture Screenshot** | One-shot capture of the current viewport. Opens the ticket modal directly with the screenshot attached. |
| **Capture Bug** | Starts an events-only capture — console, network, your clicks and an interactive DOM replay. No screen-share dialog opens. A floating HUD shows the capture timer plus Screenshot, Draw, Blur (droplet icon — click an element to blur it, click again to unblur), and Stop. |
| **Tickets** | Opens the dashboard panel on the current page. |
| **Inspect** | DevTools-style inspection: hover shows a box-model highlight + computed-style tooltip; click attaches the element with its full style evidence (typography, colors as hex, box model, WCAG contrast) to the report as an `inspect` annotation. |

The audit's accessibility engine (axe-core) ships inside the extension and is
injected only into the tab you audit, only when you run an audit. The on-page
toolbar also has an **Audit** button that opens the same panel.

### ⚙ Record options

A collapsible panel below the Capture Bug button — options persist per user and flow popup → background → content script → `prepareRecording()`.

- **Record video too** — on by default in Chrome, where the **Tab** mode below records with no share picker; off by default in Firefox (no Tab mode), so a first capture there never opens a screen-share picker. Turn it on to also ask your browser to share a tab, window or screen; a microphone row appears alongside it to include audio. A **Tab | Desktop** switch picks the mode. **Tab** (the default on Chrome, unless you picked Desktop) records the current tab with no share picker and no prompt — open TraceBug from its toolbar icon on that tab, then Start. **Desktop** uses the browser's own share picker, for a window or your whole screen. If Tab can't run — Chrome refuses the page (it only allows a tab TraceBug was opened on, and asks again after you move to another site) or its one-time recording link expired — TraceBug records through the share picker instead and says which. Firefox has no tab-capture API, so it shows Desktop only.
- **Start delay** — none, **3 s**, or **5 s**, with an on-page 3-2-1 countdown overlay before recording rolls.
- **Blur before recording** — arms the element-level blur tool *before* capture starts: click elements to blur/unblur, then a floating **"● Start recording / Cancel"** bar (with **Undo** for the last blur) begins the recording with the redaction applied from the very first frame. Cancel clears the blurs.

### 🛡 Redaction rules

A collapsible panel for app-specific PII the built-in token patterns can't know about:

- **Sensitive field names** — comma/newline separated; matches form fields, storage keys, URL params, and JSON keys in captured data (`email` also covers `customer_email`).
- **Mask patterns** — one regex per line, case-insensitive. Masked in console
  output, network response bodies, error text and the DOM replay. **Not** applied
  to URLs, storage values, or screenshots and video — URLs and storage keys are
  matched by *field name* instead (the box above), and images are never scanned.

Rules are validated on save, synced across your browsers via `chrome.storage.sync`, and applied **live** — even to a page that's already recording. Same engine as the SDK's [`redact` config](configuration.md#redact); the content script hands them to the page-world SDK via `<html data-tb-redact>`.

### Capture flow

1. Click **Capture Bug**. No screen-share dialog appears: TraceBug records the console, the network, your clicks and an interactive **DOM replay**. (Optionally set a start delay or blur-first in **⚙ Record options**.)
2. Reproduce the bug. The HUD timer ticks; use **Draw** to highlight elements, or the droplet **Blur** button to click-blur sensitive elements (the element's text is masked in the DOM replay).
3. Click **Stop** in the HUD.
4. The ticket modal opens with the replay, screenshots, console, network, and action chips all populated. Fill in title/description and export as HTML, GitHub issue, Jira ticket, Linear issue, or Slack message.

The capture follows you across pages. If it spans more than one, the DOM replay covers the page you finished on — the console, network and action timeline cover all of them.

#### Adding a screen recording

Every capture always records the console, the network, your clicks and an interactive DOM replay. Turn on **Record video too** in Record options to also capture the pixels. Screen recording was paused for 1.11/1.11.1 and is back as of 1.11.2 — if you had the option on from before, your setting was kept and came back on its own.

**macOS:** screen recording needs your browser ticked under **System Settings → Privacy & Security → Screen Recording**, and the browser has to be quit and reopened afterwards. If it isn't, TraceBug says so and offers to capture without video instead — your browser reports an OS refusal the same way it reports you closing the dialog, so TraceBug reads the error text to tell them apart.

### Per-tab indicator

The toolbar icon shows a green **ON** badge while TraceBug is injected in the current tab, and switches to a red **REC** badge while a capture is actively running on that tab — so the icon alone tells you something is being recorded, even if the on-page HUD is scrolled out of view. Both clear automatically when you reload the page or stop the capture.

### Home (2.0)

The popup's house icon, the toolbar's **Saved tickets** button or **Save Ticket** open **Home**: every ticket saved
in this browser, from every site, with its recording. Open one for Console, Network, Actions and the Agent tab.

- **Create issue** opens the Create panel on your default tracker (GitHub, Linear or Jira); the issue's link then
  shows on the ticket.
- **Share link** makes a secret GitHub Gist with the ticket's `.html` replay ([integrations.md](integrations.md#share-link-home-from-200)).
- **Import agent fixes…** (Captures) reads the `tracebug-fixes.json` your coding agent's MCP `mark_fixed` wrote and
  moves those tickets to **Dev done** with the agent's note ([mcp.md](mcp.md)); then **Verify fixes** replays the tests
  linked to them and gives each ticket one result ([saved-tests.md](saved-tests.md#3b-verify-fixes-replay-every-test-linked-to-the-fixed-tickets-chrome-and-edge)).
- **Report a problem** sends TraceBug feedback as a GitHub issue or an email you send yourself, with scrubbed
  diagnostics shown first.
- **Record test** (popup) records a flow and saves it as a test on Stop; **Save as test** turns a ticket into one,
  and a ticket's **Tests** section links tests to it; **Tests** lists them, and **Replay** runs one again in a new
  tab after a fix (Chrome and Edge). Guide: [saved-tests.md](saved-tests.md).
- **Usage** backs up and restores every ticket; **Connections** manages trackers and the coding-agent setup lines.

## How It Works

Manifest V3 architecture with four extension contexts as of 1.11.2 (three while screen recording was paused, in 1.11/1.11.1):

```
Popup ──sendMessage──▶ Background (service worker)
                         │
                         ├─ chrome.scripting.executeScript ─▶ Content script (page tab)
                         │                                          │
                         │                                          └─ CustomEvent ─▶ SDK (page main world)
                         │
                         └─ provider sends (GitHub / Linear / Slack / AI), behind a confirmation window
```

**Why do provider calls run here?** The SDK runs in the host page's main world, so anything it holds
is readable by the site under test. Tokens live in `chrome.storage.local` and never reach the page:
the worker makes the call and shows you what it is about to send first.

**A fourth context, restored in 1.11.2:** screen recording runs in an **offscreen document**, because
service workers can't hold a `MediaStream` and get killed when idle; the offscreen document keeps a
recording alive across page reloads, navigation and tab switches. It was paused for 1.11/1.11.1 — see
`docs-internal/plans/done/video-1.11.1.md`.

**Why proxy storage through the background?** `chrome.runtime.sendMessage` silently truncates responses larger than ~10 MB. A 30-second recording's base64 dataUrl is several MB, so we keep it out of IPC entirely: the recorder writes to storage, content-script reads from storage, page receives the bytes via a CustomEvent (in-process, no size limit).

## Permissions

Rebuilt from `tracebug-extension/build/manifest.base.json`. Site access is optional and asked for later, in
context. Since 2.0.0 the Chrome and Edge build also includes `debugger` for Replay, which Chrome only allows at
install, so installing or updating shows its warning.

Required:

| Permission | Why |
|-----------|-----|
| `activeTab` | Act on the tab you are looking at, from your own click on the popup or the shortcut |
| `storage` | Remember your options, your redaction rules and your saved tickets |
| `unlimitedStorage` | A report with a replay or a video can exceed the default storage quota. It is stored only on your device |
| `scripting` | Inject the TraceBug SDK into the page when you start a capture |
| `alarms` | Cancel an unanswered send-confirmation window after two minutes |
| `offscreen` | Host the optional screen recording ("Record video too") so it survives moving between pages |
| `debugger` | Chrome and Edge only (2.0.0+): **Replay** a saved test. Used only while a replay you started runs, on the tab that replay opens; Chrome shows "TraceBug started debugging this browser" meanwhile, on every tab (Chrome's own notice; it can't be limited to one tab), though TraceBug attaches only to the Replay tab and detaches when the run ends. Not in the Firefox build |
| `tabCapture` | Record the current tab in **Tab** mode with no browser share picker (`chrome.tabCapture.getMediaStreamId`). Chrome shows it at install as "Read and change all your data on all websites". Chrome only, and only for a tab you opened TraceBug on |

Optional host permissions — **not requested at install**, asked for only at the moment they are
needed, and the extension degrades gracefully if you decline:

| Origin | Asked when |
|---|---|
| `<all_urls>` | Never requested as a whole since 1.11.2 — the popup's "Keep capturing across sites" row is gone, because a capture ends when you leave its site either way. It stays declared so the settings page can ask for **one** host when you point Ollama at an address other than `localhost`/`127.0.0.1`. Granted all-sites access in an earlier version? Settings shows it with a Remove button |
| `https://api.github.com/*` | You save a GitHub token in TraceBug settings |
| `https://api.linear.app/*` | You save a Linear key |
| `https://hooks.slack.com/*` | You save a Slack webhook (this one also lets TraceBug read Slack's real reply instead of guessing) |
| Your Jira site (e.g. `https://your-team.atlassian.net/*`) | You save Jira in settings: that one site only, covered by the optional `<all_urls>` (no extra declaration) |
| `https://api.openai.com/*`, `https://api.anthropic.com/*` | You save an AI key for that provider |
| `http://localhost/*`, `http://127.0.0.1/*` | You point the AI debugger at a local model (Ollama) |

Why `tabCapture` is required rather than optional (it was optional in 1.11.3–1.11.4): Chrome
issues a tab stream id only for a tab the extension was opened on *while it already held*
`tabCapture`. A permission granted from the popup therefore could never record the tab it was
granted on — that tab kept showing the share picker. Jam and BetterBugs declare it required for
the same reason. The Firefox build doesn't include it (no tab-capture API there).

Not present, and deliberately so: **`tabs`** (removed in 1.10.1 — it caused the "Read your browsing
history" warning). `tabCapture` does not need `tabs` and does not cause that warning.

Capture data stays in `chrome.storage.local` and the page's `localStorage`. **Nothing goes to TraceBug.** You choose what's sent to GitHub, Linear, Jira, Slack or your AI provider, and every send asks you first. Where you already granted access to a site you capture on, TraceBug also starts listening for errors before the page's own scripts run, in the captured tab only. See the [privacy policy](https://tracebug.dev/privacy).

## Files

```
tracebug-extension/
├── manifest.json       # Extension config (Manifest V3)
├── background.js       # Service worker — SDK injection, provider sends, storage proxy
├── content-script.js   # Bridge between extension contexts and the page SDK
├── page-support.js     # Classifies restricted pages (webstore, PDF, file://)
├── diagnostics.js      # Copy-diagnostics report + the scrubber that keeps it private
├── secret-migration.js # Deletes pre-1.11 page-stored tokens (never imports them)
├── tracebug-init.js    # Page-context bootstrapper (talks only to __TraceBugExtension)
├── tracebug-sdk-ext.js # Auto-built IIFE bundle, own global window.__TraceBugExtension (DO NOT EDIT)
├── popup.html          # Four-action popup
├── popup.js            # Popup logic, Record options, "What's new" card
├── options.html / .js  # TraceBug settings — tokens and API keys live here
├── welcome.html / .js  # Bundled first-run page (no remote assets)
├── player.html / .js   # CSP-proof replay iframe
├── offscreen.html / .js # Hosts the MediaRecorder for screen recording (restored in 1.11.2)
├── styles.css          # Popup styles
└── icons/              # 16 / 48 / 128 px extension icons
```

`tracebug-sdk.js` is auto-generated by `npm run build`. Do not edit it manually.
