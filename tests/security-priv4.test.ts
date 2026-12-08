// PRIV-4 (2026-12 security audit, docs-internal/security-audit/): secrets and
// personal data the PAGE logs or returns (console output, uncaught errors,
// failed-response bodies) are scrubbed before storage and again at every way
// out: report build, HTML/HAR export, AI prompt, MCP. Typed field values keep
// their own policy (a typed email is the repro and is still recorded).
// Every value below is synthetic.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { sanitizeLogText, sanitizeTokenShapes, sanitizeReportForUpload } from "../src/sanitize/cloud-upload";
import { maskPhones, maskCardNumbers, scrubKeyValues } from "../src/sanitize/pii";
import {
  collectApiRequests, collectConsoleErrors, collectConsoleLogs, collectErrors, collectInputs,
  clearNetworkFailures, getNetworkFailures,
} from "../src/collectors";
import { appendEvent, clearAllSessions, getAllSessions } from "../src/storage";
import { buildReport } from "../src/report-builder";
import { buildAnalysisPrompt } from "../src/ai/llm-client";
import { generateAIPrompt } from "../src/exporters/ai-prompt";
import { buildHar } from "../src/exporters/har-export";
import { buildReplayBlob } from "../src/exporters/html-replay";
import { buildReplayHtml, type BundlePayload } from "../src/exporters/html-template";
import { toolGetConsoleErrors, toolGetNetworkActivity, toolGetFixContext } from "../cli/mcp-server";
import type { TraceBugEvent } from "../src/types";

// Synthetic secrets. None of them is real.
const PASSWORD = "Synthetic-Pass-9931";
const EMAIL = "jane.synthetic@example.com";
const PHONE = "+1 (555) 010-4477";
const CARD = "4111 1111 1111 1111"; // the published Visa test number
const TOKEN = "tok_9f8e7d6c5b4a39281706";
const BASIC = "Basic c3ludGhldGljOnVzZXI=";
const SID = "s3ss10n-synthetic-778899";

const SECRETS = [PASSWORD, EMAIL, PHONE, "4111111111111111", CARD, TOKEN, "c3ludGhldGljOnVzZXI=", SID];
function expectClean(text: string) {
  for (const s of SECRETS) expect(text, `leaked ${s}`).not.toContain(s);
}

