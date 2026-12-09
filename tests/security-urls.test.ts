// PRIV-5 / PRIV-6 (2026-12 security audit, docs-internal/security-audit/): one
// URL rule for query params, credentials in the URL and tokens in the path,
// applied everywhere a report keeps a URL. Every value below is synthetic.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { redactUrl, redactUrlsInText, redactPathTokens, isSensitiveParamName } from "../src/url-hygiene";
import { sanitizeLogText } from "../src/sanitize/log-text";
import { appendEvent, clearAllSessions, getAllSessions } from "../src/storage";
import { clearNetworkFailures } from "../src/collectors";
import { buildReport } from "../src/report-builder";
import { generateAIPrompt } from "../src/exporters/ai-prompt";
import { buildHar } from "../src/exporters/har-export";
import { buildReplayHtml, type BundlePayload } from "../src/exporters/html-template";
import { toolGetNetworkActivity, toolGetFixContext, toolGetBugReport } from "../cli/mcp-server";
import type { TraceBugEvent } from "../src/types";

const RESET = "Zk9xR2tVb3dQcTdMbU4ySjVhQjE"; // 27 chars, mixed case + digits
const LONG = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z"; // 34 chars, no keyword needed
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c2lnbmF0dXJlLXN5bnRoZXRpYw";
const SECRETS = [RESET, LONG, JWT, "synth-oauth-code-77", "jane.synthetic@example.com", "5550104477", "s3cretPw"];
const clean = (s: string) => { for (const x of SECRETS) expect(s, `leaked ${x}`).not.toContain(x); };

describe("query params (PRIV-5)", () => {
  it("masks OAuth codes, one-time codes, nonces, emails and phones", () => {
    const u = redactUrl(
      "https://app.example/cb?code=synth-oauth-code-77&state=xyz&otp=482913&nonce=n0nce99&email=jane.synthetic%40example.com&phone=5550104477&jwt=abc",
    );
    clean(u);
    expect(u).toContain("state=xyz");
    for (const k of ["code", "otp", "nonce", "email", "phone", "jwt"]) expect(u).toContain(`${k}=[REDACTED]`);
  });

  it("keeps ordinary params, including names that only contain a short word", () => {
    const u = "https://app.example/list?page=2&country_code=IN&sort=date&postcode=110001&mailbox_count=3";
    expect(redactUrl(u)).toBe(u);
    expect(isSensitiveParamName("country_code")).toBe(false);
    expect(isSensitiveParamName("Email")).toBe(true);
    expect(isSensitiveParamName("user%5Femail")).toBe(true); // percent-encoded name
  });

  it("masks credentials in the URL", () => {
    const u = redactUrl("https://admin:s3cretPw@staging.example/api/x");
    expect(u).toBe("https://[REDACTED]@staging.example/api/x");
  });
});

describe("tokens in the path (PRIV-6)", () => {
  it("masks reset, magic-link, invite and share tokens", () => {
    for (const p of [
      `/reset-password/${RESET}`, `/auth/magic-link/${RESET}`, `/invite/${RESET}/accept`,
      `/verify-email/${RESET}`, `/s/${RESET}`,
    ]) {
      const out = redactUrl(`https://app.example${p}`);
      clean(out);
      expect(out).toContain("[REDACTED]");
    }
  });

  it("masks a JWT or a long random token anywhere in the path", () => {
    clean(redactUrl(`https://app.example/api/session/${JWT}/refresh`));
    clean(redactUrl(`/download/${LONG}`));
  });

  it("masks a token in a hash route", () => {
    const out = redactUrl(`https://app.example/#/reset/${RESET}?from=mail`);
    clean(out);
    expect(out).toContain("from=mail");
  });

  it("keeps ids, UUIDs, hashes, slugs and file names", () => {
    const keep = [
      "https://app.example/orders/123456/items/42",
      "https://app.example/users/3f2b8c1e-9a4d-4e7b-8c2f-1a2b3c4d5e6f",
      "https://app.example/commit/9fceb02d0ae598e95dc970b74767f19372d61af8",
      "https://app.example/blog/how-to-file-a-good-bug-report-in-2026",
      "https://cdn.example/_next/static/chunks/main-AbCdEf1234567890GhIjKl1234567890.js",
      "https://app.example/reset-password",
      "https://app.example/share/report",
    ];
    for (const u of keep) expect(redactUrl(u)).toBe(u);
  });

  it("is idempotent", () => {
    const once = redactUrl(`https://u:p@app.example/reset/${RESET}?code=x`);
    expect(redactUrl(once)).toBe(once);
  });

  it("works on a bare path", () => {
    expect(redactPathTokens(`/reset/${RESET}`)).toBe("/reset/[REDACTED]");
  });
});

