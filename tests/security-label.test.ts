// Audit 2026-12-09 A-16: a field named only by its visible <label> (or
// aria-labelledby) text is sensitive too: "Email address" over name="user".
// Whole words only, and only for fields you type into.
import { describe, it, expect, beforeEach } from "vitest";
import { isSensitiveElement } from "../src/collectors";

describe("sensitive by label text (A-16)", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("an <label for> or wrapping label that says email/phone/one-time code", () => {
    document.body.innerHTML = `
      <label for="u">Email address</label><input id="u" name="user" type="text">
      <label>Mobile number <input name="contact"></label>
      <span id="lb">Verification code</span><input name="c" aria-labelledby="lb">`;
    const [u, contact, c] = Array.from(document.querySelectorAll("input"));
    expect(isSensitiveElement(u)).toBe(true);
    expect(isSensitiveElement(contact)).toBe(true);
    expect(isSensitiveElement(c)).toBe(true);
  });

  it("ordinary labels and prose that only contains the letters stay recorded", () => {
    document.body.innerHTML = `
      <label for="a">Search</label><input id="a" name="q">
      <label for="b">Favourite hotpot recipe</label><input id="b" name="r">
      <label for="c">Headphones model</label><input id="c" name="m">`;
    for (const el of Array.from(document.querySelectorAll("input"))) expect(isSensitiveElement(el)).toBe(false);
  });

  it("a checkbox labelled 'Email me updates' is not a text field", () => {
    document.body.innerHTML = `<label><input type="checkbox" name="news"> Email me updates</label>`;
    expect(isSensitiveElement(document.querySelector("input"))).toBe(false);
  });
});