// ── The scrub itself ──────────────────────────────────────────────────────
describe("sanitizeLogText: one rule for page-logged text (PRIV-4)", () => {
  it("a password in a console error, quoted or not", () => {
    expectClean(sanitizeLogText(`Login failed {"user":"x","password":"${PASSWORD}"}`));
    expectClean(sanitizeLogText(`retrying with password=${PASSWORD}&remember=1`));
    expectClean(sanitizeLogText(`password: ${PASSWORD}`));
  });

  it("an email in console output", () => {
    const out = sanitizeLogText(`Sending welcome mail to ${EMAIL}`);
    expectClean(out);
    expect(out).toContain("Sending welcome mail to");
  });

  it("a phone number in diagnostics", () => {
    expectClean(sanitizeLogText(`SMS gateway rejected ${PHONE}`));
    expectClean(sanitizeLogText(`{"phone":"5550104477"}`));
  });

  it("a card number and CVV", () => {
    expectClean(sanitizeLogText(`charge failed card=${CARD} cvv: 123`));
    expect(sanitizeLogText("cvv: 123")).not.toContain("123");
    expect(maskCardNumbers("4111111111111111")).not.toContain("4111111111111111");
  });

  it("Authorization and Cookie headers, any scheme", () => {
    expectClean(sanitizeLogText(`Authorization: ${BASIC}`));
    expectClean(sanitizeLogText(`authorization: Token ${TOKEN}`));
    expectClean(sanitizeLogText(`Cookie: theme=dark; sessionid=${SID}`));
    expectClean(sanitizeLogText(`{"headers":{"Authorization":"${BASIC}","X-Api-Key":"${TOKEN}"}}`));
  });

  it("nested JSON and arrays", () => {
    const body = JSON.stringify({
      error: "invalid",
      user: { profile: { email: EMAIL, contact: { phone: PHONE } }, credentials: { password: PASSWORD } },
      sessions: [{ session_id: SID }, { access_token: TOKEN }],
      otp: 482913,
    });
    const out = sanitizeLogText(body);
    expectClean(out);
    expect(out).not.toContain("482913");
    expect(out).toContain('"error":"invalid"');
  });

  it("escaped JSON inside a string", () => {
    const inner = JSON.stringify(JSON.stringify({ password: PASSWORD, token: TOKEN }));
    expectClean(sanitizeLogText(`payload=${inner}`));
  });

  it("malformed and truncated bodies", () => {
    expectClean(sanitizeLogText(`{"password":"${PASSWORD}`)); // cut mid-value
    expectClean(sanitizeLogText(`{password:'${PASSWORD}', email: '${EMAIL}'`)); // not JSON
    expectClean(sanitizeLogText(`<error><token>${TOKEN}</token><mail>${EMAIL}</mail>`));
  });

  it("one-time codes", () => {
    expect(sanitizeLogText("Your verification code: 482913")).not.toContain("482913");
    expect(sanitizeLogText('{"one_time_code":"482913"}')).not.toContain("482913");
  });

  it("does not mangle ordinary diagnostics", () => {
    const plain = [
      "GET /api/orders?page=2 500 (Internal Server Error) in 312ms",
      "Server at 10.0.0.12:8080 refused the connection",
      "Retry 3 of 5 at 2026-12-05T10:15:30Z",
      "TypeError: Cannot read properties of undefined (reading 'id') at save (app.js:88:12)",
      "status codes 400, 401, 403, 404",
      "password: too short",
      "build 1765000000000 started",
    ];
    for (const s of plain) expect(sanitizeLogText(s)).toBe(s);
    expect(maskPhones("version 1.2.3.4")).toBe("version 1.2.3.4");
  });

  it("the key-based scrub reaches every token-shape caller, without touching emails", () => {
    expect(sanitizeTokenShapes(`password=${PASSWORD}`)).not.toContain(PASSWORD);
    // Typed values go through sanitizeTokenShapes: an email there stays.
    expect(sanitizeTokenShapes(EMAIL)).toBe(EMAIL);
    expect(scrubKeyValues(`"email":"${EMAIL}"`)).not.toContain(EMAIL);
  });
});

