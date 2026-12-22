// ── Timeline builder ──────────────────────────────────────────────────────
// Converts raw events into a developer-friendly debug timeline.
// Shows elapsed time from session start for each event.

import { TraceBugEvent, TimelineEntry } from "./types";
import { describeCheck } from "./checks";
import { isNoiseRequest, isStaticResource } from "./url-hygiene";
import { dedupeNetworkRows } from "./network-dedupe";
import { isFailedRequest, requestStatusLabel } from "./request-status";
// Page-logged text is scrubbed at capture; this second pass covers sessions
// stored before that (audit PRIV-4). The timeline ships in every export.
import { sanitizeLogText } from "./sanitize/cloud-upload";
import { fieldName } from "./field-name";

const logged = (ev: TraceBugEvent, max?: number): string => {
  const s = sanitizeLogText(ev.data.error?.message || "");
  return max ? s.slice(0, max) : s;
};

/** The api_request events to show: the Resource Timing copy of a fetch/XHR
 *  the wrapper already recorded is dropped, as the Network tab already does.
 *  Without this the timeline listed every request twice, the second without
 *  a method (" /api/orders → 201"). */
function keptRequests(events: TraceBugEvent[], baseUrl?: string): Set<TraceBugEvent> {
  const rows = events
    .filter((e) => e.type === "api_request")
    .map((e) => ({
      ev: e,
      url: e.data.request?.url || "",
      duration: e.data.request?.durationMs || 0,
      timestamp: e.timestamp,
      source: e.data.request?.source as string | undefined,
      initiatorType: e.data.request?.initiatorType as string | undefined,
      startedAt: e.data.request?.startedAt as number | undefined,
    }));
  return new Set(dedupeNetworkRows(rows, { baseUrl }).map((r) => r.ev));
}

export function buildTimeline(events: TraceBugEvent[], opts?: { baseUrl?: string }): TimelineEntry[] {
  if (events.length === 0) return [];

  // Process in chronological order. Events are normally appended in order, but
  // restored/merged sessions (e.g. across a reload) can interleave timestamps,
  // which made the replay timeline + scrubber markers appear to run backward.
  const ordered = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const requests = keptRequests(ordered, opts?.baseUrl ?? (typeof location !== "undefined" ? location.href : undefined));

  const startTs = ordered[0].timestamp;
  const timeline: TimelineEntry[] = [];
  let lastDescription = "";

  for (const ev of ordered) {
    const elapsed = formatElapsed(ev.timestamp - startTs);
    const isError = ["error", "unhandled_rejection", "console_error"].includes(ev.type);
    const isApiError = ev.type === "api_request" && isFailedRequest(ev.data.request);

    // Same story-vs-mechanics rule as the Actions tab: beacons/analytics are
    // skipped, successful asset loads are skipped, failed first-party
    // resources stay. The Network tab remains the complete request log.
    if (ev.type === "api_request") {
      if (!requests.has(ev)) continue;
      const reqUrl = ev.data.request?.url;
      if (isNoiseRequest(reqUrl)) continue;
      if (!isApiError && isStaticResource(reqUrl)) continue;
    }

    const description = describeTimelineEvent(ev);

    // Deduplicate consecutive identical entries (same type + description)
    const entryKey = `${ev.type}:${description}`;
    if (entryKey === lastDescription) continue;
    lastDescription = entryKey;

    timeline.push({
      timestamp: ev.timestamp,
      elapsed,
      type: ev.type,
      description,
      isError: isError || isApiError,
      page: ev.page,
    });
  }

  return timeline;
}

export function formatTimelineText(entries: TimelineEntry[]): string {
  if (entries.length === 0) return "(empty session)";

  const lines: string[] = [];
  for (const entry of entries) {
    const marker = entry.isError ? "!!" : "  ";
    lines.push(`${entry.elapsed} ${marker} ${entry.type.padEnd(18)} ${entry.description}`);
  }
  return lines.join("\n");
}

function describeTimelineEvent(ev: TraceBugEvent): string {
  switch (ev.type) {
    case "click": {
      const el = ev.data.element;
      let target = el?.text?.trim() || el?.ariaLabel || el?.id || el?.tag || "element";
      // Clean multi-line text (e.g. dropdown showing all options)
      if (target.includes("\n")) target = target.split("\n")[0].trim();
      // Truncate with ellipsis instead of a hard cut so the timeline doesn't
      // chop mid-word and look like garbage in the replay viewer.
      const trimmed = target.length > 80 ? target.slice(0, 80).trimEnd() + "…" : target;
      return `click "${trimmed}"`;
    }
    case "input": {
      const name = fieldName(ev.data.element);
      const val = ev.data.element?.value;
      if (val && val !== "[REDACTED]") return `input "${name}" = "${val.slice(0, 30)}"`;
      return `input "${name}"`;
    }
    case "select_change": {
      const name = fieldName(ev.data.element, "dropdown");
      return `select "${name}" → "${ev.data.element?.selectedText || ""}"`;
    }
    case "form_submit": {
      const id = ev.data.form?.id || "form";
      return `submit ${id} (${ev.data.form?.fieldCount || 0} fields)`;
    }
    case "route_change":
      return `${ev.data.from || "/"} → ${ev.data.to || "/"}`;
    case "api_request": {
      const r = ev.data.request;
      const status = r?.statusCode === 0 && isFailedRequest(r) ? "NETWORK_ERR" : requestStatusLabel(r || {});
      return `${r?.method} ${shortenUrl(r?.url)} → ${status} (${r?.durationMs}ms)`;
    }
    case "error":
    case "unhandled_rejection":
      return logged(ev) || "Unknown error";
    case "console_error":
      return logged(ev, 80);
    // warn/info/log carry the state-transition breadcrumbs devs use to
    // debug — without these cases they fell into the default JSON dump.
    case "console_warn":
      return `⚠ ${logged(ev, 80)}`;
    case "console_info":
      return `ℹ ${logged(ev, 80)}`;
    case "console_log":
      return logged(ev, 80);
    case "assertion":
      return `✓ Check: ${describeCheck(ev.data)}`;
    case "mark": {
      const label = ev.data?.label || "mark";
      const payload = ev.data?.payload;
      if (payload && Object.keys(payload).length > 0) {
        try { return `📌 ${label} ${JSON.stringify(payload).slice(0, 60)}`; } catch {}
      }
      return `📌 ${label}`;
    }
    default:
      return JSON.stringify(ev.data).slice(0, 60);
  }
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millis = Math.floor((ms % 1000) / 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(2, "0")}`;
}

function shortenUrl(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url, window.location.origin).pathname.slice(0, 40);
  } catch {
    return (url || "").slice(0, 40);
  }
}
