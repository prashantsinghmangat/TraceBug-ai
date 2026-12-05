// ── Ids a page makes up on every load ───────────────────────────────────────
// Chart libraries, UI kits and frameworks give elements ids that change each
// time the page loads (`highcharts-q0az17f-0`, React's `:r3:`, `ember412`).
// A recorded step that points at one never finds its element again, so the
// capture leaves them out of locators and selectors. Real ids such as `Hex1`,
// `email` or `section2` stay. The Replay engine has its own copy of the rule
// inside resolveTarget (src/locator.ts), which must stay self-contained.

const KNOWN = /^(:r[0-9a-z]*:|ember\d+|ext-(gen|comp)\d+|yui_|gwt-uid-|mui-\d+|radix-|headlessui-|react-select-\d+|downshift-\d+|highcharts-|apexcharts|recharts\d|chartjs-)/i;

/** True when `id` looks generated (changes on every load), so it is no use for finding the element again. */
export function looksGeneratedId(id: string | null | undefined): boolean {
  const s = (id || "").trim();
  if (!s) return false;
  if (KNOWN.test(s)) return true;
  if (/\d{4,}/.test(s)) return true; // ember1234, item-1690000000
  if (/^[0-9a-f]{8,}$/i.test(s.replace(/-/g, "")) && /\d/.test(s)) return true; // uuid / hash
  // A segment that mixes letters and digits inside it (q0az17f, a1b2c3), not a trailing number (section2, Hex1).
  return s.split(/[-_:.]/).some((seg) => seg.length >= 5 && /[a-z]\d+[a-z]|\d[a-z]+\d/i.test(seg));
}

/** True for a class name made per build or per load (CSS-module hashes such as `Button_root__a1b2c`, `css-1x2y3z`).
 *  Library classes like `highcharts-point` are stable and stay. */
export function looksGeneratedClass(cls: string | null | undefined): boolean {
  const s = (cls || "").trim();
  if (!s) return false;
  if (/^(css|sc|jsx|emotion)-[a-z0-9]+$/i.test(s) && /\d/.test(s)) return true;
  if (/\d{4,}/.test(s)) return true;
  return s.split(/[-_:.]/).some((seg) => seg.length >= 5 && /[a-z]\d+[a-z]|\d[a-z]+\d/i.test(seg));
}
