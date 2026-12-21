"use strict";
var TraceBugReplay = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/replay/worker.ts
  var worker_exports = {};
  __export(worker_exports, {
    CAPTURE_MASK_OFF_EXPRESSION: () => CAPTURE_MASK_OFF_EXPRESSION,
    CHECK_TIMEOUT_MS: () => CHECK_TIMEOUT_MS,
    STEP_TIMEOUT_MS: () => STEP_TIMEOUT_MS,
    captureMaskOnExpression: () => captureMaskOnExpression,
    otherExtensionFrameGuard: () => otherExtensionFrameGuard,
    runTest: () => runTest
  });

  // src/locator.ts
  function resolveTarget(loc, doc, structural = false) {
    const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
    const first = (s) => norm((s || "").trim().split("\n")[0]).slice(0, 60);
    const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const one = (sel) => {
      try {
        return doc.querySelector(sel);
      } catch (e) {
        return null;
      }
    };
    const visible = (el) => {
      var _a;
      const r = (_a = el.getBoundingClientRect) == null ? void 0 : _a.call(el);
      return !r || r.width > 0 || r.height > 0 || el.offsetParent !== null;
    };
    const pick = (els) => els.find(visible) || els[0] || null;
    if (loc.testId) {
      const el = one(`[data-testid="${esc(loc.testId)}"]`) || one(`[data-test-id="${esc(loc.testId)}"]`) || one(`[data-test="${esc(loc.testId)}"]`);
      if (el) return el;
    }
    if (loc.id) {
      const el = doc.getElementById(loc.id);
      if (el) return el;
    }
    if (loc.ariaLabel) {
      const want = norm(loc.ariaLabel);
      const el = pick(Array.from(doc.querySelectorAll("[aria-label]")).filter((e) => norm(e.getAttribute("aria-label")) === want));
      if (el) return el;
    }
    if (loc.name && /^(input|textarea|select)$/.test(loc.tag || "input")) {
      const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`)));
      if (el) return el;
    }
    const text = first(loc.text);
    const role = loc.role || (loc.tag === "button" ? "button" : loc.tag === "a" ? "link" : "");
    if (!structural && role && text) {
      const sel = role === "button" ? 'button, [role="button"], input[type="submit"], input[type="button"]' : role === "link" ? 'a[href], [role="link"]' : `[role="${esc(role)}"]`;
      const el = pick(Array.from(doc.querySelectorAll(sel)).filter((e) => {
        const t = first(e.innerText || e.textContent || e.value);
        return t === text || t.startsWith(text);
      }));
      if (el) return el;
    }
    const all = (sel) => {
      try {
        return Array.from(doc.querySelectorAll(sel));
      } catch (e) {
        return [];
      }
    };
    if (loc.selector) {
      const els = all(loc.selector);
      const worded = text && els.length > 1 ? els.filter((e) => first(e.innerText || e.textContent) === text) : [];
      const el = pick(worded.length ? worded : els);
      if (el) return el;
      const made = (id) => /^(:r[0-9a-z]*:|ember\d+|highcharts-|radix-|headlessui-|mui-\d)/i.test(id) || /\d{4,}/.test(id) || id.split(/[-_:.]/).some((seg) => seg.length >= 5 && /[a-z]\d+[a-z]|\d[a-z]+\d/i.test(seg));
      let changed = false;
      const loose = loc.selector.replace(/#((?:\\.|[\w-])+)/g, (m, raw) => {
        const id = raw.replace(/\\(.)/g, "$1");
        if (!made(id)) return m;
        changed = true;
        const segs = id.split("-");
        const head = [];
        for (const s of segs) {
          if (/^[a-z]+$/i.test(s)) head.push(s);
          else break;
        }
        const tail = segs.length > 1 && /^\d{1,3}$/.test(segs[segs.length - 1]) ? segs[segs.length - 1] : "";
        const parts = (head.length ? `[id^="${esc(head.join("-") + "-")}"]` : "") + (tail ? `[id$="-${tail}"]` : "");
        return parts || "*";
      });
      if (changed) {
        const el2 = pick(all(loose));
        if (el2) return el2;
      }
      const base = changed ? loose : loc.selector;
      if (/:nth-of-type\(\d+\)/.test(base)) {
        const parts = base.split(/\s*>\s*/);
        const lastKept = parts.map((p, i) => i === parts.length - 1 ? p : p.replace(/:nth-of-type\(\d+\)/g, "")).join(" > ");
        const none = base.replace(/:nth-of-type\(\d+\)/g, "");
        for (const sel of [lastKept, none]) {
          let found = all(sel).filter(visible);
          if (text) found = found.filter((e) => first(e.innerText || e.textContent) === text);
          if (found.length === 1) return found[0];
        }
      }
    }
    if (loc.name) {
      const el = pick(Array.from(doc.querySelectorAll(`[name="${esc(loc.name)}"]`)));
      if (el) return el;
    }
    if (text && !structural) {
      const tag = loc.tag && /^[a-z][a-z0-9-]*$/i.test(loc.tag) ? loc.tag : "*";
      const matches = Array.from(doc.querySelectorAll(tag)).filter((e) => first(e.innerText || e.textContent) === text);
      const inner = matches.filter((e) => !matches.some((o) => o !== e && e.contains(o)));
      const el = pick(inner);
      if (el) return el;
    }
    return null;
  }

  // src/sanitize/custom-redaction.ts
  var REDACTED = "[REDACTED]";
  var _fieldRe = null;
  var _fieldTextRes = [];
  var _patterns = [];
  var _patternsCombined = null;
  function isCustomSensitiveKey(key) {
    if (!key || !_fieldRe) return false;
    return _fieldRe.test(key);
  }
  function applyCustomRedaction(s) {
    if (!s || _fieldTextRes.length === 0 && _patterns.length === 0) return s;
    let out = s;
    for (const { re, replace } of _fieldTextRes) out = out.replace(re, replace);
    if (_patternsCombined) out = out.replace(_patternsCombined, REDACTED);
    else for (const re of _patterns) out = out.replace(re, REDACTED);
    return out;
  }

  // src/url-hygiene.ts
  var SENSITIVE_PARAM_RE = /token|key|secret|auth|password|passwd|pwd|credential|session|sid|csrf|sig|signature/i;
  var SENSITIVE_PARAM_EXACT_RE = /^(?:code|auth_?code|jwt|otp|nonce|pin|ssn|ticket|e-?mail|email_?address|user_?email|phone|phone_?number|mobile|msisdn|tel)$/i;
  function isSensitiveParamName(name) {
    if (!name) return false;
    let n = name;
    try {
      n = decodeURIComponent(name);
    } catch (e) {
    }
    return SENSITIVE_PARAM_RE.test(n) || SENSITIVE_PARAM_EXACT_RE.test(n.trim());
  }
  var PATH_SECRET_WORDS = /* @__PURE__ */ new Set([
    "reset",
    "reset-password",
    "password-reset",
    "reset_password",
    "resetpassword",
    "forgot-password",
    "verify",
    "verify-email",
    "verification",
    "confirm",
    "confirm-email",
    "confirmation",
    "activate",
    "activation",
    "invite",
    "invites",
    "invitation",
    "accept-invite",
    "magic",
    "magic-link",
    "magiclink",
    "login-link",
    "token",
    "tokens",
    "unsubscribe",
    "share",
    "shared",
    "s",
    "download-token",
    "otp",
    "auth-link"
  ]);
  var JWT_SEGMENT_RE = /^eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}$/;
  var OPAQUE_RE = /^[A-Za-z0-9_~-]{16,}$/;
  var LONG_TOKEN_RE = /^[A-Za-z0-9_-]{32,}$/;
  function looksLikeSecretSegment(seg, prev) {
    if (JWT_SEGMENT_RE.test(seg)) return true;
    if (seg.includes(".")) return false;
    const mixed = /\d/.test(seg) && /[A-Za-z]/.test(seg);
    if (PATH_SECRET_WORDS.has(prev.toLowerCase()) && OPAQUE_RE.test(seg) && mixed) return true;
    return LONG_TOKEN_RE.test(seg) && /[a-z]/.test(seg) && /[A-Z]/.test(seg) && /\d/.test(seg);
  }
  function redactPathTokens(path) {
    if (!path || path.length < 17) return path;
    const parts = path.split("/");
    let changed = false;
    for (let i = 0; i < parts.length; i++) {
      let seg = parts[i];
      try {
        seg = decodeURIComponent(seg);
      } catch (e) {
      }
      if (seg && looksLikeSecretSegment(seg, i > 0 ? parts[i - 1] : "")) {
        parts[i] = "[REDACTED]";
        changed = true;
      }
    }
    return changed ? parts.join("/") : path;
  }
  function redactUrlHead(head) {
    const m = head.match(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/i);
    if (!m) return redactPathTokens(head);
    let host = m[2];
    const at = host.lastIndexOf("@");
    if (at !== -1) host = "[REDACTED]@" + host.slice(at + 1);
    return m[1] + host + redactPathTokens(m[3]);
  }
  var URL_PARAM_RE = /([?&#])([^=&#?]+)=([^&#]*)/g;
  function redactUrl(url) {
    if (!url) return url;
    try {
      const start = url.search(/[?#]/);
      if (start === -1) return redactUrlHead(url);
      let rest = url.slice(start);
      const hash = rest.indexOf("#/");
      if (hash !== -1) {
        const frag = rest.slice(hash + 1);
        const q = frag.indexOf("?");
        rest = rest.slice(0, hash) + "#" + redactPathTokens(q === -1 ? frag : frag.slice(0, q)) + (q === -1 ? "" : frag.slice(q));
      }
      return redactUrlHead(url.slice(0, start)) + rest.replace(URL_PARAM_RE, (m, sep, key) => isSensitiveParamName(key) || isCustomSensitiveKey(key) ? `${sep}${key}=[REDACTED]` : m);
    } catch (e) {
      return url;
    }
  }
  var URL_IN_TEXT_RE = /\b(?:https?|wss?):\/\/[^\s"'`<>()[\]{}]+/g;
  var LINE_COL_RE = /(:\d+){1,2}$/;
  function redactUrlsInText(s) {
    if (!s || s.indexOf("://") === -1) return s;
    try {
      return s.replace(URL_IN_TEXT_RE, (m) => {
        var _a;
        const tail = ((_a = m.match(LINE_COL_RE)) == null ? void 0 : _a[0]) || "";
        return redactUrl(m.slice(0, m.length - tail.length)) + tail;
      });
    } catch (e) {
      return s;
    }
  }

  // src/sanitize/pii.ts
  var REDACTED2 = "[REDACTED]";
  var PII_FIELD = /^(?:.*[_-])?(?:e-?mail(?:_?address)?|phone(?:_?number)?|mobile|tel|telephone|first_?name|last_?name|full_?name|given_?name|family_?name|middle_?name|surname|display_?name|user_?name|birth_?date|date_?of_?birth|dob|ssn|national_?id|passport|address(?:_?line\d?)?|street|post_?code|postal_?code|zip(?:_?code)?)$/i;
  var EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}\b/g;
  function maskEmail(email) {
    const at = email.indexOf("@");
    const user = email.slice(0, at);
    const domain = email.slice(at + 1);
    const dot = domain.lastIndexOf(".");
    return `${user.charAt(0)}***@${domain.charAt(0)}***${dot > 0 ? domain.slice(dot) : ""}`;
  }
  function maskEmails(s) {
    return s.replace(EMAIL_RE, maskEmail);
  }
  var SECRET_KEY_RE = /passw(?:or)?d|(?:^|[_-])(?:pwd|pass|pin|otp|sid|pan|ssn)$|secret|token|api[-_]?key|apikey|access[-_]?key|private[-_]?key|authorization|cookie|session[-_]?id|credential|one[-_]?time|cvv|cvc|card[-_]?number|security[-_]?code/i;
  var NUMERIC_SECRET_KEY_RE = /otp|pin|cvv|cvc|code|ssn|card|passw/i;
  var QUOTED_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(["'])((?:\\.|(?!\4)[^\\\n]){1,4000}?)\4/g;
  var NUMERIC_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(\d{3,})/g;
  var BARE_KEY_QUOTED_RE = /\b([A-Za-z_$][A-Za-z0-9_$-]{1,63})(\s*:\s*)(["'])((?:\\.|(?!\3)[^\\\n]){1,4000}?)\3/g;
  var EQ_PAIR_RE = /\b([A-Za-z_][A-Za-z0-9_.-]{1,63})=([^\s&;,"'}\]]{3,})/g;
  var COLON_TOKEN_RE = /\b([A-Za-z_][A-Za-z0-9_-]{1,63}):[ \t]*(?=[^\s,;"'}\]]*[0-9])(?=[^\s,;"'}\]]*[A-Za-z])([^\s,;"'}\]]{8,})/g;
  var AUTH_HEADER_RE = /\b((?:proxy-)?authorization)(["']?\s*[:=]\s*["']?)(?:(?:Basic|Bearer|Digest|Token|ApiKey|Negotiate|NTLM|AWS4-HMAC-SHA256)\s+)?[^\s"',;]+(?:\s*,\s*[A-Za-z]+=[^\s"',;]+)*/gi;
  var COOKIE_HEADER_RE = /\b((?:set-)?cookie)(["']?\s*[:=]\s*["']?)[^\n"']+/gi;
  var COLON_CODE_RE = /\b(cvv2?|cvc2?|csc|otp|pin|security[_ -]?code|one[_ -]?time[_ -]?(?:code|password)|verification[_ -]?code|auth[_ -]?code)(\s*:\s*)\d{3,8}\b/gi;
  var ESCAPED_PAIR_RE = /\\"([A-Za-z0-9_.$-]{1,64})\\"(\s*:\s*)\\"((?:(?!\\").){1,4000}?)\\"/g;
  var ARRAY_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)\[[^\]]{0,4000}\]/g;
  var UNTERMINATED_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(["'])[^"'\n]*$/g;
  var PHONE_CANDIDATE_RE = /(?<![\w.+-])(\+?\(?\d[\d ().-]{7,22}\d)(?![\w-]|\.\d)/g;
  var IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
  var ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;
  function maskPhones(s) {
    if (!s) return s;
    return s.replace(PHONE_CANDIDATE_RE, (m) => {
      const digits = m.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) return m;
      if (IPV4_RE.test(m) || ISO_DATE_RE.test(m)) return m;
      if (!/^\+|[()]|\d[.-]\d/.test(m)) return m;
      return REDACTED2;
    });
  }
  function luhnOk(digits) {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = digits.charCodeAt(digits.length - 1 - i) - 48;
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    return sum % 10 === 0;
  }
  var CARD_CANDIDATE_RE = /(?<!\d)[2-6]\d(?:[ -]?\d){11,17}(?!\d)/g;
  function maskCardNumbers(s) {
    if (!s) return s;
    return s.replace(CARD_CANDIDATE_RE, (m) => {
      const digits = m.replace(/\D/g, "");
      if (digits.length < 13 || digits.length > 19 || !luhnOk(digits)) return m;
      if (digits === m && digits.length !== 15 && digits.length !== 16) return m;
      return REDACTED2;
    });
  }
  var XML_PAIR_RE = /(<(?:[A-Za-z][\w.-]*:)?([A-Za-z][\w.-]{0,40})(?:\s[^<>]{0,200})?>)([^<]{1,2000})(<\/(?:[A-Za-z][\w.-]*:)?\2>)/g;
  function scrubKeyValues(s, extraSecretKey = () => false) {
    if (!s) return s;
    const secret = (k) => SECRET_KEY_RE.test(k) || extraSecretKey(k);
    let out = s.replace(AUTH_HEADER_RE, (_m, name, sep) => `${name}${sep}${REDACTED2}`);
    out = out.replace(COOKIE_HEADER_RE, (_m, name, sep) => `${name}${sep}${REDACTED2}`);
    out = out.replace(ESCAPED_PAIR_RE, (m, k, sep) => secret(k) || PII_FIELD.test(k) ? `\\"${k}\\"${sep}\\"${REDACTED2}\\"` : m);
    out = out.replace(ARRAY_PAIR_RE, (m, q, k, sep) => secret(k) ? `${q}${k}${q}${sep}["${REDACTED2}"]` : m);
    out = out.replace(UNTERMINATED_PAIR_RE, (m, q, k, sep, vq) => secret(k) || PII_FIELD.test(k) ? `${q}${k}${q}${sep}${vq}${REDACTED2}` : m);
    out = out.replace(QUOTED_PAIR_RE, (m, q, k, sep, vq, v) => (secret(k) || PII_FIELD.test(k)) && v !== REDACTED2 ? `${q}${k}${q}${sep}${vq}${REDACTED2}${vq}` : m);
    out = out.replace(NUMERIC_PAIR_RE, (m, q, k, sep) => secret(k) && NUMERIC_SECRET_KEY_RE.test(k) ? `${q}${k}${q}${sep}"${REDACTED2}"` : m);
    out = out.replace(BARE_KEY_QUOTED_RE, (m, k, sep, vq, v) => (secret(k) || PII_FIELD.test(k)) && v !== REDACTED2 ? `${k}${sep}${vq}${REDACTED2}${vq}` : m);
    out = out.replace(EQ_PAIR_RE, (m, k, v) => secret(k) && !v.includes("REDACTED") ? `${k}=${REDACTED2}` : m);
    out = out.replace(COLON_TOKEN_RE, (m, k) => secret(k) ? `${k}: ${REDACTED2}` : m);
    out = out.replace(XML_PAIR_RE, (m, open, k, _v, close) => secret(k) || PII_FIELD.test(k) ? `${open}${REDACTED2}${close}` : m);
    out = out.replace(COLON_CODE_RE, (_m, k, sep) => `${k}${sep}${REDACTED2}`);
    return out;
  }

  // src/sanitize/log-text.ts
  var REDACTED3 = "[REDACTED]";
  var TOKEN_PATTERNS = [
    // Bearer <token> in headers, console output, anywhere
    { name: "bearer", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, replace: () => "Bearer " + REDACTED3 },
    // JWT (3 base64url segments separated by dots, leading with eyJ which is `{"` in base64)
    { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, replace: mask },
    // OpenAI / Stripe sk_*
    { name: "sk_prefix", re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, replace: mask },
    // Stripe secret + publishable (live/test, secret + publishable + restricted)
    { name: "stripe", re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, replace: mask },
    // GitHub PATs (classic + fine-grained + OAuth + server tokens)
    { name: "github_pat", re: /\bghp_[A-Za-z0-9]{30,}\b/g, replace: mask },
    { name: "github_fine", re: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g, replace: mask },
    { name: "github_oauth", re: /\bgho_[A-Za-z0-9]{30,}\b/g, replace: mask },
    { name: "github_server", re: /\bghs_[A-Za-z0-9]{30,}\b/g, replace: mask },
    // GitHub App user-to-server tokens and their refresh tokens (ADR 010)
    { name: "github_user", re: /\bgh[ur]_[A-Za-z0-9]{30,}\b/g, replace: mask },
    // AWS access keys (begins with AKIA, ASIA, AGPA, AIDA, etc.) + secret key (40-char base64)
    { name: "aws_access", re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA)[A-Z0-9]{16}\b/g, replace: mask },
    { name: "aws_secret", re: /\b(?:aws.{0,20})?[A-Za-z0-9/+]{40}\b(?=.*aws|.*secret|.*key)/gi, replace: mask },
    // Slack — broader than before (xoxa-z covers all known prefixes)
    { name: "slack", re: /\bxox[abeprs]-[A-Za-z0-9-]{10,}\b/g, replace: mask },
    // Google API keys
    { name: "google_api", re: /\bAIza[A-Za-z0-9_-]{35}\b/g, replace: mask },
    // Twilio — Account SID + Auth tokens
    { name: "twilio_sid", re: /\b(?:AC|SK)[a-f0-9]{32}\b/g, replace: mask },
    // SendGrid
    { name: "sendgrid", re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g, replace: mask },
    // Mailgun
    { name: "mailgun", re: /\bkey-[a-f0-9]{32}\b/g, replace: mask },
    // Postmark
    { name: "postmark", re: /\b[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b(?=.{0,30}(postmark|server-token|api-token))/gi, replace: mask },
    // Linear / Vercel / Cloudflare / Discord
    { name: "linear", re: /\blin_api_[A-Za-z0-9]{40,}\b/g, replace: mask },
    // Linear OAuth access tokens (ADR 010)
    { name: "linear_oauth", re: /\blin_oauth_[A-Za-z0-9]{32,}\b/g, replace: mask },
    { name: "discord_bot", re: /\b[MN][A-Za-z\d]{23}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/g, replace: mask },
    // Generic high-entropy hex (≥32 chars). Catches webhook signing secrets,
    // session IDs, etc. that don't carry a recognizable prefix. Conservative:
    // only triggers when preceded by a common secret-y keyword to avoid
    // mangling legitimate hex like git SHAs.
    { name: "labeled_hex", re: /\b(?:secret|token|key|password|api[_-]?key|auth)["':\s=]{1,5}([a-fA-F0-9]{32,})\b/gi, replace: (s) => s.replace(/[a-fA-F0-9]{32,}/, REDACTED3) }
  ];
  function mask(s) {
    if (s.length < 24) return REDACTED3;
    return `${s.slice(0, 4)}\u2026${REDACTED3}\u2026${s.slice(-4)}`;
  }
  function sanitizeText(s) {
    if (s == null) return s;
    let out = String(s);
    for (const p of TOKEN_PATTERNS) out = out.replace(p.re, p.replace);
    out = redactUrlsInText(out);
    out = scrubKeyValues(out, isCustomSensitiveKey);
    return applyCustomRedaction(out);
  }
  function sanitizeLogText(s) {
    return maskPhones(maskCardNumbers(maskEmails(sanitizeText(s))));
  }

  // src/route-pattern.ts
  function looksLikeIdSegment(segment) {
    let s = segment || "";
    try {
      s = decodeURIComponent(s);
    } catch (e) {
    }
    if (!s || s === "*") return false;
    if (/^\d+$/.test(s)) return true;
    if (/^[0-9a-f]{8,}$/i.test(s.replace(/-/g, "")) && /\d/.test(s)) return true;
    return /^[A-Za-z0-9]+([-_.][A-Za-z0-9]+)*$/.test(s) && /\d{3,}/.test(s);
  }
  function routePattern(path) {
    if (!path || path === "/") return path;
    return path.split("/").map((seg, i) => i > 0 && looksLikeIdSegment(seg) ? "*" : seg).join("/");
  }
  function pathMatches(pattern, path) {
    if (!pattern || !path) return false;
    if (pattern === path) return true;
    if (!pattern.includes("*")) return false;
    const want = pattern.split("/");
    const got = path.split("/");
    if (want.length !== got.length) return false;
    return want.every((seg, i) => seg === "*" ? got[i] !== "" : seg === got[i]);
  }

  // src/replay/page-fns.ts
  function probe(resolve, loc, structural, at) {
    const el = resolve(loc, document, structural);
    if (!el) return { found: false };
    try {
      el.scrollIntoView({ block: "center", inline: "center" });
    } catch (e) {
    }
    let r = el.getBoundingClientRect();
    if (at && r.height > innerHeight && typeof scrollBy === "function") {
      try {
        scrollBy(0, r.top + Math.min(at.y, r.height - 1) - innerHeight / 2);
        r = el.getBoundingClientRect();
      } catch (e) {
      }
    }
    const st = getComputedStyle(el);
    const hiddenWhy = !(r.width > 0 && r.height > 0) ? `${Math.round(r.width)}\xD7${Math.round(r.height)}` : st.display === "none" ? "display: none" : st.visibility === "hidden" ? "visibility: hidden" : Number(st.opacity || "1") <= 0 ? "opacity: 0" : "";
    const visible = !hiddenWhy;
    const inside = (v, size) => Math.max(1, Math.min(size - 1, v));
    const x = at ? r.left + inside(at.x, r.width) : r.left + r.width / 2;
    const y = at ? r.top + inside(at.y, r.height) : r.top + r.height / 2;
    const top = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    const labels = el.labels;
    const hit = !!top && (top === el || el.contains(top) || !!labels && Array.from(labels).some((l) => l === top || l.contains(top)));
    const describe = (n) => n ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") : "";
    return {
      found: true,
      x,
      y,
      visible,
      hit,
      ...hiddenWhy ? { hiddenWhy } : {},
      cover: hit ? "" : describe(top),
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
      checked: typeof el.checked === "boolean" ? el.checked : void 0
    };
  }
  function focusField(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return { ok: false, hadText: false };
    el.focus();
    const input = el;
    if (typeof input.select === "function" && "value" in input) {
      input.select();
      return { ok: true, hadText: String(input.value || "").length > 0 };
    }
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel == null ? void 0 : sel.removeAllRanges();
      sel == null ? void 0 : sel.addRange(range);
      return { ok: true, hadText: (el.textContent || "").length > 0 };
    }
    return { ok: true, hadText: false };
  }
  function fieldValue(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return null;
    return "value" in el ? String(el.value) : el.innerText || "";
  }
  function chooseOption(resolve, loc, label) {
    const el = resolve(loc, document, false);
    if (!el || !el.options) return { ok: false };
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const opts = Array.from(el.options);
    const opt = opts.find((o) => norm(o.text) === norm(label)) || opts.find((o) => norm(o.text).startsWith(norm(label)));
    if (!opt) return el.closest(".tb-mask, .tb-block, [data-tb-mask]") ? { ok: false } : { ok: false, options: opts.map((o) => norm(o.text)).slice(0, 20) };
    el.focus();
    el.value = opt.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  function toggleBox(resolve, loc) {
    const el = resolve(loc, document, false);
    if (!el) return false;
    el.click();
    return true;
  }
  function checkElement(resolve, loc, kind, expected) {
    const el = resolve(loc, document, true);
    if (!el) return { found: false, ok: false, actual: "" };
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    const text = norm(el.innerText || el.textContent || "");
    const MASKED = ".tb-mask, .tb-block, [data-tb-mask]";
    let inMask = false;
    for (let n = el, d = 0; n && d < 50 && !inMask; d++) {
      inMask = !!n.closest(MASKED);
      const root = n.getRootNode();
      n = root && root.host ? root.host : null;
    }
    const shown = (s) => {
      if (inMask) return "[masked]";
      if (!el.querySelector(MASKED)) return s.slice(0, 300);
      const copy = el.cloneNode(true);
      for (const m of Array.from(copy.querySelectorAll(MASKED))) if (copy.contains(m)) m.replaceWith(" [masked] ");
      return norm(copy.textContent || "").slice(0, 300);
    };
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const visible = r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
    switch (kind) {
      case "contains":
        return { found: true, ok: text.includes(norm(expected)), actual: shown(text) };
      case "text":
        return { found: true, ok: text === norm(expected), actual: shown(text) };
      case "value": {
        const v = "value" in el ? String(el.value) : text;
        return { found: true, ok: v === expected, actual: inMask ? "[masked]" : shown(v) };
      }
      default:
        return { found: true, ok: visible, actual: visible ? "visible" : "hidden" };
    }
  }

  // src/replay/engine.ts
  function otherExtensionFrameGuard(ownOrigin) {
    return `(() => {
  const own = ${JSON.stringify(ownOrigin.toLowerCase().replace(/\/$/, "") + "/")};
  const bad = (f) => {
    if (!f || (f.tagName !== "IFRAME" && f.tagName !== "FRAME")) return false;
    const s = (f.getAttribute("src") || "").trim().toLowerCase();
    return (s.startsWith("chrome-extension:") || s.startsWith("moz-extension:")) && !s.startsWith(own);
  };
  const sweep = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (bad(n)) { n.remove(); return; }
    if (n.querySelectorAll) n.querySelectorAll("iframe,frame").forEach((f) => { if (bad(f)) f.remove(); });
  };
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === "attributes") { if (bad(m.target)) m.target.remove(); continue; }
      m.addedNodes.forEach(sweep);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  sweep(document.documentElement);
})();`;
  }
  var FRAME_TAGS = ["IFRAME", "FRAME", "OBJECT", "EMBED", "PORTAL", "FENCEDFRAME"];
  var STEP_TIMEOUT_MS = 1e4;
  var CHECK_TIMEOUT_MS = 5e3;
  var LOAD_TIMEOUT_MS = 15e3;
  var QUIET_MS = 500;
  var QUIET_CAP_MS = 5e3;
  var MAX_LIST = 20;
  var StepFailure = class extends Error {
    constructor(message, expected, actual) {
      super(message);
      this.expected = expected;
      this.actual = actual;
    }
  };
  var Stopped = class extends Error {
  };
  function pageCall(fn, ...args) {
    return `(${fn.toString()})(${resolveTarget.toString()}, ${args.map((a) => JSON.stringify(a === void 0 ? null : a)).join(", ")})`;
  }
  function frameOrigin(frame) {
    const raw = (frame == null ? void 0 : frame.url) || "";
    try {
      const o = new URL(raw).origin;
      if (/^https?:/.test(o)) return o;
    } catch (e) {
    }
    const so = (frame == null ? void 0 : frame.securityOrigin) || "";
    return /^https?:\/\//.test(so) ? so : "";
  }
  async function runTest(test, cdp, opts) {
    var _a, _b, _c, _d, _e, _f;
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = opts.now || (() => Date.now());
    const stepTimeout = (_a = opts.stepTimeoutMs) != null ? _a : STEP_TIMEOUT_MS;
    const checkTimeout = (_b = opts.checkTimeoutMs) != null ? _b : CHECK_TIMEOUT_MS;
    const startedAt = now();
    const consoleErrors = [];
    const failedRequests = [];
    const methods = /* @__PURE__ */ new Map();
    const urls = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Set();
    let lastNetAt = now();
    let mainFrame = "";
    let loading = false;
    let seenPaths = [];
    const notePath = (url) => {
      try {
        const u = new URL(String(url || ""));
        if (seenPaths[seenPaths.length - 1] !== u.pathname) seenPaths.push(u.pathname);
        if (seenPaths.length > 50) seenPaths = seenPaths.slice(-50);
      } catch (e) {
      }
    };
    let mainOrigin = "";
    const push = (list, s) => {
      if (list.length < MAX_LIST && s) list.push(sanitizeLogText(redactUrlsInText(s.slice(0, 2e3))).slice(0, 500));
    };
    const off = cdp.onEvent((method, p) => {
      var _a2, _b2, _c2, _d2, _e2, _f2;
      switch (method) {
        case "Network.requestWillBeSent":
          if (p.type === "WebSocket" || p.type === "EventSource") return;
          inflight.add(p.requestId);
          methods.set(p.requestId, ((_a2 = p.request) == null ? void 0 : _a2.method) || "GET");
          urls.set(p.requestId, ((_b2 = p.request) == null ? void 0 : _b2.url) || "");
          lastNetAt = now();
          break;
        case "Network.responseReceived":
          if (((_c2 = p.response) == null ? void 0 : _c2.status) >= 400) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${redactUrl(p.response.url || "")} \u2192 ${p.response.status}`);
          break;
        case "Network.loadingFinished":
          inflight.delete(p.requestId);
          lastNetAt = now();
          break;
        case "Network.loadingFailed":
          inflight.delete(p.requestId);
          lastNetAt = now();
          if (!p.canceled) push(failedRequests, `${methods.get(p.requestId) || "GET"} ${redactUrl(urls.get(p.requestId) || "")} \u2192 ${p.errorText || "FAILED"}`);
          break;
        case "Runtime.exceptionThrown": {
          const d = p.exceptionDetails || {};
          push(consoleErrors, String(((_d2 = d.exception) == null ? void 0 : _d2.description) || ((_e2 = d.exception) == null ? void 0 : _e2.value) || d.text || "Uncaught error").split("\n")[0]);
          break;
        }
        case "Runtime.consoleAPICalled":
          if (p.type === "error" || p.type === "assert") {
            push(consoleErrors, (p.args || []).map((a) => {
              var _a3, _b3;
              return (_b3 = (_a3 = a.value) != null ? _a3 : a.description) != null ? _b3 : "";
            }).join(" "));
          }
          break;
        case "Page.frameStartedLoading":
          if (!mainFrame || p.frameId === mainFrame) loading = true;
          break;
        case "Page.frameNavigated":
          if (!((_f2 = p.frame) == null ? void 0 : _f2.parentId)) {
            mainFrame = p.frame.id;
            inflight.clear();
            mainOrigin = frameOrigin(p.frame);
            notePath(p.frame.url);
          }
          break;
        case "Page.navigatedWithinDocument":
          if (!mainFrame || p.frameId === mainFrame) notePath(p.url);
          break;
        case "Page.loadEventFired":
        case "Page.frameStoppedLoading":
          if (method === "Page.loadEventFired" || p.frameId === mainFrame) loading = false;
          break;
      }
    });
    const stopCheck = () => {
      if (opts.shouldStop()) throw new Stopped("stopped");
    };
    const evaluate = async (expression) => {
      var _a2, _b2;
      const r = await cdp.send(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: false }
      );
      if (r.exceptionDetails) throw new Error(((_a2 = r.exceptionDetails.exception) == null ? void 0 : _a2.description) || r.exceptionDetails.text || "Page script failed");
      return (_b2 = r.result) == null ? void 0 : _b2.value;
    };
    const settle = async () => {
      await sleep(120);
      const t0 = now();
      while (loading && now() - t0 < LOAD_TIMEOUT_MS) {
        stopCheck();
        await sleep(100);
      }
      const q0 = now();
      while (now() - q0 < QUIET_CAP_MS) {
        stopCheck();
        if (inflight.size === 0 && now() - lastNetAt >= QUIET_MS) break;
        await sleep(100);
      }
    };
    const guardInput = async () => {
      if (loading) await settle();
      if (mainOrigin && mainOrigin !== test.origin) {
        throw new StepFailure(`The page left ${test.origin}.`, test.origin, mainOrigin);
      }
      await checkOrigin();
    };
    const isolated = async (expression) => {
      var _a2;
      let contextId;
      try {
        const w = await cdp.send("Page.createIsolatedWorld", { frameId: mainFrame, worldName: "tracebug-replay-guard" });
        contextId = w == null ? void 0 : w.executionContextId;
      } catch (e) {
      }
      if (contextId === void 0) return evaluate(expression);
      const r = await cdp.send("Runtime.evaluate", { expression, contextId, returnByValue: true });
      return (_a2 = r == null ? void 0 : r.result) == null ? void 0 : _a2.value;
    };
    const refuseFrame = (tag) => {
      if (typeof tag === "string" && FRAME_TAGS.includes(tag.toUpperCase())) {
        throw new StepFailure("The step would act inside an embedded frame (another page in this one); Replay never does.", "an element of the page itself", tag.toLowerCase());
      }
    };
    const click = async (x, y) => {
      await guardInput();
      refuseFrame(await isolated(`(() => { const e = document.elementFromPoint(${Number(x)}, ${Number(y)}); return e ? e.tagName : ""; })()`));
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    };
    const waitFor = async (step, needHit) => {
      const t0 = now();
      let last = { found: false };
      while (now() - t0 < stepTimeout) {
        stopCheck();
        last = await evaluate(pageCall(probe, step.target, false, step.kind === "click" ? step.at : null)) || { found: false };
        if (last.found && last.visible && !last.disabled && (!needHit || last.hit)) return last;
        await sleep(200);
      }
      if (!last.found) throw new StepFailure("The element wasn't found on the page.", "the element is on the page", "not found");
      if (!last.visible) throw new StepFailure(`The element is on the page but hidden${last.hiddenWhy ? ` (${last.hiddenWhy})` : ""}.`, "visible", last.hiddenWhy ? `hidden: ${last.hiddenWhy}` : "hidden");
      if (last.disabled) throw new StepFailure("The element is disabled.", "enabled", "disabled");
      throw new StepFailure(`The element is covered by another element${last.cover ? ` (${last.cover})` : ""}.`, "nothing on top of it", last.cover || "covered");
    };
    const navigate = async (url) => {
      const r = await cdp.send("Page.navigate", { url });
      if ((r == null ? void 0 : r.errorText) && !/ERR_ABORTED/.test(r.errorText)) {
        throw new StepFailure(`Couldn't open ${redactUrl(url)} (${r.errorText}).`, "the page opens", r.errorText);
      }
    };
    const checkOrigin = async () => {
      const at = await evaluate("location.origin");
      if (at && at !== test.origin) throw new StepFailure(`The page left ${test.origin}.`, test.origin, at);
    };
    const runStep = async (step, i) => {
      var _a2, _b2, _c2, _d2;
      switch (step.kind) {
        case "navigate":
          await navigate(step.url);
          loading = true;
          await settle();
          return;
        case "wait_url": {
          const t0 = now();
          let path = "";
          const next = test.steps[i + 1];
          const onTo = next && next.kind === "wait_url" && next.url ? routePattern(next.url) : null;
          const want = routePattern(step.url || "/");
          while (now() - t0 < stepTimeout) {
            stopCheck();
            path = await evaluate("location.pathname");
            if (pathMatches(want, path) || seenPaths.some((p) => pathMatches(want, p)) || onTo && pathMatches(onTo, path)) {
              seenPaths = path ? [path] : [];
              return;
            }
            await sleep(200);
          }
          throw new StepFailure(`The page didn't reach ${step.url}.`, step.url, path);
        }
        case "click": {
          const p = await waitFor(step, true);
          await click(p.x, p.y);
          await settle();
          return;
        }
        case "check":
        case "uncheck": {
          const want = step.kind === "check";
          const p = await waitFor(step, false);
          if (p.checked === want) return;
          if (p.hit) await click(p.x, p.y);
          else {
            await guardInput();
            await evaluate(pageCall(toggleBox, step.target));
          }
          await settle();
          const after = await evaluate(pageCall(probe, step.target, false));
          if ((after == null ? void 0 : after.checked) !== void 0 && after.checked !== want) {
            throw new StepFailure(`The box didn't become ${want ? "checked" : "unchecked"}.`, want ? "checked" : "unchecked", after.checked ? "checked" : "unchecked");
          }
          return;
        }
        case "type": {
          const value = step.askAtRun ? opts.values[i] : (_a2 = step.value) != null ? _a2 : "";
          if (value === void 0) throw new StepFailure("No value was given for this step.", "a value", "none");
          await waitFor(step, false);
          await guardInput();
          const f = await evaluate(pageCall(focusField, step.target));
          if (!(f == null ? void 0 : f.ok)) throw new StepFailure("The field wasn't found on the page.", "the field is on the page", "not found");
          await guardInput();
          refuseFrame(await isolated(`(() => { const a = document.activeElement; return a ? a.tagName : ""; })()`));
          if (f.hadText) {
            await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
            await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
          }
          if (value) {
            await guardInput();
            refuseFrame(await isolated(`(() => { const a = document.activeElement; return a ? a.tagName : ""; })()`));
            await cdp.send("Input.insertText", { text: value });
          }
          await settle();
          const got = await evaluate(pageCall(fieldValue, step.target));
          if (value && got === "") throw new StepFailure("The typed text didn't stay in the field.", step.askAtRun ? "(asked value)" : value, "");
          return;
        }
        case "select": {
          const value = step.askAtRun ? opts.values[i] : (_b2 = step.value) != null ? _b2 : "";
          if (value === void 0) throw new StepFailure("No value was given for this step.", "a value", "none");
          await waitFor(step, false);
          await guardInput();
          const r = await evaluate(pageCall(chooseOption, step.target, value));
          if (!(r == null ? void 0 : r.ok)) throw new StepFailure("That option isn't in the list.", step.askAtRun ? "(asked value)" : value, ((r == null ? void 0 : r.options) || []).join(", ") || "no options");
          await settle();
          return;
        }
        case "assert": {
          const kind = ((_c2 = step.assert) == null ? void 0 : _c2.kind) || "visible";
          const expected = ((_d2 = step.assert) == null ? void 0 : _d2.expected) || "";
          const t0 = now();
          if (kind === "url") {
            let path = "";
            while (now() - t0 < checkTimeout) {
              stopCheck();
              path = await evaluate("location.pathname");
              if (pathMatches(expected, path)) return;
              await sleep(200);
            }
            throw new StepFailure("The page isn't at the expected address.", `page is ${expected}`, path || "unknown");
          }
          let last = { found: false, ok: false, actual: "" };
          while (now() - t0 < checkTimeout) {
            stopCheck();
            last = await evaluate(pageCall(checkElement, step.target, kind, expected)) || last;
            if (last.ok) return;
            await sleep(200);
          }
          const want = kind === "contains" ? `contains "${expected}"` : kind === "text" ? `is "${expected}"` : kind === "value" ? `value is "${expected}"` : "visible";
          if (!last.found) throw new StepFailure("The element to check wasn't found.", want, "not found");
          throw new StepFailure("The check didn't hold.", want, last.actual);
        }
      }
    };
    let current = -1;
    const asked = Object.values(opts.values || {}).filter((v) => typeof v === "string" && v.length >= 3).flatMap((v) => [v, encodeURIComponent(v), ...v.length > 300 ? [v.slice(0, 300)] : []]).sort((a, b) => b.length - a.length);
    const hide = (s) => asked.reduce((out, v) => out.split(v).join("(asked value)"), s);
    const done = (r) => {
      off();
      const out = { ...r, startedAt, durationMs: now() - startedAt, consoleErrors: consoleErrors.map(hide), failedRequests: failedRequests.map(hide) };
      for (const k of ["message", "expected", "actual"]) {
        const v = out[k];
        if (typeof v === "string") out[k] = hide(v);
      }
      return out;
    };
    try {
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Network.enable");
      if (opts.ownOrigin) await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: otherExtensionFrameGuard(opts.ownOrigin) });
      try {
        const tree = await cdp.send("Page.getFrameTree");
        mainFrame = ((_d = (_c = tree == null ? void 0 : tree.frameTree) == null ? void 0 : _c.frame) == null ? void 0 : _d.id) || "";
      } catch (e) {
      }
      (_e = opts.onProgress) == null ? void 0 : _e.call(opts, { index: -1, total: test.steps.length, label: `Opening ${test.startUrl}` });
      await navigate(test.startUrl);
      loading = true;
      await settle();
      for (let i = 0; i < test.steps.length; i++) {
        current = i;
        stopCheck();
        const step = test.steps[i];
        (_f = opts.onProgress) == null ? void 0 : _f.call(opts, { index: i, total: test.steps.length, label: step.label });
        if (step.kind !== "navigate") await checkOrigin();
        if (step.kind !== "wait_url") seenPaths = [];
        await runStep(step, i);
      }
      current = -1;
      await settle();
      if (test.failure) {
        const list = test.failure.kind === "network" ? failedRequests : consoleErrors;
        const again = list.find((s) => s.includes(test.failure.needle));
        if (again) {
          return done({ result: "failed", message: "The bug this test was recorded on happened again.", expected: `no ${test.failure.display}`, actual: again });
        }
      }
      return done({ result: "passed" });
    } catch (e) {
      if (e instanceof Stopped) return done({ result: "stopped", ...current >= 0 ? { failedStep: current } : {}, message: "Stopped before the end." });
      if (e instanceof StepFailure) {
        return done({ result: "failed", failedStep: current >= 0 ? current : void 0, message: e.message, expected: e.expected, actual: e.actual });
      }
      return done({ result: "error", ...current >= 0 ? { failedStep: current } : {}, message: String((e == null ? void 0 : e.message) || e).slice(0, 300) });
    }
  }

  // src/mask-regions.ts
  var MASK_SELECTOR = ".tb-mask, .tb-block, [data-tb-mask]";
  var MARKERS = [".tb-mask", ".tb-block", "[data-tb-mask]"];
  var REPLACED = ["img", "video", "canvas", "iframe", "svg", "picture", "object", "embed", "input", "textarea", "select"];
  var MASK_CAPTURE_CSS = [
    `${MARKERS.join(", ")} { background: #3b3f47 !important; background-image: none !important; color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; filter: none !important; }`,
    [
      ...MARKERS.map((m) => `${m} *`),
      ...MARKERS.flatMap((m) => [`${m}::before`, `${m}::after`]),
      ...MARKERS.flatMap((m) => REPLACED.map((t) => `${t}${m}`))
    ].join(", ") + " { visibility: hidden !important; }"
  ].join("\n");
  var MASK_SHADOW_CSS = "* { visibility: hidden !important; }";
  function installCaptureMask(doc, css, shadowCss, selector) {
    const win = doc.defaultView;
    const masked = (start) => {
      let el = start;
      for (let d = 0; el && d < 50; d++) {
        try {
          if (el.closest(selector)) return true;
        } catch (e) {
          return false;
        }
        const r = el.getRootNode();
        el = r && r.host ? r.host : null;
      }
      return false;
    };
    const roots = [];
    const walk = (root, depth) => {
      if (depth > 20) return;
      for (const el of Array.from(root.querySelectorAll("*"))) {
        const sr = el.shadowRoot;
        if (!sr) continue;
        roots.push({ root: sr, css: masked(el) ? shadowCss : css });
        walk(sr, depth + 1);
      }
    };
    let count = 0;
    try {
      count = doc.querySelectorAll(selector).length;
    } catch (e) {
    }
    try {
      walk(doc, 0);
    } catch (e) {
    }
    const used = roots.filter((r) => {
      if (r.css === shadowCss) return true;
      let n = 0;
      try {
        n = r.root.querySelectorAll(selector).length;
      } catch (e) {
      }
      count += n;
      return n > 0;
    });
    if (count === 0 && !used.length) return { count: 0, applied: true, off: () => {
    } };
    if (count > 0) used.unshift({ root: doc, css });
    const undo = [];
    for (const { root, css: text } of used) {
      try {
        const Sheet = win && win.CSSStyleSheet;
        if (!Sheet) throw new Error("no CSSStyleSheet");
        const sheet = new Sheet();
        sheet.replaceSync(text);
        const holder = root;
        holder.adoptedStyleSheets = [...holder.adoptedStyleSheets, sheet];
        undo.push(() => {
          holder.adoptedStyleSheets = holder.adoptedStyleSheets.filter((s) => s !== sheet);
        });
      } catch (e) {
        const style = doc.createElement("style");
        style.textContent = text;
        const withNonce = doc.querySelector("style[nonce], script[nonce], link[nonce]");
        const nonce = withNonce && (withNonce.nonce || withNonce.getAttribute("nonce"));
        if (nonce) style.nonce = nonce;
        (root === doc ? doc.head || doc.documentElement : root).appendChild(style);
        undo.push(() => style.remove());
      }
    }
    let applied = true;
    try {
      const sample = Array.from(doc.querySelectorAll(selector)).slice(0, 20);
      for (const el of sample) {
        const color = win ? win.getComputedStyle(el).color : "";
        if (color && color !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(color)) {
          applied = false;
          break;
        }
      }
    } catch (e) {
      applied = false;
    }
    return { count, applied, off: () => {
      for (const u of undo.reverse()) {
        try {
          u();
        } catch (e) {
        }
      }
    } };
  }
  function captureMaskOnExpression() {
    return `(() => { const m = (${installCaptureMask.toString()})(document, ${JSON.stringify(MASK_CAPTURE_CSS)}, ${JSON.stringify(MASK_SHADOW_CSS)}, ${JSON.stringify(MASK_SELECTOR)}); Object.defineProperty(window, "__tracebugCaptureMaskOff", { value: m.off, configurable: true }); return { count: m.count, applied: m.applied }; })()`;
  }
  var CAPTURE_MASK_OFF_EXPRESSION = `(() => { const off = window.__tracebugCaptureMaskOff; delete window.__tracebugCaptureMaskOff; if (off) off(); return true; })()`;
  return __toCommonJS(worker_exports);
})();
