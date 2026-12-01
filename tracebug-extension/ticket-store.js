// ── Saved-ticket store (ADR 011) ────────────────────────────────────────────
// Saved tickets live in IndexedDB in the EXTENSION's origin, written only by
// the background worker. Before 2.0 they lived in each host page's
// localStorage: one pile per site, readable by the site, sharing its 5 MB.
//
// Two object stores, written in one transaction:
//   ticket_meta  small card data (title, counts, size, thumbnail) — what a list
//                reads, so listing never loads every ticket's events
//   ticket_body  the full StoredSession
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
  var DB_VERSION = 1;
  var META = "ticket_meta";
  var BODY = "ticket_body";

  /** One ticket, serialised (UTF-16 bytes). Video lands later with its own cap. */
  var MAX_TICKET_BYTES = 30 * 1024 * 1024;
  /** The card thumbnail is the first screenshot, if it is small enough. */
  var MAX_THUMB_CHARS = 400 * 1024;
  var MAX_ID_LEN = 128;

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

  function createTicketStore(backend, now) {
    var clock = typeof now === "function" ? now : function () { return Date.now(); };

    /** Allowed when `scope` is null (every site) or the ticket's own site. */
    function inScope(meta, scope) { return !!meta && (scope === null || meta.origin === scope); }

    function checkScope(scope) { return scope === null || isOrigin(scope); }

    async function save(origin, ticket) {
      if (!isOrigin(origin)) return fail("bad_origin", "This page can't save tickets.");
      if (!ticket || typeof ticket !== "object" || Array.isArray(ticket)) return fail("bad_ticket", "Not a ticket.");
      var id = ticket.sessionId;
      if (typeof id !== "string" || !id || id.length > MAX_ID_LEN) return fail("bad_ticket", "The ticket has no valid id.");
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
      // An issue filed from Home survives the page saving the ticket again.
      if (existing && existing.issue) meta.issue = existing.issue;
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
      return { ok: true };
    }

    async function usage(scope) {
      var res = await list(scope);
      if (!res.ok) return res;
      var bytes = 0;
      for (var i = 0; i < res.tickets.length; i++) bytes += res.tickets[i].size || 0;
      return { ok: true, count: res.tickets.length, bytes: bytes };
    }

    /**
     * Remember the issue filed from this ticket (Home, Phase 4). Worker only:
     * the url is the one the tracker answered with, checked by the caller.
     */
    async function setIssue(id, issue) {
      if (typeof id !== "string" || !id) return fail("bad_ticket", "No ticket id.");
      if (!issue || typeof issue.url !== "string" || !/^https:\/\/github\.com\//.test(issue.url)) return fail("bad_issue", "Not an issue link.");
      var meta = await backend.getMeta(id);
      var body = meta ? await backend.getBody(id) : null;
      if (!meta || !body) return fail("not_found", "Ticket not found.");
      meta.issue = { url: issue.url.slice(0, 500), ref: typeof issue.ref === "string" ? issue.ref.slice(0, 40) : "", at: clock() };
      try { await backend.put(meta, body); } catch (e) { return fail("write_failed", "The issue link could not be saved."); }
      return { ok: true, meta: meta };
    }

    return { save: save, list: list, get: get, remove: remove, usage: usage, setIssue: setIssue };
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
    };
  }

  /** In-memory backend: unit tests, and a fallback that is never persisted. */
  function memoryBackend() {
    var meta = new Map();
    var body = new Map();
    var clone = function (v) { return v == null ? null : JSON.parse(JSON.stringify(v)); };
    return {
      put: async function (m, b) { meta.set(m.id, clone(m)); body.set(b.sessionId, clone(b)); },
      getMeta: async function (id) { return clone(meta.get(id)); },
      getBody: async function (id) { return clone(body.get(id)); },
      allMeta: async function () { return Array.from(meta.values()).map(clone); },
      remove: async function (id) { meta.delete(id); body.delete(id); },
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