// ── Capture: before anything is stored ────────────────────────────────────
describe("capture scrubs before storage (PRIV-4)", () => {
  type Emitted = { type: string; data: any };
  let emitted: Emitted[];
  let stops: Array<() => void>;
  const emit = (type: string, data: unknown) => { emitted.push({ type, data }); };
  const realFetch = window.fetch;

  beforeEach(() => { emitted = []; stops = []; clearNetworkFailures(); });

  /** Hook the console method, silence what it prints, then put both back. The
   *  hook's setter keeps an assigned function as the one it forwards to. */
  function quietly(method: "error" | "log", collect: (e: typeof emit) => () => void, run: () => void) {
    const original = console[method];
    const stop = collect(emit);
    console[method] = () => {};
    try { run(); } finally { stop(); console[method] = original; }
  }
  afterEach(() => { stops.forEach((s) => s()); window.fetch = realFetch; vi.useRealTimers(); });

  it("console.error with a password, email and phone", () => {
    quietly("error", collectConsoleErrors, () =>
      console.error("signup failed", { email: EMAIL, password: PASSWORD, phone: PHONE }));
    const msg = emitted.find((e) => e.type === "console_error")?.data.error.message ?? "";
    expect(msg).toContain("signup failed");
    expectClean(msg);
  });

  it("console.log with an email", () => {
    quietly("log", collectConsoleLogs, () => console.log(`user ${EMAIL} opened settings`));
    const e = emitted.find((x) => x.type.startsWith("console"));
    expect(e).toBeTruthy();
    expectClean(JSON.stringify(e!.data));
  });

  it("an uncaught error carrying a token and an Authorization header", () => {
    stops.push(collectErrors(emit));
    window.onerror?.(`Request failed: Authorization: ${BASIC} token=${TOKEN}`, "app.js", 1, 1,
      Object.assign(new Error("x"), { stack: `Error: password=${PASSWORD}\n    at login (app.js:1:1)` }));
    const data = emitted.find((e) => e.type === "error")?.data;
    expect(data).toBeTruthy();
    expectClean(JSON.stringify(data));
  });

  it("a failed request body: scrubbed before it is cut to the snippet", async () => {
    // The secret sits past the 200-char snippet edge before the scrub; scrubbing
    // after the cut would leave a partial value no key rule can see.
    const pad = "x".repeat(170);
    const body = `{"message":"${pad}","password":"${PASSWORD}","email":"${EMAIL}","card":"${CARD}"}`;
    window.fetch = vi.fn(async () => new Response(body, { status: 422, headers: { "content-type": "application/json" } })) as never;
    stops.push(collectApiRequests(emit));
    await window.fetch("/api/signup");
    await vi.waitFor(() => expect(getNetworkFailures().length).toBe(1));
    const snippet = getNetworkFailures()[0].response ?? "";
    expectClean(snippet);
    expect(snippet.length).toBeLessThanOrEqual(200);
    expect(PASSWORD.startsWith(snippet.slice(-4))).toBe(false);
  });

  it("a fetch error message carrying a token", async () => {
    window.fetch = vi.fn(async () => { throw new TypeError(`Failed to fetch access_token=${TOKEN}`); }) as never;
    stops.push(collectApiRequests(emit));
    await expect(window.fetch("/api/x")).rejects.toThrow();
    expectClean(getNetworkFailures()[0].response ?? "");
  });

  // Owner decision 2026-12-07: typed email and phone are no longer recorded.
  it("typed email and phone are redacted (by type, by name, by autocomplete)", () => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    stops.push(collectInputs(emit));
    for (const [name, value] of [["email", EMAIL], ["phone", "5550104477"]] as const) {
      const el = document.createElement("input");
      el.name = name;
      el.type = name === "email" ? "email" : "tel";
      el.value = value;
      document.body.appendChild(el);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      vi.advanceTimersByTime(350);
      expect(emitted.filter((e) => e.type === "input").at(-1)!.data.element.value).toBe("[REDACTED]");
    }
    // A plain text field named for email/phone, or with an email/tel autocomplete token.
    for (const attrs of [{ name: "user_email" }, { name: "mobilePhone" }, { name: "contact", autocomplete: "email" }, { name: "x", autocomplete: "tel-national" }]) {
      const el = document.createElement("input");
      el.type = "text";
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      el.value = "SYNTHETIC-555-0100";
      document.body.appendChild(el);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      vi.advanceTimersByTime(350);
      expect(emitted.filter((e) => e.type === "input").at(-1)!.data.element.value).toBe("[REDACTED]");
    }
    // An ordinary field is still recorded.
    const city = document.createElement("input");
    city.name = "city";
    city.value = "Lisbon";
    document.body.appendChild(city);
    city.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(350);
    expect(emitted.filter((e) => e.type === "input").at(-1)!.data.element.value).toBe("Lisbon");
  });

  it("a typed password is still redacted", () => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    stops.push(collectInputs(emit));
    const el = document.createElement("input");
    el.type = "password";
    el.name = "password";
    el.value = PASSWORD;
    document.body.appendChild(el);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(350);
    expect(JSON.stringify(emitted)).not.toContain(PASSWORD);
  });
});

