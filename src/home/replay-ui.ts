// ── Home: Replay a saved test (ADR 013) ────────────────────────────────────
// The Replay button, the short panel before a run (values asked at each run,
// a warning for steps that pay, delete or send), the live progress with Stop,
// and the list of past runs. The worker runs the test (background.js
// startReplay); Home only asks, listens and shows.
//
// The Chrome build requires `debugger` (Chrome won't take it as optional).
// Firefox builds don't declare it: Replay is replaced by a pointer to the export.
//
// Values asked at run are kept in this tab's memory (so "run again" doesn't
// ask again) and sent to the worker for one run. Never stored.

import type { SavedTest } from "../test-steps";
import { destructiveStep } from "../test-steps";
import { send, h, announce, section, dropMenu } from "./dom";
import { icon } from "./icons";
import { testRunPrompt, testRunHtml, testRunFilename } from "../exporters/test-run-export";
import {
  generateMcpPrompt, openInClaude, openInChatGPT, openInClaudeCode, openInClaudeApp, CLAUDE_CODE_HINT,
} from "../exporters/ai-prompt";
import { copyText } from "../agent-handoff";
import { formatWhen } from "./model";
import { runErrors, startStateMismatch, startStateText } from "./verify";

declare const chrome: {
  runtime: {
    getManifest(): { permissions?: string[] };
    onMessage: { addListener(cb: (msg: any) => void): void };
  };
  storage?: {
    session?: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
};

export interface RunRow {
  id: string;
  result: "passed" | "failed" | "stopped" | "error";
  startedAt: number;
  durationMs: number;
  failedStep?: number;
  expected?: string;
  actual?: string;
  message?: string;
  screenshot?: string;
  consoleErrors: string[];
  failedRequests: string[];
}

export interface ReplayProgress { testId: string; index: number; total: number; label: string }

// Values asked at run (passwords…). Kept in this tab's memory; with the
// tester's "Remember until the browser closes" also in chrome.storage.session
// (extension pages and the worker only, never written to disk, cleared when
// the browser closes; ADR 013 D2). Never in the test, a run, an export or a
// prompt. Keyed by test, and only reused while the asked steps are the same
// ones (same positions and labels), so an edit can't send a value to another field.
interface Asked { sig: string; values: Record<number, string>; remember: boolean }
const askedValues = new Map<string, Asked>();
const SESSION_KEY = "tb_replay_values";

export function askedSig(test: Pick<SavedTest, "steps">): string {
  return JSON.stringify(test.steps.map((s, i) => (s.askAtRun ? [i, s.label] : null)).filter(Boolean));
}

function session() {
  try { return chrome.storage?.session || null; } catch { return null; }
}

async function readRemembered(): Promise<Record<string, { sig: string; values: Record<number, string> }>> {
  const ss = session();
  if (!ss) return {};
  try {
    const got = (await ss.get(SESSION_KEY))[SESSION_KEY];
    return got && typeof got === "object" ? got as Record<string, { sig: string; values: Record<number, string> }> : {};
  } catch { return {}; }
}

async function writeRemembered(testId: string, entry: { sig: string; values: Record<number, string> } | null): Promise<void> {
  const ss = session();
  if (!ss) return;
  try {
    const all = await readRemembered();
    if (entry) all[testId] = entry; else delete all[testId];
    await ss.set({ [SESSION_KEY]: all });
  } catch { /* session storage unavailable: memory only */ }
}

/** Forget a test's remembered values (the test was deleted). */
export function forgetAskedValues(testId: string): void {
  askedValues.delete(testId);
  void writeRemembered(testId, null);
}
/** Values for a test's asked steps already given in this browser session, or null. */
export async function knownAskedValues(test: SavedTest): Promise<Record<number, string> | null> {
  const sig = askedSig(test);
  const a = askedValues.get(test.id);
  if (a && a.sig === sig) return a.values;
  const r = (await readRemembered())[test.id];
  if (r && r.sig === sig) { askedValues.set(test.id, { sig, values: r.values, remember: true }); return r.values; }
  return null;
}

/** Keep asked values for this tab (and, if the tester ticked it, until the browser closes). */
export function keepAskedValues(test: SavedTest, values: Record<number, string>, remember: boolean): void {
  const sig = askedSig(test);
  askedValues.set(test.id, { sig, values, remember });
  void writeRemembered(test.id, remember ? { sig, values } : null);
}

export function canRememberValues(): boolean { return !!session(); }

type ReplayListener = (p: ReplayProgress | null, done?: { testId: string }) => void;
let onProgress: ReplayListener | null = null;
const replayListeners = new Set<ReplayListener>();
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  const emit = (p: ReplayProgress | null, done?: { testId: string }) => {
    onProgress?.(p, done);
    for (const l of replayListeners) l(p, done);
  };
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg.type !== "string") return;
      if (msg.type === "tb:replay:progress" && msg.running) emit(msg.running);
      if (msg.type === "tb:replay:done") emit(null, { testId: msg.testId });
    });
  } catch { /* not an extension page (unit tests) */ }
}

