// ── rrweb DOM recorder (lazy-loaded) ──────────────────────────────────────
// Captures a DOM session-replay stream alongside the screen recording. The
// stream is embedded in the exported .html in place of the multi-MB base64
// WebM: rrweb events are typically tens–hundreds of KB and are inspectable,
// not opaque pixels.
//
// Lazy-loaded exactly like html2canvas (src/screenshot.ts): the `rrweb` import
// only resolves when a recording actually starts, so the core SDK stays
// framework/peer-dep-free, and the module is stubbed out of the Chrome-extension
// IIFE bundle (tsup.config.ts) — the extension records DOM in the page context
// in a later phase.
//
// Privacy posture mirrors the rest of TraceBug: all inputs are masked
// (`maskAllInputs`), and elements the host app tags with `.tb-block` /
// `.tb-mask` are blocked or text-masked. Screenshots paint the same regions as
// solid boxes, and video does not run while any exist (src/mask-regions.ts).

import { sensitiveEditorSelector, maskReplayText } from "./replay-masking";
import { redactUrl } from "./url-hygiene";

/** Media in (or marked as) a masked region, for rrweb's `blockSelector`. */
export const MASKED_MEDIA_SELECTOR = [".tb-mask", "[data-tb-mask]"]
  .flatMap((m) => ["img", "picture", "video", "canvas", "svg", "iframe", "object", "embed"].flatMap((t) => [`${m} ${t}`, `${t}${m}`]))
  .join(", ");

/** One rrweb event. Kept as a loose record so the public type surface (and the
 *  emitted .d.ts) never has to depend on rrweb's types. */
export type RrwebEvent = Record<string, unknown>;


type RecordFn = (options: Record<string, unknown>) => (() => void) | undefined;

// undefined = not yet attempted · null = attempted and unavailable (or stubbed)
let _recordFn: RecordFn | null | undefined;
let _loadPromise: Promise<RecordFn | null> | null = null;

let _events: RrwebEvent[] = [];
let _lastFull = -1; // index of the newest full snapshot in _events
let _stopFn: (() => void) | null = null;
let _recording = false;

// ── Buffer bounds ─────────────────────────────────────────────────────────
// rrweb emits continuously (50–200 mutations/s on dynamic apps), so a
// multi-hour "record all day" session would grow this array without limit and
// eventually OOM the tab. We bound it two ways that preserve replayability:
//
// 1. `checkoutEveryNms` makes rrweb emit a fresh FULL snapshot periodically.
//    A full snapshot is self-contained; everything after it replays from it.
// 2. When the buffer exceeds SOFT_MAX we drop everything *before* the most
//    recent full snapshot — the retained tail still replays cleanly, just
//    covering a shorter window. HARD_MAX is a floor-guarantee: if a single
//    checkpoint interval is itself enormous, we drop oldest events past it
//    (replay may skip early frames, but memory stays bounded — never OOM).
//
// rrweb EventType.FullSnapshot === 2.
const FULL_SNAPSHOT = 2;
const CHECKOUT_EVERY_MS = 120_000; // fresh full snapshot every ~2 min of activity
const SOFT_MAX = 30_000;           // trim-to-last-snapshot threshold
const HARD_MAX = 60_000;           // absolute ceiling

/**
 * Bound an rrweb event buffer in place, preserving replayability. Pure except
 * for the in-place splice; returns true if it dropped anything. Exported for
 * tests. `softMax`/`hardMax` are injectable so tests don't need 30k events.
 */
export function trimEventBuffer(
  events: RrwebEvent[],
  softMax = SOFT_MAX,
  hardMax = HARD_MAX
): boolean {
  if (events.length <= softMax) return false;
  let trimmed = false;
  // Drop the stale segment before the most recent full snapshot — the tail
  // still replays from that self-contained snapshot.
  let lastFull = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    if ((events[i] as { type?: number }).type === FULL_SNAPSHOT) { lastFull = i; break; }
  }
  if (lastFull > 0) { events.splice(0, lastFull); trimmed = true; }
  // Floor guarantee: even one enormous checkpoint interval can't grow past
  // hardMax (replay may skip early frames, but memory stays bounded).
  if (events.length > hardMax) { events.splice(0, events.length - hardMax); trimmed = true; }
  return trimmed;
}

// How far past hardMax the live buffer may run before one batched trim.
const HARD_SLACK = 1_000;

