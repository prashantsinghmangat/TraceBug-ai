// A page change after Back/Forward or Escape is marked, so a saved test goes
// there instead of waiting for it after the last click (src/test-steps.ts).
import { describe, it, expect } from "vitest";
import { collectRouteChanges } from "../src/collectors";

describe("collectRouteChanges marks what moved the page", () => {
  it("tags Back/Forward as popstate, Escape as key, a pushState as neither", () => {
    const out: Array<Record<string, unknown>> = [];
    const stop = collectRouteChanges(((type: string, data: Record<string, unknown>) => { if (type === "route_change") out.push(data); }) as any);
    try {
      history.pushState({}, "", "/a");
      history.pushState({}, "", "/b");
      history.replaceState({}, "", "/c");
      window.dispatchEvent(new PopStateEvent("popstate"));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      history.pushState({}, "", "/d");
    } finally { stop(); }
    expect(out[0]).toEqual({ from: expect.any(String), to: "/a" });
    expect(out[2]).toEqual({ from: "/b", to: "/c" });
    // The popstate above didn't move the URL, so it emitted nothing.
    expect(out[3]).toEqual({ from: "/c", to: "/d", via: "key", key: "Escape" });
  });

  it("tags a popstate page change", () => {
    const realReplace = History.prototype.replaceState;
    realReplace.call(history, {}, "", "/one");
    const out: Array<Record<string, unknown>> = [];
    const stop = collectRouteChanges(((type: string, data: Record<string, unknown>) => { if (type === "route_change") out.push(data); }) as any);
    try {
      // Move the URL without the patched method, as the browser does on Back.
      realReplace.call(history, {}, "", "/two");
      window.dispatchEvent(new PopStateEvent("popstate"));
    } finally { stop(); }
    expect(out).toEqual([{ from: "/one", to: "/two", via: "popstate" }]);
  });
});
