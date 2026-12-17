// ── Saved-test store (ADR 013) ──────────────────────────────────────────────
// A saved test is a recording turned into steps and checks the user can
// Replay. Tests and their runs live in IndexedDB in the EXTENSION's origin,
// written only by the background worker — next to the tickets (ADR 011) but in
// their own database, so adding them never upgrades (and never closes) the
// ticket database a Home page or a host tab may have open.
//
//   tests       one saved test: { id, name, origin, startUrl, steps, ... }
//   test_runs   one Replay result: { id, testId, result, failedStep, ... };
//               the newest MAX_RUNS per test are kept
//
// Trust, as for tickets: the ORIGIN comes from the caller (the worker passes
// Chrome's sender origin), never from the test. `null` scope = every site, for
// extension pages only. A site can't read, overwrite or delete another site's
// test, even by guessing its id. Everything a test holds is validated and
// capped here (cleanTest / cleanRun): it is replayed later with real input.
//
// The core takes a backend so tests run it on a Map; idbBackend() is the real
// one. Plain script, no modules: importScripts in Chrome's worker,
// background.scripts in Firefox.
// ─────────────────────────────────────────────────────────────────────────────
(function (root) {
  "use strict";

  var DB_NAME = "tracebug-tests";
  var DB_VERSION = 1;
  var TESTS = "tests";
  var RUNS = "test_runs";

  var MAX_ID_LEN = 128;
  var MAX_NAME = 120;
  var MAX_STEPS = 300;
  var MAX_VALUE = 2000;
  var MAX_FIELD = 300;
  var MAX_RUNS = 20;
  /** One failure screenshot per run (WebP/PNG data URL). */
  var MAX_SHOT_CHARS = 2 * 1024 * 1024;
  var MAX_LIST = 20;

  var STEP_KINDS = ["click", "type", "check", "uncheck", "select", "assert", "navigate", "wait_url"];
  var ASSERT_KINDS = ["contains", "text", "value", "visible"];
  var RESULTS = ["passed", "failed", "stopped", "error"];
  var LOCATOR_KEYS = ["tag", "text", "id", "testId", "ariaLabel", "role", "name", "type", "selector", "label"];

  function isOrigin(o) {
    if (typeof o !== "string" || !o || o === "null") return false;
    try { return new URL(o).origin === o; } catch (e) { return false; }
  }

  function fail(code, error) { return { ok: false, code: code, error: error }; }

  function str(v, max) { return typeof v === "string" ? v.slice(0, max) : undefined; }

  /** http(s) URL on `origin`, or null. A test only ever opens its own site. */
  function sameOriginUrl(u, origin) {
    if (typeof u !== "string" || u.length > 2000) return null;
    try {
      var p = new URL(u);
      if (p.protocol !== "http:" && p.protocol !== "https:") return null;
      return p.origin === origin ? p.href : null;
    } catch (e) { return null; }
  }

  // Another document inside the page: Replay never acts in one (A-13).
  var FRAME_TAGS = ["iframe", "frame", "object", "embed", "portal", "fencedframe"];

  function cleanLocator(loc) {
    if (!loc || typeof loc !== "object") return null;
    if (typeof loc.tag === "string" && FRAME_TAGS.indexOf(loc.tag.toLowerCase()) !== -1) return null;
    var out = {};
    var any = false;
    LOCATOR_KEYS.forEach(function (k) {
      var v = str(loc[k], MAX_FIELD);
      if (v) { out[k] = v; any = true; }
    });
    return any ? out : null;
  }

  /** One step, or null when it can't be replayed as given. */
  function cleanStep(s, origin) {
    if (!s || typeof s !== "object" || STEP_KINDS.indexOf(s.kind) < 0) return null;
    var out = { kind: s.kind, label: str(s.label, MAX_FIELD) || s.kind };
    if (s.kind === "navigate" || s.kind === "wait_url") {
      var url = s.kind === "navigate" ? sameOriginUrl(s.url, origin) : str(s.url, 2000);
      if (!url) return null;
      out.url = url;
      return out;
    }
    // A page-address check (assert kind "url") has no element: just the path the flow ends on.
    if (s.kind === "assert" && s.assert && s.assert.kind === "url") {
      var path = str(s.assert.expected, 2000);
      if (!path || path.charAt(0) !== "/") return null;
      out.assert = { kind: "url", expected: path };
      return out;
    }
    var target = cleanLocator(s.target);
    if (!target) return null;
    out.target = target;
    // Where in the element a click landed: two whole, non-negative pixel offsets, or nothing.
    if (s.kind === "click" && s.at && typeof s.at === "object") {
      var ax = s.at.x, ay = s.at.y;
      if (typeof ax === "number" && typeof ay === "number" && isFinite(ax) && isFinite(ay) && ax >= 0 && ay >= 0) {
        out.at = { x: Math.min(10000, Math.round(ax)), y: Math.min(10000, Math.round(ay)) };
      }
    }
    if (s.kind === "type" || s.kind === "select") {
      if (s.askAtRun === true) {
        // Asked when the test runs; never stored (ADR 013 rule 4).
        out.askAtRun = true;
      } else {
        var v = str(s.value, MAX_VALUE);
        if (v === undefined) return null;
        out.value = v;
      }
    }
    if (s.kind === "assert") {
      var a = s.assert || {};
      if (ASSERT_KINDS.indexOf(a.kind) < 0) return null;
      out.assert = { kind: a.kind };
      if (a.kind !== "visible") {
        var e = str(a.expected, MAX_VALUE);
        if (!e) return null;
        out.assert.expected = e;
      }
    }
    return out;
  }

  /** The test as stored, or a { code, error } describing why not. */
  function cleanTest(t, origin) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return fail("bad_test", "Not a test.");
    if (typeof t.id !== "string" || !t.id || t.id.length > MAX_ID_LEN) return fail("bad_test", "The test has no valid id.");
    var startUrl = sameOriginUrl(t.startUrl, origin);
    if (!startUrl) return fail("bad_test", "The test's start page must be on " + origin + ".");
    if (!Array.isArray(t.steps) || !t.steps.length) return fail("bad_test", "The test has no steps.");
    if (t.steps.length > MAX_STEPS) return fail("too_large", "A test can have at most " + MAX_STEPS + " steps.");
    var steps = [];
    for (var i = 0; i < t.steps.length; i++) {
      var s = cleanStep(t.steps[i], origin);
      if (!s) return fail("bad_step", "Step " + (i + 1) + " can't be replayed.");
      steps.push(s);
    }
    if (!steps.some(function (s) { return s.kind !== "wait_url"; })) return fail("bad_test", "The test has no steps.");
    var out = {
      id: t.id,
      name: (str(t.name, MAX_NAME) || "").trim() || "Untitled test",
      origin: origin,
      startUrl: startUrl,
      steps: steps,
    };
    var from = str(t.fromSessionId, MAX_ID_LEN);
    if (from) out.fromSessionId = from;
    // Tickets the tester linked this test to in Home (ticket ids, not the capture it came from).
    if (Array.isArray(t.ticketIds)) {
      var ids = [];
      t.ticketIds.forEach(function (x) { var v = str(x, MAX_ID_LEN); if (v && ids.indexOf(v) < 0 && ids.length < MAX_LIST) ids.push(v); });
      out.ticketIds = ids;
    }
    // The bug the recording caught: a replay fails if it happens again.
    var f = t.failure;
    if (f && typeof f === "object" && (f.kind === "network" || f.kind === "console")) {
      var needle = str(f.needle, 500);
      if (needle) out.failure = { kind: f.kind, needle: needle, display: str(f.display, 500) || needle };
    }
    return { ok: true, test: out };
  }

  function cleanList(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, MAX_LIST).map(function (x) { return str(x, 500); }).filter(Boolean);
  }

  function cleanRun(r, testId, at) {
    if (!r || typeof r !== "object" || RESULTS.indexOf(r.result) < 0) return null;
    var out = {
      id: (str(r.id, MAX_ID_LEN) || "run_" + at.toString(36) + Math.random().toString(36).slice(2, 7)),
      testId: testId,
      startedAt: typeof r.startedAt === "number" ? r.startedAt : at,
      durationMs: typeof r.durationMs === "number" && r.durationMs >= 0 ? Math.round(r.durationMs) : 0,
      result: r.result,
      consoleErrors: cleanList(r.consoleErrors),
      failedRequests: cleanList(r.failedRequests),
    };
    if (typeof r.failedStep === "number" && r.failedStep >= 0) out.failedStep = Math.floor(r.failedStep);
    var e = str(r.expected, 500); if (e) out.expected = e;
    var a = str(r.actual, 500); if (a) out.actual = a;
    var m = str(r.message, 500); if (m) out.message = m;
    if (typeof r.screenshot === "string" && r.screenshot.length <= MAX_SHOT_CHARS &&
        /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(r.screenshot)) out.screenshot = r.screenshot;
    return out;
  }

  /** What a list shows about a run: no screenshot, no error lists. */
  function runSummary(run) {
    var s = { id: run.id, result: run.result, startedAt: run.startedAt, durationMs: run.durationMs };
    if (run.failedStep !== undefined) s.failedStep = run.failedStep;
    return s;
  }

  function isQuotaError(e) {
    return !!e && (e.name === "QuotaExceededError" || /quota/i.test(String(e.message || e)));
  }

  function createTestStore(backend, now) {
    var clock = typeof now === "function" ? now : function () { return Date.now(); };
    function checkScope(scope) { return scope === null || isOrigin(scope); }
    function inScope(t, scope) { return !!t && (scope === null || t.origin === scope); }

    // opts.links: the caller (Home) may set ticketIds. Anyone else keeps the stored links as they are.
    async function saveTest(origin, test, opts) {
      if (!isOrigin(origin)) return fail("bad_origin", "This page can't save tests.");
      var c = cleanTest(test, origin);
      if (!c.ok) return c;
      var existing = await backend.getTest(c.test.id);
      if (existing && existing.origin !== origin) return fail("conflict", "A test with this id belongs to another site.");
      if (!(opts && opts.links)) {
        delete c.test.ticketIds;
        if (existing && Array.isArray(existing.ticketIds) && existing.ticketIds.length) c.test.ticketIds = existing.ticketIds.slice();
      }
      var at = clock();
      var row = Object.assign({}, c.test, {
        createdAt: existing ? existing.createdAt : at,
        updatedAt: at,
      });
      if (existing && existing.lastRun) row.lastRun = existing.lastRun;
      try {
        await backend.putTest(row);
      } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed",
          isQuotaError(e) ? "Extension storage is full." : "The test could not be saved.");
      }
      // Verify before anyone shows "Saved" (as for tickets: ticket-flow invariant 2).
      var back = await backend.getTest(row.id);
      if (!back || back.origin !== origin || back.updatedAt !== at || back.steps.length !== row.steps.length) {
        return fail("unverified", "The test could not be saved.");
      }
      return { ok: true, test: back };
    }

    async function listTests(scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      var all = (await backend.allTests()).filter(function (t) { return inScope(t, scope); });
      all.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      return { ok: true, tests: all };
    }

    async function getTest(id, scope) {
      if (!checkScope(scope)) return fail("bad_origin", "Not allowed.");
      if (typeof id !== "string" || !id) return fail("bad_test", "No test id.");
      var t = await backend.getTest(id);
      // Out of scope looks exactly like missing.
      if (!inScope(t, scope)) return fail("not_found", "Test not found.");
      return { ok: true, test: t };
    }

    async function removeTest(id, scope) {
      var g = await getTest(id, scope);
      if (!g.ok) return g;
      await backend.removeTest(id);
      await backend.removeRuns(id);
      return { ok: true };
    }

    /** Record a Replay result; keeps the newest MAX_RUNS for the test. */
    async function addRun(testId, run, scope) {
      var g = await getTest(testId, scope);
      if (!g.ok) return g;
      var row = cleanRun(run, testId, clock());
      if (!row) return fail("bad_run", "Not a run result.");
      try {
        await backend.putRun(row);
        var runs = await backend.runsFor(testId);
        runs.sort(function (a, b) { return b.startedAt - a.startedAt; });
        for (var i = MAX_RUNS; i < runs.length; i++) await backend.removeRun(runs[i].id);
        var t = Object.assign({}, g.test, { lastRun: runSummary(row) });
        await backend.putTest(t);
      } catch (e) {
        return fail(isQuotaError(e) ? "storage_full" : "write_failed", "The run could not be saved.");
      }
      return { ok: true, run: row };
    }

    async function listRuns(testId, scope) {
      var g = await getTest(testId, scope);
      if (!g.ok) return g;
      var runs = await backend.runsFor(testId);
      runs.sort(function (a, b) { return b.startedAt - a.startedAt; });
      return { ok: true, runs: runs };
    }

    return { saveTest: saveTest, listTests: listTests, getTest: getTest, removeTest: removeTest,
      addRun: addRun, listRuns: listRuns };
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
          if (!db.objectStoreNames.contains(TESTS)) {
            db.createObjectStore(TESTS, { keyPath: "id" }).createIndex("origin", "origin", { unique: false });
          }
          if (!db.objectStoreNames.contains(RUNS)) {
            db.createObjectStore(RUNS, { keyPath: "id" }).createIndex("testId", "testId", { unique: false });
          }
        };
        req.onsuccess = function () {
          var db = req.result;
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
      putTest: function (t) { return run([TESTS], "readwrite", function (tx) { tx.objectStore(TESTS).put(t); }); },
      getTest: function (id) {
        return run([TESTS], "readonly", function (tx, set) { reqValue(tx.objectStore(TESTS).get(id), set); })
          .then(function (v) { return v || null; });
      },
      allTests: function () {
        return run([TESTS], "readonly", function (tx, set) { reqValue(tx.objectStore(TESTS).getAll(), set); })
          .then(function (v) { return Array.isArray(v) ? v : []; });
      },
      removeTest: function (id) { return run([TESTS], "readwrite", function (tx) { tx.objectStore(TESTS).delete(id); }); },
      putRun: function (r) { return run([RUNS], "readwrite", function (tx) { tx.objectStore(RUNS).put(r); }); },
      runsFor: function (testId) {
        return run([RUNS], "readonly", function (tx, set) {
          reqValue(tx.objectStore(RUNS).index("testId").getAll(testId), set);
        }).then(function (v) { return Array.isArray(v) ? v : []; });
      },
      removeRun: function (id) { return run([RUNS], "readwrite", function (tx) { tx.objectStore(RUNS).delete(id); }); },
      removeRuns: function (testId) {
        return run([RUNS], "readwrite", function (tx) {
          var req = tx.objectStore(RUNS).index("testId").openCursor(testId);
          req.onsuccess = function () { var c = req.result; if (c) { c.delete(); c.continue(); } };
        });
      },
    };
  }

  /** In-memory backend: unit tests. Never persisted. */
  function memoryBackend() {
    var tests = new Map();
    var runs = new Map();
    var clone = function (v) { return v == null ? null : JSON.parse(JSON.stringify(v)); };
    return {
      putTest: async function (t) { tests.set(t.id, clone(t)); },
      getTest: async function (id) { return clone(tests.get(id)); },
      allTests: async function () { return Array.from(tests.values()).map(clone); },
      removeTest: async function (id) { tests.delete(id); },
      putRun: async function (r) { runs.set(r.id, clone(r)); },
      runsFor: async function (testId) { return Array.from(runs.values()).filter(function (r) { return r.testId === testId; }).map(clone); },
      removeRun: async function (id) { runs.delete(id); },
      removeRuns: async function (testId) { Array.from(runs.values()).forEach(function (r) { if (r.testId === testId) runs.delete(r.id); }); },
    };
  }

  root.TBTestStore = {
    createTestStore: createTestStore,
    idbBackend: idbBackend,
    memoryBackend: memoryBackend,
    cleanTest: cleanTest,
    isOrigin: isOrigin,
    MAX_RUNS: MAX_RUNS,
    MAX_STEPS: MAX_STEPS,
  };
})(typeof self !== "undefined" ? self : globalThis);