/**
 * The live-path form of trimEventBuffer, run once per emitted event. Same
 * retention, minus its per-event cost: once past softMax with the newest full
 * snapshot at index 0, every event re-scanned the whole buffer backwards and
 * shifted it by one. `lastFull` is the index of the newest full snapshot in
 * `events` (-1 = none), tracked here on push; the pre-snapshot segment still
 * goes as soon as it can (once per checkpoint), and the hard ceiling is
 * enforced in one splice once `slack` events over it. Returns the new
 * `lastFull`. Exported for tests.
 */
export function pushBoundedEvent(
  events: RrwebEvent[],
  event: RrwebEvent,
  lastFull: number,
  softMax = SOFT_MAX,
  hardMax = HARD_MAX,
  slack = HARD_SLACK
): number {
  if (lastFull >= events.length) lastFull = -1; // stale index after a reset
  if ((event as { type?: number }).type === FULL_SNAPSHOT) lastFull = events.length;
  events.push(event);
  if (events.length <= softMax) return lastFull;
  if (lastFull > 0) { events.splice(0, lastFull); lastFull = 0; }
  if (events.length > hardMax + slack) {
    const drop = events.length - hardMax;
    events.splice(0, drop);
    lastFull = lastFull >= drop ? lastFull - drop : -1;
  }
  return lastFull;
}

function loadRrweb(): Promise<RecordFn | null> {
  if (_recordFn !== undefined) return Promise.resolve(_recordFn);
  if (!_loadPromise) {
    _loadPromise = import("rrweb")
      .then((mod: unknown) => {
        const m = mod as { record?: unknown; default?: { record?: unknown } };
        const record = m.record ?? m.default?.record ?? null;
        _recordFn = typeof record === "function" ? (record as RecordFn) : null;
        return _recordFn;
      })
      .catch(() => {
        _recordFn = null;
        return null;
      });
  }
  return _loadPromise;
}

/**
 * Begin DOM recording. Resolves true when rrweb loaded and recording started,
 * false if rrweb is unavailable (stubbed in the extension, or import failed) —
 * callers treat false as "no DOM replay for this session" and fall back to the
 * screen recording. Idempotent: a second call while active is a no-op.
 */
// ── Hidden inputs ─────────────────────────────────────────────────────────
// maskAllInputs masks what a user types; it leaves an <input type="hidden">'s
// value attribute alone, so CSRF tokens and similar rode into every replay
// (found by e2e/report-quality.e2e.mjs). A hidden input never renders, so its
// value is dropped outright — from snapshots, added nodes, and later changes.

type SnapNode = { type?: number; id?: number; tagName?: string; attributes?: Record<string, unknown>; childNodes?: SnapNode[] };

let _hiddenIds = new Set<number>();
let _maskedIds = new Set<number>();

// URLs in the snapshot's attributes get the same masking as every other URL in
// a report (audit PRIV-8): a reset link's token or `?code=` in an <a href>, an
// <img src> or a <form action> otherwise rode into the replay. Inline data is
// not a URL to mask (and a base64 image must stay intact).
const URL_ATTRS = ["href", "src", "action", "formaction", "poster", "data", "xlink:href"];
const NOT_A_URL_RE = /^\s*(?:data|blob|javascript|about):/i;
// <meta name="csrf-token" content="…"> and similar never render; drop the value.
const SECRET_META_RE = /csrf|xsrf|token|nonce|secret|api[-_]?key|session|auth/i;

// srcset / imagesrcset: "url 1x, url2 480w" - redact each candidate's URL.
const SRCSET_ATTRS = ["srcset", "imagesrcset"];
// A data-* value that is a whole URL (absolute or root-relative), e.g. data-src.
const URL_VALUE_RE = /^(?:https?:\/\/|\/)\S*$/i;

function scrubSrcset(v: string): string {
  return v.split(/,(?=\s)/).map((cand) => {
    const m = cand.match(/^(\s*)(\S+)(.*)$/s);
    if (!m || NOT_A_URL_RE.test(m[2])) return cand;
    return m[1] + redactUrl(m[2]) + m[3];
  }).join(",");
}

function scrubUrlAttrs(attrs: Record<string, unknown>): void {
  for (const k of URL_ATTRS) {
    const v = attrs[k];
    if (typeof v !== "string" || !v || NOT_A_URL_RE.test(v)) continue;
    const r = redactUrl(v);
    if (r !== v) attrs[k] = r;
  }
  for (const k of SRCSET_ATTRS) {
    const v = attrs[k];
    if (typeof v !== "string" || !v) continue;
    const r = scrubSrcset(v);
    if (r !== v) attrs[k] = r;
  }
  for (const k of Object.keys(attrs)) {
    if (!k.startsWith("data-")) continue;
    const v = attrs[k];
    if (typeof v !== "string" || !URL_VALUE_RE.test(v)) continue;
    const r = redactUrl(v);
    if (r !== v) attrs[k] = r;
  }
}

