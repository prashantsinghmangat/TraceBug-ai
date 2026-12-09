// ── Saved-ticket store (ADR 011) ────────────────────────────────────────────
// Saved tickets live in IndexedDB in the EXTENSION's origin, written only by
// the background worker. Before 2.0 they lived in each host page's
// localStorage: one pile per site, readable by the site, sharing its 5 MB.
//
// Two object stores, written in one transaction:
//   ticket_meta  small card data (title, counts, size, thumbnail) — what a list
//                reads, so listing never loads every ticket's events
//   ticket_body  the full StoredSession
// and, since 2.0 (owner, 2026-12-01), the ticket's screen recording:
//   ticket_video base64 pieces keyed "<id>#<n>", written one message at a time
//                after the ticket itself; meta.video is set only once every
//                piece reads back, so a half-written video is never shown.
//
// Trust: the ORIGIN of a ticket always comes from the caller (the worker passes
// Chrome's sender origin), never from the ticket. An `origin` argument scopes
// every call to that site; `null` means "every site" and the worker passes it
// only for extension pages (ADR 011 rule 4). A site can never overwrite,
// read or delete another site's ticket, even by guessing its id.
//
// The core takes a backend so tests can run it on a Map; idbBackend() is the
// real one. Plain script, no modules: loaded by importScripts in Chrome's
// worker and by background.scripts in Firefox.
// ─────────────────────────────────────────────────────────────────────────────
(function (root) {
  "use strict";

  var DB_NAME = "tracebug-tickets";
  var DB_VERSION = 2;
  var META = "ticket_meta";
  var BODY = "ticket_body";
  var VIDEO = "ticket_video";

  /** One piece of a recording, as base64 characters (~6 MB of video). No cap on
   *  the whole recording (owner): the page offers to trim one over 50 MB. */
  var MAX_VIDEO_PIECE_CHARS = 8 * 1024 * 1024;
  var MAX_VIDEO_PIECES = 20000;
  var VIDEO_TYPES = /^video\/(webm|mp4)(;[a-z0-9=.,"\s-]*)?$/i;
  var BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
  /** A ticket's workflow status, set from Home (owner, 2026-12-01). None = open. */
  var STATUSES = ["open", "in_progress", "dev_done", "qa_ready", "uat_ready", "closed"];
  var END_REASONS = ["share-ended", "tab-closed", "recorder-closed", "time-limit", "error"];

  /** One ticket, serialised (UTF-16 bytes). Video lands later with its own cap. */
  var MAX_TICKET_BYTES = 30 * 1024 * 1024;
  /** The card thumbnail is the first screenshot, if it is small enough. */
  var MAX_THUMB_CHARS = 400 * 1024;
  var MAX_ID_LEN = 128;
  // STO-5: video pieces are keyed "<id>#<n>" and one ticket's are deleted by
  // the key range [id#, id$). An id holding "#" or "$" could fall inside
  // another ticket's range, so such ids are refused (TraceBug never makes one).
  function badId(id) { return typeof id !== "string" || !id || id.length > MAX_ID_LEN || /[#$]/.test(id); }

  function isOrigin(o) {
    if (typeof o !== "string" || !o || o === "null") return false;
    try { return new URL(o).origin === o; } catch (e) { return false; }
  }

  function sizeOf(value) {
    try { return JSON.stringify(value).length * 2; } catch (e) { return -1; }
  }

  function metaFor(ticket, origin, size, savedAt) {
    var shots = Array.isArray(ticket.screenshots) ? ticket.screenshots : [];
    var first = shots[0] && typeof shots[0].dataUrl === "string" ? shots[0].dataUrl : "";
    // No screenshot: the frame of the recording Save grabbed (owner, 2026-12-01).
    if (!first && typeof ticket.videoPoster === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(ticket.videoPoster)) first = ticket.videoPoster;
    var str = function (v, n) { return typeof v === "string" ? v.slice(0, n) : ""; };
    return {
      id: ticket.sessionId,
      origin: origin,
      title: str(ticket.title, 300),
      errorSummary: str(ticket.errorSummary, 300),
      url: str(ticket.environment && ticket.environment.url, 500),
      createdAt: Number(ticket.createdAt) || 0,
      updatedAt: Number(ticket.updatedAt) || 0,
      savedAt: savedAt,
      eventsCount: Array.isArray(ticket.events) ? ticket.events.length : 0,
      shotsCount: shots.length,
      size: size,
      screenshotsDropped: ticket.screenshotsDropped === true,
      thumbnail: first && first.length <= MAX_THUMB_CHARS ? first : "",
    };
  }

  function fail(code, error) { return { ok: false, code: code, error: error }; }

  // An issue link a ticket may keep: GitHub's (github.com), a Jira issue on the
  // user's own site (https, ".../browse/KEY-12"), marked tracker "jira", or a
  // Linear issue (linear.app/<team>/issue/KEY-12), marked "linear".
  var JIRA_ISSUE_RE = /^https:\/\/[^\/\s?#]+(\/[^\s?#]*)?\/browse\/[A-Za-z][A-Za-z0-9_]*-\d+$/;
  var LINEAR_ISSUE_RE = /^https:\/\/linear\.app\/[\w-]+\/issue\/[A-Za-z][A-Za-z0-9]*-\d+(\/[\w-]*)?$/;
  function cleanIssue(issue, at) {
    if (!issue || typeof issue.url !== "string" || issue.url.length > 500) return null;
    var tracker = issue.tracker === "jira" || issue.tracker === "linear" ? issue.tracker : "github";
    var re = tracker === "jira" ? JIRA_ISSUE_RE : tracker === "linear" ? LINEAR_ISSUE_RE : /^https:\/\/github\.com\//;
    if (!re.test(issue.url)) return null;
    var out = { url: issue.url, ref: typeof issue.ref === "string" ? issue.ref.slice(0, 40) : "", at: at };
    if (tracker !== "github") out.tracker = tracker;
    return out;
  }

  function createTicketStore(backend, now) {
    var clock = typeof now === "function" ? now : function () { return Date.now(); };

    /** Allowed when `scope` is null (every site) or the ticket's own site. */
    function inScope(meta, scope) { return !!meta && (scope === null || meta.origin === scope); }

    function checkScope(scope) { return scope === null || isOrigin(scope); }

    async function save(origin, ticket) {
      if (!isOrigin(origin)) return fail("bad_origin", "This page can't save tickets.");
      if (!ticket || typeof ticket !== "object" || Array.isArray(ticket)) return fail("bad_ticket", "Not a ticket.");
      var id = ticket.sessionId;
      if (badId(id)) return fail("bad_ticket", "The ticket has no valid id.");
      var size = sizeOf(ticket);
      if (size < 0) return fail("bad_ticket", "The ticket can't be stored.");
      if (size > MAX_TICKET_BYTES) return fail("too_large", "This ticket is too large to save.");

      var existing = await backend.getMeta(id);
      if (existing && existing.origin !== origin) {
        // Same id from another site: refuse rather than overwrite (rule 4).
        return fail("conflict", "A ticket with this id belongs to another site.");
      }
      var body = Object.assign({}, ticket, { saved: true });
      var savedAt = existing ? existing.savedAt : clock();
      var meta = metaFor(body, origin, size, savedAt);
      // An issue filed from Home, and a saved video, survive the page saving
      // the ticket again (a new recording replaces the video separately).
      if (existing && existing.issue) meta.issue = existing.issue;
      if (existing && existing.video) meta.video = existing.video;
      if (existing && existing.status) meta.status = existing.status;
      try {
        await backend.put(meta, body);
      } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed",
          isQuotaError(e) ? "Extension storage is full. Delete old saved tickets to free space."
            : "The ticket could not be saved.");
      }
      // Verify before anyone shows "Saved" (ticket-flow invariant 2).
      var back = await backend.getMeta(id);
      var backBody = back ? await backend.getBody(id) : null;
      if (!back || !backBody || back.origin !== origin || back.size !== size || backBody.updatedAt !== body.updatedAt) {
        return fail("unverified", "The ticket could not be saved.");
      }
      // Pieces with no meta.video belong to no video (an upload cut short
      // before 2.0.1): space nothing counted (A-23). Staged pieces stay: an
      // upload may be running.
      if (!back.video && backend.deleteVideo) { try { await backend.deleteVideo(id); } catch (e) { /* space only */ } }
      return { ok: true, meta: back };
    }

    async function list(scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      var all = await backend.allMeta();
      var out = all.filter(function (m) { return inScope(m, scope); });
      out.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      return { ok: true, tickets: out };
    }

    async function get(id, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      var meta = await backend.getMeta(id);
      // Out of scope looks exactly like missing: no probing for other sites' ids.
      if (!inScope(meta, scope)) return fail("not_found", "Ticket not found.");
      var body = await backend.getBody(id);
      if (!body) return fail("not_found", "Ticket not found.");
      return { ok: true, meta: meta, ticket: body };
    }

    async function remove(id, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      var meta = await backend.getMeta(id);
      if (!inScope(meta, scope)) return fail("not_found", "Ticket not found.");
      await backend.remove(id);
      if (backend.deleteVideo) { await backend.deleteVideo(id); await backend.deleteVideo(id + "$"); }
      return { ok: true };
    }

    /**
     * One piece of a ticket's recording, from the ticket's own site. Piece 0
     * starts over (drops any older video); the last piece checks every piece
     * is there before meta.video says the ticket has a video.
     */
    async function putVideo(origin, v) {
      if (!isOrigin(origin)) return fail("bad_origin", "Not allowed.");
      if (!v || typeof v !== "object") return fail("bad_video", "Not a video piece.");
      var id = v.id, i = v.i, total = v.total;
      if (badId(id)) return fail("bad_video", "No ticket id.");
      if (!(Number.isInteger(i) && Number.isInteger(total) && total > 0 && total <= MAX_VIDEO_PIECES && i >= 0 && i < total)) {
        return fail("bad_video", "Bad piece number.");
      }
      if (typeof v.data !== "string" || !v.data || v.data.length > MAX_VIDEO_PIECE_CHARS || v.data.length % 4 !== 0 || !BASE64_RE.test(v.data)) {
        return fail("bad_video", "Bad piece data.");
      }
      if (typeof v.mimeType !== "string" || !VIDEO_TYPES.test(v.mimeType)) return fail("bad_video", "Not a video type.");
      var meta = await backend.getMeta(id);
      // Only the ticket's own site, and only a ticket that is already saved.
      if (!meta || meta.origin !== origin) return fail("not_found", "Ticket not found.");
      // New pieces wait under a staging id no ticket can have ("$" is refused
      // in ids); the saved video stays until the new one is complete, so a
      // re-save that fails or a tab closed mid-upload loses nothing (A-15).
      var stage = id + "$";
      try {
        if (i === 0) await backend.deleteVideo(stage);
        await backend.putVideoPiece({ k: stage + "#" + i, id: stage, i: i, data: v.data });
      } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed",
          isQuotaError(e) ? "Extension storage is full." : "The video could not be saved.");
      }
      if (i < total - 1) return { ok: true, done: false };
      // Last piece: every piece must read back before the ticket claims a video.
      var have = await backend.countVideo(stage);
      if (have !== total) return fail("unverified", "The video could not be saved.");
      var body = await backend.getBody(id);
      var fresh = await backend.getMeta(id);
      if (!body || !fresh) return fail("not_found", "Ticket not found.");
      fresh.video = {
        mimeType: v.mimeType.slice(0, 80),
        sizeBytes: Number.isFinite(v.sizeBytes) && v.sizeBytes > 0 ? Math.round(v.sizeBytes) : 0,
        durationMs: Number.isFinite(v.durationMs) && v.durationMs > 0 ? Math.round(v.durationMs) : 0,
        pieces: total,
        at: clock(),
      };
      // Why it stopped by itself (src/recording-end.ts); only a known reason.
      if (END_REASONS.indexOf(v.endReason) !== -1) fresh.video.endReason = v.endReason;
      // One transaction: old pieces out, staged pieces in, meta.video set.
      try { await backend.promoteVideo(id, stage, fresh); } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed", "The video could not be saved.");
      }
      var back = await backend.getMeta(id);
      if (!back || !back.video || back.video.pieces !== total || (await backend.countVideo(id)) !== total) {
        return fail("unverified", "The video could not be saved.");
      }
      return { ok: true, done: true, meta: back };
    }

    /** Set a ticket's status (Home only: the worker passes scope null). */
    async function setStatus(id, status, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      if (STATUSES.indexOf(status) === -1) return fail("bad_status", "Unknown status.");
      var meta = await backend.getMeta(id);
      var body = meta ? await backend.getBody(id) : null;
      if (!inScope(meta, scope) || !body) return fail("not_found", "Ticket not found.");
      meta.status = status;
      meta.statusAt = clock();
      try { await backend.put(meta, body); } catch (e) { return fail("write_failed", "The status could not be saved."); }
      var back = await backend.getMeta(id);
      if (!back || back.status !== status) return fail("unverified", "The status could not be saved.");
      return { ok: true, meta: back };
    }

    /**
     * Replace a ticket's description (Home's Edit markdown, owner 2026-12-01).
     * Extension pages only; the text is the ticket's own markdown, capped.
     */
    async function setDescription(id, text, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      if (typeof text !== "string" || text.length > 20000) return fail("bad_text", "The description is too long.");
      var meta = await backend.getMeta(id);
      var body = meta ? await backend.getBody(id) : null;
      if (!inScope(meta, scope) || !body) return fail("not_found", "Ticket not found.");
      body.description = text;
      body.updatedAt = clock();
      meta.updatedAt = body.updatedAt;
      meta.size = sizeOf(body);
      try { await backend.put(meta, body); } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed", "The description could not be saved.");
      }
      var back = await backend.getBody(id);
      if (!back || back.description !== text) return fail("unverified", "The description could not be saved.");
      return { ok: true, meta: await backend.getMeta(id), ticket: back };
    }

    /** Rename a ticket (Home only). Empty is allowed: the card then shows its error. */
    async function setTitle(id, title, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      if (typeof title !== "string" || title.length > 300) return fail("bad_text", "The title is too long.");
      var meta = await backend.getMeta(id);
      var body = meta ? await backend.getBody(id) : null;
      if (!inScope(meta, scope) || !body) return fail("not_found", "Ticket not found.");
      body.title = title.trim();
      body.updatedAt = clock();
      meta.title = body.title;
      meta.updatedAt = body.updatedAt;
      try { await backend.put(meta, body); } catch (e) { return fail("write_failed", "The title could not be saved."); }
      var back = await backend.getMeta(id);
      if (!back || back.title !== body.title) return fail("unverified", "The title could not be saved.");
      return { ok: true, meta: back, ticket: await backend.getBody(id) };
    }

    /**
     * Restore one ticket from a backup (Home only, owner 2026-12-01). Never
     * deletes and never replaces a copy that is as new or newer: those are
     * reported as "kept". The site comes from the backup, checked like any
     * origin; a ticket id that belongs to another site is a conflict.
     */
    async function importTicket(origin, ticket, extras) {
      if (!isOrigin(origin)) return fail("bad_origin", "Not a site.");
      if (!ticket || typeof ticket !== "object" || typeof ticket.sessionId !== "string") return fail("bad_ticket", "Not a ticket.");
      var existing = await backend.getMeta(ticket.sessionId);
      if (existing && existing.origin !== origin) return fail("conflict", "A ticket with this id belongs to another site.");
      if (existing && (Number(existing.updatedAt) || 0) >= (Number(ticket.updatedAt) || 0)) return { ok: true, kept: true, meta: existing };
      var res = await save(origin, ticket);
      if (!res.ok) return res;
      var x = extras && typeof extras === "object" ? extras : {};
      var meta = res.meta;
      var changed = false;
      if (STATUSES.indexOf(x.status) !== -1) { meta.status = x.status; changed = true; }
      var issue = cleanIssue(x.issue, clock());
      if (issue) { meta.issue = issue; changed = true; }
      if (changed) {
        var body = await backend.getBody(meta.id);
        try { await backend.put(meta, body); } catch (e) { /* the ticket itself is restored */ }
        meta = (await backend.getMeta(meta.id)) || meta;
      }
      return { ok: true, imported: true, meta: meta };
    }

    /** One piece of a saved video, for Home (scope null) or the ticket's site. */
    async function getVideo(id, i, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id || !Number.isInteger(i) || i < 0) return fail("bad_video", "Bad request.");
      var meta = await backend.getMeta(id);
      if (!inScope(meta, scope) || !meta.video || i >= meta.video.pieces) return fail("not_found", "No video.");
      var row = await backend.getVideoPiece(id + "#" + i);
      if (!row || typeof row.data !== "string") return fail("not_found", "No video.");
      return { ok: true, data: row.data, i: i, pieces: meta.video.pieces, mimeType: meta.video.mimeType };
    }

    async function usage(scope) {
      var res = await list(scope);
      if (!res.ok) return res;
      var bytes = 0, videos = 0, videoBytes = 0;
      for (var i = 0; i < res.tickets.length; i++) {
        bytes += res.tickets[i].size || 0;
        if (res.tickets[i].video) { videos++; videoBytes += res.tickets[i].video.sizeBytes || 0; }
      }
      return { ok: true, count: res.tickets.length, bytes: bytes + videoBytes, videos: videos, videoBytes: videoBytes };
    }

    /**
     * Remember the issue filed from this ticket (Home, Phase 4). Worker only:
     * the url is the one the tracker answered with, checked by the caller.
     */
    async function setIssue(id, issue) {
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      var clean = cleanIssue(issue, clock());
      if (!clean) return fail("bad_issue", "Not an issue link.");
      var meta = await backend.getMeta(id);
      var body = meta ? await backend.getBody(id) : null;
      if (!meta || !body) return fail("not_found", "Ticket not found.");
      meta.issue = clean;
      try { await backend.put(meta, body); } catch (e) { return fail("write_failed", "The issue link could not be saved."); }
      return { ok: true, meta: meta };
    }

    return { save: save, list: list, get: get, remove: remove, usage: usage, setIssue: setIssue, putVideo: putVideo, getVideo: getVideo, setStatus: setStatus, setDescription: setDescription, importTicket: importTicket, setTitle: setTitle };
  }

  function isQuotaError(e) {
    return !!e && (e.name === "QuotaExceededError" || /quota/i.test(String(e.message || "")));
  }

  // ── IndexedDB backend ─────────────────────────────────────────────────────

  function idbBackend(indexedDBImpl) {
    var idb = indexedDBImpl || root.indexedDB;
    var dbPromise = null;

    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise(function (resolve, reject) {
        if (!idb) { reject(new Error("IndexedDB is not available.")); return; }
        var req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(META)) {
            var m = db.createObjectStore(META, { keyPath: "id" });
            m.createIndex("origin", "origin", { unique: false });
          }
          if (!db.objectStoreNames.contains(BODY)) db.createObjectStore(BODY, { keyPath: "sessionId" });
          // Version 2: recordings saved with tickets.
          if (!db.objectStoreNames.contains(VIDEO)) db.createObjectStore(VIDEO, { keyPath: "k" });
        };
        req.onsuccess = function () {
          var db = req.result;
          // Another context upgrading the schema: let it, reopen next time.
          db.onversionchange = function () { db.close(); dbPromise = null; };
          resolve(db);
        };
        req.onerror = function () { dbPromise = null; reject(req.error); };
        req.onblocked = function () { dbPromise = null; reject(new Error("IndexedDB open blocked.")); };
      });
      return dbPromise;
    }

    function run(stores, mode, work) {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(stores, mode);
          var result;
          tx.oncomplete = function () { resolve(result); };
          tx.onabort = function () { reject(tx.error || new Error("Transaction aborted.")); };
          tx.onerror = function () { /* onabort follows and rejects */ };
          work(tx, function (v) { result = v; });
        });
      });
    }

    function reqValue(req, set) { req.onsuccess = function () { set(req.result); }; }

    return {
      put: function (meta, body) {
        return run([META, BODY], "readwrite", function (tx) {
          tx.objectStore(BODY).put(body);
          tx.objectStore(META).put(meta);
        });
      },
      getMeta: function (id) {
        return run([META], "readonly", function (tx, set) { reqValue(tx.objectStore(META).get(id), set); })
          .then(function (v) { return v || null; });
      },
      getBody: function (id) {
        return run([BODY], "readonly", function (tx, set) { reqValue(tx.objectStore(BODY).get(id), set); })
          .then(function (v) { return v || null; });
      },
      allMeta: function () {
        return run([META], "readonly", function (tx, set) { reqValue(tx.objectStore(META).getAll(), set); })
          .then(function (v) { return Array.isArray(v) ? v : []; });
      },
      remove: function (id) {
        return run([META, BODY], "readwrite", function (tx) {
          tx.objectStore(META).delete(id);
          tx.objectStore(BODY).delete(id);
        });
      },
      putVideoPiece: function (row) {
        return run([VIDEO], "readwrite", function (tx) { tx.objectStore(VIDEO).put(row); });
      },
      getVideoPiece: function (k) {
        return run([VIDEO], "readonly", function (tx, set) { reqValue(tx.objectStore(VIDEO).get(k), set); })
          .then(function (v) { return v || null; });
      },
      // Pieces are keyed "<id>#<n>": "#" sorts below every digit, and "$" is
      // the next character after "#", so this range is exactly one ticket's.
      countVideo: function (id) {
        return run([VIDEO], "readonly", function (tx, set) {
          reqValue(tx.objectStore(VIDEO).count(IDBKeyRange.bound(id + "#", id + "$", false, true)), set);
        }).then(function (n) { return n || 0; });
      },
      deleteVideo: function (id) {
        return run([VIDEO], "readwrite", function (tx) {
          tx.objectStore(VIDEO).delete(IDBKeyRange.bound(id + "#", id + "$", false, true));
        });
      },
      // Staged pieces become the ticket's video, with its meta, all or nothing.
      promoteVideo: function (id, stage, meta) {
        return run([VIDEO, META], "readwrite", function (tx) {
          var vs = tx.objectStore(VIDEO);
          vs.delete(IDBKeyRange.bound(id + "#", id + "$", false, true));
          var cur = vs.openCursor(IDBKeyRange.bound(stage + "#", stage + "$", false, true));
          cur.onsuccess = function () {
            var c = cur.result;
            if (!c) { tx.objectStore(META).put(meta); return; }
            vs.put({ k: id + "#" + c.value.i, id: id, i: c.value.i, data: c.value.data });
            c.delete();
            c.continue();
          };
        });
      },
    };
  }

  /** In-memory backend: unit tests, and a fallback that is never persisted. */
  function memoryBackend() {
    var meta = new Map();
    var body = new Map();
    var video = new Map();
    var clone = function (v) { return v == null ? null : JSON.parse(JSON.stringify(v)); };
    return {
      put: async function (m, b) { meta.set(m.id, clone(m)); body.set(b.sessionId, clone(b)); },
      getMeta: async function (id) { return clone(meta.get(id)); },
      getBody: async function (id) { return clone(body.get(id)); },
      allMeta: async function () { return Array.from(meta.values()).map(clone); },
      remove: async function (id) { meta.delete(id); body.delete(id); },
      putVideoPiece: async function (row) { video.set(row.k, clone(row)); },
      getVideoPiece: async function (k) { return clone(video.get(k)); },
      countVideo: async function (id) { var n = 0; video.forEach(function (_v, k) { if (k.indexOf(id + "#") === 0) n++; }); return n; },
      deleteVideo: async function (id) { Array.from(video.keys()).forEach(function (k) { if (k.indexOf(id + "#") === 0) video.delete(k); }); },
      promoteVideo: async function (id, stage, m) {
        Array.from(video.keys()).forEach(function (k) { if (k.indexOf(id + "#") === 0) video.delete(k); });
        Array.from(video.keys()).forEach(function (k) {
          if (k.indexOf(stage + "#") !== 0) return;
          var row = video.get(k);
          video.set(id + "#" + row.i, { k: id + "#" + row.i, id: id, i: row.i, data: row.data });
          video.delete(k);
        });
        meta.set(m.id, clone(m));
      },
    };
  }

  root.TBTicketStore = {
    createTicketStore: createTicketStore,
    idbBackend: idbBackend,
    memoryBackend: memoryBackend,
    isOrigin: isOrigin,
    MAX_TICKET_BYTES: MAX_TICKET_BYTES,
  };
})(typeof self !== "undefined" ? self : globalThis);
