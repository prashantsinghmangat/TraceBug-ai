// TraceBug early capture — hand-written, no build step (ADR 005).
//
// A capture survives page changes, but the SDK is only re-injected once the new
// page has fully loaded (tabs.onUpdated "complete"). On a heavy page that is
// seconds, and errors the page logged while starting up — often the bug itself
// — never reached the ticket. The worker injects THIS file into the captured
// tab as soon as it starts loading (executeScript injectImmediately, MAIN
// world). It only buffers errors in page memory; the SDK drains the buffer when
// it arrives (src/early-capture.ts) and removes these hooks.
//
// Nothing here sends anything anywhere. Capped, and switches itself off if the
// SDK never comes. Returns "old" when it landed in the document being left
// (that one still has the SDK, the new one can't have it yet) so the worker
// tries again, else "new".
(() => {
  const MAX_ENTRIES = 200;
  const MAX_CHARS = 64 * 1024;
  const GIVE_UP_MS = 60000;
  try {
    // The SDK is already here (this is the old document) or a stub already
    // runs: nothing to do.
    if (window.__TraceBugExtension) return "old";
    if (window.__tbEarly) return "new";

    const buf = [];
    let chars = 0;
    let stopped = false;
    const state = { buf, capped: false, stop: null, startedAt: Date.now() };

    const text = (a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return (a.name || "Error") + ": " + a.message;
      try { const s = JSON.stringify(a); return s === undefined ? String(a) : s; } catch { return String(a); }
    };
    const push = (type, message, stack, source, line, column) => {
      if (stopped) return;
      if (buf.length >= MAX_ENTRIES || chars >= MAX_CHARS) { state.capped = true; return; }
      const m = String(message).slice(0, 2000);
      const st = typeof stack === "string" ? stack.slice(0, 4000) : undefined;
      chars += m.length + (st ? st.length : 0);
      buf.push({ type, message: m, stack: st, source: typeof source === "string" ? source : undefined, line, column, ts: Date.now() });
    };

    const hooks = [];
    for (const level of ["error", "warn"]) {
      const orig = console[level];
      if (typeof orig !== "function") continue;
      const wrapper = function (...args) {
        try {
          // TraceBug's own diagnostics never go in the report.
          if (!(typeof args[0] === "string" && args[0].startsWith("[TraceBug]"))) {
            const err = args.find((a) => a instanceof Error);
            push(level === "error" ? "console_error" : "console_warn", args.map(text).join(" "), err && err.stack);
          }
        } catch {}
        return orig.apply(this, args);
      };
      console[level] = wrapper;
      hooks.push(() => { if (console[level] === wrapper) console[level] = orig; });
    }
    const onError = (e) => {
      // Resource load failures also fire "error" in the capture phase; only
      // script errors are ErrorEvents.
      if (!(e instanceof ErrorEvent)) return;
      push("error", e.message || "Unknown error", e.error && e.error.stack, e.filename, e.lineno, e.colno);
    };
    const onRejection = (e) => {
      const r = e.reason;
      push("unhandled_rejection", (r && r.message) || text(r), r && r.stack);
    };
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);

    let timer = 0;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      for (const h of hooks) { try { h(); } catch {} }
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
    };
    state.stop = stop;
    timer = setTimeout(() => { stop(); buf.length = 0; }, GIVE_UP_MS);
    // Option B (early-capture-gate.js): registered for a whole site, so in a tab
    // that isn't being captured the gate switches this off and drops the buffer.
    // A page firing it itself only loses its own early errors.
    document.addEventListener("tracebug-early-off", () => {
      stop();
      buf.length = 0;
      try { delete window.__tbEarly; } catch {}
    }, { once: true });
    Object.defineProperty(window, "__tbEarly", { value: state, configurable: true });
  } catch {}
  return "new";
})();
