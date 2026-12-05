// ── Saved tests, page side (ADR 013) ───────────────────────────────────────
// The ticket's "Save as test" asks the worker (through the content script) to
// store a test for THIS site. The worker takes the site from Chrome's sender
// record and test-store.js verifies the write, so ok means it is really saved.
// Page mode (npm SDK) has no store: usesTestStore() is false there.

import { rpcCall } from "./ext-rpc";
import { isExtensionMode } from "./ext-transport";
import type { SavedTest } from "./test-steps";

export type TestStoreResult<T> = ({ ok: true } & T) | { ok: false; code: string; error: string };

const RPC_TIMEOUT_MS = 20000;

export function usesTestStore(): boolean {
  return isExtensionMode();
}

export async function saveTestToStore(test: SavedTest): Promise<TestStoreResult<{ test: SavedTest }>> {
  let plain: SavedTest;
  try { plain = JSON.parse(JSON.stringify(test)); } catch {
    return { ok: false, code: "bad_test", error: "The test can't be stored." };
  }
  try {
    const res = await rpcCall<TestStoreResult<{ test: SavedTest }> | null>("tb:tests:save", { test: plain }, RPC_TIMEOUT_MS);
    if (res && typeof res === "object" && "ok" in res) return res;
    return { ok: false, code: "transport", error: "No answer from the extension." };
  } catch (err) {
    return { ok: false, code: "transport", error: (err as Error)?.message || "No answer from the extension." };
  }
}

/** The id of a test this site saved from this capture, or null (none, or no answer). */
export async function findTestFromSession(sessionId: string): Promise<string | null> {
  if (!sessionId || !usesTestStore()) return null;
  try {
    const res = await rpcCall<TestStoreResult<{ tests: SavedTest[] }> | null>("tb:tests:list", {}, RPC_TIMEOUT_MS);
    if (!res || !res.ok || !Array.isArray(res.tests)) return null;
    const hit = res.tests.find((t) => t && t.fromSessionId === sessionId && typeof t.id === "string");
    return hit ? hit.id : null;
  } catch {
    return null;
  }
}
