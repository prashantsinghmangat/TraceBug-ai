// ── TraceBug Extension — Popup ──────────────────────────────────────────────
// Minimal four-action surface:
//   1. Capture Bug      → enable site + inject + start an events-only capture
//                         (console, network, clicks, DOM replay). No screen
//                         share unless "Record video too" is on.
//   2. Screenshot only  → enable site + inject + open Quick Bug w/ a screenshot
//   3. View tickets     → enable site + inject + open dashboard panel
//   4. Inspect element  → enable site + inject + start inspect mode
// Background handles the enable-and-inject pipeline atomically.

const STORAGE_KEY = "tracebug_enabled_sites";
const THEME_KEY = "tracebug_popup_theme";
const MIC_KEY = "tracebug_mic_enabled";
// Written by options.js's device picker (Phase B); read here only to show
// which physical mic is selected next to the On/Off state. Same chrome-
// extension:// origin as options.html and offscreen.html, so localStorage is
// shared across all three — no chrome.storage plumbing needed for this.
const MIC_DEVICE_LABEL_KEY = "tracebug_mic_device_label";
const MIC_DEVICE_ID_KEY = "tracebug_mic_device_id";
const CLOUD_ENDPOINT_KEY = "tracebug_cloud_endpoint";
// Production default; override for local dev via:
//   chrome.storage.local.set({ tracebug_cloud_endpoint: "http://localhost:3001" })
const DEFAULT_CLOUD_ENDPOINT = "https://tracebug.dev";

let currentHostname = "";
let currentTabId = null;
// Remembered so a LATER failure can still name the page in its card. Often
// undefined — `<all_urls>` is optional, so most tabs have no visible URL.
let currentTabUrl = null;
let cloudEndpoint = DEFAULT_CLOUD_ENDPOINT;
// The shortcut the BROWSER bound to TraceBug's capture command, or "" if the
// user has none. Never hardcoded in copy: it is rebindable, and Ctrl+Shift+B
// collides with Chrome's bookmarks bar and Firefox's bookmarks Library, so it
// may well have failed to bind.
let boundShortcut = "";

// ── Page support (page-support.js, loaded ahead of this file) ───────────────
// build-ext.mjs refuses to produce a build without this file, so a miss means
// a broken dev checkout. Degrade to "allow everything, show the raw error"
// rather than throwing out of DOMContentLoaded — a blank popup would be a
// worse failure than the one we are here to fix.
const PageSupport = globalThis.TraceBugPageSupport || {
  DEMO_URL: "https://tracebug.dev/try.html?utm_source=popup",
  classifyPage: () => ({ ok: true }),
  explainInjectionError: (e) => ({
    ok: false,
    reason: "unknown",
    title: "TraceBug couldn't start on this page",
    detail: (e && e.message) || String(e || "Reload the tab and try again"),
    action: "reload",
  }),
};
if (!globalThis.TraceBugPageSupport) console.error("[TraceBug] page-support.js did not load");

/**
 * Is "Allow access to file URLs" on? Chrome-only API — Firefox has no
 * equivalent, and there a file:// injection simply works or fails on its own.
 * Returns undefined when it could not be asked, which page-support.js treats
 * as "unknown, don't claim a denial".
 */
function fileSchemeAccess() {
  return new Promise((resolve) => {
    try {
      if (!chrome.extension || !chrome.extension.isAllowedFileSchemeAccess) return resolve(undefined);
      chrome.extension.isAllowedFileSchemeAccess((allowed) => {
        void chrome.runtime.lastError;
        resolve(typeof allowed === "boolean" ? allowed : undefined);
      });
    } catch { resolve(undefined); }
  });
}

// ── "Can't run here" presentation (Phase 4 Step E) ─────────────────────────
const SVG_NS_PS = "http://www.w3.org/2000/svg";

/** Build an SVG from path strings. createElementNS, never innerHTML. */
function psIcon(paths, circles) {
  const svg = document.createElementNS(SVG_NS_PS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const c of circles || []) {
    const el = document.createElementNS(SVG_NS_PS, "circle");
    el.setAttribute("cx", c[0]); el.setAttribute("cy", c[1]); el.setAttribute("r", c[2]);
    svg.appendChild(el);
  }
  for (const d of paths) {
    const el = document.createElementNS(SVG_NS_PS, "path");
    el.setAttribute("d", d);
    svg.appendChild(el);
  }
  return svg;
}

/**
 * One glyph per reason, per screens.md screen 3: circle-slash for a page the
 * browser forbids, a file for local-file access, a refresh for a tab that only
 * needs reloading. Indigo for the two the user can fix in one click, muted for
 * the ones nobody can. Reasons the design does not name keep the pixel bug.
 */
function renderUnavailableGlyph(reason) {
  const host = document.getElementById("unavailableGlyph");
  const fallback = document.getElementById("unavailableIconFallback");
  if (!host) return;
  let svg = null;
  let tone = "pg-muted";
  if (reason === "browser-internal" || reason === "restricted" || reason === "webstore") {
    svg = psIcon(["M4.9 4.9l14.2 14.2"], [[12, 12, 9]]);
  } else if (reason === "file-no-access") {
    svg = psIcon(["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6"]);
  } else if (reason === "orphaned" || reason === "page-moved") {
    svg = psIcon(["M3 12a9 9 0 0 1 15.5-6.3L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-15.5 6.3L3 16", "M3 21v-5h5"]);
    tone = "pg-action";
  } else {
    return; // keep the fallback visible
  }
  host.textContent = "";
  host.className = "unavailable-icon " + tone;
  host.appendChild(svg);
  host.style.display = "";
  if (fallback) fallback.style.display = "none";
}

/**
 * The host/path card. Absent when there is no URL to show — see
 * TraceBugPageSupport.describePage for why that is the normal case.
 */
function renderPageCard(pageUrl) {
  const card = document.getElementById("pageCard");
  if (!card) return;
  const described = PageSupport.describePage ? PageSupport.describePage(pageUrl) : null;
  if (!described) { card.style.display = "none"; return; }
  document.getElementById("pageHost").textContent = described.host;
  // &#8206; keeps an RTL-clipped path from reordering its leading slash.
  document.getElementById("pagePath").textContent = "‎" + described.path;
  card.style.display = "";
}

/**
 * Replace the four actions with one explanation and at most one button.
 * Every branch here comes from page-support.js — this function only renders.
 * Phase 3: nothing in the popup may end in a no-op.
 */
function showUnavailable(verdict, pageUrl) {
  const main = document.getElementById("mainContent");
  const panel = document.getElementById("unavailable");
  const title = document.getElementById("unavailableTitle");
  const sub = document.getElementById("unavailableSub");
  const btn = document.getElementById("unavailableAction");
  if (!panel || !title || !sub || !btn) return;

  if (main) main.style.display = "none";
  panel.style.display = "block";
  renderPageCard(pageUrl);
  renderUnavailableGlyph(verdict.reason);
  // textContent, not innerHTML: `detail` can carry a browser error string.
  title.textContent = verdict.title || "Can't run on this page";
  sub.textContent = verdict.detail || "";

  const action = verdict.action;
  btn.onclick = null;
  if (!action) {
    btn.style.display = "none";
    return;
  }
  btn.style.display = "inline-block";

  if (action === "demo") {
    btn.textContent = "Try it on the bug playground";
    btn.onclick = () => {
      chrome.tabs.create({ url: verdict.url || PageSupport.DEMO_URL });
      window.close();
    };
  } else if (action === "file-access") {
    btn.textContent = "Open extension settings";
    btn.onclick = () => {
      // chrome://extensions/?id=… is the only page carrying the file-URL
      // toggle, and chrome.tabs.create may open it even though we can never
      // inject into it. This branch is reachable on Chrome-family browsers
      // only: the verdict needs isAllowedFileSchemeAccess() to have returned
      // a hard false, and Firefox has no such API.
      try {
        chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id });
        window.close();
      } catch {
        showToast("Open your browser's extensions page and enable file access for TraceBug", true);
      }
    };
  } else if (action === "reload") {
    btn.textContent = "Reload tab";
    btn.onclick = () => {
      if (currentTabId == null) return;
      try { chrome.tabs.reload(currentTabId); } catch {}
      window.close();
    };
  } else if (action === "retry") {
    btn.textContent = "Try again";
    btn.onclick = () => window.location.reload();
  }
}

/** What chrome.commands bound to our capture command. "" = nothing. */
function loadBoundShortcut() {
  return new Promise((resolve) => {
    try {
      if (!chrome.commands || !chrome.commands.getAll) return resolve("");
      const maybe = chrome.commands.getAll((list) => {
        void chrome.runtime.lastError;
        const found = (list || []).find((c) => c && c.name === "tb-quick-capture");
        resolve((found && found.shortcut) || "");
      });
      // Firefox returns a promise and ignores the callback.
      if (maybe && typeof maybe.then === "function") {
        maybe.then(
          (list) => {
            const found = (list || []).find((c) => c && c.name === "tb-quick-capture");
            resolve((found && found.shortcut) || "");
          },
          () => resolve(""),
        );
      }
    } catch { resolve(""); }
  });
}

