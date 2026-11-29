// ── Framework info for an inspected element ───────────────────────────────
// "The card looks wrong" is far more useful to an agent as "<ProfileCard>,
// rendered at src/components/ProfileCard.tsx:42". React puts its fiber on
// every DOM node it renders as an expando (`__reactFiber$<random>`), and the
// SDK runs in the page's main world, so it can read it.
//
// Best-effort by design: a page that isn't React, a production build or a
// React version we don't know gives `undefined`, never an error.
//
// Privacy: we read component NAMES and the dev-build source location only.
// Never props, state or hooks (they hold user data). Source paths are cut to
// a project-relative path, because dev paths contain the OS username
// (/Users/<name>/…, C:\Users\<name>\…).

export interface ComponentInfo {
  framework: "react";
  /** Nearest component first, at most 5. Empty when `minified`. */
  names: string[];
  /** Where the element was written. React ≤ 18 dev builds give the exact JSX
   *  line. React 19 dev builds give the file only: its creation stack points
   *  into the dev server's transformed code, so the line number would be
   *  wrong (measured on Vite: 30 for a JSX line 11). */
  source?: { file: string; line?: number; column?: number };
  /** Production build: names are minified, so they are left out. */
  minified?: boolean;
}

const MAX_FIBER_STEPS = 50;
const MAX_DOM_STEPS = 10;
const MAX_NAMES = 5;

// Frames and files that belong to React or to a dependency, not the app.
const NOT_APP = /node_modules|react-dom|react_jsx|jsx-dev-runtime|jsx-runtime|react-stack-top-frame|\/\.vite\/deps\/|\/@react-refresh|\/_next\/static\/chunks\/(?:framework|main|webpack)/;

type Fiber = {
  type?: unknown;
  return?: Fiber | null;
  _debugSource?: { fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown } | null;
  _debugStack?: { stack?: unknown } | null;
};

/** The fiber React attached to this element or its nearest rendered ancestor. */
function findFiber(el: Element): Fiber | null {
  let node: Element | null = el;
  for (let i = 0; node && i < MAX_DOM_STEPS; i++, node = node.parentElement) {
    for (const key of Object.keys(node)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
        const f = (node as unknown as Record<string, unknown>)[key];
        if (f && typeof f === "object") return f as Fiber;
      }
    }
  }
  return null;
}

/** Display name of a component type, or "" for host elements and internals. */
function componentName(type: unknown, depth = 0): string {
  if (depth > 3 || !type) return "";
  if (typeof type === "function") {
    const t = type as { displayName?: unknown; name?: unknown };
    return typeof t.displayName === "string" && t.displayName
      ? t.displayName
      : typeof t.name === "string" ? t.name : "";
  }
  if (typeof type === "object") {
    // memo(X) has .type, forwardRef(X) has .render. Context providers,
    // lazy and other internals have neither and are skipped.
    const t = type as { displayName?: unknown; type?: unknown; render?: unknown };
    if (typeof t.displayName === "string" && t.displayName) return t.displayName;
    return componentName(t.type, depth + 1) || componentName(t.render, depth + 1);
  }
  return ""; // strings are host elements ("div"); symbols are Fragment, Suspense…
}

/**
 * Cut a dev-build path or URL down to something project-relative.
 * Exported for tests.
 */
export function cleanSourcePath(raw: string): string {
  let p = String(raw).trim();
  p = p.replace(/^webpack-internal:\/\/\/(?:\([^)]*\)\/)?/, "")
       .replace(/^webpack:\/\/[^/]*\//, "")
       .replace(/^file:\/\/\/?/, "")
       .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "") // http://localhost:5173
       .replace(/[?#].*$/, "")
       .replace(/\\/g, "/");
  const nm = p.indexOf("node_modules/");
  if (nm >= 0) return p.slice(nm);
  let cut = -1;
  for (const marker of ["/src/", "/app/", "/pages/", "/components/", "/packages/", "/lib/"]) {
    const i = p.indexOf(marker);
    if (i >= 0 && (cut < 0 || i < cut)) cut = i;
  }
  if (cut >= 0) return p.slice(cut + 1);
  const absolute = p.startsWith("/") || /^[a-z]:\//i.test(p);
  if (absolute) return p.slice(p.lastIndexOf("/") + 1);
  return p.replace(/^\.\//, "");
}

/** First app frame of a stack, as "file:line:col". Exported for tests. */
export function firstAppFrame(stack: string): string | undefined {
  for (const raw of String(stack).split("\n")) {
    const line = raw.trim();
    if (!line || NOT_APP.test(line)) continue;
    const m = line.match(/([^\s()@]+):(\d+):(\d+)\)?$/);
    if (!m) continue;
    const file = cleanSourcePath(m[1]);
    if (!file) continue;
    return `${file}:${m[2]}:${m[3]}`;
  }
  return undefined;
}

function readSource(f: Fiber): ComponentInfo["source"] | undefined {
  const s = f._debugSource;
  if (!s || typeof s.fileName !== "string" || typeof s.lineNumber !== "number") return undefined;
  if (NOT_APP.test(s.fileName)) return undefined;
  const file = cleanSourcePath(s.fileName);
  if (!file) return undefined;
  return typeof s.columnNumber === "number"
    ? { file, line: s.lineNumber, column: s.columnNumber }
    : { file, line: s.lineNumber };
}

/** React 19: the file of the first app frame in the creation stack (no line, see ComponentInfo.source). */
function readStackFile(f: Fiber): ComponentInfo["source"] | undefined {
  const st = f._debugStack;
  if (!st || typeof st !== "object") return undefined;
  const stack = st.stack;
  const frame = typeof stack === "string" ? firstAppFrame(stack) : undefined;
  if (!frame) return undefined;
  const file = frame.replace(/(?::\d+){1,2}$/, "");
  return file ? { file } : undefined;
}

/** Component names + dev source location for an element; undefined when unknown. */
export function captureComponentInfo(el: Element): ComponentInfo | undefined {
  try {
    const start = findFiber(el);
    if (!start) return undefined;

    const names: string[] = [];
    let source: ComponentInfo["source"];
    let f: Fiber | null | undefined = start;
    for (let i = 0; f && i < MAX_FIBER_STEPS; i++, f = f.return) {
      // The nearest fiber with an app location is where the element was
      // written: a host element's own JSX line, or, inside a library
      // component, the line where the app used that component.
      if (!source) source = readSource(f) ?? readStackFile(f);
      if (names.length < MAX_NAMES) {
        const n = componentName(f.type);
        if (n && names[names.length - 1] !== n) names.push(n);
      }
      if (names.length >= MAX_NAMES && source) break;
    }

    // Production builds minify names to one or two letters ("e", "Xe").
    const real = names.filter((n) => n.length > 2);
    const minified = names.length > 0 && real.length === 0;
    if (!real.length && !source && !minified) return undefined;

    const info: ComponentInfo = { framework: "react", names: real };
    if (source) info.source = source;
    if (minified) info.minified = true;
    return info;
  } catch {
    return undefined;
  }
}

/** One readable line: "<ProfileCard> in <Settings> · src/ProfileCard.tsx:42". */
export function formatComponentLine(info: ComponentInfo): string {
  const parts: string[] = [];
  if (info.names.length) {
    parts.push(info.names.slice(0, 3).map((n) => `<${n}>`).join(" in "));
  } else if (info.minified) {
    parts.push("React component (names minified in this production build)");
  }
  if (info.source) {
    parts.push(typeof info.source.line === "number" ? `${info.source.file}:${info.source.line}` : info.source.file);
  }
  return parts.join(" · ");
}
