#!/usr/bin/env node
// Zero-dependency secret scan over every git-tracked file (ADR 005: no deps).
// Prints file:line and the KIND of secret only — never the value.
//
//   node scripts/secret-scan.mjs            scan tracked files
//   node scripts/secret-scan.mjs --history  also scan every added line in git history
//
// Exit 1 when a match is found outside the synthetic-fixture rule below.
// Test fixtures (tests/, e2e/) may hold fake tokens on purpose; they pass only
// when they look synthetic (fake/test/example words, repeats, or the classic
// sample JWT). Anything else there still fails, so a pasted real key is caught.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const RULES = [
  ["github-token", /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36}\b/g],
  ["github-pat", /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g],
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ["openai-key", /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/g],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/g],
  ["slack-webhook", /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{16,}/g],
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  ["resend-key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}\b/g],
  ["linear-key", /\blin_api_[A-Za-z0-9]{30,}\b/g],
  ["atlassian-token", /\bATATT[A-Za-z0-9_=-]{30,}/g],
  ["supabase-pat", /\bsbp_[a-f0-9]{40}\b/g],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ["npm-token", /\bnpm_[A-Za-z0-9]{36}\b/g],
];

const FIXTURE_DIRS = /^(tests|e2e)\//;
const SYNTHETIC = /(fake|test|dummy|example|sample|synthetic|redact|e2e|stub|mock|firefox|x{4,}|0{6,}|1234|abcd|aaaa)/i;
const SKIP_FILES = /(^|\/)(package-lock\.json|.*\.min\.js|tracebug-sdk(-ext)?\.js|tracebug-(home|replay|provider-api)\.js|rrweb-runtime\.generated\.ts|vendor\/.*)$/;

function looksSynthetic(kind, value) {
  if (SYNTHETIC.test(value)) return true;
  if (new Set(value).size < 12) return true;
  if (kind === "jwt") {
    try {
      const claims = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString());
      return Object.values(claims).every((v) => typeof v !== "string" || /^(\d{6,}|test|synthetic)/.test(v));
    } catch { return false; }
  }
  return false;
}

function scanText(file, text, out, where = "") {
  if (SKIP_FILES.test(file)) return;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const [kind, re] of RULES) {
      re.lastIndex = 0;
      for (const m of lines[i].matchAll(re)) {
        if (FIXTURE_DIRS.test(file) && looksSynthetic(kind, m[0])) continue;
        out.push(`${where}${file}:${i + 1}  ${kind}  [REDACTED len=${m[0].length}]`);
      }
    }
  }
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });
const findings = [];
for (const file of git(["ls-files", "-z"]).split("\0").filter(Boolean)) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  if (text.includes("\0")) continue; // binary
  scanText(file, text, findings);
}

if (process.argv.includes("--history")) {
  let commit = "";
  let file = "";
  const added = new Map();
  for (const line of git(["log", "--all", "-p", "--no-color", "--format=commit %h"]).split("\n")) {
    if (line.startsWith("commit ")) commit = line.slice(7);
    else if (line.startsWith("+++ b/")) file = line.slice(6);
    else if (line.startsWith("+") && !line.startsWith("+++")) {
      const key = `${commit} ${file}`;
      added.set(key, (added.get(key) || "") + line.slice(1) + "\n");
    }
  }
  const seen = new Set();
  for (const [key, text] of added) {
    const [c, f] = key.split(" ");
    const hits = [];
    scanText(f, text, hits, `history ${c} `);
    for (const h of hits) {
      const id = h.replace(/^history \S+ /, "").replace(/:\d+/, "");
      if (!seen.has(id)) { seen.add(id); findings.push(h); }
    }
  }
}

if (findings.length) {
  console.error(`secret-scan: ${findings.length} possible secret(s) — values not shown:`);
  for (const f of findings) console.error("  " + f);
  process.exit(1);
}
console.log("secret-scan: no secrets found in tracked files" + (process.argv.includes("--history") ? " or git history" : ""));
