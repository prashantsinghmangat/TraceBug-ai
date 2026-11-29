// The in-page ticket's tokens live twice: src/theme.ts (the npm SDK writes
// them into a <style>) and tracebug-injected-styles.css (the extension inserts
// them with chrome.scripting.insertCSS, CSP-proof). Nothing builds one from
// the other, so a colour changed in only one copy shows up only on some pages.
// UI unification step 3 also ties a few of them to tb-theme.css (Settings).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TS = readFileSync(join(root, 'src', 'theme.ts'), 'utf8');
const CSS = readFileSync(join(root, 'tracebug-extension', 'tracebug-injected-styles.css'), 'utf8');

function tsTokens(name: string): Record<string, string> {
  const start = TS.indexOf(`const ${name}`);
  const block = TS.slice(start, TS.indexOf('};', start));
  return Object.fromEntries([...block.matchAll(/"(--tb-[\w-]+)": "([^"]*)"/g)].map((m) => [m[1], m[2]]));
}
function cssTokens(theme: string): Record<string, string> {
  const start = CSS.indexOf(`#tracebug-root[data-tb-theme="${theme}"] {`);
  const block = CSS.slice(start, CSS.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/(--tb-[\w-]+):\s*([^;]*);/g)].map((m) => [m[1], m[2].trim()]));
}

describe('in-page theme tokens', () => {
  for (const [name, theme] of [['DARK_THEME', 'dark'], ['LIGHT_THEME', 'light']] as const) {
    it(`${theme}: theme.ts and the injected stylesheet carry the same tokens`, () => {
      const ts = tsTokens(name);
      expect(Object.keys(ts).length).toBeGreaterThan(40);
      expect(cssTokens(theme)).toEqual(ts);
    });
  }

  it('follows Settings: coral accent, blue focus ring, 8/10/12 corners', () => {
    const light = tsTokens('LIGHT_THEME');
    const dark = tsTokens('DARK_THEME');
    expect(light['--tb-accent']).toBe('#C81E3C');
    expect(dark['--tb-accent']).toBe('#FF5C6C');
    expect(light['--tb-ring']).toBe('#2563EB');
    expect(dark['--tb-ring']).toBe('#60A5FA');
    expect(light['--tb-text-primary']).toBe('#111827');
    expect(light['--tb-border']).toBe('#E5E7EB');
    expect(dark['--tb-border']).toBe('#2A2F3D');
    for (const t of [light, dark]) {
      expect([t['--tb-radius-sm'], t['--tb-radius-md'], t['--tb-radius-lg']]).toEqual(['8px', '10px', '12px']);
    }
  });

  it('the exported .html report uses the same palette as the ticket', () => {
    // html-template.ts has its own, shorter names and can't share a file
    // (exports load nothing external). Same-meaning tokens must agree.
    const REPORT = readFileSync(join(root, 'src', 'exporters', 'html-template.ts'), 'utf8');
    const block = (start: string) => {
      const i = REPORT.indexOf(start);
      expect(i).toBeGreaterThan(-1);
      const b = REPORT.slice(i, REPORT.indexOf('}', i));
      return Object.fromEntries([...b.matchAll(/(--tb-[\w-]+):\s*([^;]*);/g)].map((m) => [m[1], m[2].trim()]));
    };
    const rl = block('const REPLAY_CSS = `');
    const rd = { ...rl, ...block(':root[data-theme="dark"], html[data-theme="dark"] body {') };
    const pairs: [string, string][] = [
      ['--tb-text', '--tb-text-primary'], ['--tb-text-2', '--tb-text-secondary'], ['--tb-text-3', '--tb-text-muted'],
      ['--tb-accent', '--tb-accent'], ['--tb-on-accent', '--tb-on-accent'], ['--tb-ring', '--tb-ring'],
      ['--tb-border', '--tb-border'], ['--tb-border-sub', '--tb-border-subtle'], ['--tb-border-hover', '--tb-border-hover'],
      ['--tb-error', '--tb-error'], ['--tb-warning', '--tb-warning'], ['--tb-success', '--tb-success'],
      ['--tb-radius-sm', '--tb-radius-sm'], ['--tb-radius-md', '--tb-radius-md'],
      ['--tb-font', '--tb-font-family'], ['--tb-mono', '--tb-font-mono'],
    ];
    for (const [report, ticket] of [[rl, tsTokens('LIGHT_THEME')], [rd, tsTokens('DARK_THEME')]] as const) {
      for (const [a, b] of pairs) expect(`${a}=${report[a]}`).toBe(`${a}=${ticket[b]}`);
    }
  });
});
