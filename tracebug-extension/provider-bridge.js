// ── Provider bridge: the decision layer, with no I/O ────────────────────────
// Phase 2b. The page→service-worker bridge is the part of TraceBug a hostile
// page would attack. It cannot read the user's GitHub token any more (Phase 2a
// moved it out of the page), but it could try to SPEND it: file issues in the
// user's repo, post to their Slack, burn their LLM credits. The page controls
// the event detail, so every verb is callable by any script on the page.
//
// So: a two-verb allowlist, payloads that carry CONTENT and nothing else, and
// a strict sender check. This file holds only the decisions — no fetch, no
// chrome.* — so tests/provider-bridge.test.ts can load the SHIPPED file in a
// node:vm sandbox and test the real artifact (same pattern as
// secret-migration.js). background.js does the I/O.
// ─────────────────────────────────────────────────────────────────────────────

(function (root) {
  // ── Verb allowlist ────────────────────────────────────────────────────────
  // Exactly two. Anything else — including the tb:rec:* recording verbs, which
  // have their own separate allowlist — is rejected here.
  // tb:ai:local: "Write it for me" with Chrome's on-device model, run by the
  // worker. Nothing leaves the machine, so no window; rate-limited like LLM.
  var VERBS = ["tb:provider:send", "tb:llm:analyze", "tb:ai:local"];

  var TRACKERS = ["github", "linear", "slack", "jira"];

  // Trackers that take a title + body and can be picked in the confirm
  // window's Create panel (ADR 010). Slack is a webhook with its own shape.
  var ISSUE_TRACKERS = ["github", "linear", "jira"];

  // ADR 010 §4: the Create panel's list/connect messages. These return repo,
  // team and account NAMES, which are private, so they are accepted only from
  // the extension's own pages (see validateExtensionPageSender) — never from a
  // content script, so the page under test can neither call them nor read the
  // answers.
  var TRACKER_UI_VERBS = [
    "tb:tracker:status",
    "tb:tracker:containers",
    "tb:tracker:fields",
    "tb:tracker:connect",
    "tb:tracker:connect-poll",
    "tb:tracker:disconnect",
    // Settings / onboarding: the repo/team to start from next time.
    "tb:tracker:set-default",
    // "Reopen GitHub": focus the sign-in popup, or open it again.
    "tb:tracker:connect-show",
    // Integrations hub: which connection the ticket's send button targets.
    "tb:tracker:set-primary",
    // Create panel: "Use a token instead" (checked against the API, then
    // saved — the answer never carries the secret) and "Install TraceBug on
    // GitHub" (the worker opens the page and says when it's closed).
    "tb:tracker:save-token",
    "tb:tracker:open-install",
    "tb:tracker:install-state",
    // A remembered repo/team the (capped) list can't vouch for: ask directly.
    "tb:tracker:check-container",
    // "Authorise TraceBug for <org>": a github.com SSO link, opened by the worker.
    "tb:tracker:open-sso",
  ];

  // The pages allowed to send them.
  // The popup shows the Integrations hub and the header status icon; Home
  // (ADR 011, Phase 5) mounts the same hub in Connections.
  var TRACKER_UI_PAGES = ["confirm-send.html", "options.html", "welcome.html", "popup.html", "home.html"];

  // What a Create-panel choice may carry, at most.
  var MAX_CONTAINER_CHARS = 300;
  var MAX_FIELD_KEYS = 20;
  var MAX_FIELD_VALUES = 100;
  var MAX_VALUE_CHARS = 300;

  // Payload shape, per target. The page may send THESE KEYS AND NO OTHERS.
  // Note what is absent: repo, teamId, webhookUrl, token, apiKey, model,
  // baseUrl, provider URLs. The worker reads all of those from
  // chrome.storage.local, so a page cannot redirect a send or supply a
  // credential even if it guesses the wire format perfectly.
  var SHAPES = {
    github: ["title", "body"],
    linear: ["title", "body"],
    jira: ["title", "body"],
    slack: ["text"],
    llm: ["prompt"],
  };

  // Caps. The hard cap is what a send is refused for; above the storage
  // threshold the payload travels through chrome.storage.local instead of
  // sendMessage (see _viaStorage in content-script.js).
  // Per-field and total must be chosen together: with two fields, a total cap
  // above 2x the field cap could never trigger. Both are far above anything a
  // provider accepts anyway (a GitHub issue body maxes out at 64 KB), so these
  // are a denial-of-service guard on our own messaging, not a product limit.
  // Optional fields, per target. Phase 13 step 4: files for the tracker to
  // attach (Linear uploads them; GitHub can't and ignores them).
  // `wiki`: the same report as Jira wiki markup, on every issue send, so the
  // Create panel can switch to (or from) Jira after the page built the body.
  var OPTIONAL = { github: ["attachments", "wiki"], linear: ["attachments", "wiki"], jira: ["attachments", "wiki"], llm: ["task"] };
  // An LLM request's task: absent = the debugging analysis, "write" = the
  // ticket writer (its own system prompt, chosen by the worker).
  var LLM_TASKS = ["write"];
  var ATTACH_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "text/html": "html" };
  // GitHub only: the recording rides along for the panel's "Download
  // recording" after Create. GitHub's API never receives files, and Linear
  // never gets a video (it would upload it).
  var ATTACH_TYPES_GITHUB = { "video/webm": "webm", "video/mp4": "mp4" };
  var ATTACH_MAX_FILES = 6;
  var ATTACH_MAX_FILE_BYTES = 20 * 1024 * 1024;
  var ATTACH_MAX_TOTAL_BYTES = 30 * 1024 * 1024;
  var ATTACH_NAME_RE = /^[A-Za-z0-9 _.()-]{1,100}\.(png|jpe?g|webp|html|webm|mp4)$/;
  var BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

  var MAX_FIELD_BYTES = 2 * 1024 * 1024;      // 2 MB per field
  var MAX_TOTAL_BYTES = 3 * 1024 * 1024;      // 3 MB per send
  var VIA_STORAGE_BYTES = 512 * 1024;         // 512 KB → go via storage

  // LLM rate limit, per origin.
  var RATE_WINDOW_MS = 60 * 1000;
  var RATE_MAX = 10;

  // Pending confirmations.
  var MAX_PENDING_TOTAL = 3;                  // across all tabs
  var CONFIRM_TIMEOUT_MS = 120 * 1000;
  // A GitHub/Linear send has NO deadline (background.js queueConfirmation):
  // the window holds the user's choices until they Create or close it.

  function isVerb(verb) {
    return VERBS.indexOf(verb) !== -1;
  }

  /**
   * Is this message really from our own content script, in the top-level frame
   * of a real tab?
   *
   * - `sender.id !== runtimeId` → another extension, or a spoof attempt.
   * - no `sender.tab` → an extension page (popup, options, the confirm window).
   *   Those must not be able to drive a page-originated send.
   * - `frameId !== 0` → a subframe. A hostile ad iframe must not be able to
   *   file an issue that looks like it came from the page the user is testing.
   */
  function validateSender(sender, runtimeId) {
    if (!sender || typeof sender !== "object") return false;
    if (!runtimeId || sender.id !== runtimeId) return false;
    if (!sender.tab || typeof sender.tab.id !== "number" || sender.tab.id < 0) return false;
    if (sender.frameId !== 0) return false;
    return true;
  }

  /**
   * Is this message from our OWN confirmation window?
   *
   * Separate and stricter than validateSender: an approve/cancel decision is
   * the one thing that turns a queued request into a real API call, so it is
   * accepted only from the document we opened at confirm-send.html.
   *
   * The guard is `sender.url`, which the BROWSER sets from the sending
   * document's own URL — a page cannot choose it. It must be exactly our
   * confirm page (optionally with a query string), and confirm-send.html is
   * deliberately NOT in web_accessible_resources, so a web page cannot load,
   * frame or navigate to it in order to become that document.
   *
   * Note what is NOT checked: the absence of `sender.tab`. An extension page
   * shown in a popup WINDOW has a tab, so "no tab" would reject our own
   * window. A content script keeps the host page's URL, so the URL check
   * already excludes it.
   */
  function validateConfirmSender(sender, runtimeId, confirmUrl) {
    if (!sender || typeof sender !== "object") return false;
    if (!runtimeId || sender.id !== runtimeId) return false;
    if (!confirmUrl || typeof sender.url !== "string") return false;
    // An extension page in a subframe has no business deciding either.
    if (sender.frameId !== undefined && sender.frameId !== 0) return false;
    return sender.url === confirmUrl || sender.url.indexOf(confirmUrl + "?") === 0;
  }

  /**
   * Is this message from one of our own extension pages (`pages`, file names
   * relative to the extension root)? Same guard as validateConfirmSender:
   * `sender.url` is set by the browser from the sending document, and a content
   * script keeps the HOST page's URL, so the page under test can never pass.
   * `extBase` is chrome.runtime.getURL("").
   */
  function validateExtensionPageSender(sender, runtimeId, extBase, pages) {
    if (!sender || typeof sender !== "object") return false;
    if (!runtimeId || sender.id !== runtimeId) return false;
    if (!extBase || typeof sender.url !== "string") return false;
    if (sender.frameId !== undefined && sender.frameId !== 0) return false;
    var list = Array.isArray(pages) ? pages : TRACKER_UI_PAGES;
    for (var i = 0; i < list.length; i++) {
      var full = extBase + list[i];
      if (sender.url === full || sender.url.indexOf(full + "?") === 0 || sender.url.indexOf(full + "#") === 0) return true;
    }
    return false;
  }

  function isIssueTracker(t) {
    return typeof t === "string" && ISSUE_TRACKERS.indexOf(t) !== -1;
  }

  function parseHttps(url) {
    if (typeof url !== "string") return null;
    try {
      var u = new URL(url);
      return u.protocol === "https:" ? u : null;
    } catch (e) { return null; }
  }

  /** The device page we may open in the sign-in popup: GitHub's, https only. */
  function isDeviceVerificationUrl(url) {
    var u = parseHttps(url);
    return !!u && u.hostname === "github.com" && /^\/login\/device\/?$/.test(u.pathname);
  }

  /**
   * Validate and REBUILD the Create panel's choice: which tracker, which
   * container, which field values. It comes from our own window, but it is
   * still input — rebuilt key by key, capped, strings only.
   */
  function validateChoice(choice) {
    if (!choice || typeof choice !== "object" || Array.isArray(choice)) return { ok: false, error: "Malformed choice." };
    if (!isIssueTracker(choice.tracker)) return { ok: false, error: "Unknown tracker." };
    var container = choice.container;
    if (typeof container !== "string" || !container.trim()) return { ok: false, error: "Pick where to file the issue." };
    if (container.length > MAX_CONTAINER_CHARS) return { ok: false, error: "That destination name is too long." };
    var fields = {};
    var src = choice.fields;
    if (src != null) {
      if (typeof src !== "object" || Array.isArray(src)) return { ok: false, error: "Malformed fields." };
      var keys = Object.keys(src);
      if (keys.length > MAX_FIELD_KEYS) return { ok: false, error: "Too many fields." };
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (!/^[a-zA-Z][\w-]{0,40}$/.test(k)) return { ok: false, error: "Bad field name." };
        var v = src[k];
        var list = Array.isArray(v) ? v : [v];
        if (list.length > MAX_FIELD_VALUES) return { ok: false, error: 'Too many values for "' + k + '".' };
        var clean = [];
        for (var j = 0; j < list.length; j++) {
          if (typeof list[j] !== "string") return { ok: false, error: 'Field "' + k + '" must be text.' };
          if (list[j].length > MAX_VALUE_CHARS) return { ok: false, error: 'A value for "' + k + '" is too long.' };
          if (list[j]) clean.push(list[j]);
        }
        fields[k] = Array.isArray(v) ? clean : (clean[0] || "");
      }
    }
    return { ok: true, choice: { tracker: choice.tracker, container: container.trim(), fields: fields } };
  }

  function byteLen(str) {
    // Rough but monotonic, and it never under-reports for ASCII-heavy report
    // text. Avoids needing TextEncoder in the vm sandbox.
    var n = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
    }
    return n;
  }

  /**
   * Validate and REBUILD a payload. The returned object is constructed key by
   * key from the shape, so nothing the page added can survive even by
   * accident.
   *
   * An unexpected key is a rejection, not a silent strip: if a future version
   * of the SDK starts sending a field the worker does not know about, we want a
   * loud error in testing, not a send that quietly ignores half its input.
   */
  function validatePayload(target, payload) {
    var shape = SHAPES[target];
    if (!shape) return { ok: false, error: "Unknown send target." };
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { ok: false, error: "Malformed payload." };
    }

    var keys = Object.keys(payload);
    var optional = OPTIONAL[target] || [];
    for (var i = 0; i < keys.length; i++) {
      if (shape.indexOf(keys[i]) === -1 && optional.indexOf(keys[i]) === -1) {
        // Name the field. This is the error a page probing the bridge gets,
        // and the error a developer gets after a refactor — both want it.
        return { ok: false, error: 'Unexpected field "' + keys[i] + '" in payload.' };
      }
    }

    var out = {};
    var total = 0;
    for (var j = 0; j < shape.length; j++) {
      var k = shape[j];
      var v = payload[k];
      if (typeof v !== "string") return { ok: false, error: 'Field "' + k + '" must be a string.' };
      if (k !== "body" && !v.trim()) return { ok: false, error: 'Field "' + k + '" is empty.' };
      var len = byteLen(v);
      if (len > MAX_FIELD_BYTES) {
        return { ok: false, error: "This report is too large to file — export the .html instead." };
      }
      total += len;
      out[k] = v;
    }
    if (payload.task !== undefined) {
      if (LLM_TASKS.indexOf(payload.task) === -1) return { ok: false, error: "Unknown task." };
      out.task = payload.task;
    }
    if (payload.wiki !== undefined) {
      if (typeof payload.wiki !== "string") return { ok: false, error: 'Field "wiki" must be a string.' };
      var wlen = byteLen(payload.wiki);
      if (wlen > MAX_FIELD_BYTES) return { ok: false, error: "This report is too large to file — export the .html instead." };
      total += wlen;
      out.wiki = payload.wiki;
    }
    if (total > MAX_TOTAL_BYTES) {
      return { ok: false, error: "This report is too large to file — export the .html instead." };
    }
    if (payload.attachments !== undefined) {
      var at = validateAttachments(payload.attachments, target);
      if (!at.ok) return at;
      out.attachments = at.attachments;
    }

    return { ok: true, payload: out, bytes: total, viaStorage: total > VIA_STORAGE_BYTES };
  }

  /**
   * Files the page offers to attach: rebuilt key by key, typed by an
   * allowlist, base64 only, capped in count and size. Returns
   * { ok, attachments: [{name, type, data}] } or an error.
   */
  function validateAttachments(list, target) {
    if (!Array.isArray(list)) return { ok: false, error: "Malformed attachments." };
    var types = target === "github" ? Object.assign({}, ATTACH_TYPES, ATTACH_TYPES_GITHUB) : ATTACH_TYPES;
    if (list.length > ATTACH_MAX_FILES) return { ok: false, error: "Too many attachments." };
    var out = [];
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || typeof a !== "object" || Array.isArray(a)) return { ok: false, error: "Malformed attachment." };
      var ks = Object.keys(a);
      for (var j = 0; j < ks.length; j++) {
        if (["name", "type", "data"].indexOf(ks[j]) === -1) return { ok: false, error: 'Unexpected field "' + ks[j] + '" in attachment.' };
      }
      if (typeof a.name !== "string" || !ATTACH_NAME_RE.test(a.name)) return { ok: false, error: "Bad attachment name." };
      if (typeof a.type !== "string" || !Object.prototype.hasOwnProperty.call(types, a.type)) return { ok: false, error: "Unsupported attachment type." };
      var ext = a.name.slice(a.name.lastIndexOf(".") + 1).toLowerCase();
      if (ext === "jpeg") ext = "jpg";
      if (ext !== types[a.type]) return { ok: false, error: "Attachment name and type don't match." };
      if (typeof a.data !== "string" || !a.data || a.data.length % 4 !== 0 || !BASE64_RE.test(a.data)) {
        return { ok: false, error: "Attachment data must be base64." };
      }
      var bytes = a.data.length / 4 * 3 - (a.data.slice(-2) === "==" ? 2 : a.data.slice(-1) === "=" ? 1 : 0);
      if (bytes > ATTACH_MAX_FILE_BYTES) return { ok: false, error: "An attachment is too large." };
      total += bytes;
      if (total > ATTACH_MAX_TOTAL_BYTES) return { ok: false, error: "The attachments are too large together." };
      out.push({ name: a.name, type: a.type, data: a.data });
    }
    return { ok: true, attachments: out, bytes: total };
  }

  /** Normalize a request into { target, payload } or an error. */
  function validateRequest(verb, data, runtimeId, sender) {
    if (!isVerb(verb)) return { ok: false, error: "Unsupported request type." };
    if (!validateSender(sender, runtimeId)) return { ok: false, error: "Request rejected." };
    if (!data || typeof data !== "object") return { ok: false, error: "Malformed request." };

    if (verb === "tb:llm:analyze" || verb === "tb:ai:local") {
      var p = validatePayload("llm", data.payload);
      if (!p.ok) return p;
      return { ok: true, kind: verb === "tb:ai:local" ? "local-ai" : "llm", target: "llm", payload: p.payload, bytes: p.bytes, viaStorage: p.viaStorage };
    }

    var provider = data.provider;
    if (TRACKERS.indexOf(provider) === -1) return { ok: false, error: "Unknown provider." };
    var q = validatePayload(provider, data.payload);
    if (!q.ok) return q;
    return { ok: true, kind: "tracker", target: provider, payload: q.payload, bytes: q.bytes, viaStorage: q.viaStorage };
  }

  // ── Rate limiting (per origin, sliding window) ────────────────────────────

  /**
   * Pure: takes the stored hit list and returns the next one. Kept pure so the
   * worker can persist it to chrome.storage.session — a worker restart must not
   * hand a page a fresh quota.
   */
  function rateLimit(origin, now, state) {
    var all = (state && typeof state === "object") ? state : {};
    var hits = Array.isArray(all[origin]) ? all[origin] : [];
    var recent = hits.filter(function (t) { return typeof t === "number" && now - t < RATE_WINDOW_MS; });
    if (recent.length >= RATE_MAX) {
      var waitMs = RATE_WINDOW_MS - (now - recent[0]);
      var waitS = Math.max(1, Math.ceil(waitMs / 1000));
      var next = {};
      Object.keys(all).forEach(function (k) { next[k] = all[k]; });
      next[origin] = recent;
      return {
        allow: false,
        state: next,
        error: "Too many AI requests from this site — wait " + waitS + "s and try again.",
      };
    }
    recent.push(now);
    var merged = {};
    // Drop origins with no recent hits so this never grows without bound.
    Object.keys(all).forEach(function (k) {
      if (k === origin) return;
      var keep = (Array.isArray(all[k]) ? all[k] : []).filter(function (t) { return now - t < RATE_WINDOW_MS; });
      if (keep.length) merged[k] = keep;
    });
    merged[origin] = recent;
    return { allow: true, state: merged };
  }

  // ── Pending-confirmation bookkeeping ──────────────────────────────────────

  /**
   * One pending confirmation per tab, and at most MAX_PENDING_TOTAL overall.
   * The per-tab rule stops a page from stacking windows; the global rule stops
   * many tabs from doing the same thing at once.
   */
  function canQueue(pending, tabId, now) {
    var ids = Object.keys(pending || {});
    var live = ids.filter(function (id) {
      var p = pending[id];
      return p && (typeof p.expiresAt !== "number" || p.expiresAt > now);
    });
    for (var i = 0; i < live.length; i++) {
      if (pending[live[i]].tabId === tabId) {
        return { ok: false, error: "A send from this tab is already waiting for confirmation." };
      }
    }
    if (live.length >= MAX_PENDING_TOTAL) {
      return { ok: false, error: "Too many sends are waiting for confirmation. Finish one first." };
    }
    return { ok: true };
  }

  /** Drop entries whose deadline has passed. Returns the ids that expired. */
  function reapExpired(pending, now) {
    var expired = [];
    Object.keys(pending || {}).forEach(function (id) {
      var p = pending[id];
      if (p && typeof p.expiresAt === "number" && p.expiresAt <= now) expired.push(id);
    });
    return expired;
  }

  // ── Confirmation-window content ───────────────────────────────────────────

  /**
   * What to show as the destination. NEVER returns the Slack webhook URL: that
   * URL *is* the credential, and the confirmation window is a screen someone
   * can be looking over your shoulder at. Repo and team id are not secrets and
   * are exactly what the user needs to see to spot a redirected send.
   */
  function destinationLabel(target, cfg) {
    var c = cfg || {};
    switch (target) {
      case "github": return (c.github && c.github.repo) || "(choose a repository)";
      case "linear": return (c.linear && c.linear.teamId) ? "team " + c.linear.teamId : "(choose a team)";
      case "jira": return (c.jira && c.jira.project) ? "project " + c.jira.project : "(choose a project)";
      case "slack": return "your configured Slack webhook";
      default: return "";
    }
  }

  /**
   * Things in a report body that behave differently once they land in a
   * tracker, and that the user should see flagged BEFORE approving:
   *
   *  - remote images: GitHub and Slack fetch them to render the issue, which
   *    tells the image's host that the issue was filed (and from where). A
   *    hostile page can use that as a read receipt.
   *  - @mentions: in GitHub and Slack these notify real people. A page that
   *    gets "@channel" into a body gets to ping a whole workspace.
   */
  function previewWarnings(text) {
    var out = [];
    var s = String(text || "");
    var img = /!\[[^\]]*\]\(\s*(https?:)?\/\//i.test(s) || /<img\b[^>]*\bsrc\s*=\s*["']?(https?:)?\/\//i.test(s);
    if (img) out.push("Contains a remote image. Whoever hosts it will see when this issue is viewed.");
    var mention = s.match(/(^|[\s(])@([a-z0-9][a-z0-9._-]{0,38})/gi);
    if (mention) {
      var names = [];
      mention.forEach(function (m) {
        var n = m.trim();
        if (names.indexOf(n) === -1 && names.length < 5) names.push(n);
      });
      out.push("Contains " + mention.length + " @mention" + (mention.length === 1 ? "" : "s") +
        " (" + names.join(", ") + ") — these notify real people.");
    }
    return out;
  }

  var api = {
    VERBS: VERBS,
    TRACKERS: TRACKERS,
    ISSUE_TRACKERS: ISSUE_TRACKERS,
    TRACKER_UI_VERBS: TRACKER_UI_VERBS,
    TRACKER_UI_PAGES: TRACKER_UI_PAGES,
    SHAPES: SHAPES,
    MAX_FIELD_BYTES: MAX_FIELD_BYTES,
    MAX_TOTAL_BYTES: MAX_TOTAL_BYTES,
    VIA_STORAGE_BYTES: VIA_STORAGE_BYTES,
    RATE_WINDOW_MS: RATE_WINDOW_MS,
    RATE_MAX: RATE_MAX,
    MAX_PENDING_TOTAL: MAX_PENDING_TOTAL,
    CONFIRM_TIMEOUT_MS: CONFIRM_TIMEOUT_MS,
    isVerb: isVerb,
    validateSender: validateSender,
    validateConfirmSender: validateConfirmSender,
    validateExtensionPageSender: validateExtensionPageSender,
    isIssueTracker: isIssueTracker,
    isDeviceVerificationUrl: isDeviceVerificationUrl,
    validateChoice: validateChoice,
    validatePayload: validatePayload,
    validateAttachments: validateAttachments,
    ATTACH_MAX_FILES: ATTACH_MAX_FILES,
    ATTACH_MAX_FILE_BYTES: ATTACH_MAX_FILE_BYTES,
    validateRequest: validateRequest,
    rateLimit: rateLimit,
    canQueue: canQueue,
    reapExpired: reapExpired,
    destinationLabel: destinationLabel,
    previewWarnings: previewWarnings,
  };

  // Published as a global: the service worker loads this file as a plain
  // script (importScripts on Chrome, background.scripts on Firefox), and
  // tests/provider-bridge.test.ts evaluates it in a vm sandbox — so the shipped
  // file is what's tested.
  if (root) root.TraceBugProviderBridge = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