// ── Second pass: the report, its exports, the AI prompt ───────────────────
describe("every way out re-scrubs text stored by an older version (PRIV-4)", () => {
  const SID_ = "priv4-session";
  let n = 0;
  function ev(over: Partial<TraceBugEvent>): TraceBugEvent {
    n++;
    return {
      id: "p4e" + n, sessionId: SID_, projectId: "p", type: "click", page: "/signup",
      timestamp: Date.now() + n, data: { element: { tag: "button", text: "Sign up" } }, ...over,
    };
  }
  // Raw, unscrubbed events as a pre-fix version could have stored them.
  function seedRawSession() {
    clearAllSessions();
    localStorage.clear();
    clearNetworkFailures();
    const add = (e: TraceBugEvent) => appendEvent(SID_, e, 500, 50);
    add(ev({}));
    add(ev({ type: "input", data: { element: { tag: "input", name: "email", type: "email", value: EMAIL } } }));
    add(ev({ type: "console_error", data: { error: {
      message: `login failed {"password":"${PASSWORD}","phone":"${PHONE}"} for ${EMAIL}`,
      stack: `Error: Authorization: ${BASIC}\n    at login (app.js:1:1)`,
    } } }));
    add(ev({ type: "api_request", data: { request: {
      url: "/api/signup", method: "POST", statusCode: 500, durationMs: 40,
      response: `{"error":"db","card":"${CARD}","session_id":"${SID}","token":"${TOKEN}"}`,
    } } }));
    return getAllSessions().find((s) => s.sessionId === SID_)!;
  }

  it("buildReport cleans console and network text", () => {
    const report = buildReport(seedRawSession());
    expectClean(JSON.stringify({
      e: report.consoleErrors, l: report.consoleLogs, n: report.networkErrors, r: report.networkRequests,
    }));
    expect(report.consoleErrors.length).toBeGreaterThan(0);
  });

  it("the AI prompt (copy and Analyze) carries no logged secret", () => {
    const report = buildReport(seedRawSession());
    for (const prompt of [generateAIPrompt(report), buildAnalysisPrompt(report)]) {
      const logged = prompt.replace(EMAIL, ""); // the typed email is the repro
      for (const s of SECRETS.filter((x) => x !== EMAIL)) expect(logged).not.toContain(s);
      expect(prompt).not.toContain(`for ${EMAIL}`);
    }
  });

  it("the HAR (JSON) export", () => {
    expectClean(JSON.stringify(buildHar(buildReport(seedRawSession()))));
  });

  it("the cloud-upload pass, run on top, still holds", () => {
    expectClean(JSON.stringify(sanitizeReportForUpload(buildReport(seedRawSession())).consoleErrors));
  });

  it("the ticket .html export", async () => {
    const session = seedRawSession();
    const report = buildReport(session);
    const blob = await buildReplayBlob(session, report, { includeVideo: false });
    const html = await blob.text();
    const logged = html.split(EMAIL).join(""); // typed email may appear as the repro value
    for (const s of SECRETS.filter((x) => x !== EMAIL)) expect(logged, `leaked ${s}`).not.toContain(s);
    expect(html).not.toContain(`for ${EMAIL}`);
  });
});

// ── MCP: reports exported before the fix ──────────────────────────────────
describe("MCP re-scrubs logged text from an old export (PRIV-4)", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tb-priv4-"));
    const payload = {
      meta: {
        title: "Signup fails", severity: "high", priority: "High", summary: "s", page: "/signup",
        generatedAt: 1765000000000, sessionId: "old", environment: "Chrome", durationMs: 1000,
      },
      description: "", events: [], screenshots: [],
      consoleErrors: [{ message: `bad login password=${PASSWORD} for ${EMAIL}`, stack: `at x (a.js:1:1) token=${TOKEN}`, timestamp: 1765000000000 }],
      networkErrors: [{ method: "POST", url: "/api/signup", status: 500, duration: 5, timestamp: 1765000000100, response: `{"card":"${CARD}","phone":"${PHONE}"}` }],
      networkRequests: [{ method: "POST", url: "/api/signup", status: 500, duration: 5, timestamp: 1765000000100, response: `{"card":"${CARD}","phone":"${PHONE}"}` }],
      actions: [], actionChips: [],
    } as unknown as BundlePayload;
    file = path.join(dir, "old-report.html");
    fs.writeFileSync(file, buildReplayHtml(payload), "utf8");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("get_console_errors, get_network_activity, get_fix_context", () => {
    expectClean(JSON.stringify(toolGetConsoleErrors(dir, { file })));
    expectClean(JSON.stringify(toolGetNetworkActivity(dir, { file })));
    expectClean(JSON.stringify(toolGetFixContext(dir, { file })));
  });
});