describe("URLs inside text (console, stacks)", () => {
  it("a logged reset link and an OAuth callback are masked", () => {
    const s = `navigating to https://app.example/reset/${RESET} then https://app.example/cb?code=synth-oauth-code-77`;
    clean(redactUrlsInText(s));
    clean(sanitizeLogText(s));
  });
});

describe("every way out uses the URL rule (PRIV-5/6)", () => {
  const SID = "url-session";
  let n = 0;
  const ev = (over: Partial<TraceBugEvent>): TraceBugEvent => {
    n++;
    return { id: "u" + n, sessionId: SID, projectId: "p", type: "click", page: "/", timestamp: Date.now() + n,
      data: { element: { tag: "button", text: "Go" } }, ...over };
  };
  // Stored raw, as an older version (or the page field) kept them.
  function seed() {
    clearAllSessions();
    localStorage.clear();
    clearNetworkFailures();
    const add = (e: TraceBugEvent) => appendEvent(SID, e, 500, 50);
    add(ev({ page: `/reset-password/${RESET}` }));
    add(ev({ type: "route_change", page: `/reset-password/${RESET}`, data: { from: `/reset-password/${RESET}`, to: "/login" } }));
    add(ev({ type: "api_request", page: "/login", data: { request: {
      url: `https://api.example/v1/token/${LONG}?email=jane.synthetic%40example.com`, method: "POST", statusCode: 500, durationMs: 9,
    } } }));
    return getAllSessions().find((s) => s.sessionId === SID)!;
  }

  it("the report's events, requests and environment", () => {
    const r = buildReport(seed());
    clean(JSON.stringify({ e: r.session.events, n: r.networkRequests, x: r.networkErrors, env: r.environment, steps: r.steps }));
  });

  it("AI prompt and HAR", () => {
    const r = buildReport(seed());
    clean(generateAIPrompt(r));
    clean(JSON.stringify(buildHar(r)));
  });

  describe("MCP on an export made before the rule", () => {
    let dir: string;
    let file: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "tb-urls-"));
      const req = { method: "POST", url: `https://api.example/v1/token/${LONG}?code=synth-oauth-code-77`, status: 500, duration: 5, timestamp: 1765000000100 };
      const payload = {
        meta: { title: "t", severity: "high", priority: "High", summary: "s", page: `/reset-password/${RESET}`,
          generatedAt: 1765000000000, sessionId: "old", environment: "Chrome", durationMs: 1 },
        description: "", events: [], screenshots: [], consoleErrors: [], networkErrors: [req], networkRequests: [req],
        actions: [], actionChips: [],
      } as unknown as BundlePayload;
      file = path.join(dir, "old.html");
      fs.writeFileSync(file, buildReplayHtml(payload), "utf8");
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("get_bug_report, get_network_activity, get_fix_context", () => {
      clean(JSON.stringify(toolGetBugReport(dir, { file })));
      clean(JSON.stringify(toolGetNetworkActivity(dir, { file })));
      clean(JSON.stringify(toolGetFixContext(dir, { file })));
    });
  });
});

// ── MCP-5: reads stay inside known folders ────────────────────────────────
import { toolResolveStack, toolListBugReports, toolGetConsoleErrors } from "../cli/mcp-server";
import { isInsideRoots } from "../cli/path-scope";

