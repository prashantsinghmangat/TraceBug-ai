# Code map — jump here instead of grepping

Entry points in the files too big to read whole, by **symbol name + approximate line**. Search the
name, not the number. If an entry is >~50 lines off, or a symbol moved or was renamed, fix it here in
the same step.

## src/ui/quick-bug.ts (~4,000) — the ticket modal

- `showQuickBugCapture` ~L270 → `_openModal` ~L503 is the whole modal; everything to ~L2045 is inside it.
- Tabs, all pure string→HTML: `_buildInfoTab` ~L2254 · `_buildConsoleTab` ~L2412 · `_buildNetworkTab` ~L2480 · `_buildActionsTab` ~L2586 · `_buildAITab` ~L2648 · `_buildConsoleFeed` ~L2380 · `_syncConsoleFeedToTimestamp` ~L2345 (shared with the scrubber).
- Drafts `_loadDraft`/`_saveDraft`/`_clearDraft` ~L2151–2175 · `_estimateHtmlExportBytes` ~L415 (the size badge) · `_fileViaTracker` ~L2080 · `showAIConfigModal` ~L2808 · `showSettingsPointerModal` ~L2771.
- Export actions are listeners at ~L1294–1400 (`export-replay`, `export-spec`, `export-zip`).

## src/dashboard.ts (~2,450) — the in-page panel

- `mountDashboard` ~L77 · `renderPanel` ~L269 · `_createSessionCard` ~L396 · `showNoteDialog` ~L1121 · `showVoiceDialog` ~L1188 (the **voice** recorder, not video).
- `renderSessionDetail` ~L473 runs to ~L1120 — the single biggest block in the file.
- `buildTextReport` ~L1319 · `buildHtmlReport` ~L1371 · `renderAnnotationList` ~L1701 · `_showAnnotationEditorImpl` ~L1984 · `initAnnotationCanvas` ~L2125.

## src/index.ts (~2,270) — the SDK class, mostly a public API surface

