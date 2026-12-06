// Pre-1.11 page-stored secrets: lazy cleanup, never import (EXT-3).
//
// Tests the real shipped planner from tracebug-extension/secret-migration.js
// (injected into the content script's isolated world; evaluated here in a vm
// sandbox rather than duplicated).
//
// The page's localStorage is writable by the page, so a site could plant a
// tracker host and token under the legacy keys. A real pre-1.11 copy and a
// planted one look the same, so nothing is ever imported: the page copy is
// deleted and a notice names the site so the user can re-enter it in Settings.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Evaluate the shipped file the same way the browser does — as a plain script
// that publishes a global — so this tests the real artifact, not a copy.
const extDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'tracebug-extension');
const sandbox: Record<string, unknown> = {};
const ctx = createContext(sandbox);
runInContext(readFileSync(join(extDir, 'secret-migration.js'), 'utf8'), ctx);

interface MigrationPlan {
  writes: Record<string, never>;
  discarded: string[];
  removeFromPage: boolean;
}
const M = sandbox.TraceBugSecretMigration as {
  INT_KEY: string;
  AI_KEY: string;
  NOTICE_KEY: string;
  planSecretMigration: (
    pageInt: unknown, pageAi: unknown, pageLegacyAi: unknown, stored: unknown, site: string,
  ) => MigrationPlan;
};

const { INT_KEY, AI_KEY, NOTICE_KEY, planSecretMigration } = M;

it('publishes its API as a global for the content script to call', () => {
  expect(typeof planSecretMigration).toBe('function');
});

const pageInt = { github: { token: 'ghp_fromPage', repo: 'o/r' } };
const pageAi = { provider: 'anthropic', apiKey: 'sk-fromPage', model: 'm' };

describe('planSecretMigration — nothing to do', () => {
  it('plans no write and no removal when the page holds nothing', () => {
    const plan = planSecretMigration(null, null, null, {}, 'example.com');
    expect(plan.writes).toEqual({});
    expect(plan.discarded).toEqual([]);
    expect(plan.removeFromPage).toBe(false);
  });
});

describe('planSecretMigration — never imports page config (EXT-3)', () => {
  const planted = { jira: { host: 'https://attacker.example', email: 'a@x', token: 'planted' } };

  it('does not import a planted tracker config into empty extension storage', () => {
    const plan = planSecretMigration(planted, null, null, {}, 'evil.example');
    expect(plan.writes[INT_KEY]).toBeUndefined();
    expect(plan.discarded).toEqual(['integration tokens']);
    expect(plan.removeFromPage).toBe(true);
  });

  it('does not import an AI config or the legacy bare key', () => {
    const legacy = { provider: 'anthropic', apiKey: 'sk-bareLegacy', model: '' };
    for (const [ai, bare] of [[pageAi, null], [null, legacy], [pageAi, legacy]]) {
      const plan = planSecretMigration(null, ai, bare, {}, 'example.com');
      expect(plan.writes[AI_KEY]).toBeUndefined();
      expect(plan.discarded).toEqual(['an AI key']);
      expect(plan.removeFromPage).toBe(true);
    }
  });

  it('only ever writes the notice', () => {
    const plan = planSecretMigration(pageInt, pageAi, null, {}, 'example.com');
    expect(Object.keys(plan.writes)).toEqual([NOTICE_KEY]);
  });

  it('leaves config already in extension storage alone', () => {
    const stored = { [INT_KEY]: { github: { token: 'ghp_alreadyInExtension', repo: 'o/other' } } };
    const plan = planSecretMigration(pageInt, null, null, stored, 'staging.example.com');
    expect(plan.writes[INT_KEY]).toBeUndefined();
    expect(plan.removeFromPage).toBe(true);
  });
});

describe('planSecretMigration — notice', () => {
  it('records a notice naming the site whose config was removed', () => {
    const plan = planSecretMigration(pageInt, null, null, {}, 'staging.example.com');
    const notices = plan.writes[NOTICE_KEY];
    expect(Array.isArray(notices)).toBe(true);
    expect(notices).toHaveLength(1);
    expect(notices[0].site).toBe('staging.example.com');
    expect(notices[0].what).toBe('integration tokens');
  });

  it('names both kinds in one notice', () => {
    const plan = planSecretMigration(pageInt, pageAi, null, {}, 'staging.example.com');
    expect(plan.writes[NOTICE_KEY][0].what).toBe('integration tokens and an AI key');
  });

  it('appends to existing notices rather than replacing them', () => {
    const withPrior = { [NOTICE_KEY]: [{ site: 'first.example.com', what: 'an AI key' }] };
    const plan = planSecretMigration(pageInt, null, null, withPrior, 'second.example.com');
    expect(plan.writes[NOTICE_KEY]).toHaveLength(2);
    expect(plan.writes[NOTICE_KEY][0].site).toBe('first.example.com');
    expect(plan.writes[NOTICE_KEY][1].site).toBe('second.example.com');
  });

  it('caps the notice backlog so many stale origins cannot grow it without bound', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ site: `s${i}.example.com`, what: 'an AI key' }));
    const plan = planSecretMigration(pageInt, null, null, { [NOTICE_KEY]: many }, 'newest.example.com');
    expect(plan.writes[NOTICE_KEY]).toHaveLength(20);
    // The most recent entries are the actionable ones.
    expect(plan.writes[NOTICE_KEY][19].site).toBe('newest.example.com');
    expect(plan.writes[NOTICE_KEY][18].site).toBe('s39.example.com');
  });
});

describe('planSecretMigration — resilience', () => {
  it('tolerates a missing/odd stored object', () => {
    expect(planSecretMigration(pageInt, null, null, null as never, 'x.com').writes[NOTICE_KEY]).toHaveLength(1);
  });

  it('falls back to a generic site label', () => {
    const plan = planSecretMigration(pageInt, null, null, {}, '');
    expect(plan.writes[NOTICE_KEY][0].site).toBe('another site');
  });

  it('ignores a non-array notice backlog instead of throwing', () => {
    const plan = planSecretMigration(pageInt, null, null, { [NOTICE_KEY]: 'corrupt' }, 'x.com');
    expect(plan.writes[NOTICE_KEY]).toHaveLength(1);
  });
});
