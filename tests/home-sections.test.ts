// Home (ADR 011, Phase 5): Site Audits summaries, allowance wording, Usage
// arithmetic and the section routes.
import { describe, it, expect } from "vitest";
import { summarizeAudit } from "../src/audit/summary";
import {
  allowanceText, auditPlace, categoryScores, findingsText, scanLabel, band, roomForTickets, roomText, storageText, usedPercent,
} from "../src/home/sections-model";
import { parseRoute, formatSize } from "../src/home/model";

describe("summarizeAudit", () => {
  it("keeps scores and severity counts, never finding text", () => {
    const run = {
      id: "r1", url: "https://shop.test/cart?token=[REDACTED]", scannedAt: 5, viewport: { width: 1, height: 1 },
      userAgentFamily: "Chrome", categories: [], truncated: 2, scan: "accessibility" as const,
      score: { overall: 71.6, categories: { accessibility: 64.2, seo: 90 } },
      findings: [
        { severity: "critical", title: "secret page text" }, { severity: "minor" }, { severity: "minor" }, { severity: "weird" },
      ],
    };
    const s = summarizeAudit(run);
    expect(s).toEqual({
      id: "r1", url: "https://shop.test/cart?token=[REDACTED]", scan: "accessibility", scannedAt: 5, overall: 72,
      categories: { accessibility: 64, seo: 90 }, counts: { critical: 1, serious: 0, moderate: 0, minor: 2 }, truncated: 2,
    });
    expect(JSON.stringify(s)).not.toContain("secret page text");
  });

  it("copes with runs from before scores and scans", () => {
    const s = summarizeAudit({ id: "r", url: "https://a.test/", scannedAt: 1, viewport: { width: 1, height: 1 }, userAgentFamily: "x", categories: [], findings: [], truncated: 0 });
    expect(s.overall).toBeNull();
    expect(s.scan).toBe("full");
    expect(s.categories).toEqual({});
  });
});

describe("Site Audits wording", () => {
  it("place drops the masked query and links only http(s)", () => {
    expect(auditPlace({ url: "https://shop.test/cart?token=[REDACTED]", origin: "https://shop.test" }))
      .toEqual({ host: "shop.test", path: "/cart", link: "https://shop.test/cart" });
    expect(auditPlace({ url: "junk", origin: "http://localhost:3000" })).toEqual({ host: "localhost:3000", path: "/", link: "" });
  });

  it("findings, scans, bands, category chips", () => {
    expect(findingsText({ critical: 1, serious: 0, moderate: 2, minor: 0 })).toBe("3 problems · 1 critical, 2 moderate");
    expect(findingsText({ critical: 0, serious: 0, moderate: 0, minor: 0 })).toBe("No problems found");
    expect(findingsText({ critical: 0, serious: 0, moderate: 0, minor: 1 }, 4)).toBe("5 problems · 1 minor");
    expect(scanLabel("performance-seo")).not.toBe("All checks");
    expect(scanLabel("nope")).toBe("All checks");
    expect([band(95), band(60), band(10)]).toEqual(["good", "fair", "poor"]);
    expect(categoryScores({ categories: { seo: 90, accessibility: 40 } })).toEqual([
      { name: "Accessibility", score: 40, band: "poor" }, { name: "SEO", score: 90, band: "good" },
    ]);
  });

  it("allowance", () => {
    expect(allowanceText({ allowed: true, signedIn: true, remaining: null })).toMatch(/Unlimited/);
    expect(allowanceText({ allowed: true, signedIn: false, remaining: 2, free: 3 })).toBe("2 of 3 free audits left. Sign in (free) for unlimited.");
    expect(allowanceText({ allowed: false, signedIn: false, remaining: 0, free: 3 })).toMatch(/^Free audits used\. Sign in/);
    expect(allowanceText({ allowed: true, signedIn: false, remaining: 0, free: 3 })).toMatch(/can't be reached/);
    expect(allowanceText(null)).toMatch(/Couldn't/);
  });
});

describe("Usage", () => {
  const MB = 1024 * 1024;
  it("room uses the average ticket size, or a typical one before any", () => {
    expect(roomForTickets({ tickets: 4, ticketBytes: 4 * MB, audits: 0, estimate: { usage: 10 * MB, quota: 110 * MB } })).toBe(100);
    expect(roomForTickets({ tickets: 0, ticketBytes: 0, audits: 0, estimate: { usage: 0, quota: 250 * 1024 * 10 } })).toBe(10);
    expect(roomForTickets({ tickets: 1, ticketBytes: MB, audits: 0, estimate: null })).toBeNull();
  });
  it("room and storage text", () => {
    expect(roomText(null)).toMatch(/doesn't say/);
    expect(roomText(0)).toMatch(/No room/);
    expect(roomText(1)).toBe("Room for about 1 more ticket.");
    expect(roomText(1234)).toBe("Room for about 1,234 more tickets.");
    expect(roomText(50000)).toBe("Room for 10,000+ more tickets.");
    expect(storageText({ tickets: 0, ticketBytes: 0, audits: 0, estimate: null })).toBe("0 KB of tickets");
    expect(storageText({ tickets: 0, ticketBytes: 0, audits: 0, estimate: { usage: 2 * MB, quota: 2 * 1024 * MB } })).toBe("2.0 MB used of 2.0 GB");
    expect(usedPercent({ tickets: 0, ticketBytes: 0, audits: 0, estimate: { usage: 1, quota: 3 } })).toBe(33.3);
    expect(usedPercent({ tickets: 0, ticketBytes: 0, audits: 0, estimate: {} })).toBeNull();
    expect(formatSize(3 * 1024 * MB)).toBe("3.0 GB");
  });
});

describe("routes", () => {
  it("section routes", () => {
    for (const v of ["audits", "connections", "usage", "account"]) expect(parseRoute(`#${v}`)).toEqual({ view: v });
    expect(parseRoute("#settings")).toEqual({ view: "captures" });
  });
});