describe("MCP reads only inside --dir, cwd, Downloads, Desktop (MCP-5)", () => {
  let base: string;
  let outside: string;
  const payload = {
    meta: { title: "t", severity: "low", priority: "Low", summary: "s", page: "/", generatedAt: 1765000000000,
      sessionId: "x", environment: "Chrome", durationMs: 1 },
    description: "", events: [], screenshots: [],
    consoleErrors: [{ message: "TypeError: x", stack: "at f (app.js:1:1)", timestamp: 1 }],
    networkErrors: [], networkRequests: [], actions: [], actionChips: [],
  } as unknown as BundlePayload;
  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "tb-scope-base-"));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "tb-scope-out-"));
    fs.writeFileSync(path.join(base, "in.html"), buildReplayHtml(payload), "utf8");
    fs.writeFileSync(path.join(outside, "out.html"), buildReplayHtml(payload), "utf8");
  });
  afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });

  it("a report inside --dir reads; one outside is refused with the fix named", () => {
    expect(toolGetConsoleErrors(base, { file: path.join(base, "in.html") }).count).toBe(1);
    expect(() => toolGetConsoleErrors(base, { file: path.join(outside, "out.html") })).toThrow(/--dir/);
  });

  it("`..` out of --dir is refused", () => {
    const rel = path.relative(base, path.join(outside, "out.html"));
    expect(rel.startsWith("..")).toBe(true);
    expect(() => toolGetConsoleErrors(base, { file: rel })).toThrow();
  });

  it("a network path is refused before any file system call (audit 2026-12-09)", () => {
    // The early refusal names network paths; the later checks would first have
    // called existsSync on it, which on Windows opens an SMB connection.
    for (const file of ["\\\\tb-unreachable.invalid@SSL\\s\\r.html", "//tb-unreachable.invalid/s/r.html"]) {
      expect(() => toolGetConsoleErrors(base, { file })).toThrow(/Network and device paths/);
    }
  });

  it("list_bug_reports refuses a dir outside", () => {
    expect(() => toolListBugReports(base, { dir: outside })).toThrow(/outside/);
  });

  it("searchDir outside --dir and cwd is refused; inside works", () => {
    expect(() => toolResolveStack(base, { file: "in.html", searchDir: outside })).toThrow(/outside/);
    expect(toolResolveStack(base, { file: "in.html", searchDir: base }).stacks.length).toBe(1);
  });

  it("a symlink inside --dir that points outside is refused", () => {
    const link = path.join(base, "link");
    try { fs.symlinkSync(outside, link, "junction"); } catch { return; } // no link right on this machine
    expect(isInsideRoots(path.join(link, "out.html"), [base])).toBe(false);
    expect(() => toolResolveStack(base, { file: "in.html", searchDir: link })).toThrow(/outside/);
  });
});

// PRIV-8: the DOM replay snapshot's own attributes. Synthetic values only.
import { scrubHiddenInputs } from "../src/rrweb-recorder";