- `init` ~L303 + helpers ~L394–560 (`_validateConfig`, `_buildEmit`, `_startCollectors`, `_mountDashboardIfEnabled`, `_restoreVideoSessionOnInit`) · `_startActiveSession` ~L614 / `_endActiveSession` ~L751.
- **Captures:** `startEventsCapture` ~L1219 / `stopEventsCapture` ~L1276 (the popup's default path) · `startVideoRecording` ~L1318 / `stopVideoRecording` ~L1388 · `prepareRecording` ~L1052 · `_reportCaptureBlocked` ~L1309.
- Everything from ~L1450 down is thin public getters (plan, report, modes). Rarely the right place to edit.

## src/exporters/html-template.ts (~1,840) — the exported .html

- `BundlePayload` ~L12 is the contract between `html-replay.ts` and the viewer — read it first.
- `buildReplayHtml` ~L148 — the document, incl. the Replay heading ~L193 and `pagePath` ~L312.
- `REPLAY_CSS` ~L336 and `REPLAY_RUNTIME` ~L720 are two template-string constants and **~1,500 of the
  file's 1,840 lines**. The viewer's own scrubber/console/network code lives inside `REPLAY_RUNTIME` —
  grep within it, don't read it.

## tracebug-extension/background.js (~2,120) — the service worker

- `seedRecordOptsDefault` ~L83 and the `onInstalled` listener ~L107 (record-options default; see STATE.md).
- MV3 durability: `persistState` ~L250 · `maybeApplyUpdate` ~L281 · `SESSION_STATE_KEY` ~L246.
- Injection: `injectBridge` ~L367 · `injectPageWorld` ~L404 · `injectSDK` ~L485 · `handleComboAction` ~L551.
- Health `pingTab` ~L429 / `ensureAlive` ~L455 · `tabs.onUpdated` ~L639 · offscreen lifecycle `ensureOffscreenDocument` ~L1274+.
- Shortcut: `boundQuickCaptureShortcut` ~L790 · `flashActionError` ~L819 · `commands.onCommand` ~L882.
- `runtime.onMessage` ~L918 is one long dispatcher — see the verb table.

## The rest over 800 lines

- **compact-toolbar.ts (~1,290)** — `mountCompactToolbar` ~L86 · `_toggleSessionTracking` ~L478 · `_toggleRecording` ~L556 · `_showRecordPreflight` ~L651 · `_openOrRefreshTicket` ~L780 · `_initDrag` ~L1132 · `_convertToFab` ~L1239. **Only** consumer of the capture `onStatus` callback.
- **video-recorder.ts (~1,030)** — `isExtensionContext` ~L163 picks the transport · wire formats ~L59 · sync getters ~L169–264 · `scheduleDurationCap` ~L117 · mic functions (`hasMicrophoneTrack`/`isMicrophoneMuted`/`setMicrophoneMuted`, forward to offscreen via `tb:rec:mic-mute` in extension mode) ~L284–311.
- **draw-mode.ts (~885)** — `activateDrawMode` ~L56 · `_drawShape` ~L644 · `_redrawAllRegions` ~L705 · `_showCommentInput` ~L774. Programmatic API only; its `ephemeralMs` path is no longer used by the HUD.
- **Screenshot editor** `src/ui/screenshot-editor.ts` `openScreenshotEditor` (vector shapes in image px, SVG while editing, `_paint` onto a full-size canvas on Save/Download/Copy; pixelate via `_pixelate`). `dashboard.ts` `showAnnotationEditor` is now a thin wrapper. e2e `screenshot-editor` (`e2e:shot-editor`).
- **Ticket Info tab** `quick-bug.ts` `_buildInfoTab` + `_infoSection` (essentials, then collapsed sections). Description read view `src/ui/md-view.ts` `renderMarkdownView` (escapes first). e2e `ticket-view`.
- **Ticket video trim** `src/ui/video-trim.ts`: `mountTrimBar` (handles, range-locked playback), `cutVideo` (re-records the kept range: `captureStream`/`mozCaptureStream` → MediaRecorder, real time), pure `clampTrim`/`trimComments`. Mounted in `quick-bug.ts` (search "── Trim"), swaps the page recording via `video-recorder.ts` `replaceLastVideoRecording` (page memory only). Tests `tests/video-trim.test.ts`, e2e `video-trim` (UI, extension) + `video-cut` (the cut, Firefox + installed Chrome/Edge — bundled Chromium can't encode in a page).
- **Draw while recording** `src/ui/annotate-toolbar.ts` (~680): `openAnnotateToolbar`/`closeAnnotateToolbar`/`setAnnotateTool`, opened by `recording-hud.ts` annotate button. SVG layers `#tracebug-annot-layer` (recorded) + `#tracebug-annot-live` (rrweb-blocked, `rrweb-recorder.ts`), surface in `#tracebug-root`. Pure rules (shortcuts, arrow, smoothing) `src/annotate-geometry.ts` → `tests/annotate-geometry.test.ts`; e2e `e2e/annotate-toolbar.e2e.mjs` (Chromium + Firefox, `e2e:annotate` in `check.mjs --full`).

## Smaller areas the next work touches (read these files whole; they're short)

- **Masked regions (PRIV-7)** `src/mask-regions.ts`: `MASK_SELECTOR` (`.tb-mask, .tb-block, [data-tb-mask]`),
  `isInMaskedRegion` (crosses shadow roots), `unmaskedText` (masked parts → `[masked]`), `installCaptureMask` /
  `maskForCapture` (solid boxes via adopted sheet; self-contained, sent to the page by Replay through
  `captureMaskOnExpression` in `src/replay/worker.ts`). Used by `collectors.ts` (clicks, `isSensitiveElement`),
  `checks.ts`, `inspect-mode.ts`, `element-annotate.ts`, `screenshot.ts` + `region-screenshot.ts` (live page or
  html2canvas `onclone`; no image if the mask did not take), `replay-masking.ts`, `rrweb-recorder.ts`
  (`MASKED_MEDIA_SELECTOR`), `replay/page-fns.ts` (inline copy of the selector), `background.js` failure shot.
  Tests `tests/mask-regions.test.ts`; pixels `e2e/mask-capture.e2e.mjs` (`e2e:mask`).
  Video fails closed: `hasMaskedRegions` / `watchMaskedRegions` → `video-recorder.ts` (`armMaskWatch`, `dropMaskedVideo`,
  end reason `masked` + `MASKED_VIDEO_TEXT` in `recording-end.ts`; `tb:rec:discard` in offscreen/worker/content
  script); `index.ts` `prepareRecording` falls back to a capture without video. Tests `tests/video-mask-policy.test.ts`,
  `e2e/ext-video-mask.e2e.mjs` (`e2e:video-mask`).

- **Tracker connect + Create panel (Phase 13, ADR 010).** Worker bundle entry `src/providers/worker.ts` (tsup →
  `tracebug-provider-api.js`) re-exports: `api.ts` (HTTP adapters, `ProviderHttpError` carries `status`,
  `parseJsonOrThrow`) · `oauth.ts` (PKCE `createPkcePair`/`buildAuthorizeUrl`/`parseRedirect`/`exchangeCode`,
  device flow `requestDeviceCode`/`pollDeviceToken` — ONE poll, the window drives the loop; `refreshTokens`) ·
  `auth-store.ts` (`resolveAuth`, `withTrackerAuth` = refresh <60 s left, 401 → one refresh → `ReconnectNeededError`;
  falls back to pasted tokens; `describeAuth` is the only view a UI gets) · `trackers.ts` (`TrackerAdapter`:
  `connect`/`whoAmI`/`listContainers`/`listFields`/`createIssue`; `github`, `linear`; `isTrustedIssueUrl`) ·
  `oauth-clients.ts` (public client IDs, `TODO_OWNER_CLIENT_ID` = Connect hidden).
  Worker: `background.js` section "Tracker connect + the Create panel" (`handleTrackerUi`, `createViaAdapter`,
  `trackerStatusList`, `connectTracker`, `pollTrackerConnect`, `disconnectTracker`, `oauthUiSupported` = manifest
  declares optional `identity`; Firefox build strips it). Bridge: `provider-bridge.js` `validateExtensionPageSender`,
  `validateChoice`, `TRACKER_UI_VERBS`. UI: `confirm-send.js` "Create panel" (`startPanel`, `selectTracker`,
  `loadContainers`, `loadFields` (seq-guarded), `collectChoice`; field picks live in ONE state, `panel.picks`, via
  `panel-fields.js` `initialPicks`/`toggle`/`choiceFields` — tests `tests/panel-fields.test.ts`; repo suggestions
  `renderSuggest`/`wireSuggest` (panel's own listbox `#containerSuggest`, the datalist is data only); copy
  `copyText`/`clipboardBlocked`; Download links `showDownloads`; B11 `askReplace`/`onSwitchSignIn`/`disconnectNote`),
  `options.js` "Tracker accounts" (`renderTrackerAccounts`). Panel frame `allow="clipboard-write *"` in
  `content-script.js` `mountCreatePanel` (the dynamic src origin ≠ the loaded extension origin, so `'src'` blocked all writes).
  **One GitHub connection (B11):** `auth-store.ts` `extraGitHubConnection`; worker `enforceOneGitHub` (every
  tracker UI call), `dropGitHubToken`, `disconnectGitHub` (→ `removed: "signin"|"token"`, `revokeUrl` =
  settings/apps/authorizations, `tokenUrl`). Device flow: `tb:tracker:connect` with `open:false` → page copies the
  code → `tb:tracker:connect-show` opens GitHub's window. App installed nowhere → `continueToInstall` sends that window
  to the install page (`installing` on the poll answer). Install window closes on `setup_action` (`onInstallTabUrl`).
  **Docked panel (pass 2):** `content-script.js` `mountCreatePanel`/`dockCreatePanel` (tab in `.tb-qb-tabstrip`, frame
  over `.tb-qb-right`, `data-tb-docked` on the modal); ticket button redraw `_refreshPrimarySend` (quick-bug.ts).
  Issue text: GitHub `issueTitle(report, true)`/`issueBody` (one footer, `issueFooterMarkdown`); Linear passes
  `legacyText` (frozen) — tests `tests/github-issue-text.test.ts`.
  **Integrations hub (step 5):** status model `src/providers/integration-status.ts` (`summarizeIntegrations`,
  `pageIntegrationHint`; in the worker bundle) → worker `integrationSummary` / `pageIntegrationHintNow` (status
  answer `summary`, TB_HOST_ACCESS `integrations`), default key `tb_tracker_default_v1` (`tb:tracker:set-primary`).
  UI `integrations-hub.js` + `.css` (`mount(container, {mode, handoff, tokenPath, onSummary})`: tabs, rows, roving
  grid, dialog) mounted by `popup.js` `initIntegrations` (header `#intBtn`, `#hubView`) only. **Theme:** `tb-theme.css` (tokens + base rules;
  coral `--accent`/`--primary`; linked first by options, popup + signin (`styles.css` aliases old names), welcome,
  confirm-send, create-issue, offscreen; player stays dark; in-page ticket `--tb-*` mirrors it by hand in `src/theme.ts` + `tracebug-injected-styles.css`, and the export `src/exporters/html-template.ts` `REPLAY_CSS`, kept equal by `tests/theme-parity.test.ts`). **Settings (S1
  "Sidebar sections", 2026-11-24):** `options.html` sidebar `.nav-item[data-section]` + one `.section` at a time
  (`options.js` `sectionOf`/`showSection`, hash: `#integrations` `#ai` `#recording` (`#mic` too) `#privacy`
  `#help`; `#account` → Home). Integrations: `#connectedList` rows `.tracker-acct[data-tracker]` (`.acct-line`,
  `.acct-default`, `.acct-status`, state word `#ghPill`/`#lnPill`, ⋯ `.menu-btn` + `.menu` with `.acct-reconnect`
  `.acct-manage` `.acct-to-token` `.acct-switch` `.acct-disconnect`), Slack `#slRow`; `#addCard` `.add-tile`
  `.tile-connect`; `layoutIntegrations` (rows vs tiles, `#navIntCount`). `<dialog id="connectDialog">` with `.pane`s
  (`github-choose`/`-signin`/`-token`, `linear`, `slack`; `openConnect`, `showPane`, `startSignIn`,
  `connectFromOptions`); `<dialog id="disconnectDialog">` (`openDisconnect`, `disconnectWords`); results in
  `#intStatus` (`.revoke-link`). `#intGlobal` Preferences (`.pref-row`s). `renderTrackerAccounts`,
  `renderDefaultTracker` (+ `.default-pill`), `flashSaved`, `saveTrackerSecret` (via `tb:tracker:save-token`), hand-offs
  `#integrations:connect=<id>` (dialog, Sign in focused) / `:token=<id>`. Screenshots: `docs-internal/design/settings-ui/shots.mjs`. Ticket: `quick-bug.ts`
  `_primaryTarget`/`_sendButtonHtml`/`_primarySendHtml` (ONE button `[data-tb-split-main]` in `[data-tb-send-split]`, tooltip + dot + Alt+↓; no ▾ since U1/U2), logos `src/ui/brand-logos.ts` (copy in the hub JS).
  Tests `tests/integration-status.test.ts`, e2e `e2e/ext-integrations-hub.e2e.mjs` (`e2e:hub`).
  **GitHub hardening (first release):** `src/providers/api.ts` `githubSpecialError` / `GitHubSsoError` /
  `GitHubRateLimitError` / `isGitHubPageUrl`; `trackers.ts` `ghFetch` (SSO partial notes, `ssoLinks`),
  `toContainers` (`unavailable`), `containerAccessible`, `checkTrackerSecret`; worker `tb:tracker:open-sso`,
  `onInstallTabUrl` (`setup_action`), `tb:panel:screenshot`; panel `showSso`, `unavailableReason`, `copyShot`;
  issue body `src/github-issue.ts` `generateGitHubIssue(report, { filed })`. Tests `tests/github-hardening.test.ts`,
  `tests/github-issue-body.test.ts`, `tests/tracker-auth-store.test.ts`, e2e `ext-panel-connect` leg D.
  `connectableTrackers()` rides on the `TB_HOST_ACCESS` answer so the page offers "Send to GitHub" before any
  sign-in. GitHub App repos: `trackers.ts` `github.listContainers` walks `/user/installations` for OAuth tokens.
  **Jira (token path, PLAN-jira.md):** `trackers.ts` section "Jira" (`jira` adapter, `normalizeJiraSite`,
  `jiraHostPattern`, `jiraAuthHeader` Basic/Bearer, `capJiraWiki`, `jiraDescription` + marker, `JiraRequestError`
  (`openUrl`), `uploadJiraFiles`, `checkJiraSecret`), `trackerHosts`/`jiraSiteHost` (the saved site replaces
  `apiHosts`; worker `trackerHostsFor`), `isTrustedIssueUrl(t, url, integrations)`. Secret `tb_integrations_v1.jira`
  `{site,email?,token,project?}`; auth-store `tokenExtras` puts site/email on `ResolvedAuth`. Worker
  `saveJiraToken`, `jiraDisplay` (status `site`/`siteHost`/`email`), `jiraOpenUrlOf`, `capTrackerPayload` (wiki).
  Page body: `tracker-client.ts` `jiraIssueWiki` → payload `wiki` (bridge OPTIONAL + content-script
  `rebuildProviderPayload`). Settings `options.js` "Jira: site + email + token" (`jiraPatternOf`, `saveJira`,
  `prefillJira`), pane `data-pane="jira"`. Panel `openJiraSettings`, `issueHostsFor`, `showOpenInJira`; field kinds
  `text` + `required` (`panel-fields.js`, `renderField`). Ticket `_jiraSendable`, `data-action="jira-send"`. Home
  `createTarget`/`uploadAttachments`; store `cleanIssue` (Jira `/browse/KEY-N`). Tests `tests/tracker-jira.test.ts`;
  e2e `e2e/ext-jira.e2e.mjs` (`e2e:jira`), Jira leg in `ext-firefox-token-path`.
  **2.0 gaps (PLAN-2.0-gaps.md):** early capture B — worker `syncEarlyRegistration` (on every `persistState`,
  ids `tb-early-main`/`tb-early-gate`), `tracebug-extension/early-capture-gate.js` (asks `tb:early:mine`), stub's
  `tracebug-early-off` listener · agent fixes (ADR 012) — `src/agent-fixes.ts`, MCP `toolMarkFixed` (cli/mcp-server.ts),
  Home `fixesControl`/`importFixes` (app.ts) · `npx tracebug check` — `cli/check.ts`, bin.ts `runCheck` · AI writer —
  `src/ai/ticket-writer.ts` (prompt/parse), llm-client `writeTicket`, ext-rpc `localAiViaBridge`, bridge verb
  `tb:ai:local` + LLM `task: "write"`, worker `runLocalAi` (LanguageModel), `api.ts` `WRITER_SYSTEM_PROMPT`, ticket
  `[data-action="ai-write"]` · Report a problem — Home `#help` `renderHelp` (sections.ts), `src/home/report-problem.ts`,
  `diagnostics.js` on home.html · Share link — `trackers.ts` `createSecretGist`, worker `homeShareGist`
  (`tb:home:share-gist`), Home `askShare`/`shareGist` · demo guide — `website/public/try.html` `#guide`
  (gate `e2e:demo-guide`) · Linear unfrozen — `issueTitle`/`issueBody` one style; store `cleanIssue` Linear links ·
  recording end reasons — `src/recording-end.ts`, offscreen `_endReason`, video-recorder `takeLastEndReason`, index
  `_handleAutoStop` toast · audit benchmark — `e2e/audit-benchmark.e2e.mjs`, `e2e/fixtures/audit-bench/answers.json`.
  Tests `tests/tracker-{oauth,auth-store,adapters}.test.ts`; e2e `e2e/ext-tracker-create.e2e.mjs` (`e2e:tracker`,
  token path) and `e2e/ext-github-connect.e2e.mjs` (`e2e:github-connect`, device flow) stub GitHub with
  `context.route`, which reaches the worker's fetches but NOT tabs the extension opens.

- **Scanner** `src/scanner/` (~660 total): `index.ts` `scan()` runs detectors in parallel → `Issue[]` in
  memory; detectors in `detectors/` (`a11y.ts` axe, `broken-images`, `mixed-content`, `session-data`,
  `frustration`). `Issue` type: `src/types.ts` ~L577. UI: `src/ui/issues-panel.ts`. Public API
  `TraceBug.scanPage()` in `index.ts`. **Site Audit plan:** `docs-internal/research/site-audit-quality-plan.md`.
- **Audit core** `src/audit/` (pure, no DOM): `fingerprint.ts` `auditFingerprint`/`normalizeSelector` · `run.ts`
  `buildAuditRun` (caps, redaction, `MAX_*` limits) · `compare.ts` `compareAudits` (generic) · `types.ts` audit types,
  dependency-free because the CLI imports them (`src/types.ts` re-exports, `AuditRun = AuditRunOf<Issue>`).
  `last-run.ts` (saved last run per page + scan, `sessionStorage` `tracebug_audit_last_v1`; `getLastAuditRun` falls back to it;
  panel `showAuditPanel(root, scan, { showLast })`, `_scoreDelta` → `.tb-au-delta`) · `score.ts` (`scoreAudit`, `SCORE_EXPLANATION`; stored by run.ts) · `wcag.ts` (criteria names, `wcagFromAxeTags`) ·
  `contrast.ts` (`suggestTextColor`) · `fixes.ts` (`DEFAULT_FIXES`, applied in `buildAuditRun`) · `prompt.ts` · seo.ts also `socialTagFindings`, `structuredDataFindings`, `robotsAllows`, `detectCrawlFindings` (fetches /robots.txt, /sitemap.xml) · performance.ts `imageWeightFindings`; `detectors/mobile.ts` (phone width: hidden 390px iframe, `toMobileFindings`, `scrollableNotFocusable`; ui.ts checks take a `doc`);
  (`buildAuditFixPrompt`, the panel's Copy for AI). Noise filters: `evidence.ts` `isVisuallyHidden`, ui.ts overlap hit-test,
  keyboard.ts `detectOutlineRemoved` (cross-rule replacement), a11y.ts `labelInNameHolds`, index.ts `isDevHost`.
  Tests: `tests/audit-core.test.ts`, `audit-score.test.ts`, `audit-keyboard.test.ts`, `audit-seo.test.ts`, `audit-mcp.test.ts`.
- **Audit engine** `src/audit/index.ts` `runAudit()` (categories, limitations) → detectors in `src/audit/detectors/`:
  `a11y.ts` (axe, `loadAxe` falls back to `window.axe`) · `ui.ts` (layout) · `performance.ts` (Performance timeline,
  category `metrics`) · `keyboard.ts` (Tab order + focus styles) · `seo.ts` (page tags) · `evidence.ts`. Scan menu:
  `AUDIT_SCANS` in `src/audit/types.ts` → `runAudit({ scan })`; panel scan bar `markScan`; popup `#auditMenu`. Export: `src/audit/export.ts` `exportAuditReport` →
  `HtmlReplayOptions.audit` → `payload.audit`; viewer Audit tab in `html-template.ts` (search "Audit tab").
  SDK API `runAudit`/`getLastAudit`/`compareAudits` next to `scanPage` in `src/index.ts`. e2e `e2e/site-audit.e2e.mjs`.
- **Audit in the extension**: popup `btnAudit` → `runCombo("TB_RUN_AUDIT")` → `background.js` `handleComboAction` +
  `injectAxe` (`vendor/axe.min.js`, copied by `build/build-ext.mjs`) → `content-script.js` → `tracebug-init.js` case
  "audit" → `showAuditPanel` (`src/ui/audit-panel.ts`: docked panel, `locate` highlight, `placePanel` beside the
  toolbar). Toolbar `#tracebug-toolbar-audit-btn` (`compact-toolbar.ts`) → `toggleAuditPanel` → `ensureAxe` →
  `tracebug-request-axe` → content-script → `TB_LOAD_AXE` → `injectAxe`. e2e `e2e/ext-site-audit.e2e.mjs`.
- **MCP audit tools** `cli/audit-tools.ts`: `toolGetAudit` · `toolGetFinding` + `searchHints` · `toolCompareAudits` ·
  `UNTRUSTED_NOTE`; registered in `TOOL_DEFINITIONS`/`callTool` of `mcp-server.ts`. Manual agent loop:
  `e2e/audit-agent-loop.mjs` + `e2e/mcp-call.mjs` (call any tool on the built `dist/bin.mjs`).
- **MCP server** `cli/mcp-server.ts` (~950): `ReportPayload` ~L23 · file discovery `collectReports` ~L173 ·
  tools `toolGetBugReport` … `toolGetFixContext` ~L376–600 · `TOOL_DEFINITIONS` ~L620 · `handleMessage` ~L805.
- **Agent prompts** `src/exporters/agent-workflow.ts` (all workflow text + `CLAUDE_MCP_ADD`);
  chat/MCP prompts `src/exporters/ai-prompt.ts`.
- **Theme** `src/theme.ts`: `DARK_THEME`/`LIGHT_THEME` tokens · `injectTheme` · `applyThemeToRoot`
  (called by `mountDashboard`). Export viewer has its own tokens in `html-template.ts` `REPLAY_CSS`.
- **Release** `scripts/release-sheet.mjs` → `docs-internal/release/sheets/<ver>.md` (keeps newest 10) ·
  `scripts/check.mjs` gates · `scripts/check-versions.mjs` version surfaces.
- **Marketing images** `e2e/marketing-screenshots.mjs` → `assets/screenshots/product/`; frames and
  banners under `assets/source/` (index `assets/README.md`).

## Message verbs — where each one is handled

| Verb family | Sent by | Handled in |
|---|---|---|
| `TB_CAPTURE_NOW`, `TB_START_RECORDING`, `TB_VIEW_TICKETS`, `TB_INSPECT` | popup, `commands` | `background.js` ~L1036 → `handleComboAction` ~L551 → `content-script.js` ~L656–700 |
| `TB_PING` | worker health check | `content-script.js` ~L721 |
| `TB_HOST_ACCESS` / `TB_HOST_ACCESS_CHANGED` | content script / worker | `background.js` ~L1006 · `content-script.js` ~L220 |
| `TB_DISABLE_TAB` | in-page toolbar ✕ | `background.js` ~L1016 |
| `TB_OPEN_OPTIONS` | popup, in-page pointers | `background.js` ~L1075 |
| `tb:rec:*` | page SDK ↔ offscreen | `background.js` ~L1222 relay; `started` ~L1131, `persist` ~L1149, `handleRecordingMessage` (start/stop side effects) ~L1380; `live` (first real data, offscreen `markLive`) fans out with `started` → page `tracebug-rec-live` → `isVideoLive()` (HUD "Starting…") |
| `tb:tickets:*` | page SDK (own site) · Home/player/options (all sites) | `background.js` `handleTicketMessage` ~L3349 → `ticket-store.js` |
| `tb:audits:record` · `tb:audits:list`/`delete` | page SDK via content-script relay (own site, add only) · Home/player/options | `background.js` `handleAuditLogMessage` |
| `tb:home:create-issue` | `home.html` only | `background.js` `homeCreateIssue` ~L3263 → `queueConfirmation` (confirm window) |
| `tb:provider:send`, `tb:llm:analyze` | page SDK | `background.js` ~L1228 → `provider-bridge.js` → `tracebug-provider-api.js` |
| `tb:confirm:get`, `tb:confirm:decide` | `confirm-send.html` | `background.js` ~L1236, ~L1249 |
| Attachments (Linear, step 4): page `quick-bug.ts` `_trackerAttachments` → `ext-rpc` `sendTrackerViaBridge(…, attachments)` → content-script `rebuildProviderPayload` → bridge `validateAttachments` → worker keeps bytes in `chrome.storage.local` `tb_send_attach_<id>` (deleted by `dropPending`) → `trackers.ts` `uploadLinearFiles` (origin allowlist `LINEAR_UPLOAD_ORIGINS`, empty until confirmed) + `linearDescription` | — | `background.js` `loadAttachments` / `createViaAdapter` |
| `tb:panel:hello/create/cancel` (in-page panel frame, nonce-bound) · `tb:panel:fallback` (content script) · port `tb-panel:<id>` | `create-issue.html` (runs `confirm-send.js` in EMBED mode), mounted by `content-script.js` `mountCreatePanel` | `background.js` `handlePanelMessage` / `panelRequestFor` / `boundPanelFor` |
| `tb:confirm:create` (Create panel: result/error back to the window; marker + duplicate check) | `confirm-send.html` | `background.js` `createFromPanel` |
| `tb:tracker:*` (status, containers, fields, connect, connect-poll, connect-show, disconnect, set-default, set-primary); device page: `openDevicePage` (popup, tab fallback) / `pollTrackerConnect` (token = only success signal) / `onDevicePopupClosed` (flag only); GitHub App per build: `build/github-apps.json` + `build/github-app-swap.mjs` (`build-ext.mjs --store`) | `confirm-send.html`, `options.html`, `welcome.html`, `popup.html` only | `background.js` `handleTrackerUi`; page helper `tracker-connect.js` |

## Storage keys — which store, and who owns them

- **Page `localStorage`** (`tracebug_*`, readable by the host site — never secrets). `src/storage.ts`
  ~L6–155 owns `tracebug_sessions`, `_active_session`, `_active_capture_mode`,
  `_events_capture_started`, `_storage_stats`. Also `_last_bug_draft`, `_toolbar_pos`, `_theme_pref`,
  `_replay_theme`, `_plan`, `_user`, `_onboarding_complete`, `_milestone_ask_done`, `_dev`.
- **`chrome.storage.local`** (`tb_*`, extension-owned): `tb_record_opts` (Record options + `videoSetBy`) ·
  `tb_integrations_v1`, `tb_ai_config_v1`, `tb_tracker_auth_v1` (OAuth tokens, ADR 010) (**the secrets**) ·
  `tb_tracker_prefs_v1` (last repo/team + its name + fields per tracker) · `tb_tracker_default_v1` (hub default tracker) · `tb_llm_sites_v1` ·
  `tb_send_payload_*` (confirm-send, large payloads) · `tb_rec_meta_v2`, `tb_rec_data_v2` ·
  `tb_audit_log_v1` (Home's Site Audits log, newest 50 summaries, Phase 5) · `tb_home_checklist_v1` (Home's getting-started flags) ·
  `tb_audit_gate_v1` (Site Audit gate, ADR 009: `audits`, `account`, `graceUntil`; `background.js` `auditPermit` ← `TB_AUDIT_PERMIT`
  ← content-script `tracebug-audit-permit-request` ← panel `auditPermit()`; sign-in `signin.html`/`signin.js` → `/api/ext/otp/*`; popup account menu `popup.js` `initAccount`; welcome card
  `welcome.js` `initAccountCard`, `tb_welcome_signin_skipped`) ·
  `tb_migration_notices` · `tracebug_cloud_endpoint` · `tb_email_ask_v1` (email ask: `counts`, `state`, `source`;
  `background.js` `recordSuccess` ← `TB_SUCCESS` ← content-script `tracebug-success` ← `src/success-signal.ts`; popup `initEmailAsk`).
  Website side: `website/app/api/notify-me` → `lib/mailer.mjs` (Resend) → `/api/confirm`, `/api/unsubscribe`, `/email`;
  view `email_subscribers` (migration 0008); hand-run `website/scripts/email.mjs confirm|send`.
  (`tb_host_perm_declined` removed in 1.11.2, T-13 — the popup's cross-site opt-in row is gone.)
- **`chrome.storage.session`**: `tb_sw_state_v1` — worker state, awaited via `_hydrated`; `tb_device_flow_v1` —
  device-flow code between polls (ADR 010); `tb_pending_sends_v1`, `tb_llm_rates_v1` (confirm-send).
- **Extension IndexedDB `tracebug-tickets`** (ADR 011, v2.0): stores `ticket_meta` (card data, index `origin`) +
  `ticket_body` (full StoredSession). `tracebug-extension/ticket-store.js` (`TBTicketStore`: core + `idbBackend`/`memoryBackend`);
  worker `handleTicketMessage` ~L3267 (`tb:tickets:save|list|get|delete|usage`; page = own origin via `senderOrigin`,
  extension pages `TICKET_UI_PAGES` = every site). Page side `src/ticket-store-client.ts` (rpc via content-script `relayTicketRequest`, `TICKET_RPC_TYPES`); Save
  `quick-bug.ts` `_saveTicketViaStore`; popover `compact-toolbar.ts` `_savedTicketCards`; `storage.ts` `markSessionInStore`,
  `adoptStoredSession` (`inStore` working copies); migration of page-saved tickets `src/ticket-migration.ts`
  `migrateSavedTicketsToStore` (run on toolbar mount). Tests `tests/ticket-store.test.ts`, `ticket-store-client.test.ts`, `ticket-migration.test.ts`;
  real extension `e2e/ext-ticket-store.e2e.mjs` (gate `e2e:tickets`; swaps worker `handleTicketMessage` to fake failures).
- **Saved tests** (ADR 013, 2.0.0): extension IndexedDB `tracebug-tests` (separate from tickets): stores
  `tests` (index `origin`) + `test_runs` (index `testId`, newest 20 per test). `tracebug-extension/test-store.js`
  (`TBTestStore`: `createTestStore` core + `idbBackend`/`memoryBackend`, `cleanTest` validation). Worker
  `handleTestMessage` (`tb:tests:save|list` from a page, own site via `ticketCaller`; Home adds `get|delete|runs` and
  edits an existing test under its stored site, or creates one with `create: true` from a capture's **Save as test**,
  `saveAsTestButton` in `src/home/tests.ts`); relay type in content-script `TICKET_RPC_TYPES`. Session → steps:
  `src/test-steps.ts` (`stepsFromEvents`, `testFromSession`, `stepLabel`, `editStepValue`/`removeStep`, self-contained
  `resolveTarget` for Replay's `Runtime.evaluate`, `destructiveStep`, `manualStep`/`insertStep` for Home's + Add a step).
  Made-up ids/classes left out of selectors: `src/stable-id.ts` (`looksGeneratedId`/`looksGeneratedClass`; `src/locator.ts`
  has an inlined copy plus the stale-id and shifted-`nth-of-type` fallbacks). Ticket button `save-test` (footer + More ▾) in `quick-bug.ts` →
  `src/ui/save-test.ts` review → `src/test-store-client.ts`. Home `src/home/tests.ts` (`#tests`, `#test/<id>`; routes in
  `model.ts`). Export `playwrightFromTest` / `savedTestFilename` in `exporters/playwright-test.ts`. Tests
  `tests/test-store.test.ts`, `test-steps.test.ts`, `saved-test-spec.test.ts`; e2e `e2e/ext-saved-tests.e2e.mjs` (gate `e2e:saved-tests`).
  **Replay:** engine `src/replay/engine.ts` (`runTest(test, cdp, opts)`; waits, settle, failure re-check) + in-page
  functions `src/replay/page-fns.ts` (sent as source with `resolveTarget` from `src/locator.ts`), bundled by tsup to
  `tracebug-extension/tracebug-replay.js` (`TraceBugReplay`, Chrome only). Worker `handleReplayMessage` / `startReplay` /
  `runReplay` in `background.js` (`tb:replay:start|stop|status`; broadcasts `tb:replay:progress|done`). One Replay tab (`_replayTabId`, `tb_replay_tab` in storage.session): reused, closed on a pass. `wait_url` accepts redirect hops (`seenPaths`). Home
  `src/home/replay-ui.ts` (asked values: memory + opt-in `chrome.storage.session` `tb_replay_values`, `askedSig`; failed run: `runActions` → Send to AI / Export run via `src/exporters/test-run-export.ts`;
  MCP reads it as `kind: "test-run"`, `testRunGuide` in `cli/mcp-server.ts`). `debugger` is a required permission in the Chrome build (`chromeManifest()` adds it, `manifest.json` lists it; Chrome refuses it as optional); Firefox never declares it.
  Tests `tests/replay-engine.test.ts`; e2e `e2e/ext-replay.e2e.mjs` (gate `e2e:replay`; harness copy makes `debugger` required).
  Verify fixes (2.1, in progress): `src/home/verify.ts` (pure: `isLinkedTo` ticket↔test link, `testsForTickets`, `testOutcome`,
  `ticketOutcome`; only checks + recorded error gone = Verified); tests `tests/verify-fixes.test.ts`. UI `src/home/verify-ui.ts`
  (`verifyFixesPanel`, from `importFixes` in `app.ts` and the ticket Tests section in `tests.ts`; drives `tb:replay:*` via
  `onReplayEvent`); e2e `e2e/ext-verify-fixes.e2e.mjs` (gate `e2e:verify-fixes`).
  Trust rules (2026-12-20, fix-receipt review): `verify.ts` `runErrors` (a pass's new errors, noise dropped; shown in
  `verify-ui.ts` and `replay-ui.ts` `runsSection`), `startStateMismatch`/`startStateText` (action element missing, no
  errors → "Couldn't run", testbed D15). The error a test looks for: `exporters/playwright-test.ts` `pickPrimaryFailure`
  (5xx/no response → uncaught → 4xx → logged; requests that later succeeded don't count; testbed D1) → `SavedTest.failure`.
  The ranking itself is `src/primary-failure.ts` (`rankFailure`, `recoveredFailures`), shared with the report's
  `generateSmartSummary` + `generateRootCauseHint` (`report-builder.ts`). Field names: `collectors.ts` `fieldLabelText`
  (label / aria-labelledby / aria-label → `element.label` on input/select events and click `fields`), shown through
  `src/field-name.ts` `fieldName()` in repro, title, timeline, dashboard, screenshot and scanner text (testbed D2); tests
  `tests/field-labels.test.ts`.
  Record ids in paths: `src/route-pattern.ts` (`routePattern` → `/orders/*`, `pathMatches`, `patternRegexSource`), used by
  `test-steps.ts` (wait_url), `suggest-checks.ts` (`endPath`), `replay/engine.ts` (wait_url + url check), the spec
  export; tests `tests/route-pattern.test.ts`, `tests/primary-failure.test.ts`, `tests/url-check.test.ts` (D9).
  Suggested checks (in progress): `src/suggest-checks.ts` (`suggestChecks(doc, steps)`: showing messages, then the heading;
  max 3; never masked/sensitive/TraceBug UI); tests `tests/suggest-checks.test.ts`. Shown in `src/ui/save-test.ts` (`suggest`
  option, ticked rows → checks on Save), passed from `quick-bug.ts` only on the captured page; e2e in `e2e:saved-tests`.
- Page-address check (assert kind `url`, no target; "Ends on /path"): `checks.ts` CheckKind, `test-steps.ts` label +
  `manualStep("url")`, `test-store.js` (path only), `replay/engine.ts` (polls `location.pathname`), Playwright
  `expect.poll` in `exporters/playwright-test.ts`; tests `tests/url-check.test.ts`, e2e in `e2e:verify-fixes`.
- **Home page** (ADR 011, v2.0): `tracebug-extension/home.html` + generated `tracebug-home.js` (tsup entry `src/home/index.ts`;
  never edit the built file). `src/home/model.ts` (filters/search/sort/routes, pure), `src/home/app.ts` (render, `tb:tickets:*`
  from an extension page = every site; `#capture/<id>` detail; export via `buildReport` + `exportSessionAsHtml`). Ways in:
  popup `#homeBtn`; popover `[data-tracebug="open-home"]` → page event `tracebug-open-home` → content script → worker
  `TB_OPEN_HOME` (tabs.create). Tests `tests/home-model.test.ts`, e2e `e2e/ext-home.e2e.mjs` (gate `e2e:home`).
  **Redirects (owner, 2026-12-01):** toolbar Saved tickets → `compact-toolbar.ts` `_openSavedTickets` (migrate page tickets →
  Home; popover only if some can't move / store unreachable; npm SDK: popover). Save → `quick-bug.ts` (`savedInStore`) fires
  `tracebug-open-home` with detail `"#capture/<id>"` (a string, for Firefox Xrays) → content script → worker `TB_OPEN_HOME`
  (`hash` must match `^#capture/[encodeURIComponent chars]`). **Create panel on Home:** `src/home/issue-panel.ts`
  (`panelCapable`, `openIssuePanel`: frames `create-issue.html`, posts `tb-panel-init`, answers `tb:panel:probe`); worker
  `homeCreateIssue` queues `panel: data.panel && panelBuild()` with `panelParent` = extension origin, and `tb:panel:hello`
  checks `parentOrigin === (req.panelParent || req.origin)`; frame never ready → `tb:panel:fallback` (window).
  **Video with tickets:** `ticket-store.js` DB v2 store `ticket_video` (keys `<id>#<n>`; `putVideo` piece 0 restarts, last
  piece counts all then sets `meta.video`; `getVideo`; `remove` deletes; `usage` adds `videos`/`videoBytes`); worker
  verbs `tb:tickets:video-put` (page, own site, relayed) / `tb:tickets:video-get` (ext pages). Page:
  `ticket-store-client.ts` `videoPieces`/`saveTicketVideo` (`VIDEO_PIECE_BYTES` 6 MB, `LARGE_VIDEO_BYTES` 50 MB); `quick-bug.ts`
  Save → `_askTrimBeforeSave` → ticket → video (button shows %) → Home. Home `app.ts` `loadTicketVideo` (Info tab player,
  Export with video). Card: `metaFor` thumbnail = first screenshot, else `ticket.videoPoster` (Save grabs it, `_videoPoster`);
  `app.ts` `mediaBadges` (screenshot count, video length). Whole card clickable (`renderCard` li click). **Status:** store
  `setStatus` (`STATUSES`, kept on re-save) ← worker `tb:tickets:set-status` (ext pages); `model.ts` `STATUSES`/`statusOf`,
  filter `status`; `app.ts` `statusChip`/`statusPicker`. Ticket header `[data-action="open-home"]` (extension). **Unattached
  recording:** `report-builder.ts` `getUnattachedVideo` + `StoredSession.attachedVideoAt` (`storage.ts` `setSessionAttachedVideo`);
  ticket notice `[data-tb-unattached]`; Save uses `getSessionVideo`. Home icons `src/home/icons.ts` (`icon`, `mark`: agent marks copied
  from `website/components/ui/logos.tsx`); `app.ts` `iconButton`/`swapLabel`, `descriptionSection` (md-view render + Edit markdown →
  worker `tb:tickets:set-description` → store `setDescription`). Draw fade default on: `annotate-toolbar.ts` `_fade`.
  **Backup/restore:** `src/home/backup.ts` (`readBackup`, `base64Pieces`, `restoreSummary`); `sections.ts` `backupSection`/`runBackup`
  (Blob parts, optional videos) / `runRestore` → worker `tb:tickets:import` (store `importTicket`: never deletes, keeps a newer
  copy, origin checked, status/issue applied) + `tb:tickets:video-import` (piece to the ticket's own site). **Captures extras:**
  `model.ts` `SORTS`/`statusCounts`/`errorKey`/`repeatGroups`/`staleClosed`; `app.ts` `statusStrip`, `bulkBar` (`state.selected`),
  `repeatBadge`, `renameButton` (worker `tb:tickets:set-title` → store `setTitle`), `moreExports` (.md / AI .html);
  `sections.ts` `cleanupSection`. Tests `tests/home-backup.test.ts`, `home-model.test.ts`, `ticket-store.test.ts`; e2e `ext-home`.
  **Agent apps:** `ai-prompt.ts` `openInClaudeCode` (`claude-cli://open?q=`, ≤5,000) / `openInClaudeApp` (`claude://claude.ai/new?q=`,
  ≤14,000), `fitPrompt`/`PASTE_PROMPT`, `CLAUDE_CODE_HINT`. Used by Home `app.ts` `sendToAgent` (+ `dropMenu`), `quick-bug.ts` AI
  popover, `audit-panel.ts` `toggleClaudeMenu`. **Audit lock:** `audit-panel.ts` `_locked`/`lockFrom`/`syncLock` (ADR 009 amendment).
  Sign-in → `signin.js` redirects to `home.html?signedin=1#account` (`sections.ts` shows the note). Export: `html-template.ts` `noMedia()` → `data-no-media`. Tests `tests/ticket-video.test.ts`, `ticket-store.test.ts`; e2e `ext-home` (Firefox-recorded clip) and
  `video-trim` (real recording → Save → Home plays it).
  **Detail tabs (Phase 4):** `src/home/detail.ts` (pure: `consoleRows`/`networkRows`/`actionRows` + filters, `agentPrompt`,
  `firstShotAttachment`, `issueLink` = github.com only); route `#capture/<id>/<tab>` (`model.ts` `parseRoute`/`captureHash`;
  tab switch = `history.replaceState`, no reload). `app.ts` `renderCapture` → `selectTab`/`renderTab` (WAI-ARIA tabs,
  roving tabindex), `copyForAgent` (`generateAIPrompt`), `createIssue` (`issueTitle`/`issueBody` exported from
  `tracker-client.ts`) → worker `tb:home:create-issue` `homeCreateIssue` (home.html only; ticket must exist; payload
  validated + capped; `queueConfirmation` with `ticketId`, window mode) → after Create `noteIssueOnTicket` →
  `ticket-store.js` `setIssue` (meta `issue`, kept on re-save). MCP setup per agent: `src/exporters/agent-setup.ts`
  `MCP_SETUP` (shared with quick-bug's hand-off card). Tests `tests/home-detail.test.ts`, `ticket-store.test.ts`.
  **Sections (Phase 5):** routes `#audits` `#connections` `#usage` `#account` (`model.ts` `SECTION_VIEWS`); render in
  `src/home/sections.ts`, pure helpers `sections-model.ts` (allowance text, audit place/findings/bands, room/storage math);
  shared DOM `src/home/dom.ts` (`send`, `ask`, `h`, `announce`, `twoClick`, `copyRow`). Audit log: page
  `src/audit/index.ts` `logAuditSummary` (`src/audit/summary.ts` `summarizeAudit`, no finding text) → relay
  `tb:audits:record` → worker `handleAuditLogMessage`/`cleanAuditSummary` (origin from sender, URL must match it,
  newest 50, serialized) → `chrome.storage.local` `tb_audit_log_v1`; Home `tb:audits:list`/`delete`. Connections mounts
  `integrations-hub.js` (popup mode; sign-in hands off to `options.html#integrations:connect=…`); `home.html` is in
  `provider-bridge.js` `TRACKER_UI_PAGES`. Account/allowance from `TB_AUDIT_PERMIT` + `tb_audit_gate_v1`; sign-in stays on
  `signin.html`. Tests `tests/home-sections.test.ts`, `ticket-store.test.ts` (audit log).
  **Share + checklist (Phase 6):** `src/home/share.ts` (pure: `shareUrl` per channel, `shareLink` `?ref=home-share&utm_source=`,
  `checklistSteps`/`showChecklist`); `sections.ts` `renderShare`, `renderChecklist` (sidebar `#checklist`; flags
  `chrome.storage.local` `tb_home_checklist_v1` {agentCopied, shared, dismissed} via `setChecklistFlag`; GitHub from
  `tb:tracker:status` summary; audits from `TB_AUDIT_PERMIT`). Popup footer `#shareLink` → `home.html#share`; welcome
  footer `#openHome`. **Settings shell:** `options.html` sidebar has a Home nav (`[data-home-link]`) above its own;
  Account section removed, `options.js` `followAccountMove` sends `#account` to `home.html#account`. Test `tests/home-share.test.ts`.
  **Phase 7 pass:** `e2e/ext-home-a11y.e2e.mjs` (gate `e2e:home-a11y`): packages carry everything home.html loads; axe
  WCAG 2.1 AA on every Home view + ticket tabs + Settings, light and dark; focus ring on every Tab stop; 375 px; then
  home.html in Playwright **Firefox** as a page with `chrome.*` stubbed (`STUB`), every view + 375 px + dark + no errors.
- **Real-site pass** `e2e/real-sites.mjs` (not a gate; live internet, ~20 min): `SITES` list of 20; per site events-only
  capture → clicks/typing/nav → ticket → Save → export → Site Audit → screenshot (`TB_CAPTURE_NOW`) → video across a
  page change. Seeds a signed-in audit gate. `--only=<host part>`; `TB_KEEP_EXPORT=<dir>` keeps each export. Notes per
  site on stdout + `e2e/output/real-sites.md`. Console hook: `stickyConsoleHook` in `src/collectors.ts`.
- **Early capture (errors while a captured page loads)**: worker `injectEarlyCapture` in `background.js` (on
  `tabs.onUpdated` "loading" for `captureTabs` / `_recordingTabId`; retries while the stub reports "old") →
  `tracebug-extension/early-capture.js` (hand-written, `window.__tbEarly`, capped, gives up after 60 s) → SDK
  `drainEarlyCapture` (`src/early-capture.ts`) in `_restoreVideoSessionOnInit` before the console hooks attach.
  Tests `tests/early-capture.test.ts`; gate `e2e:early-errors` (`e2e/ext-early-errors.e2e.mjs`). Plan: `PLAN-early-capture.md`.
- **Record & Replay checks (expected results → `expect()`)**: event type `assertion` (`types.ts`). Data + privacy
  `src/checks.ts` (`describeCheckTarget`, `kindsFor`, `buildCheckEvent` refuses value checks on sensitive fields,
  `addCheckForElement`, `setCheckEmitter` wired in `index.ts` init next to `setDevApiHooks`; public `addCheck` /
  `activateCheckPicker`). Picker UI `src/ui/check-picker.ts` (window capture-phase listeners so the pick never reaches
  the page or `collectClicks`; optional `sink` for the ticket). HUD button `data-tb-hud="check"` (`recording-hud.ts`).
  Ticket Actions tab: `_buildChecksBar` + remove/add handler (`quick-bug.ts`), storage `addSessionCheck` /
  `removeSessionCheck` (assertion events only). Spec: `checkLocatorFor` / `checkLines` / `DESTRUCTIVE_RE`
  (`exporters/playwright-test.ts`; marker `// Expected behaviour (checked by the tester)`). Chips (`action-chips.ts`,
  kind `check`, `eventId`), repro "Expected:" step, timeline "✓ Check". MCP: `countSpecChecks`, `SPEC_RULES`,
  `buildVerifyPrompt` / prompt `verify_with_test` (`cli/mcp-server.ts`). Tests `tests/record-replay-checks.test.ts`;
  gate `e2e:record-replay` (picker in Chromium + Firefox, ticket add/remove, the generated spec run red → green).
- **`chrome.storage.sync`**: `tracebug_redact` only — redaction rules.
- **Legacy, deleted on sight, never imported** (EXT-3; `secret-migration.js`, notice in Settings): page `tracebug_integrations`,
  `tracebug_ai_config`, `tracebug_ai_key`.
