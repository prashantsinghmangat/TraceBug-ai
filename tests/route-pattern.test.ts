// Testbed D9 (2026-12-20): a click on a data row recorded "Wait for /orders/LS-24556", and the
// next run, with its own new order, never reached that page. Ids in a path become `*`.
import { describe, it, expect } from "vitest";
import { looksLikeIdSegment, routePattern, pathMatches, patternRegexSource } from "../src/route-pattern";

describe("looksLikeIdSegment", () => {
  it("numbers, uuids/hashes and codes with 3+ digits are ids", () => {
    for (const s of ["42", "7", "LS-24556", "ord_10293", "3f2a9c1e-77b0-4c1e-9d2f-0b6c1a2e3f4d", "a1b2c3d4e5", "2024-recap"]) {
      expect(looksLikeIdSegment(s), s).toBe(true);
    }
  });
  it("words, slugs and versions are not", () => {
    for (const s of ["orders", "confirmed", "iphone-15-pro", "v2", "section2", "deadbeef", "", "*"]) {
      expect(looksLikeIdSegment(s), s).toBe(false);
    }
  });
});

describe("routePattern / pathMatches", () => {
  it("replaces id segments and leaves the rest", () => {
    expect(routePattern("/orders/LS-24556")).toBe("/orders/*");
    expect(routePattern("/c/42/edit")).toBe("/c/*/edit");
    expect(routePattern("/order/confirmed")).toBe("/order/confirmed");
    expect(routePattern("/")).toBe("/");
    expect(routePattern("")).toBe("");
  });
  it("`*` matches exactly one non-empty segment", () => {
    expect(pathMatches("/orders/*", "/orders/LS-99999")).toBe(true);
    expect(pathMatches("/orders/*", "/orders/")).toBe(false);
    expect(pathMatches("/orders/*", "/orders/1/items")).toBe(false);
    expect(pathMatches("/orders/*", "/invoices/1")).toBe(false);
    expect(pathMatches("/done", "/done")).toBe(true);
    expect(pathMatches("/done", "/done/1")).toBe(false);
    expect(pathMatches("", "/")).toBe(false);
  });
  it("turns a pattern into an anchored regex for the spec", () => {
    const re = new RegExp(patternRegexSource("/c/*/v1.2"));
    expect(re.test("/c/42/v1.2")).toBe(true);
    expect(re.test("/c/42/v1x2")).toBe(false);
    expect(re.test("/c/42/v1.2/more")).toBe(false);
  });
});