// Inside a masked region (PRIV-7) rrweb masks text, not attributes: a link's
// href, an aria-label, title or alt said what the masked text said. Only the
// attributes that shape the box are kept there; the rest are emptied.
const MASKED_KEEP_ATTRS = new Set([
  "class", "style", "id", "width", "height", "rr_width", "rr_height", "type", "role", "hidden", "dir",
  "data-tb-mask", "data-tb-blurred",
]);

function isMaskMarker(attrs: Record<string, unknown>): boolean {
  if ("data-tb-mask" in attrs) return true;
  return String(attrs.class || "").split(/\s+/).some((c) => c === "tb-mask" || c === "tb-block");
}

function scrubMaskedAttrs(attrs: Record<string, unknown>): void {
  for (const k of Object.keys(attrs)) if (!MASKED_KEEP_ATTRS.has(k) && typeof attrs[k] === "string") attrs[k] = "";
}

function scrubNode(node: SnapNode | undefined, hidden: Set<number>, masked: Set<number>, inMask = false): void {
  if (!node) return;
  const attrs = node.attributes;
  if (node.type === 2 && attrs && isMaskMarker(attrs)) inMask = true;
  if (inMask && typeof node.id === "number") masked.add(node.id);
  if (node.type === 2 && attrs) {
    if (inMask) scrubMaskedAttrs(attrs);
    const tag = String(node.tagName).toLowerCase();
    if (tag === "input" && String(attrs.type || "").toLowerCase() === "hidden") {
      if ("value" in attrs) attrs.value = "";
      if (typeof node.id === "number") hidden.add(node.id);
    }
    if (tag === "meta" && "content" in attrs &&
        SECRET_META_RE.test(String(attrs.name || "") + " " + String(attrs.property || "") + " " + String(attrs["http-equiv"] || ""))) {
      attrs.content = "";
    }
    scrubUrlAttrs(attrs);
  }
  for (const c of node.childNodes || []) scrubNode(c, hidden, masked, inMask);
}

/** Strip hidden inputs' values, secret <meta> content, sensitive URL parts of
 *  attributes, and the attributes of masked regions from one rrweb event
 *  (mutates it). `masked` holds the ids of nodes inside a masked region, so
 *  later additions and changes there are scrubbed too. Exported for tests. */
export function scrubHiddenInputs(event: RrwebEvent, hidden: Set<number>, masked: Set<number> = new Set()): void {
  try {
    const data = event.data as {
      node?: SnapNode; source?: number;
      adds?: Array<{ parentId?: number; node?: SnapNode }>;
      attributes?: Array<{ id?: number; attributes?: Record<string, unknown> }>;
    } | undefined;
    if (!data) return;
    if (event.type === 2) { hidden.clear(); masked.clear(); scrubNode(data.node, hidden, masked); return; }
    if (event.type === 3 && data.source === 0) {
      for (const a of data.adds || []) scrubNode(a.node, hidden, masked, typeof a.parentId === "number" && masked.has(a.parentId));
      for (const ch of data.attributes || []) {
        const at = ch.attributes;
        if (!at) continue;
        if (typeof ch.id === "number" && String(at.type || "").toLowerCase() === "hidden") hidden.add(ch.id);
        if (typeof ch.id === "number" && hidden.has(ch.id) && "value" in at) at.value = "";
        // Masked from now on (the blur tool adds tb-mask to a recorded node).
        if (typeof ch.id === "number" && isMaskMarker(at)) masked.add(ch.id);
        if (typeof ch.id === "number" && masked.has(ch.id)) scrubMaskedAttrs(at);
        scrubUrlAttrs(at);
      }
    }
  } catch { /* best effort — never break recording */ }
}

