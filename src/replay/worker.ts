// ── Replay bundle for the extension's background worker (ADR 013) ─────────
// Built by tsup into tracebug-extension/tracebug-replay.js (global
// TraceBugReplay); background.js loads it with importScripts on Chrome only
// (Firefox has no debugger API and never loads it). Keep this free of DOM and
// storage at module level: it runs in a service worker.
export { runTest, otherExtensionFrameGuard, STEP_TIMEOUT_MS, CHECK_TIMEOUT_MS } from "./engine";
// Masked regions as solid boxes for the failure screenshot (PRIV-7).
export { captureMaskOnExpression, CAPTURE_MASK_OFF_EXPRESSION } from "../mask-regions";
