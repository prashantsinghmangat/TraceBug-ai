// Fails when a file the package points at (main, module, types, bin, exports) is missing from dist/.
// Run after the build, before publishing: a parallel tsup clean once dropped dist/playwright.d.ts.
import { existsSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const paths = new Set();
const walk = (v) => {
  if (typeof v === "string") paths.add(v);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
walk(pkg.exports);
for (const k of ["main", "module", "types"]) if (pkg[k]) paths.add(pkg[k]);
walk(pkg.bin);
const missing = [...paths].filter((p) => !existsSync(new URL("../" + p.replace(/^\.\//, ""), import.meta.url)));
if (missing.length) {
  console.error("[check-dist] missing from the package: " + missing.join(", "));
  process.exit(1);
}
console.log(`[check-dist] OK: ${paths.size} package entry files present`);
