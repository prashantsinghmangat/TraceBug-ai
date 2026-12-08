// ── Help → Report a problem (PLAN-qa-workflow P0) ───────────────────────────
// No backend: the report goes where the user chooses — a prefilled GitHub
// issue on the TraceBug repo, or an email in their own mail app — and they
// read it and send it themselves. Diagnostics come from diagnostics.js
// (scrubbed: version, browser, permissions, recent TraceBug errors; no URLs,
// no page content, no stored values) and are shown before anything opens.
// Pure: the texts and links; the form is in sections.ts.

export const ISSUE_URL = "https://github.com/prashantsinghmangat/TraceBug-ai/issues/new";
export const SUPPORT_EMAIL = "tracebugdev@gmail.com";

/** GitHub refuses very long URLs (~8 KB): keep the body well under. */
const ISSUE_BODY_MAX = 6000;
/** Mail apps cut mailto: links around 2 KB. */
const MAIL_BODY_MAX = 1700;

export interface Problem { what: string; expected: string; diagnostics: string }

function trim(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

/** One line for the issue title, from what happened. */
export function problemTitle(what: string): string {
  const line = (what || "").replace(/\s+/g, " ").trim();
  return line ? trim(line, 80) : "Problem report";
}

export function problemIssueUrl(p: Problem): string {
  const diag = p.diagnostics ? trim(p.diagnostics, ISSUE_BODY_MAX - 600) : "";
  const body = [
    "**What happened?**", "", p.what.trim() || "_(not filled in)_", "",
    "**What did you expect?**", "", p.expected.trim() || "_(not filled in)_",
    ...(diag ? ["", "<details><summary>Diagnostics</summary>", "", "```", diag, "```", "", "</details>"] : []),
  ].join("\n");
  return `${ISSUE_URL}?labels=bug&title=${encodeURIComponent(problemTitle(p.what))}&body=${encodeURIComponent(trim(body, ISSUE_BODY_MAX))}`;
}

export function problemMailto(p: Problem): string {
  const body = [
    "What happened?", p.what.trim(), "",
    "What did you expect?", p.expected.trim(),
    ...(p.diagnostics ? ["", "Diagnostics:", p.diagnostics] : []),
  ].join("\n");
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("TraceBug: " + problemTitle(p.what))}&body=${encodeURIComponent(trim(body, MAIL_BODY_MAX))}`;
}
