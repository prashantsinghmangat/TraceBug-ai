// ── Routes with record ids in them (testbed D9) ─────────────────────────────
// A click on a data row records "Wait for /orders/LS-24556". The next Replay
// creates new data, so that exact page never comes back and the test fails on
// a working app. A path segment that looks like a record id becomes `*`, which
// matches any one segment: the wait is for the route (/orders/*), not the row.
// Pure and dependency-free: the Replay engine bundles it, the Playwright
// exporter turns a pattern into a regex.

/** True for a path segment that names one record: a number, a uuid/hash, or a code with 3+ digits (LS-24556). */
export function looksLikeIdSegment(segment: string): boolean {
  let s = segment || "";
  try { s = decodeURIComponent(s); } catch { /* keep raw */ }
  if (!s || s === "*") return false;
  if (/^\d+$/.test(s)) return true;
  if (/^[0-9a-f]{8,}$/i.test(s.replace(/-/g, "")) && /\d/.test(s)) return true;
  return /^[A-Za-z0-9]+([-_.][A-Za-z0-9]+)*$/.test(s) && /\d{3,}/.test(s);
}

/** The route a path belongs to: every id-like segment replaced by `*`. "/" and paths without ids come back unchanged. */
export function routePattern(path: string): string {
  if (!path || path === "/") return path;
  return path.split("/").map((seg, i) => (i > 0 && looksLikeIdSegment(seg) ? "*" : seg)).join("/");
}

/** True when `path` is `pattern`, where each `*` segment matches any one non-empty segment. */
export function pathMatches(pattern: string, path: string): boolean {
  if (!pattern || !path) return false;
  if (pattern === path) return true;
  if (!pattern.includes("*")) return false;
  const want = pattern.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return false;
  return want.every((seg, i) => (seg === "*" ? got[i] !== "" : seg === got[i]));
}

/** A RegExp source (anchored) for a pattern, for the exported Playwright spec. */
export function patternRegexSource(pattern: string): string {
  return "^" + pattern.split("/").map((seg) => (seg === "*" ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/") + "$";
}
