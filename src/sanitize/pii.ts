// ── Personal data inside stored values ────────────────────────────────────
// storage-capture.ts masks a value outright when its KEY looks sensitive
// ("authToken", "password"). That missed personal data sitting inside an
// innocent-looking key: analytics SDKs keep the signed-in user in
// localStorage as JSON — e.g. `pendoConfig = {"visitor":{"email":…,
// "first_name":…,"last_name":…}}` — and it went into tickets, exports and
// MCP output verbatim. This scrubs inside the value:
//   - JSON: fields named like personal data or secrets are masked, recursively;
//   - any text: email addresses are masked wherever they appear.
// Token shapes (JWT, sk-…, ghp_…) are handled by sanitizeTokenShapes, which
// the caller runs as well.

const REDACTED = "[REDACTED]";

/** Field names that hold personal data. Matched against JSON keys only. */
export const PII_FIELD =
  /^(?:.*[_-])?(?:e-?mail(?:_?address)?|phone(?:_?number)?|mobile|tel|telephone|first_?name|last_?name|full_?name|given_?name|family_?name|middle_?name|surname|display_?name|user_?name|birth_?date|date_?of_?birth|dob|ssn|national_?id|passport|address(?:_?line\d?)?|street|post_?code|postal_?code|zip(?:_?code)?)$/i;

// Local part, @, domain with at least one dot and a 2+ letter TLD.
const EMAIL_RE = /[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}\b/g;

/** "jane.doe@example.com" → "j***@e***.com" — recognisable, not readable. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  const user = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return `${user.charAt(0)}***@${domain.charAt(0)}***${dot > 0 ? domain.slice(dot) : ""}`;
}

/** Mask every email address in free text. */
export function maskEmails(s: string): string {
  return s.replace(EMAIL_RE, maskEmail);
}

function _scrubJson(v: unknown, isSecretKey: (k: string) => boolean, depth: number): unknown {
  if (depth > 12) return v;
  if (typeof v === "string") return maskEmails(v);
  if (Array.isArray(v)) return v.map((x) => _scrubJson(x, isSecretKey, depth + 1));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      // Strings and numbers only: a flag like {"accessible": true} stays readable.
      const leaf = (typeof val === "string" && val !== "") || typeof val === "number";
      out[k] = leaf && (PII_FIELD.test(k) || isSecretKey(k))
        ? REDACTED
        : _scrubJson(val, isSecretKey, depth + 1);
    }
    return out;
  }
  return v;
}

// ── Secrets sitting under a key, inside free text ─────────────────────────
// Token shapes (JWT, ghp_…) are caught by sanitizeTokenShapes, but most
// secrets have no shape: `{"password":"hunter2"}` in a 4xx body, or
// `console.log(form)` printing `{otp: "481516"}`. These are matched by the
// KEY next to them, in JSON-ish text and in key=value text (audit PRIV-4).

/** Key names whose value is a secret. Matched against the whole key. */
export const SECRET_KEY_RE =
  /passw(?:or)?d|(?:^|[_-])(?:pwd|pass|pin|otp|sid|pan|ssn)$|secret|token|api[-_]?key|apikey|access[-_]?key|private[-_]?key|authorization|cookie|session[-_]?id|credential|one[-_]?time|cvv|cvc|card[-_]?number|security[-_]?code/i;
/** Secret keys whose value may be a bare number (`"otp": 481516`). */
const NUMERIC_SECRET_KEY_RE = /otp|pin|cvv|cvc|code|ssn|card|passw/i;