/** Hear every Replay progress and done event (Verify fixes runs several tests). Returns unsubscribe. */
export function onReplayEvent(l: ReplayListener): () => void {
  listen();
  replayListeners.add(l);
  return () => { replayListeners.delete(l); };
}

/** True in builds that can replay (Chrome / Edge declare the permission; Firefox doesn't). */
export function canReplay(): boolean {
  try {
    const m = chrome.runtime.getManifest();
    // The Chrome build requires `debugger` (Chrome refuses it as optional);
    // the Firefox build doesn't declare it.
    return (m.permissions || []).includes("debugger");
  } catch { return false; }
}

export function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
}

export function runHeadline(r: Pick<RunRow, "result" | "failedStep">, steps: SavedTest["steps"]): string {
  switch (r.result) {
    // With no check, a pass proves only that every step ran: say so in the result itself.
    case "passed": return steps.some((s) => s.kind === "assert") ? "Passed" : "Passed (no checks)";
    case "failed": return typeof r.failedStep === "number" ? `Failed at step ${r.failedStep + 1}: ${steps[r.failedStep]?.label || ""}` : "Failed";
    case "stopped": return "Stopped";
    default: return "Couldn't finish";
  }
}

/**
 * The Replay button and the panel under the heading. `isDirty` blocks a run
 * of unsaved edits; `onFinished` redraws the page with the new run.
 */