describe("PRIV-8: rrweb snapshot attributes", () => {
  const el = (id: number, tagName: string, attributes: Record<string, unknown>) =>
    ({ type: 2, id, tagName, attributes, childNodes: [] as unknown[] });
  const IMG = "data:image/png;base64," + LONG + "/" + LONG + "==";

  it("masks tokens in href, src and action; drops secret meta content; keeps the rest", () => {
    const root = { type: 0, childNodes: [
      el(1, "meta", { name: "csrf-token", content: "SYNTHETIC-csrf-value-123" }),
      el(2, "meta", { name: "description", content: "A shop" }),
      el(3, "a", { href: "https://app.example.test/reset/" + RESET + "?email=qa.tester@example.com&page=2" }),
      el(4, "img", { src: "https://cdn.example.test/p.png?token=SYNTHETIC123&w=64" }),
      el(5, "form", { action: "/login?code=SYNTH-CODE-1" }),
      el(6, "img", { src: IMG }),
      el(7, "a", { href: "/orders/123/items/550e8400-e29b-41d4-a716-446655440000" }),
    ] };
    const ev = { type: 2, data: { node: root }, timestamp: 1 } as never;
    scrubHiddenInputs(ev, new Set());
    const a = (i: number) => (root.childNodes[i] as { attributes: Record<string, string> }).attributes;
    expect(a(0).content).toBe("");
    expect(a(1).content).toBe("A shop");
    expect(a(2).href).not.toContain(RESET);
    expect(a(2).href).not.toContain("qa.tester");
    expect(a(2).href).toContain("page=2");
    expect(a(3).src).toBe("https://cdn.example.test/p.png?token=[REDACTED]&w=64");
    expect(a(4).action).toBe("/login?code=[REDACTED]");
    expect(a(5).src).toBe(IMG);
    expect(a(6).href).toBe("/orders/123/items/550e8400-e29b-41d4-a716-446655440000");
  });

  it("masks URLs in later attribute mutations too", () => {
    const at = { href: "https://app.example.test/cb?access_token=SYNTHETIC-AT&x=1" };
    const ev = { type: 3, data: { source: 0, adds: [], attributes: [{ id: 9, attributes: at }] }, timestamp: 2 } as never;
    scrubHiddenInputs(ev, new Set());
    expect(at.href).toBe("https://app.example.test/cb?access_token=[REDACTED]&x=1");
  });

  it("masks tokens in srcset candidates and URL-valued data-* attributes; leaves other data-* alone", () => {
    const at: Record<string, string> = {
      srcset: "https://cdn.example.test/a.png?token=SYNTH-A 1x, /b.png?sig=SYNTH-B&w=2 2x, data:image/png;base64,AAAA 3x",
      "data-src": "https://cdn.example.test/c.png?api_key=SYNTH-C&w=64",
      "data-label": "token=not-a-url",
      "data-count": "42",
    };
    const ev = { type: 3, data: { source: 0, adds: [], attributes: [{ id: 10, attributes: at }] }, timestamp: 3 } as never;
    scrubHiddenInputs(ev, new Set());
    expect(at.srcset).not.toContain("SYNTH-A");
    expect(at.srcset).not.toContain("SYNTH-B");
    expect(at.srcset).toContain(" 1x");
    expect(at.srcset).toContain("w=2 2x");
    expect(at.srcset).toContain("data:image/png;base64,AAAA 3x");
    expect(at["data-src"]).toBe("https://cdn.example.test/c.png?api_key=[REDACTED]&w=64");
    expect(at["data-label"]).toBe("token=not-a-url");
    expect(at["data-count"]).toBe("42");
  });
});

// Found by hand on try.html (2026-12-06): a hash-route token after a query, and a
// field's form action (defaults to the page URL) kept the URL token.
describe("URL token after a query, and form actions", () => {
  it("masks a hash-route path token that follows a query", () => {
    const u = "http://localhost:8080/try.html?token=SYNTHETIC123&page=2#/reset/" + LONG;
    const r = redactUrl(u);
    expect(r).not.toContain(LONG);
    expect(r).not.toContain("SYNTHETIC123");
    expect(r).toContain("page=2");
    expect(r).toContain("#/reset/");
    expect(redactUrl("/a?x=1#section")).toBe("/a?x=1#section");
  });

  it("buildReport masks element formAction and href on stored events", () => {
    const sid = "sess-formaction";
    const action = "http://localhost:8080/try.html?token=SYNTHETIC123&page=2#/reset/" + LONG;
    appendEvent(sid, { id: "f1", sessionId: sid, timestamp: Date.now(), type: "input", page: "/try.html",
      data: { element: { tag: "input", name: "email", formAction: action, href: action } } } as unknown as TraceBugEvent);
    const session = getAllSessions().find((s) => s.sessionId === sid)!;
    const text = JSON.stringify(buildReport(session));
    expect(text).not.toContain(LONG);
    expect(text).not.toContain("SYNTHETIC123");
    expect(text).toContain("page=2");
  });
});