// "key": "value" / 'key': 'value' (JSON, JS object literals in console output).
const QUOTED_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(["'])((?:\\.|(?!\4)[^\\\n]){1,4000}?)\4/g;
// "key": 123456
const NUMERIC_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(\d{3,})/g;
// key: "value" / key: 'value' (unquoted key, as console.log prints objects).
const BARE_KEY_QUOTED_RE = /\b([A-Za-z_$][A-Za-z0-9_$-]{1,63})(\s*:\s*)(["'])((?:\\.|(?!\3)[^\\\n]){1,4000}?)\3/g;
// key=value (form bodies, query-ish text). Stops at the usual separators.
const EQ_PAIR_RE = /\b([A-Za-z_][A-Za-z0-9_.-]{1,63})=([^\s&;,"'}\]]{3,})/g;
// key: value with a token-like value (letters AND digits, no spaces): keeps
// readable messages such as "password: too short" intact.
const COLON_TOKEN_RE = /\b([A-Za-z_][A-Za-z0-9_-]{1,63}):[ \t]*(?=[^\s,;"'}\]]*[0-9])(?=[^\s,;"'}\]]*[A-Za-z])([^\s,;"'}\]]{8,})/g;

// Authorization / Proxy-Authorization header text, any scheme.
const AUTH_HEADER_RE = /\b((?:proxy-)?authorization)(["']?\s*[:=]\s*["']?)(?:(?:Basic|Bearer|Digest|Token|ApiKey|Negotiate|NTLM|AWS4-HMAC-SHA256)\s+)?[^\s"',;]+(?:\s*,\s*[A-Za-z]+=[^\s"',;]+)*/gi;
// Cookie / Set-Cookie header text: the whole value list.
const COOKIE_HEADER_RE = /\b((?:set-)?cookie)(["']?\s*[:=]\s*["']?)[^\n"']+/gi;
// cvv: 123 / otp: 481516 — short numeric codes after a code-like label.
const COLON_CODE_RE = /\b(cvv2?|cvc2?|csc|otp|pin|security[_ -]?code|one[_ -]?time[_ -]?(?:code|password)|verification[_ -]?code|auth[_ -]?code)(\s*:\s*)\d{3,8}\b/gi;
// \"key\":\"value\" inside a JSON string.
const ESCAPED_PAIR_RE = /\\"([A-Za-z0-9_.$-]{1,64})\\"(\s*:\s*)\\"((?:(?!\\").){1,4000}?)\\"/g;
// "key": [ … ] (one level; secrets rarely nest deeper inside an array).
const ARRAY_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)\[[^\]]{0,4000}\]/g;
// "key": "value-without-closing-quote at the end of the text.
const UNTERMINATED_PAIR_RE = /(["'])([A-Za-z0-9_.$-]{1,64})\1(\s*:\s*)(["'])[^"'\n]*$/g;

// ── Diagnostic text only (console, errors, failed responses) ─────────────
// Not applied to typed field values: product policy records a typed email or
// phone (it is the repro), but the same data inside a log line or a response
// body is somebody else's personal data.

const PHONE_CANDIDATE_RE = /(?<![\w.+-])(\+?\(?\d[\d ().-]{7,22}\d)(?![\w-]|\.\d)/g;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

/** Mask phone numbers: needs a leading +, parentheses, or - / . separators
 *  (space-only digit runs like "404 500 200" are status codes, not phones),
 *  10–15 digits, and not an IPv4 address or a date. */
export function maskPhones(s: string): string {
  if (!s) return s;
  return s.replace(PHONE_CANDIDATE_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) return m;
    if (IPV4_RE.test(m) || ISO_DATE_RE.test(m)) return m;
    if (!/^\+|[()]|\d[.-]\d/.test(m)) return m;
    return REDACTED;
  });
}

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

const CARD_CANDIDATE_RE = /(?<!\d)[2-6]\d(?:[ -]?\d){11,17}(?!\d)/g;

/** Mask payment card numbers (13–19 digits, Luhn-valid, IIN 2–6). Contiguous
 *  runs must be 15 or 16 digits, so most numeric ids and timestamps survive. */
export function maskCardNumbers(s: string): string {
  if (!s) return s;
  return s.replace(CARD_CANDIDATE_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length < 13 || digits.length > 19 || !luhnOk(digits)) return m;
    if (digits === m && digits.length !== 15 && digits.length !== 16) return m;
    return REDACTED;
  });
}

/**
 * Replace values stored under secret-looking keys (and, for quoted JSON
 * pairs, personal-data keys such as email/phone/first_name) with
 * [REDACTED]. `extraSecretKey` adds the user's own declared field names.
 */
/** `<key attr="…">value</key>` with an optional namespace prefix; the value
 *  holds no markup. */
const XML_PAIR_RE = /(<(?:[A-Za-z][\w.-]*:)?([A-Za-z][\w.-]{0,40})(?:\s[^<>]{0,200})?>)([^<]{1,2000})(<\/(?:[A-Za-z][\w.-]*:)?\2>)/g;

export function scrubKeyValues(s: string, extraSecretKey: (k: string) => boolean = () => false): string {
  if (!s) return s;
  const secret = (k: string) => SECRET_KEY_RE.test(k) || extraSecretKey(k);
  // Header lines first: `Authorization: Basic …`, `Cookie: a=1; b=2`.
  let out = s.replace(AUTH_HEADER_RE, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`);
  out = out.replace(COOKIE_HEADER_RE, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`);
  // JSON that was itself stringified into a string: {\"password\":\"x\"}.
  out = out.replace(ESCAPED_PAIR_RE, (m, k: string, sep: string) =>
    secret(k) || PII_FIELD.test(k) ? `\\"${k}\\"${sep}\\"${REDACTED}\\"` : m);
  // An array under a secret key: "tokens": ["a", "b"].
  out = out.replace(ARRAY_PAIR_RE, (m, q: string, k: string, sep: string) =>
    secret(k) ? `${q}${k}${q}${sep}["${REDACTED}"]` : m);
  // A value cut off by a length cap: {"password":"hunt — no closing quote.
  out = out.replace(UNTERMINATED_PAIR_RE, (m, q: string, k: string, sep: string, vq: string) =>
    secret(k) || PII_FIELD.test(k) ? `${q}${k}${q}${sep}${vq}${REDACTED}` : m);
  out = out.replace(QUOTED_PAIR_RE, (m, q: string, k: string, sep: string, vq: string, v: string) =>
    (secret(k) || PII_FIELD.test(k)) && v !== REDACTED ? `${q}${k}${q}${sep}${vq}${REDACTED}${vq}` : m);
  out = out.replace(NUMERIC_PAIR_RE, (m, q: string, k: string, sep: string) =>
    secret(k) && NUMERIC_SECRET_KEY_RE.test(k) ? `${q}${k}${q}${sep}"${REDACTED}"` : m);
  out = out.replace(BARE_KEY_QUOTED_RE, (m, k: string, sep: string, vq: string, v: string) =>
    (secret(k) || PII_FIELD.test(k)) && v !== REDACTED ? `${k}${sep}${vq}${REDACTED}${vq}` : m);
  out = out.replace(EQ_PAIR_RE, (m, k: string, v: string) =>
    secret(k) && !v.includes("REDACTED") ? `${k}=${REDACTED}` : m);
  out = out.replace(COLON_TOKEN_RE, (m, k: string) => (secret(k) ? `${k}: ${REDACTED}` : m));
  // XML/SOAP error bodies: <token>…</token>, <ns:Password>…</ns:Password>.
  out = out.replace(XML_PAIR_RE, (m, open: string, k: string, _v: string, close: string) =>
    secret(k) || PII_FIELD.test(k) ? `${open}${REDACTED}${close}` : m);
  // Short numeric codes printed as `cvv: 123`, `otp: 481516`.
  out = out.replace(COLON_CODE_RE, (_m, k: string, sep: string) => `${k}${sep}${REDACTED}`);
  return out;
}

/**
 * Scrub personal data inside one stored value. `isSecretKey` is the caller's
 * own sensitive-name rule, applied to nested JSON keys as well. Returns the
 * value unchanged (same string) when there was nothing to mask.
 */
export function scrubStoredValue(raw: string, isSecretKey: (k: string) => boolean): string {
  if (!raw) return raw;
  const t = raw.trimStart();
  // Only parse what looks like a JSON object/array, and not huge blobs.
  if ((t[0] === "{" || t[0] === "[") && raw.length <= 200_000) {
    try {
      const parsed = JSON.parse(raw);
      const scrubbed = JSON.stringify(_scrubJson(parsed, isSecretKey, 0));
      // Re-serialising changes whitespace; only replace when content changed.
      return scrubbed === JSON.stringify(parsed) ? raw : scrubbed;
    } catch {
      /* not JSON — fall through to text */
    }
  }
  return maskEmails(raw);
}