export function replayControls(test: SavedTest, isDirty: () => boolean, isCurrent: () => boolean, onFinished: () => void): { button: HTMLButtonElement | null; panel: HTMLElement } {
  const panel = h("div", { class: "replay-panel", "data-home": "replay-panel" });
  if (!canReplay()) {
    panel.appendChild(h("p", { class: "muted", "data-home": "replay-unavailable", text: "Replay runs in Chrome and Edge. In this browser, export the test and run it with npx playwright test." }));
    return { button: null, panel };
  }
  listen();
  const button = h("button", { type: "button", "data-action": "replay-test", text: "▶ Replay" });
  const asked = test.steps.map((s, i) => ({ s, i })).filter((x) => x.s.askAtRun);
  const risky = destructiveStep(test.steps);
  const sig = askedSig(test);
  const known = (): Asked | null => {
    const a = askedValues.get(test.id);
    return a && a.sig === sig ? a : null;
  };
  // Values remembered in this browser session (another Home tab, or before a reload).
  if (asked.length && !known() && session()) {
    void readRemembered().then((all) => {
      const r = all[test.id];
      if (r && r.sig === sig && !known()) askedValues.set(test.id, { sig, values: r.values, remember: true });
    });
  }

  // A worker that restarts mid-run never sends "done": ask now and then, and
  // redraw once no run of this test is left (A-22).
  let watch: ReturnType<typeof setInterval> | null = null;
  const stopWatch = () => { if (watch) { clearInterval(watch); watch = null; } };
  const watchRun = () => {
    if (watch) return;
    watch = setInterval(async () => {
      if (!isCurrent() || !panel.isConnected) { stopWatch(); return; }
      const s = await send<{ running: ReplayProgress | null }>("tb:replay:status", {});
      if (s.ok && (!s.running || s.running.testId !== test.id)) { stopWatch(); onFinished(); }
    }, 5000);
  };
  const showRunning = (p: ReplayProgress) => {
    watchRun();
    panel.textContent = "";
    const stop = h("button", { type: "button", class: "secondary small", "data-action": "replay-stop", text: "Stop" });
    stop.addEventListener("click", () => { void send("tb:replay:stop", { id: test.id }); stop.disabled = true; stop.textContent = "Stopping…"; });
    const where = p.index < 0 ? p.label : `Step ${p.index + 1} of ${p.total}: ${p.label}`;
    panel.appendChild(h("div", { class: "card replay-running", "data-home": "replay-running", role: "status" },
      h("span", { class: "replay-dot", "aria-hidden": "true" }),
      h("span", { class: "replay-where", text: where }),
      stop));
    button.disabled = true;
  };
  onProgress = (p, done) => {
    if (!isCurrent()) return;
    if (p && p.testId === test.id) showRunning(p);
    if (done && done.testId === test.id) { stopWatch(); onFinished(); }
  };

  const start = async (values: Record<number, string>) => {
    button.disabled = true;
    const r = await send<{ running: ReplayProgress }>("tb:replay:start", { id: test.id, values });
    if (!r.ok) {
      button.disabled = false;
      announce(r.error || "Replay couldn't start");
      panel.appendChild(h("p", { class: "warn-text", role: "alert", "data-home": "replay-error", text: r.error || "Replay couldn't start." }));
      return;
    }
    if (r.running) showRunning(r.running);
  };

  const prerun = () => {
    panel.textContent = "";
    const prev = known();
    const remembered = prev?.values || {};
    const inputs = asked.map(({ s, i }) => {
      const input = h("input", { type: s.target?.type === "password" ? "password" : "text", class: "test-step-value", "data-home": "replay-value", "aria-label": `Value for step ${i + 1}`, autocomplete: "off" }) as HTMLInputElement;
      input.value = remembered[i] ?? "";
      return { i, input, row: h("label", { class: "replay-ask" }, h("span", { text: `Step ${i + 1}: ${s.label}` }), input) };
    });
    const go = h("button", { type: "button", "data-action": "replay-go", text: "Start replay" });
    const cancel = h("button", { type: "button", class: "secondary", "data-action": "replay-cancel", text: "Cancel" });
    cancel.addEventListener("click", () => { panel.textContent = ""; button.disabled = false; });
    const rememberBox = h("input", { type: "checkbox", "data-home": "replay-remember" }) as HTMLInputElement;
    rememberBox.checked = !!prev?.remember;
    const rememberRow = inputs.length && session()
      ? h("label", { class: "replay-remember" }, rememberBox, " Remember until the browser closes (in this browser only, never saved with the test)")
      : null;
    go.addEventListener("click", () => {
      const values: Record<number, string> = {};
      for (const x of inputs) values[x.i] = x.input.value;
      const remember = !!rememberRow && rememberBox.checked;
      askedValues.set(test.id, { sig, values, remember });
      if (inputs.length) void writeRemembered(test.id, remember ? { sig, values } : null);
      void start(values);
    });
    panel.appendChild(h("div", { class: "card replay-prerun", "data-home": "replay-prerun" },
      risky ? h("p", { class: "warn-text", "data-home": "replay-risky", text: `This test includes ${risky}. Replay really clicks it: use a test or staging site, not production.` }) : null,
      inputs.length ? h("p", { class: "muted", text: "Values asked at each run. They stay in this tab and are never saved with the test." }) : null,
      ...inputs.map((x) => x.row),
      rememberRow,
      h("div", { class: "test-edit-actions" }, go, cancel)));
    button.disabled = true;
    (inputs[0]?.input || go).focus();
  };

  button.addEventListener("click", () => {
    if (isDirty()) { announce("Save or discard your changes first: Replay runs the saved test."); return; }
    const remembered = known()?.values;
    const allKnown = asked.every(({ i }) => remembered && typeof remembered[i] === "string");
    if (risky || (asked.length && !allKnown)) { prerun(); return; }
    void start(remembered || {});
  });

  // A replay already running for this test (Home reopened mid-run).
  void send<{ running: ReplayProgress | null }>("tb:replay:status").then((s) => {
    if (s.ok && s.running && s.running.testId === test.id && isCurrent()) showRunning(s.running);
  });
  return { button, panel };
}

