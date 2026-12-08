import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { SVG_GUARD_CSS } from "../src/ui/helpers";

describe("outline icons survive page CSS that fills every SVG", () => {
  it("the extension's injected stylesheet carries the same guard", () => {
    const css = readFileSync("tracebug-extension/tracebug-injected-styles.css", "utf8").split(String.fromCharCode(13)).join("");
    expect(css).toContain(SVG_GUARD_CSS.trimStart());
  });

});