export async function startDomRecording(): Promise<boolean> {
  if (_recording) return true;
  const record = await loadRrweb();
  if (!record) return false;
  _events = [];
  _lastFull = -1;
  _hiddenIds = new Set<number>();
  _maskedIds = new Set<number>();
  try {
    const stop = record({
      emit: (event: RrwebEvent) => {
        // Meta events (type 4) carry the page URL; mask its sensitive params
        // like every other URL in the report.
        const data = event.data as { href?: unknown } | undefined;
        if (event.type === 4 && data && typeof data.href === "string") data.href = redactUrl(data.href);
        scrubHiddenInputs(event, _hiddenIds, _maskedIds);
        _lastFull = pushBoundedEvent(_events, event, _lastFull);
      },
      // Periodic full snapshots keep the buffer trimmable without losing
      // replayability, and also speed up seeking in long recordings.
      checkoutEveryNms: CHECKOUT_EVERY_MS,
      maskAllInputs: true,
      recordCanvas: false,
      collectFonts: false,
      // Inline <img> sources as data URLs so the exported .html replays fully
      // offline (file://) with no requests back to the original site — that
      // network round-trip would also be a privacy beacon. Costs bytes, but the
      // stream is gzip-compressed in the export. (CSS url() backgrounds/fonts
      // aren't covered by rrweb — a residual, minor offline gap.)
      inlineImages: true,
      // rrweb redraws each <img> on a canvas and stores the canvas, by default
      // as a lossless PNG at the image's natural size: a 1000x1500 product
      // photo became 3.8 MB, and PNG data barely gzips. A shop page exported at
      // 37 MB (real-site pass, 2026-12). Lossy WebP is a fraction of that and
      // still sharp in a replay; a browser without WebP encoding falls back to
      // PNG on its own.
      dataURLOptions: { type: "image/webp", quality: 0.7 },
      blockClass: "tb-block",
      // Keep TraceBug's OWN injected UI out of the replay — the widget root
      // (toolbar, HUD, modals) and the blank draw canvas. Without this they get
      // recorded and render on top of the user's page in the exported replay.
      // The draw *SVG* overlay (data-tracebug="draw-svg") is deliberately NOT
      // matched here, so freehand pen/shape annotations still replay. With the
      // core Replayer, blocked nodes render as empty/transparent (no placeholder).
      // The annotate toolbar's in-progress layer is blocked too: a drag would
      // otherwise record one attribute mutation per frame. The finished shape
      // is moved into #tracebug-annot-layer, which IS recorded (one add).
      // Images, video and frames inside a masked region are not text, so
      // `maskTextClass` would replay them as recorded: they are blocked
      // (an empty box of the same size) — see MASKED_MEDIA_SELECTOR.
      blockSelector: `#tracebug-root, #tracebug-draw-canvas, #tracebug-annot-live, ${MASKED_MEDIA_SELECTOR}`,
      maskTextClass: "tb-mask",
      // maskAllInputs above covers <input>/<textarea>/<select> only. A
      // contenteditable is plain text nodes, so a chat composer or document
      // editor replayed in full — including text the event capture had
      // redacted. The selector names the candidates (rrweb never calls the
      // mask function without one); the function makes the real decision and
      // can unmask a false positive. Built at record start from the same
      // sensitive-name list the input rule uses — see src/replay-masking.ts.
      // `[data-tb-mask]` is the attribute form of tb-mask (mask-regions.ts).
      maskTextSelector: `${sensitiveEditorSelector()}, [data-tb-mask]`,
      maskTextFn: maskReplayText,
    });
    _stopFn = typeof stop === "function" ? stop : null;
    _recording = true;
    return true;
  } catch {
    _recording = false;
    _stopFn = null;
    return false;
  }
}

/**
 * Stop DOM recording and return the captured event stream (transferring
 * ownership — the internal buffer is reset). Safe to call when not recording;
 * returns an empty array. Idempotent, so stop paths can call it defensively.
 */
export function stopDomRecording(): RrwebEvent[] {
  if (_stopFn) {
    try { _stopFn(); } catch { /* rrweb teardown best-effort */ }
  }
  _stopFn = null;
  _recording = false;
  const events = _events;
  _events = [];
  _lastFull = -1;
  return events;
}

/** Snapshot the current event buffer without stopping (used by rolling capture). */
export function snapshotDomEvents(): RrwebEvent[] {
  return _events.slice();
}

// ── Replay-only stash (events-only capture) ───────────────────────────────
// A DOM replay normally rides along on a VideoRecording, because until Phase 4
// the only thing that started DOM recording was a screen recording. The
// events-only capture (popup's default) has no video to attach to, so the
// finished stream is parked here and report-builder picks it up when the
// session has no video. One slot, same as _lastRecording in video-recorder:
// the newest capture is the only one a ticket can be built from.
export interface StashedDomReplay {
  events: RrwebEvent[];
  startedAt: number;
  durationMs: number;
}

let _stashed: StashedDomReplay | null = null;

/** Park a finished DOM-replay stream for a capture that has no video. */
export function stashDomReplay(events: RrwebEvent[], startedAt: number, durationMs: number): void {
  if (!Array.isArray(events) || events.length === 0) {
    _stashed = null;
    return;
  }
  _stashed = { events, startedAt, durationMs: Math.max(0, durationMs) };
}

export function getStashedDomReplay(): StashedDomReplay | null {
  return _stashed;
}

export function clearStashedDomReplay(): void {
  _stashed = null;
}
