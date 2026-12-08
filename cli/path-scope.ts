// ── Where the MCP server may read (audit MCP-5) ───────────────────────────
// The server reads two kinds of thing for an agent: TraceBug exports, and the
// user's own source/build folders (for .map files and audit hints). Each read
// is confined to a known set of folders, checked on the REAL path so a
// symlink or `..` cannot step outside:
//   - reports:  --dir, the working directory, ~/Downloads, ~/Desktop;
//   - sources:  --dir and the working directory (and folders under them).
// A path outside gets a clear error naming the fix (start the server with
// --dir pointing there), never a silent read.

import * as fs from "node:fs";
import * as path from "node:path";

/** The canonical path (links, junctions, 8.3 names and case resolved); the
 *  plain resolved path when it does not exist. */
export function realPath(p: string): string {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

/** True when `p` (after resolving links) is one of `roots` or inside one. */
export function isInsideRoots(p: string, roots: readonly string[]): boolean {
  if (typeof p !== "string" || !p || p.includes("\0") || /^[\\/]{2}/.test(p)) return false;
  const target = realPath(p);
  return roots.some((r) => {
    const rel = path.relative(realPath(r), target);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
}

/** Folders source/build searches may use: --dir and the working directory. */
export function sourceRoots(baseDir: string): string[] {
  return [...new Set([path.resolve(baseDir), process.cwd()])];
}

/**
 * Resolve an agent-supplied search folder (relative to the working directory)
 * and refuse one outside `roots`. Undefined → the working directory.
 */
export function confineSearchDir(searchDir: string | undefined, roots: readonly string[]): string {
  const dir = searchDir ? path.resolve(process.cwd(), searchDir) : process.cwd();
  if (!isInsideRoots(dir, roots)) {
    throw new Error(
      `searchDir is outside the folders this server may read (${roots.join(", ")}). ` +
        "Pass a folder inside your project, or start the server with --dir pointing at it.",
    );
  }
  return dir;
}
