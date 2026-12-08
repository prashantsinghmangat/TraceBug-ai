// ── Pre-1.11 secret migration: the decision, with no I/O ────────────────────
// Before 1.11 the SDK wrote integration tokens and the AI key into the HOST
// PAGE's localStorage, where any script on that site could read them. 1.11
// keeps them in chrome.storage.local instead (see docs/launch/PLAN.md Phase 2).
//
// There is no way to enumerate which origins hold old keys without reading
// every site, so cleanup is LAZY: whenever the content script runs on an
// origin that still has them, it deletes the page copy and records a notice.
// Since 2.0 nothing is imported (EXT-3: a page can plant these keys).
//
// This file holds only the decision — what to write, what to discard, what to
// tell the user — so it can be unit-tested directly. content-script.js does
// the actual storage reads and writes. Injected into the content script's
// isolated world ahead of content-script.js, which calls the global.
// ─────────────────────────────────────────────────────────────────────────────

(function (root) {
  var INT_KEY = "tb_integrations_v1";
  var AI_KEY = "tb_ai_config_v1";
  var NOTICE_KEY = "tb_migration_notices";

  /**
   * Decide what to do with config found in one origin's page storage.
   *
   * Nothing is imported any more (EXT-3). The page's localStorage is writable
   * by the page itself, so a site could plant a tracker host and token (or an
   * AI config) under these keys and have TraceBug adopt it as the user's own,
   * sending their bug reports to the site's tracker. A real pre-1.11 copy and a
   * planted one look the same, so both are treated alike: the page copy is
   * deleted and the options page shows a one-time notice naming the site, so a
   * user who still needs it re-enters it in Settings.
   *
   * @param {object|null} pageInt   parsed `tracebug_integrations` from the page
   * @param {object|null} pageAi    parsed `tracebug_ai_config` from the page
   * @param {object|null} pageLegacyAi  synthesized from the bare `tracebug_ai_key`
   * @param {object} stored         current chrome.storage.local contents
   * @param {string} site           hostname, for the notice text
   * @returns {{writes: object, discarded: string[], removeFromPage: boolean}}
   */
  function planSecretMigration(pageInt, pageAi, pageLegacyAi, stored, site) {
    var writes = {};
    var discarded = [];
    var s = stored || {};

    if (pageInt) discarded.push("integration tokens");
    if (pageAi || pageLegacyAi) discarded.push("an AI key");

    if (discarded.length) {
      // Cap the backlog: a user who visits many stale origins should not grow
      // this list without bound, and only the most recent ones are actionable.
      var prior = Array.isArray(s[NOTICE_KEY]) ? s[NOTICE_KEY].slice(-19) : [];
      prior.push({ site: site || "another site", what: discarded.join(" and ") });
      writes[NOTICE_KEY] = prior;
    }

    return {
      writes: writes,
      discarded: discarded,
      // The page copy always goes: secrets must not stay readable by the page.
      // Callers still wait for the notice write to resolve before deleting, so
      // the user is always told what was removed.
      removeFromPage: !!(pageInt || pageAi || pageLegacyAi),
    };
  }

  var api = {
    INT_KEY: INT_KEY,
    AI_KEY: AI_KEY,
    NOTICE_KEY: NOTICE_KEY,
    planSecretMigration: planSecretMigration,
  };

  // Published as a global on the content script's isolated world, which is how
  // content-script.js consumes it — and how tests/secret-migration.test.ts
  // loads it (evaluated in a vm sandbox, so the shipped file is what's tested).
  if (root) root.TraceBugSecretMigration = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