function download(name: string, text: string): void {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/html;charset=utf-8" })), download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/**
 * Send a failed run to an AI agent (ADR 013 §6), the same choices as a
 * ticket's Send to agent: Claude Code gets the run exported to Downloads and a
 * short prompt naming it (the MCP server reads it, failing step first); chats
 * get the prompt text, also copied (Copy is the way into Cursor and others).
 */
export function runActions(test: SavedTest, run: RunRow): HTMLElement {
  const exp = h("button", { type: "button", class: "secondary small", "data-action": "export-run", title: "Export run (.html)" },
    icon("download"), h("span", { class: "btn-label", text: "Export run (.html)" }));
  exp.addEventListener("click", () => {
    const name = testRunFilename(test, run);
    download(name, testRunHtml(test, run));
    announce(`${name} downloaded`);
  });
  const btn = h("button", { type: "button", class: "small", "data-action": "send-run", title: "Send this failed run to an AI agent" },
    icon("sparkle"), h("span", { class: "btn-label", text: "Send to AI" }), icon("chevron", 14));
  const viaChat = (open: (p: string) => unknown, where: string) => () => {
    const p = testRunPrompt(test, run);
    open(p);
    void copyText(p).then((ok) => announce(ok ? `Opened ${where}; the run is also on your clipboard` : `Opened ${where}`));
  };
  const menu = dropMenu(btn, [
    { label: "Claude Code", sub: "terminal", action: "run-claude-code", run: () => {
      const name = testRunFilename(test, run);
      openInClaudeCode(generateMcpPrompt(name));
      download(name, testRunHtml(test, run));
      announce("Opened Claude Code; the run is in Downloads");
    } },
    { label: "Claude", sub: "desktop app", action: "run-claude-app", run: viaChat(openInClaudeApp, "the Claude app") },
    { label: "Claude", sub: "web", action: "run-claude-web", run: viaChat(openInClaude, "claude.ai") },
    { label: "ChatGPT", sub: "web", action: "run-chatgpt", run: viaChat(openInChatGPT, "ChatGPT") },
    { label: "Copy prompt", sub: "Cursor, any agent", action: "run-copy", run: () => {
      void copyText(testRunPrompt(test, run)).then((ok) => announce(ok ? "Prompt copied: paste it into Cursor or any agent" : "Your browser blocked the copy"));
    } },
  ], CLAUDE_CODE_HINT);
  return h("div", { class: "run-actions" }, menu, exp);
}

/** Past runs, newest first. */
export async function runsSection(test: SavedTest): Promise<HTMLElement | null> {
  const r = await send<{ runs: RunRow[] }>("tb:tests:runs", { id: test.id });
  const runs = r.ok && Array.isArray(r.runs) ? r.runs : [];
  if (!runs.length) return null;
  const ul = h("ul", { class: "run-list", "data-home": "run-list" });
  runs.forEach((run, n) => {
    const good = run.result === "passed";
    const head = h("div", { class: "run-head" },
      h("span", { class: `chip ${good ? "s-good" : run.result === "stopped" ? "" : "s-poor"}`, "data-home": "run-result", text: runHeadline(run, test.steps) }),
      h("span", { class: "muted", text: `${formatWhen(run.startedAt, Date.now())} · ${seconds(run.durationMs)}` }));
    const body: (HTMLElement | null)[] = [];
    if (run.message && !good) body.push(h("p", { "data-home": "run-message", text: run.message }));
    if (good && !test.steps.some((s) => s.kind === "assert")) {
      body.push(h("p", { class: "muted", "data-home": "run-no-checks", text: test.failure
        ? "This test checks nothing on the page, so the pass means every step ran and the recorded error didn't come back. Add a check (+ Add a step) to test what the page shows."
        : "This test checks nothing on the page, so the pass only means every step ran. Add a check (+ Add a step) so a pass means the page shows the right thing." }));
    }
    if (run.expected || run.actual) {
      body.push(h("dl", { class: "run-diff" },
        h("dt", { text: "Expected" }), h("dd", { "data-home": "run-expected", text: run.expected || "—" }),
        h("dt", { text: "Got" }), h("dd", { "data-home": "run-actual", text: run.actual || "—" })));
    }
    if (startStateMismatch(test, run)) body.push(h("p", { class: "muted", "data-home": "run-start-state", text: startStateText((run.failedStep ?? 0) + 1) }));
    // On a pass these are all new (the recorded bug would have failed the run): shown open, never folded away (review T2).
    const errs = good ? runErrors(run) : [...(run.consoleErrors || []), ...(run.failedRequests || [])];
    if (errs.length) {
      const d = h("details", { class: "run-errors", "data-home": good ? "run-new-errors" : "run-errors" },
        h("summary", { text: good
          ? `${errs.length} new error${errs.length === 1 ? "" : "s"} during the run: the pass didn't look at ${errs.length === 1 ? "it" : "them"}`
          : `${errs.length} error${errs.length === 1 ? "" : "s"} during the run` }));
      if (good) d.setAttribute("open", "");
      const list = h("ul");
      errs.forEach((e) => list.appendChild(h("li", { text: e })));
      d.appendChild(list);
      body.push(d);
    }
    if (run.screenshot && /^data:image\/(webp|png|jpeg);base64,/.test(run.screenshot)) {
      body.push(h("img", { class: "run-shot", src: run.screenshot, alt: "The page when the run failed", loading: "lazy" }));
    }
    // Only a run that found a problem goes to AI; a stopped run has nothing to fix.
    if (run.result === "failed" || run.result === "error") body.push(runActions(test, run));
    ul.appendChild(h("li", { class: `run${n === 0 ? " is-latest" : ""}`, "data-result": run.result }, head, ...body));
  });
  return section("Runs", ul);
}