/**
 * Where the user rebinds extension shortcuts. Branches on the extension URL
 * scheme, which is the thing that actually differs — not on a user-agent
 * string. Firefox has no shortcuts URL of its own; about:addons is where the
 * "Manage Extension Shortcuts" menu lives.
 */
function shortcutsPageUrl() {
  let scheme = "";
  try { scheme = chrome.runtime.getURL(""); } catch {}
  return scheme.startsWith("moz-extension://") ? "about:addons" : "chrome://extensions/shortcuts";
}

async function loadCloudEndpoint() {
  try {
    const r = await chrome.storage.local.get(CLOUD_ENDPOINT_KEY);
    const v = r?.[CLOUD_ENDPOINT_KEY];
    if (typeof v === "string" && v.trim()) cloudEndpoint = v.trim().replace(/\/+$/, "");
  } catch {}
}

// ── Theme toggle ────────────────────────────────────────────────────────────
function applyTheme(pref) {
  if (pref === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", pref);
}
// Lucide icons (inline SVG) — auto: monitor · dark: moon · light: sun.
function themeIcon(pref) {
  const svg = (paths) =>
    `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  if (pref === "dark") return svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>');
  if (pref === "light") return svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>');
  return svg('<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>');
}
function loadTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" || v === "auto" ? v : "auto";
  } catch {
    return "auto";
  }
}
function saveTheme(v) {
  try { localStorage.setItem(THEME_KEY, v); } catch {}
}

// Apply persisted theme immediately to avoid a flash.
applyTheme(loadTheme());

// ── Init ────────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  // Theme button
  // The header button left in the 2026-12-03 compact pass (Settings has the
  // same choice); kept working if a layout brings it back.
  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.innerHTML = themeIcon(loadTheme());
  themeBtn?.addEventListener("click", () => {
    const cur = loadTheme();
    const next = cur === "auto" ? "light" : cur === "light" ? "dark" : "auto";
    saveTheme(next);
    applyTheme(next);
    themeBtn.innerHTML = themeIcon(next);
  });

  // Home (ADR 011): every saved ticket from every site.
  document.getElementById("homeBtn")?.addEventListener("click", () => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL("home.html") }); } catch {}
    window.close();
  });

  // Share TraceBug (ADR 011, Phase 6): Home's Share section, in a tab.
  document.getElementById("shareLink")?.addEventListener("click", (e) => {
    e.preventDefault();
    try { chrome.tabs.create({ url: chrome.runtime.getURL("home.html#share") }); } catch {}
    window.close();
  });

  // Report a problem: Home's Help form (diagnostics shown before anything opens).
  document.getElementById("problemLink")?.addEventListener("click", (e) => {
    e.preventDefault();
    try { chrome.tabs.create({ url: chrome.runtime.getURL("home.html#help") }); } catch {}
    window.close();
  });

  // Settings (trackers, AI key, redaction…) — the popup was the one surface
  // with no route there except right-click → Options.
  document.getElementById("settingsBtn")?.addEventListener("click", () => {
    try { chrome.runtime.openOptionsPage(); } catch {
      try { chrome.tabs.create({ url: chrome.runtime.getURL("options.html") }); } catch {}
    }
    window.close();
  });

  void initWhatsNew().then(initEmailAsk).catch(() => {});
  initIntegrations();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id ?? null;
  currentTabUrl = tab?.url ?? null;

  // Can TraceBug run here at all? The scheme/host list and every sentence live
  // in page-support.js so the service worker reaches the same answers (the
  // keyboard command has no popup to talk through) and so they are unit
  // testable. Note what is NOT a blocker any more: a missing tab.url. Phase 1
  // made <all_urls> optional, so an unknown URL is now the normal state on a
  // tab the user hasn't acted on — treating it as "restricted" would have
  // shown "Can't run on this page" on every single page.
  const verdict = PageSupport.classifyPage(tab?.url, { fileAccess: await fileSchemeAccess() });
  if (!verdict.ok) {
    showUnavailable(verdict, tab?.url);
    return;
  }

  let url = null;
  try { url = new URL(tab.url); } catch {}
  currentHostname = url ? url.hostname : "";

  // With site access withheld there is no URL to show. Say "this tab" rather
  // than rendering an empty header that looks broken. The elements
  // themselves were removed from popup.html (2026-10-27, freed up vertical
  // space for the action cards) — guarded rather than deleted outright, so
  // a future layout can bring the row back without touching this logic.
  const hostnameEl = document.getElementById("hostname");
  const sitePathEl = document.getElementById("sitePath");
  if (hostnameEl) hostnameEl.textContent = currentHostname || "this tab";
  if (sitePathEl) sitePathEl.textContent = url ? (url.pathname || "/") : "";

  // Show whether the SDK is currently loaded on this tab. Informational
  // only — there's no enable/disable toggle here. Reloading the tab is
  // the way to unload it.
  boundShortcut = await loadBoundShortcut();

  const stateResponse = await sendWithin({
    type: "GET_STATE",
    tabId: currentTabId,
  }, 5000).catch(() => null);
  updateHint(!!stateResponse?.loaded);

  // ── Microphone toggle ────────────────────────────────────────────────
  // Default OFF: no mic permission prompt fires when the user just wants a
  // silent tab recording. Flipping ON tells the offscreen document to also
  // request mic access via getUserMedia({audio: true}), which adds a track
  // to the recording. The pref persists across popup opens.
  let micOn = false;
  try { micOn = localStorage.getItem(MIC_KEY) === "1"; } catch {}
  const micBtn = document.getElementById("micOpt");
  const micPill = document.getElementById("micOptState");
  const micSub = document.getElementById("micOptSub");

  // ── Inline device picker ──────────────────────────────────────────────
  // Same chrome-extension:// origin as options.html and offscreen.html, so
  // localStorage here is shared with both — whichever surface changes the
  // chosen device, the other reflects it next time it opens. Lets a user see
  // and change which microphone is in use right here, the way BetterBugs
  // shows it in its own popup, instead of only in Options. Declared before
  // applyMicUI() (which reads micDevicesReady/calls updateMicDeviceVisibility)
  // since that function is called immediately below — a `let`/`const` isn't
  // initialized until its own statement runs, so this would otherwise throw
  // on that first call.
  const micDeviceRow = document.getElementById("micDeviceOptRow");
  const micDeviceSelect = document.getElementById("micDeviceSelect");
  // Two independent gates: real, named devices must actually be enumerable
  // (only true once permission is granted), AND the mic must be toggled ON —
  // picking a device for a mic that isn't going to be used is just more UI
  // to look at, not a real choice to make.
  let micDevicesReady = false;
  function updateMicDeviceVisibility() {
    if (micDeviceRow) micDeviceRow.style.display = (micDevicesReady && micOn) ? "flex" : "none";
  }

  function applyMicUI() {
    if (!micBtn || !micPill) return;
    micBtn.classList.toggle("mic-opt-on", micOn);
    micBtn.setAttribute("aria-pressed", micOn ? "true" : "false");
    micPill.textContent = micOn ? "On" : "Off";
    updateMicDeviceVisibility();
  }
  applyMicUI();

  // Renders the one-line state under "Microphone" — the point of this pass:
  // a user should see "Blocked" or "Not granted yet" at a glance, never
  // discover the real state only after a click does nothing. `permState` is
  // the result of the navigator.permissions query below, or null when that
  // API isn't available at all (notably older Firefox), in which case this
  // falls back to the stored on/off alone. Device identity isn't repeated
  // here once granted — the device row below shows it directly.
  function renderMicSub(permState) {
    if (!micSub) return;
    let text; let warn = false;
    if (permState === "denied") {
      text = "Blocked — tap to fix"; warn = true;
    } else if (!micOn) {
      text = permState === "prompt" ? "Off · not granted yet" : "Off";
    } else {
      text = "On";
    }
    micSub.textContent = text;
    micSub.classList.toggle("warn", warn);
  }
  renderMicSub(null);

  // Device labels only come back non-blank once mic permission is actually
  // granted (a page can see device COUNT without permission, but not names).
  async function refreshMicDeviceRow() {
    if (!micDeviceSelect || !navigator.mediaDevices?.enumerateDevices) {
      micDevicesReady = false;
      updateMicDeviceVisibility();
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      if (!inputs.length || !inputs[0].label) {
        micDevicesReady = false;
        updateMicDeviceVisibility();
        return;
      }
      let storedId = "";
      try { storedId = localStorage.getItem(MIC_DEVICE_ID_KEY) || ""; } catch {}
      micDeviceSelect.textContent = "";
      const defaultOpt = document.createElement("option");
      defaultOpt.value = "";
      defaultOpt.textContent = "System default";
      micDeviceSelect.appendChild(defaultOpt);
      inputs.forEach((d) => {
        const opt = document.createElement("option");
        opt.value = d.deviceId;
        opt.textContent = d.label;
        micDeviceSelect.appendChild(opt);
      });
      micDeviceSelect.value = inputs.some((d) => d.deviceId === storedId) ? storedId : "";
      micDevicesReady = true;
      updateMicDeviceVisibility();
    } catch {
      micDevicesReady = false;
      updateMicDeviceVisibility();
    }
  }

  micDeviceSelect?.addEventListener("change", () => {
    const id = micDeviceSelect.value;
    const label = id ? (micDeviceSelect.selectedOptions[0]?.textContent || "") : "";
    try {
      if (id) {
        localStorage.setItem(MIC_DEVICE_ID_KEY, id);
        localStorage.setItem(MIC_DEVICE_LABEL_KEY, label);
      } else {
        localStorage.removeItem(MIC_DEVICE_ID_KEY);
        localStorage.removeItem(MIC_DEVICE_LABEL_KEY);
      }
    } catch {}
  });

  try { navigator.mediaDevices?.addEventListener?.("devicechange", refreshMicDeviceRow); } catch {}

  // The toggle's ON state is a stored preference, not a live permission check
  // — found by hand-testing: if the actual browser permission was never
  // really granted (the click-time getUserMedia below can silently fail to
  // even run its own catch block, since the native prompt closes the popup
  // and kills the pending promise before either branch executes — see
  // showMicNotice's comment) or was later revoked/reset (e.g. an unpacked
  // extension reload), the toggle keeps showing ON from before while the
  // offscreen recorder's own getUserMedia then fails every time with nothing
  // telling the user — the recording just silently has no narration. Re-check
  // the REAL permission once on open, always (not just when stored ON — the
  // visible state line needs the truth too), and correct the toggle instead
  // of trusting the stored flag.
  if (navigator.permissions?.query) {
    navigator.permissions.query({ name: "microphone" }).then((st) => {
      if (micOn && st.state !== "granted") {
        micOn = false;
        try { localStorage.setItem(MIC_KEY, "0"); } catch {}
        applyMicUI();
      }
      renderMicSub(st.state);
      if (st.state === "granted") void refreshMicDeviceRow();
    }).catch(() => {
      // navigator.permissions doesn't cover "microphone" in every browser
      // (notably older Firefox) — leave the stored preference and the
      // on/off-only label alone rather than claim a state we can't confirm.
      // Still worth a device-row check: labels are simply blank if there's
      // really no grant, so this degrades to a no-op rather than a lie.
      void refreshMicDeviceRow();
    });
  } else {
    void refreshMicDeviceRow();
  }

  micBtn?.addEventListener("click", async () => {
    const turningOn = !micOn;
    if (turningOn) {
      // Request mic permission HERE, but only when it's safe to: calling
      // getUserMedia on a never-before-asked ("prompt") permission shows
      // Chrome's native prompt, which steals focus and closes this popup —
      // killing the pending promise before EITHER branch below runs, so the
      // click silently does nothing and the toggle never updates (found by
      // hand-testing: first-time toggle clicks had no visible effect at all).
      // Routing straight to Options in that case is the only path that can
      // actually complete the grant — see showMicNotice's comment.
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast("Microphone not available in this browser", true);
        return;
      }
      try {
        if (navigator.permissions?.query) {
          const st = await navigator.permissions.query({ name: "microphone" });
          if (st.state === "denied") {
            showMicNotice({ name: "NotAllowedError" });
            return;
          }
          if (st.state === "prompt") {
            // Nothing has gone wrong yet, so there is nothing to explain —
            // go straight to the one place that can actually ask, instead of
            // making the user read a notice and click a second button first.
            openMicSettings();
            return;
          }
        }
        // Already granted (or this browser can't tell us either way) — safe
        // to call directly: no prompt shows, so the popup survives.
        const test = await navigator.mediaDevices.getUserMedia({ audio: true });
        test.getTracks().forEach((t) => t.stop());
        void refreshMicDeviceRow();
      } catch (err) {
        micOn = false;
        try { localStorage.setItem(MIC_KEY, "0"); } catch {}
        applyMicUI();
        renderMicSub("denied");
        showMicNotice(err);
        return;
      }
    }
    micOn = turningOn;
    try { localStorage.setItem(MIC_KEY, micOn ? "1" : "0"); } catch {}
    applyMicUI();
    renderMicSub(turningOn ? "granted" : undefined);
  });

  // ── Primary: Capture Bug — starts tab-capture recording ──────────────
  // Single hero action. The user reproduces, then hits Stop on the on-page
  // HUD; modal opens with video + screenshot + console + network. Matches
  // Jam's "video is always there" default — the screenshot-only path is a
  // secondary option for users who just want a quick snap.
  // ── Record options — persisted, passed with the record message ───────
  // These live in chrome.storage.local, not the popup's localStorage, because
  // the service worker writes the video default on install/update and cannot
  // see localStorage (background.js `seedRecordOptsDefault`). LEGACY_OPTS_KEY
  // is the pre-1.11 localStorage blob, migrated once on first open.
  const OPTS_KEY = "tb_record_opts";
  const LEGACY_OPTS_KEY = "tracebug_record_opts";
  // Tab | Desktop switch. Tab records the current tab with no share dialog
  // through the `tabCapture` permission (stream id resolved in background.js);
  // Desktop is the browser's own "Choose what to share" dialog. Tab is the
  // default on Chrome for anyone still on the default — `surfaceSetBy`, like
  // videoSetBy — and a Desktop choice is kept.
  //
  // Tab exists only where the build declares `tabCapture`: the Firefox build
  // leaves it out (no live tab-capture API there). Read from the manifest, a
  // feature test that needs no browser-name check.
  const surfaceTabBtn = document.getElementById("surfaceTab");
  const surfaceDesktopBtn = document.getElementById("surfaceDesktop");
  const surfaceModeHelp = document.getElementById("surfaceModeHelp");
  const TAB_CAPTURE_DECLARED = (chrome.runtime.getManifest().permissions || []).includes("tabCapture");
  let surfaceMode = "desktop";
  let surfaceSetBy = "default";
  function renderSurfaceButtons() {
    if (surfaceTabBtn) surfaceTabBtn.setAttribute("aria-pressed", String(surfaceMode === "tab"));
    if (surfaceDesktopBtn) surfaceDesktopBtn.setAttribute("aria-pressed", String(surfaceMode === "desktop"));
    if (surfaceModeHelp) {
      surfaceModeHelp.textContent = surfaceMode === "desktop"
        ? (TAB_CAPTURE_DECLARED
          ? "Chrome asks which tab, window or screen to share"
          : "Your browser asks which window or screen to share")
        : "Records this tab — no share dialog";
    }
  }
  /**
   * Which surface the popup opens on, and whether the user picked it.
   *
   * A stored "tab" with no `surfaceSetBy` predates the flag (1.11.3–1.11.4),
   * where Tab was never the default, so it was chosen. A flagless "desktop"
   * was the old default, written by any option change — it moves to Tab.
   */
  function resolveSurface(stored, tabDeclared) {
    const chosen = stored.surfaceSetBy === "user" || stored.surfaceMode === "tab";
    if (!tabDeclared) return { surfaceMode: "desktop", surfaceSetBy: chosen ? "user" : "default" };
    if (!chosen) return { surfaceMode: "tab", surfaceSetBy: "default" };
    return { surfaceMode: stored.surfaceMode === "tab" ? "tab" : "desktop", surfaceSetBy: "user" };
  }
  const delaySel = document.getElementById("optDelay");
  const blurCb = document.getElementById("optBlurFirst");
  const videoCb = document.getElementById("optVideo");
  const optsState = document.getElementById("recordOptsState");
  // Events only / Events + Video pill (Variant G) — a visual skin over the
  // real `videoCb` checkbox above, not a second source of truth. A click just
  // sets the checkbox and dispatches the "change" event it already listens
  // for, so markVideoChosen/saveRecordOpts/the legacy migration all keep
  // working exactly as they did for a real checkbox click.
  const pillEventsOnlyBtn = document.getElementById("pillEventsOnly");
  const pillEventsVideoBtn = document.getElementById("pillEventsVideo");

  // Capture Bug's own chevron (card-layout pass, 2026-10-27) — only reveals
  // the Events-only/Events+Video choice and, within that, recordOptsBody;
  // never starts anything itself. Collapsed on every popup open, same as
  // Screenshot's panel, regardless of which mode was last chosen — matches
  // reference: the options are a deliberate look-up, not an always-open
  // wall of settings.
  const captureOptsToggle = document.getElementById("captureOptsToggle");
  const captureOptsBody = document.getElementById("captureOptsBody");
  captureOptsToggle?.addEventListener("click", () => {
    const expanded = captureOptsToggle.getAttribute("aria-expanded") === "true";
    captureOptsToggle.setAttribute("aria-expanded", String(!expanded));
    if (captureOptsBody) captureOptsBody.style.display = expanded ? "none" : "flex";
  });

  function selectCaptureMode(wantVideo) {
    if (!videoCb || videoCb.checked === wantVideo) return;
    videoCb.checked = wantVideo;
    videoCb.dispatchEvent(new Event("change"));
  }
  // Start delay — a 3-way segmented control standing in for the hidden
  // <select id="optDelay">, the same way the pill stands in for the checkbox.
  const delaySegBtns = Array.from(document.querySelectorAll("#delaySeg [data-delay]"));
  function renderDelayButtons() {
    const cur = String(Number(delaySel.value) || 0);
    delaySegBtns.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.delay === cur));
    });
  }
  /**
   * Read the options, migrating the legacy localStorage blob on the way.
   *
   * The migration adopts the legacy blob's fields but only lets its `video`
   * win when the stored value is the worker's seed (`videoSetBy !== "user"`).
   * Ordering makes that necessary: onInstalled runs before the popup is ever
   * opened, so the seed is always already there by the time we get here, and
   * an "only migrate when the key is absent" rule would throw away the choice
   * of a 1.11 user who had turned video on.
   */
  async function loadRecordOpts() {
    let stored = {};
    try { stored = (await chrome.storage.local.get(OPTS_KEY))[OPTS_KEY] || {}; } catch {}
    let legacy = null;
    try { legacy = JSON.parse(localStorage.getItem(LEGACY_OPTS_KEY)); } catch {}
    if (!legacy || typeof legacy !== "object") return stored;
    // An explicit boolean means a 1.11 popup wrote it, i.e. the user was asked
    // and answered — off counts as much as on. A blob with no `video` field at
    // all predates the option and carries no answer.
    const legacyAnswered = typeof legacy.video === "boolean";
    const chosen = stored.videoSetBy === "user" || legacyAnswered;
    const merged = {
      surfaceMode: legacy.surfaceMode ?? stored.surfaceMode,
      surfaceSetBy: stored.surfaceSetBy,
      delaySec: legacy.delaySec ?? stored.delaySec,
      blurFirst: legacy.blurFirst ?? stored.blurFirst,
      // No answer anywhere → keep the worker's seed. It must NOT fall back to
      // a literal here: an update seeds video ON for an existing user, and a
      // hardcoded `false` would undo that on the first popup open, which is
      // exactly the silent change the seed exists to prevent.
      video: stored.videoSetBy === "user"
        ? stored.video
        : legacyAnswered ? legacy.video : !!stored.video,
      videoSetBy: chosen ? "user" : "default",
    };
    try { await chrome.storage.local.set({ [OPTS_KEY]: merged }); } catch { return stored; }
    // Only drop the old copy once the new one is committed, so a failed write
    // leaves the user's settings where they still get read from.
    try { localStorage.removeItem(LEGACY_OPTS_KEY); } catch {}
    return merged;
  }
  // Who last decided the video setting. Only the checkbox promotes this to
  // "user" (markVideoChosen below) — not a surface change, not a delay change,
  // and not clicking Capture Bug. Accepting a default is not choosing one, and
  // the difference matters: a "user" value is never overwritten by a future
  // install or update seed, so stamping it on a click would freeze someone on
  // a default they never saw. Initialised from storage in the block below.
  let videoSetBy = "default";
  function markVideoChosen() { videoSetBy = "user"; }
  /**
   * Persist the current control values and return them synchronously.
   *
   * The write is deliberately not awaited: the Capture Bug handler calls this
   * and then starts a capture, and gating the hero action on a storage round
   * trip to record a preference the caller already holds buys nothing.
   */
  function saveRecordOpts() {
    const o = {
      video: videoCb ? !!videoCb.checked : false,
      surfaceMode,
      surfaceSetBy,
      delaySec: Number(delaySel.value) || 0,
      blurFirst: !!blurCb.checked,
      videoSetBy,
    };
    try { void chrome.storage.local.set({ [OPTS_KEY]: o }); } catch {}
    updateOptsState(o);
    applyVideoUI(o.video);
    return o;
  }
  function updateOptsState(o) {
    const bits = [];
    // Lead with the thing that changes what the browser will do to you.
    bits.push(o.video ? "video" : "no video");
    if (o.delaySec > 0) bits.push(`${o.delaySec}s delay`);
    if (o.blurFirst) bits.push("blur first");
    if (optsState) optsState.textContent = bits.join(" · ");
  }
  /**
   * Surface and microphone describe a video recording and nothing else, so with
   * video off they are disabled rather than hidden — a control that vanishes
   * reads as a bug, one that greys out reads as "turn the thing above on".
   * The hero button's own label changes too: it is the only part of the popup a
   * user in a hurry reads, and it must not promise a recording it won't make.
   */
  function applyVideoUI(on) {
    // The pill IS the on/off control now — see selectCaptureMode. This just
    // keeps its visual state in sync with whatever last changed videoCb,
    // whether that was a pill click or the legacy migration.
    if (pillEventsOnlyBtn) pillEventsOnlyBtn.setAttribute("aria-pressed", String(!on));
    if (pillEventsVideoBtn) pillEventsVideoBtn.setAttribute("aria-pressed", String(on));
    // Capture/delay/mic/blur only describe a video, so the whole block is
    // hidden — not disabled-and-dimmed — while video is off. "Events only"
    // then stays a two-line state instead of four greyed-out rows.
    const optsBody = document.getElementById("recordOptsBody");
    if (optsBody) optsBody.style.display = on ? "" : "none";
    // Tab is never pre-disabled here — see the click handler below for why.
    // A short tag on the button's row; the full sentence is its tooltip.
    const sub = document.getElementById("ctaSub");
    if (sub) {
      sub.textContent = on ? (surfaceMode === "tab" ? "Video · tab" : "Video · screen") : "Events";
    }
    const ctaBtn = document.getElementById("btnCaptureBug");
    if (ctaBtn && !ctaBtn.disabled) {
      ctaBtn.title = on
        ? (surfaceMode === "tab" ? "Records this tab with video, console, network and actions. Stop when done." : "Records a window or screen with video, console, network and actions. Stop when done.")
        : "Captures console, network, actions and a replay, with no video. Stop when done.";
    }
    // Both icons are in popup.html; show one. No innerHTML — see the comment
    // on the markup.
    const iconEvents = document.getElementById("ctaIconEvents");
    const iconVideo = document.getElementById("ctaIconVideo");
    if (iconEvents) iconEvents.style.display = on ? "none" : "";
    if (iconVideo) iconVideo.style.display = on ? "" : "none";
  }
  {
    const o = await loadRecordOpts();
    // The default itself now comes from the worker (on, for both install and
    // update) and from the legacy migration, so this only has to render what
    // was decided. Still `=== true` rather than truthy: a storage read that
    // came back empty must land on off, not on whatever coerces.
    if (videoCb) videoCb.checked = o.video === true;
    if (o.videoSetBy === "user") videoSetBy = "user";
    ({ surfaceMode, surfaceSetBy } = resolveSurface(o, TAB_CAPTURE_DECLARED));
    if (!TAB_CAPTURE_DECLARED) {
      // Desktop is the only surface here, so there is nothing to choose.
      const surfaceRow = document.getElementById("surfaceModeRow");
      if (surfaceRow) surfaceRow.style.display = "none";
    }
    renderSurfaceButtons();
    if (o.delaySec) delaySel.value = String(o.delaySec);
    renderDelayButtons();
    blurCb.checked = !!o.blurFirst;
    updateOptsState({
      video: videoCb ? videoCb.checked : false,
      surfaceMode,
      delaySec: Number(delaySel.value) || 0,
      blurFirst: blurCb.checked,
    });
    applyVideoUI(videoCb ? videoCb.checked : false);
    // The checkbox gets its own handler: toggling it is the one action that
    // means "I have decided about video".
    if (videoCb) videoCb.addEventListener("change", () => { markVideoChosen(); saveRecordOpts(); });
    [delaySel, blurCb].filter(Boolean).forEach((el) => el.addEventListener("change", saveRecordOpts));
    if (surfaceDesktopBtn) {
      surfaceDesktopBtn.addEventListener("click", () => {
        surfaceMode = "desktop";
        surfaceSetBy = "user";
        renderSurfaceButtons();
        // The hero subtitle names the surface; keep it true.
        if (!stateResponse?.capturing) applyVideoUI(videoCb ? videoCb.checked : false);
        saveRecordOpts();
      });
    }
    if (surfaceTabBtn) {
      surfaceTabBtn.addEventListener("click", () => {
        surfaceMode = "tab";
        surfaceSetBy = "user";
        renderSurfaceButtons();
        if (!stateResponse?.capturing) applyVideoUI(videoCb ? videoCb.checked : false);
        saveRecordOpts();
      });
    }
    if (pillEventsOnlyBtn) pillEventsOnlyBtn.addEventListener("click", () => selectCaptureMode(false));
    if (pillEventsVideoBtn) pillEventsVideoBtn.addEventListener("click", () => selectCaptureMode(true));
    delaySegBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        delaySel.value = btn.dataset.delay;
        renderDelayButtons();
        delaySel.dispatchEvent(new Event("change"));
      });
    });
  }
  // Applied last, deliberately: applyVideoUI() above also writes ctaSub, and
  // a capture already running on this tab must win that race, not lose it.
  if (stateResponse?.capturing) applyCapturingUI();

  document.getElementById("btnCaptureBug").addEventListener("click", async () => {
    const o = saveRecordOpts();
    const opts = {
      video: o.video,
      // Only meaningful with video on; sent as false/undefined otherwise so the
      // page side can't mistake a leftover pref for a request to record.
      withMic: o.video && micOn,
      blurFirst: o.blurFirst,
      delaySec: o.delaySec,
      surfaceMode: o.video ? o.surfaceMode : undefined,
    };
    await runCombo("TB_START_RECORDING", o.video ? "Starting recording…" : "Starting capture…", opts);
  });

  // Record test: events only; Stop saves the steps as a test (the page says so and offers Save as ticket).
  document.getElementById("btnRecordTest")?.addEventListener("click", async () => {
    await runCombo("TB_START_RECORDING", "Starting test recording…", { video: false, asTest: true });
  });
  document.getElementById("btnOpenTests")?.addEventListener("click", () => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL("home.html#tests") }); } catch {}
    setTimeout(() => window.close(), 150);
  });

  // ── Screenshot options — Crop (existing drag-select tool) vs Visible
  // (today's instant viewport shot), plus a start delay. Persisted the same
  // way the video delay/surface prefs are: plain localStorage, since this is
  // a per-browser UI preference, not report data.
  const SHOT_MODE_KEY = "tracebug_screenshot_mode";
  const SHOT_DELAY_KEY = "tracebug_screenshot_delay";
  let shotMode = "visible";
  try { shotMode = localStorage.getItem(SHOT_MODE_KEY) || "visible"; } catch {}
  let shotDelaySec = 0;
  try { shotDelaySec = Number(localStorage.getItem(SHOT_DELAY_KEY)) || 0; } catch {}

  const shotToggle = document.getElementById("screenshotOptsToggle");
  const shotCardSub = document.getElementById("screenshotCardSub");
  const shotBody = document.getElementById("screenshotOptsBody");
  const shotModeBtns = Array.from(document.querySelectorAll("#shotModeSeg .seg-opt"));
  const shotDelayBtns = Array.from(document.querySelectorAll("#shotDelaySeg .seg-opt"));

  // The card's own subtitle says exactly what a click will do, so there is
  // no separate expand-to-see-settings step just to answer that question.
  function renderShotSummary() {
    const modeLabel = shotMode === "crop" ? "Crop" : "Visible";
    if (shotCardSub) shotCardSub.textContent = shotDelaySec > 0 ? `${modeLabel} · ${shotDelaySec}s` : modeLabel;
  }
  function renderShotButtons() {
    shotModeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === shotMode)));
    shotDelayBtns.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.delay) === shotDelaySec)));
    renderShotSummary();
  }
  renderShotButtons();

  shotToggle?.addEventListener("click", () => {
    const expanded = shotToggle.getAttribute("aria-expanded") === "true";
    shotToggle.setAttribute("aria-expanded", String(!expanded));
    if (shotBody) shotBody.style.display = expanded ? "none" : "flex";
  });
  shotModeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      shotMode = btn.dataset.mode;
      try { localStorage.setItem(SHOT_MODE_KEY, shotMode); } catch {}
      renderShotButtons();
    });
  });
  shotDelayBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      shotDelaySec = Number(btn.dataset.delay) || 0;
      try { localStorage.setItem(SHOT_DELAY_KEY, String(shotDelaySec)); } catch {}
      renderShotButtons();
    });
  });

  // ── Secondary: Screenshot only — old one-shot Capture flow ──────────
  document.getElementById("btnScreenshot").addEventListener("click", async () => {
    await runCombo("TB_CAPTURE_NOW", shotMode === "crop" ? "Drag to select an area…" : "Capturing screenshot…", {
      crop: shotMode === "crop",
      delaySec: shotDelaySec,
    });
  });

  // ── Secondary: View tickets ──────────────────────────────────────────
  document.getElementById("btnViewTickets").addEventListener("click", async () => {
    await runCombo("TB_VIEW_TICKETS", "Opening tickets…");
  });

  // ── Secondary: Inspect element — style evidence for design-QA bugs ───
  document.getElementById("btnInspect").addEventListener("click", async () => {
    await runCombo("TB_INSPECT", "Starting inspect…");
  });

  // ── Site Audit — the first card ──────────────────────────────────────────
  // The card's main row runs All checks at once; its chevron (#btnAudit) opens
  // the menu of scans (plan §4a), each of which runs that scan and opens the
  // panel on the page.
  document.getElementById("btnAuditRun")?.addEventListener("click", async () => {
    await runCombo("TB_RUN_AUDIT", "Checking this page…", { scan: "full" });
  });
  void initAccount();
  const auditBtn = document.getElementById("btnAudit");
  const auditMenu = document.getElementById("auditMenu");
  const setAuditMenu = (open) => {
    auditMenu.hidden = !open;
    auditBtn.setAttribute("aria-expanded", String(open));
    if (open) auditMenu.querySelector(".audit-item")?.focus();
  };
  auditBtn.addEventListener("click", () => setAuditMenu(auditMenu.hidden));
  auditMenu.addEventListener("keydown", (e) => {
    const items = Array.from(auditMenu.querySelectorAll(".audit-item"));
    const i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); setAuditMenu(false); auditBtn.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  auditMenu.querySelectorAll(".audit-item").forEach((item) => {
    item.addEventListener("click", async () => {
      setAuditMenu(false);
      await runCombo("TB_RUN_AUDIT", "Checking this page…", { scan: item.dataset.scan });
    });
  });

  // ── Stop a capture already running on this tab — shown by
  // applyCapturingUI() instead of the (disabled) hero button. Relays into
  // the page the same way TB_START_RECORDING does; the page decides whether
  // that means stopVideoRecording() or stopEventsCapture() (tracebug-init.js).
  document.getElementById("btnStopCapture").addEventListener("click", async () => {
    await runCombo("TB_STOP_RECORDING", "Stopping…");
  });
});

// ── Helpers ─────────────────────────────────────────────────────────────────

async function runCombo(messageType, busyText, extra) {
  if (!currentTabId) return;
  // NO permission request here, deliberately.
  //
  // This used to call permissions.request({origins:["<all_urls>"]}) as its
  // first await, so a user's very first click on ANY action met Chrome's
  // "Read and change all your data on all websites" dialog - unexplained, and
  // immediately after an install screen that asked for nothing. That reads as
  // a bait and switch, and it is the opposite of what 1.11 is for.
  //
  // `activeTab` already covers the action the user just clicked: the capture
  // works on this page either way. There is no popup opt-in row requesting
  // <all_urls> any more (T-13, docs/audit/product-review.md) - it bought
  // only a cosmetic toolbar-visibility convenience, not a capability worth a
  // broad permission prompt. A user who already granted it in an earlier
  // version can still see and remove it from options.html.
  setBusy(true);
  showToast(busyText);
  try {
    const res = await sendWithin({ type: messageType, tabId: currentTabId, ...(extra || {}) }, 120000);
    if (res?.error) {
      reportFailure(res.error);
      return;
    }
    // Tab mode fell back to the picker server-side (no tabCapture API, or the
    // permission check raced a revoke) — say so rather than silently landing
    // on Desktop with no explanation for why a picker just appeared. Do NOT
    // auto-close here: the native "Choose what to share" dialog about to open
    // steals focus and closes this popup on its own a moment later anyway, so
    // a timed window.close() only raced that and usually lost — the one
    // sentence explaining what just happened was never actually readable.
    if (res?.tabModeFallback) {
      showToast("Tab recording wasn't available — showing the share picker instead.");
      return;
    }
    // Positive confirmation for the one mode with no picker to show instead —
    // otherwise "it worked" and "it silently fell back" look identical for a
    // moment, and the fallback case above is the one that must NOT be
    // mistaken for this one.
    if (extra?.surfaceMode === "tab") {
      showToast("Recording this tab — no share picker");
    }
    // Success — close popup so focus returns to the page, where the modal /
    // HUD / panel is about to appear.
    setTimeout(() => window.close(), 350);
  } catch (err) {
    reportFailure(err);
  }
}

/** sendMessage that gives up: a worker that never answers can't leave the
 *  popup busy forever (A-38). */
function sendWithin(message, ms) {
  let timer;
  return Promise.race([
    chrome.runtime.sendMessage(message),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("TraceBug didn't answer in time. Reload the page and try again.")), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * An action failed. Phase 3's rule: never a no-op, and never a raw browser
 * string on its own. A mapping that carries a next step takes over the whole
 * popup (a 2.5s toast scrolls an instruction away before it can be read); a
 * mapping without one stays a toast so the user can retry immediately.
 */
function reportFailure(err) {
  setBusy(false);
  const verdict = PageSupport.explainInjectionError(err);
  if (verdict.action) showUnavailable(verdict, currentTabUrl);
  else showToast(verdict.detail || verdict.title, true);
}

function setBusy(busy) {
  ["btnAuditRun", "btnAudit", "btnCaptureBug", "btnRecordTest", "btnScreenshot", "btnViewTickets", "btnInspect", "btnStopCapture"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = busy;
  });
}

/** A capture is already running on this tab (GET_STATE's `capturing`). The
 *  hero button looks identical to the idle state otherwise, and clicking it
 *  would silently discard the running session instead of doing nothing -
 *  the toolbar's red REC badge is the only other hint, and it's not visible
 *  from inside the popup. Disabling here, not hiding: the button vanishing
 *  would read as a bug. The hero's own disabled state already prevents a
 *  second capture from starting before this one stops — what it does NOT do
 *  is give the user a way to stop from here, which is what btnStopCapture is
 *  for: a user who closed the tab the on-page bar was on, or who never
 *  learned where it is, had no way back in before this existed. */
function applyCapturingUI() {
  const btn = document.getElementById("btnCaptureBug");
  const title = document.getElementById("ctaTitle");
  const sub = document.getElementById("ctaSub");
  const stopBtn = document.getElementById("btnStopCapture");
  if (btn) btn.disabled = true;
  if (title) title.textContent = "Capturing…";
  if (sub) sub.textContent = "Running";
  if (btn) btn.title = "A capture is already running on this tab";
  if (stopBtn) stopBtn.style.display = "flex";
  const rec = document.getElementById("btnRecordTest");
  if (rec) { rec.disabled = true; rec.title = "A capture is already running on this tab"; }
}

function updateHint(isLoaded) {
  const dot = document.getElementById("hintDot");
  const text = document.getElementById("hintText");
  if (!dot || !text) return;

  const base = isLoaded
    ? "TraceBug is loaded on this tab. Reload to remove."
    : "Nothing is tracked until you pick an action above.";

  // The shortcut now works on any tab, cold — it is a real browser command,
  // not a page handler — so the old "once TraceBug is on a page" caveat is
  // gone with it.
  text.textContent = boundShortcut
    ? `${base} Tip: ${boundShortcut} screenshots this tab and opens a bug ticket.`
    : `${base} No capture shortcut is set.`;

  dot.classList.toggle("active", !!isLoaded);

  // Compact pass (2026-12-03): the box shows only when it says something the
  // buttons don't — TraceBug is loaded here, or no shortcut is set. The
  // shortcut tip otherwise rides on the Screenshot button's tooltip.
  const box = document.getElementById("hint");
  if (box) box.style.display = isLoaded || !boundShortcut ? "" : "none";
  const shotBtn = document.getElementById("btnScreenshot");
  if (shotBtn && boundShortcut) shotBtn.title = `Screenshot this tab. Shortcut: ${boundShortcut} (screenshots this tab and opens a bug ticket)`;

  const link = document.getElementById("hintShortcut");
  if (!link) return;
  if (boundShortcut) {
    link.style.display = "none";
    return;
  }
  // Nothing bound — most likely the browser refused Ctrl+Shift+B because it
  // already owns it. Offer the page where the user can pick their own.
  link.style.display = "inline-block";
  link.textContent = "Set a shortcut";
  link.title = `Opens ${shortcutsPageUrl()}, where you can assign a key to TraceBug`;
  link.onclick = () => {
    try {
      chrome.tabs.create({ url: shortcutsPageUrl() });
      window.close();
    } catch {
      showToast("Open your browser's extension shortcuts page to assign a key", true);
    }
  };
}

function showToast(msg, isError) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "toast" + (isError ? " error" : "");
  t.style.display = "block";
  setTimeout(() => { t.style.display = "none"; }, 2500);
}

/**
 * A toast that tells the user how to fix something, and does not time out.
 *
 * 2.5 seconds is enough to read "Copied", and nowhere near enough to read an
 * instruction and act on it. Anything that names a fix has to stay on screen
 * until it is dismissed, and carry the route to that fix - Phase 3's rule was
 * that nothing in this popup may end in a no-op, and "allow it somewhere" with
 * no way to get there is a no-op with extra steps.
 */
function showToastAction(msg, actionLabel, onAction, steps) {
  const t = document.getElementById("toast");
  t.className = "toast error";
  t.textContent = "";
  t.style.display = "block";

  const line = document.createElement("div");
  line.textContent = msg;
  t.appendChild(line);

  if (steps) {
    const hint = document.createElement("div");
    hint.style.cssText = "margin-top:5px;font-weight:400;opacity:0.85;line-height:1.45";
    hint.textContent = steps;
    t.appendChild(hint);
  }

  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:8px;margin-top:8px";
  if (onAction) {
    const act = document.createElement("button");
    act.textContent = actionLabel;
    act.style.cssText = "background:var(--error);color:#fff;border:0;border-radius:6px;padding:5px 10px;font-weight:600;font-size:11.5px;font-family:inherit;cursor:pointer";
    act.addEventListener("click", onAction);
    row.appendChild(act);
  }
  const dismiss = document.createElement("button");
  dismiss.textContent = "Dismiss";
  dismiss.style.cssText = "background:none;border:0;color:inherit;opacity:0.75;font-weight:600;font-size:11.5px;font-family:inherit;cursor:pointer;padding:5px 2px";
  dismiss.addEventListener("click", () => { t.style.display = "none"; });
  row.appendChild(dismiss);
  t.appendChild(row);
}

/**
 * Report a microphone problem under the microphone control, with a route out.
 *
 * WHY THE POPUP CANNOT DO THIS ITSELF: an extension popup closes the instant it
 * loses focus, and Chrome's microphone prompt takes focus. So the prompt kills
 * the popup, the pending getUserMedia rejects, and the user sees NotAllowedError
 * having never been asked anything. That is why TraceBug appeared under NO
 * blocked list in chrome://settings - it was never blocked; it was never asked.
 *
 * The grant therefore has to happen on a page that survives: TraceBug settings,
 * which is a real tab. It asks there, the grant persists for the extension
 * origin, and the offscreen recorder then gets the mic for every later recording.
 */
// Jumps to the one tab that can survive the native mic/cam prompt — used by
// both the mic toggle (when permission is still unasked) and the notice below
// (when it is blocked) so there's one route out, not two slightly different
// ones.
//
// MUST use chrome.tabs.create with the #mic hash, not chrome.runtime.
// openOptionsPage() — that API opens options.html with no way to pass a
// hash, so options.js's `if (location.hash === "#mic")` deep link (scroll to
// the mic card + ask immediately) never ran, and a click landed on the plain
// settings page instead — found by hand-testing: the user had to notice the
// Microphone card themselves, scroll to it past AI Debugger/GitHub/Linear/
// Slack, and click "Allow microphone" manually. That's the whole extra
// friction this flow exists to remove.
function openMicSettings() {
  try {
    chrome.tabs.create({ url: chrome.runtime.getURL("options.html#mic") });
  } catch {
    try { chrome.runtime.openOptionsPage(); } catch {}
  }
  window.close();
}

function showMicNotice(err) {
  const box = document.getElementById("micNotice");
  if (!box) return;
  box.textContent = "";
  box.style.display = "block";

  const name = (err && err.name) || "";
  const noDevice = name === "NotFoundError" || name === "DevicesNotFoundError";

  const line = document.createElement("div");
  line.textContent = noDevice
    ? "No microphone found on this computer."
    : "The microphone is blocked for TraceBug.";
  box.appendChild(line);

  if (!noDevice) {
    const steps = document.createElement("div");
    steps.className = "mic-notice-steps";
    steps.textContent = "Use the padlock in the address bar of any page (or chrome://settings/content/microphone) to allow it, then try again — or fix it from TraceBug settings.";
    box.appendChild(steps);

    const go = document.createElement("button");
    go.textContent = "Open TraceBug settings";
    go.addEventListener("click", openMicSettings);
    box.appendChild(go);
  }

  const dismiss = document.createElement("button");
  dismiss.className = "ghost";
  dismiss.textContent = "Dismiss";
  dismiss.addEventListener("click", () => { box.style.display = "none"; });
  box.appendChild(dismiss);
}

// Redaction rules UI moved to options.html/options.js (2026-10-27).

// ── "What's new" after an update (Phase 4 Step D) ───────────────────────────
// background.js records which version landed (tb_whats_new); the copy lives
// HERE, keyed by that version, and literal. Deliberately not generated from the
// changelog and not templated on the version number: every line below is a
// claim about 1.11 specifically, and three of them stop being true the moment
// 1.12 changes something. A version with no entry shows no card.
//
// The capture line is an INVITATION, not an announcement, and that is load
// bearing: this card is only ever shown on UPDATE, and an updating user keeps
// video ON (background.js seedRecordOptsDefault). "Captures no longer share
// your screen" would be false for every single person who reads it.
const WHATS_NEW_KEY = "tb_whats_new";
const WHATS_NEW = {
  // Shown to people updating from 1.13 or 1.14 (1.14.0 shipped without a card,
  // so its headline, GitHub issues, rides along in the last line).
  // 2.0.1 is a security fix. People updating straight from 1.x land on "2.0.1",
  // so it repeats the 2.0 lines; people already on 2.0.0 see them once more.
  // 2.1.0: people updating from 2.0.x see the two new lines; from 1.x the last
  // line points at 2.0's headline.
  "2.1.0": {
    label: "New in 2.1.0",
    lines: [
      "Verify fixes: replay every test linked to the tickets your agent fixed, and see which are really fixed (Chrome, Edge)",
      "Save as test suggests what to check: the message shown, the page it ends on, the heading",
      "Since 2.0: Home, Send to GitHub or Jira, and Replay a saved test after the fix",
    ],
  },
  "2.0.1": {
    label: "New in 2.0",
    lines: [
      "Home: every ticket you saved, with its recording, from every site (the house icon above)",
      "Send to GitHub or Jira, and Write it for me fills the ticket with on-device AI",
      "Save a bug as a test, then Replay it after the fix (Chrome, Edge)",
      "2.0.1: security and reliability fixes",
    ],
  },
  "2.0.0": {
    label: "New in 2.0.0",
    lines: [
      "Home: every ticket you saved, with its recording, from every site (the house icon above)",
      "Send to GitHub or Jira, and Write it for me fills the ticket with on-device AI",
      "Your coding agent can mark a bug fixed, and Inspect names the React component",
      "Save a bug as a test: Check what the page should show, then Replay it after the fix (Chrome, Edge)",
    ],
  },
  "1.13.0": {
    label: "New in 1.13.0",
    lines: [
      "Draw on the page while you record, and trim the video in the ticket",
      "A rebuilt screenshot editor: arrows, steps, pixelate, eraser and more",
      "Site Audit keeps its last result and hands the fix to your coding agent",
    ],
  },
  "1.12.0": {
    label: "New in 1.12.0",
    lines: [
      "Site Audit: score any page for accessibility, layout, performance and SEO",
      "A side panel stays open while you locate each problem, with how to fix it",
      "Export the audit and your coding agent can fix it, with three new MCP tools",
    ],
  },
  "1.11.6": {
    label: "New in 1.11.6",
    lines: [
      "Reports flag only real failures and say what they captured and what they missed",
      "Private by default: URL tokens, hidden fields and cookie values stay out of reports",
      "Simpler AI hand-off: one setup command, and your agent finds reports in Downloads",
    ],
  },
  "1.11.5": {
    label: "New in 1.11.5",
    lines: [
      "Tab recording just starts — no permission prompt, no “Choose what to share” dialog",
      "Your microphone is now in Tab recordings, together with the tab's sound",
      "Stopping a recording right after starting no longer leaves an empty video",
    ],
  },
  "1.11.4": {
    label: "New in 1.11.4",
    lines: [
      "Reports show what a button acted on, e.g. Apply coupon (coupon = “SAVE20”)",
      "Logged errors (console.error) keep their message and stack trace",
      "No more favicon 404s cluttering the repro steps and the AI prompt",
    ],
  },
  "1.11.3": {
    label: "New in 1.11.3",
    lines: [
      "Screen recording is back — turn on “Record video too” in Record options",
      "A “Tab” record mode — captures the current tab with no browser share picker (asks once for permission)",
      "Choose which microphone records, and see the mic's state right in the popup",
      "Screenshot options: the visible area or a crop, now or after a short delay",
      "Works on sites with strict security policies, and on sites that run their own copy of TraceBug",
    ],
  },
  "1.11.2": {
    label: "New in 1.11.2",
    lines: [
      "Screen recording is back — turn on “Record video too” in Record options",
      "Works properly on sites that run their own copy of TraceBug — and steps aside where that site's own toolbar is already up",
      "Tracker buttons say what they do: “Send to GitHub” asks you first, “Copy” copies",
      "No more hand-off dialog after every export — a one-line link to open it in your AI agent instead",
      "“Keep capturing across sites” is gone — it asked for every site and saved one click. Granted it before? Remove it in TraceBug settings",
    ],
  },
  "1.11.1": {
    label: "New in 1.11.1",
    lines: [
      "Network requests are no longer listed twice — and a method we can't know now shows “—” instead of a guessed GET",
      "Typing in rich editors (chat composers, comment boxes, doc editors) is captured, under the same redaction rules as any field",
      "A capture no longer comes back after you leave a site — and the page you land on tells you where it went",
      "The capture bar shows what it has: “Replay, not video · N events · M requests”",
      "A warning when the page's content sits in embedded frames, which aren't captured yet",
    ],
    warning: "Screen recording is still paused and now returns in 1.11.2 — your setting is kept.",
  },
  "1.11.0": {
    label: "New in 1.11",
    lines: [
      "Screen recording is paused in this version and returns in 1.11.1 — your setting is kept. Console, network, clicks and replay are captured as usual.",
      "No more “read all your data” warning at install",
      "Tokens and API keys now live in TraceBug settings, not in the sites you test",
      "Every GitHub, Linear or Slack send asks you first",
    ],
    warning: "Set up GitHub, Linear, Slack or an AI key before 1.11? Please revoke and re-create it.",
  },
};

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * The check mark, built with createElementNS rather than innerHTML.
 *
 * innerHTML here is what web-ext flags as UNSAFE_VAR_ASSIGNMENT, and the
 * warning is fair even for a string literal: it makes the next edit to this
 * function an injection point. Six lines of DOM calls, no warning, no risk.
 */
function wnCheckIcon() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "3");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M20 6 9 17l-5-5");
  svg.appendChild(path);
  return svg;
}

/**
 * Show the card if, and only if, an update landed on a version this file has
 * copy for. Dismissing clears the key, so it never returns for that version.
 */
async function initWhatsNew() {
  const card = document.getElementById("whatsNew");
  if (!card) return;
  let version = "";
  try { version = (await chrome.storage.local.get(WHATS_NEW_KEY))[WHATS_NEW_KEY] || ""; } catch { return; }
  const copy = WHATS_NEW[version];
  if (!copy) {
    // Either nothing landed, or it landed on a version with nothing to say.
    // Drop a stale flag so it is not reconsidered on every popup open.
    if (version) { try { void chrome.storage.local.remove(WHATS_NEW_KEY); } catch {} }
    return;
  }

  document.getElementById("whatsNewLabel").textContent = copy.label;
  const list = document.getElementById("whatsNewList");
  for (const line of copy.lines) {
    const li = document.createElement("li");
    li.className = "wn-item";
    // The icon is built as nodes; the copy is set as text. Neither path goes
    // through innerHTML.
    const text = document.createElement("span");
    text.textContent = line;
    li.append(wnCheckIcon(), text);
    list.appendChild(li);
  }
  if (copy.warning) {
    const warn = document.getElementById("whatsNewWarn");
    warn.textContent = copy.warning;
    warn.style.display = "";
  }
  document.getElementById("whatsNewGot").addEventListener("click", () => {
    card.style.display = "none";
    try { void chrome.storage.local.remove(WHATS_NEW_KEY); } catch {}
  });
  card.style.display = "";
}

// ── Optional email ask (docs/launch/email-capture-plan.md) ────────────────
// The worker counts real results (audit / ticket / export) and marks the ask
// "due" after the 2nd. It's an ask, never a wall: every path leaves TraceBug
// fully working. Showing it counts as a ✕ (so ignoring it never nags); "No
// thanks" or a signup ends it for good. The only things ever sent are the
// address the user types and, if they tick the box, the three counts shown.
const EMAIL_ASK_KEY = "tb_email_ask_v1";

async function setEmailAskState(state) {
  try {
    const st = (await chrome.storage.local.get(EMAIL_ASK_KEY))[EMAIL_ASK_KEY] || {};
    await chrome.storage.local.set({ [EMAIL_ASK_KEY]: { ...st, state } });
  } catch {}
}

/**
 * Firefox 140+: email (and the optional usage counts) are declared as optional
 * data collection (build-ext.mjs); ask before they first leave the browser.
 * Call before any await in the handler (needs the user gesture). Chrome and
 * Firefox < 140: resolves true. Same helper in signin.js.
 */
function requestDataConsent(kinds) {
  const api = globalThis.browser;
  let declared = [];
  try { declared = chrome.runtime.getManifest().browser_specific_settings?.gecko?.data_collection_permissions?.optional || []; } catch {}
  const wanted = kinds.filter((k) => declared.includes(k));
  if (!wanted.length || !api?.permissions?.request) return Promise.resolve(true);
  return api.permissions.request({ data_collection: wanted }).catch(() => true);
}

async function initEmailAsk() {
  const form = document.getElementById("emailAsk");
  if (!form) return;
  // One card at a time: a "What's new" card wins this open.
  const wn = document.getElementById("whatsNew");
  if (wn && wn.style.display !== "none") return;
  let st, gate;
  try {
    const r = await chrome.storage.local.get([EMAIL_ASK_KEY, "tb_audit_gate_v1"]);
    st = r[EMAIL_ASK_KEY];
    gate = r.tb_audit_gate_v1;
  } catch { return; }
  if (!st || st.state !== "due") return;
  // Signed in for Site Audit (ADR 009): we have the address, and the sign-in page
  // already offered the news box. Never ask again; left "due" so a sign-out brings it back.
  if (gate && gate.account && gate.account.email) return;

  const retry = st.source === "ext-retry-10";
  // Shown = as if closed with ✕: the first showing may come back once at the
  // 10th result, the retry never does.
  await setEmailAskState(retry ? "done" : "snoozed");

  const counts = { audit: 0, ticket: 0, export: 0, ...(st.counts || {}) };
  const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  document.getElementById("emailAskCounts").textContent =
    `${plural(counts.audit, "audit")}, ${plural(counts.ticket, "saved ticket")}, ${plural(counts.export, "export")}`;

  const msg = document.getElementById("emailAskMsg");
  const hideSoon = (ms) => setTimeout(() => { form.style.display = "none"; }, ms);
  document.getElementById("emailAskClose").addEventListener("click", () => { form.style.display = "none"; });
  document.getElementById("emailAskNo").addEventListener("click", () => {
    form.style.display = "none";
    void setEmailAskState("done");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("emailAskInput");
    const btn = document.getElementById("emailAskSubmit");
    const email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      msg.textContent = "That doesn't look like an email address.";
      input.focus();
      return;
    }
    // Before any await: Firefox's consent prompt needs the submit gesture.
    const withUsage = document.getElementById("emailAskUsage").checked;
    if (!(await requestDataConsent(withUsage ? ["personallyIdentifyingInfo", "technicalAndInteraction"] : ["personallyIdentifyingInfo"]))) {
      msg.textContent = "Firefox needs your OK to send your email address to TraceBug. Nothing was sent.";
      return;
    }
    btn.disabled = true;
    btn.textContent = "Adding…";
    msg.textContent = "";
    const body = { email, source: st.source || "ext-audit-2" };
    if (withUsage) body.usage = counts;
    await loadCloudEndpoint();
    try {
      const res = await fetch(`${cloudEndpoint}/api/notify-me`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        // Host permission would otherwise attach the user's tracebug.dev cookies;
        // the signup needs nothing but the body.
        credentials: "omit",
      });
      if (res.status === 429) {
        btn.disabled = false;
        btn.textContent = "Keep me posted";
        msg.textContent = "Too many sign-ups from here. Try again in a few minutes.";
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const status = (await res.json().catch(() => ({})))?.status;
      const already = status === "subscribed";
      void setEmailAskState("done");
      for (const el of form.querySelectorAll(".ea-text, .ea-row, .ea-usage, .ea-foot")) el.style.display = "none";
      msg.textContent = already ? "✓ You're already on the list. Thanks!"
        : status === "queued" ? "✓ Saved. Your confirmation email may take up to a day to arrive."
        : "✓ Almost done: check your inbox for a link to confirm.";
      hideSoon(5000);
    } catch {
      btn.disabled = false;
      btn.textContent = "Keep me posted";
      msg.textContent = "";
      msg.append("Couldn't reach tracebug.dev. Try again, or sign up at ");
      const a = document.createElement("a");
      a.href = "https://tracebug.dev/#updates";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "tracebug.dev";
      msg.append(a, ".");
    }
  });

  form.style.display = "";
}

// Cross-site opt-in row (initCrossSiteOptIn) removed, T-13
// (docs/audit/product-review.md): granting <all_urls> bought only a
// cosmetic toolbar-visibility convenience, not a capability worth a broad
// permission prompt — the extension defers entirely from any tab with a
// host page's own TraceBug UI regardless (sdk-isolation-1.11.2.md), and a
// capture never survived cross-origin navigation either way, with or
// without this permission. A user who already granted it in an earlier
// version can still see and remove it from options.html. Revisit when ADR
// 008 (v2.0) makes captures actually survive cross-origin navigation.

// Diagnostics UI moved to options.html/options.js (2026-10-27) alongside
// Redaction rules — see the same note at that section's old location above.
// The options-page version omits the page-classification field this popup
// version had (diagPageState(), read from the tab the popup opened for):
// options.html isn't tied to any one tab, so there is nothing to classify.

// ── Site Audit account (ADR 009) ───────────────────────────────────────────
// Header person icon: green dot when signed in. Its menu shows who is signed
// in (or how many free audits are left) with Sign in / Sign out / Delete.
// Sign-in and delete happen on signin.html (needs an emailed code); sign out
// only forgets the account on this browser. The Audit card's subtitle shows
// the free audits left, same wording as the panel.
async function initAccount() {
  const btn = document.getElementById("acctBtn");
  const menu = document.getElementById("acctMenu");
  if (!btn || !menu) return;
  const $id = (id) => document.getElementById(id);
  const auditSub = document.querySelector("#btnAuditRun .action-card-sub");
  const defaultSub = auditSub ? auditSub.textContent : "";

  async function render() {
    let p = null;
    let account = null;
    try { p = await chrome.runtime.sendMessage({ type: "TB_AUDIT_PERMIT" }); } catch {}
    try { account = ((await chrome.storage.local.get("tb_audit_gate_v1")).tb_audit_gate_v1 || {}).account || null; } catch {}
    const signedIn = !!(account && account.email);
    const left = p && typeof p.remaining === "number" ? p.remaining : null;
    // The icon is account chrome for a feature that needs it only after the
    // free audits; until then it only advertised a gate (growth audit E2).
    // Shown once signed in (to sign out / delete) or once the free audits are used.
    btn.hidden = !(signedIn || left === 0);
    if (btn.hidden) setOpen(false);
    btn.querySelector(".hd-acct-dot").hidden = !signedIn;
    btn.title = signedIn ? `Signed in as ${account.email}` : "Site Audit account: not signed in";
    $id("acctTitle").textContent = signedIn ? account.email : "Not signed in";
    $id("acctSub").textContent = signedIn ? "Site Audit unlocked"
      : left === null ? "Site Audit: 3 free audits, then a free account"
      : left > 0 ? `${left} of ${p.free} free audits left`
      : "Free audits used: sign in to keep scanning";
    $id("acctSignIn").hidden = signedIn;
    $id("acctSignOut").hidden = !signedIn;
    $id("acctDelete").hidden = !signedIn;
    if (auditSub) {
      auditSub.textContent = signedIn || left === null || left >= (p && p.free) ? defaultSub
        : !p.allowed ? "Free audits used · sign in free to keep scanning"
        : left === 0 ? defaultSub // the fail-open hour
        : `${left} free audit${left === 1 ? "" : "s"} left · then a free account`;
    }
  }

  const setOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  const openPage = (q) => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL(`signin.html${q || ""}`) }); } catch {}
    window.close();
  };
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(menu.hidden); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { setOpen(false); btn.focus(); } });
  $id("acctSignIn").addEventListener("click", () => openPage(""));
  $id("acctDelete").addEventListener("click", () => openPage("?mode=delete"));
  $id("acctSignOut").addEventListener("click", async () => {
    try {
      const g = (await chrome.storage.local.get("tb_audit_gate_v1")).tb_audit_gate_v1 || {};
      await chrome.storage.local.set({ tb_audit_gate_v1: { ...g, account: null } });
    } catch {}
    await render();
  });
  await render();
}

// ── Integrations (Phase 13 step 5) ──────────────────────────────────────────
// Header icon: the default tracker's logo, a warning dot when any connection
// needs attention, tooltip "GitHub · owner/repo · connected" (from the
// worker's status model — this is an extension page, so names are fine
// here). Click → the hub view (integrations-hub.js), in place of the main
// view. Sign-in itself runs in settings: see handoff below.
function initIntegrations() {
  const btn = document.getElementById("intBtn");
  const view = document.getElementById("hubView");
  const Hub = window.TraceBugIntegrationsHub;
  if (!btn || !view || !Hub || !window.TraceBugTrackerConnect) return;
  const others = ["mainContent", "unavailable"].map((id) => document.getElementById(id)).filter(Boolean);
  let hidden = [];
  let hub = null;
  const slot = btn.querySelector(".hd-int-logo");
  const plug = slot.firstElementChild;

  function paint(summary) {
    const s = summary || { connections: [], defaultId: null, attention: false, tooltip: "No tracker connected · connect one" };
    btn.title = s.tooltip;
    btn.setAttribute("aria-label", "Integrations: " + s.tooltip);
    btn.dataset.state = s.attention ? "attention" : s.defaultId ? "ok" : "none";
    btn.querySelector(".hd-int-dot").hidden = !s.attention;
    slot.replaceChildren(s.defaultId ? Hub.logo(s.defaultId, 16) : plug);
  }

  // The popup closes the moment a sign-in window or a permission prompt
  // takes focus, so connecting continues in settings, at the same dialog.
  function handoff(kind, tracker) {
    const hash = "#integrations:" + (kind === "signin" ? "connect" : "token") + "=" + tracker;
    try { chrome.tabs.create({ url: chrome.runtime.getURL("options.html" + hash) }); } catch {}
    window.close();
  }

  function open() {
    hidden = others.filter((el) => el.style.display !== "none");
    hidden.forEach((el) => { el.dataset.hubDisplay = el.style.display; el.style.display = "none"; });
    view.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    if (!hub) hub = Hub.mount(document.getElementById("hubMount"), { mode: "popup", handoff, onSummary: paint });
    else hub.reload();
    document.getElementById("hubBack").focus();
  }
  function close() {
    view.hidden = true;
    hidden.forEach((el) => { el.style.display = el.dataset.hubDisplay || ""; });
    hidden = [];
    btn.setAttribute("aria-expanded", "false");
    btn.focus();
  }

  btn.addEventListener("click", () => (view.hidden ? open() : close()));
  document.getElementById("hubBack").addEventListener("click", close);
  document.getElementById("hubSettings").addEventListener("click", () => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL("options.html#integrations") }); } catch {}
    window.close();
  });
  // Esc leaves the hub (the hub's own dialog handles Esc first).
  view.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); close(); }
  });

  TraceBugTrackerConnect.msg("tb:tracker:status").then((res) => paint(res && res.summary));
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && (changes.tb_tracker_auth_v1 || changes.tb_integrations_v1 || changes.tb_tracker_default_v1)) {
        TraceBugTrackerConnect.msg("tb:tracker:status").then((res) => paint(res && res.summary));
      }
    });
  } catch {}
}
