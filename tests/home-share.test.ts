// Home (ADR 011, Phase 6): Share TraceBug links and the getting-started list.
import { describe, it, expect } from "vitest";
import { SHARE_CHANNELS, SHARE_TEXT, shareLink, shareUrl, checklistSteps, showChecklist } from "../src/home/share";
import { parseRoute } from "../src/home/model";

describe("share links", () => {
  it("tag the landing link by channel", () => {
    expect(shareLink("x")).toBe("https://tracebug.dev/?ref=home-share&utm_source=x");
  });

  it("build each platform's plain share URL", () => {
    expect(SHARE_CHANNELS.map((c) => c.id)).toEqual(["whatsapp", "linkedin", "x", "email"]);
    const wa = new URL(shareUrl("whatsapp"));
    expect(wa.origin).toBe("https://wa.me");
    expect(wa.searchParams.get("text")).toBe(`${SHARE_TEXT} ${shareLink("whatsapp")}`);
    const li = new URL(shareUrl("linkedin"));
    expect(li.hostname).toBe("www.linkedin.com");
    expect(li.searchParams.get("url")).toBe(shareLink("linkedin"));
    const x = new URL(shareUrl("x"));
    expect(x.hostname).toBe("x.com");
    expect(x.searchParams.get("url")).toBe(shareLink("x"));
    expect(shareUrl("email")).toMatch(/^mailto:\?subject=/);
    expect(decodeURIComponent(shareUrl("email"))).toContain(shareLink("email"));
  });

  it("the share route exists", () => {
    expect(parseRoute("#share")).toEqual({ view: "share" });
  });
});

describe("getting-started list", () => {
  const base = { tickets: 0, auditsRun: false, githubConnected: false, flags: {} };

  it("starts with only Install done, and links each step", () => {
    const steps = checklistSteps(base, "https://demo.test");
    expect(steps.map((s) => s.id)).toEqual(["install", "ticket", "audit", "github", "agent", "share"]);
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(["install"]);
    expect(steps.find((s) => s.id === "ticket")!.href).toBe("https://demo.test");
    expect(showChecklist(steps, {})).toBe(true);
  });

  it("ticks steps from local state and hides when done or dismissed", () => {
    const all = checklistSteps({ tickets: 2, auditsRun: true, githubConnected: true, flags: { agentCopied: true, shared: true } }, "");
    expect(all.every((s) => s.done)).toBe(true);
    expect(showChecklist(all, {})).toBe(false);
    expect(showChecklist(checklistSteps(base, ""), { dismissed: true })).toBe(false);
  });
});
