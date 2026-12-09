// The cheap, safe CSP directives every page keeps: no <base> hijack, no
// plugins, forms post only to us. Only frame-ancestors differs per route.
const CSP_BASE = "base-uri 'self'; object-src 'none'; form-action 'self'";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The website is its own app: trace files from here, not from the repo root
  // (Next 15 would otherwise pick the root package-lock.json and guess).
  outputFileTracingRoot: __dirname,
  // Nothing on the site uses next/image, so the Image Optimization API
  // (/_next/image) is pure attack surface. Next 15.5.29 fixes the optimizer
  // RCEs that 14.x carried (GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw); it stays
  // off anyway (defense in depth). unoptimized turns the optimizer off entirely.
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // A CSP that restricts no scripts or styles (that would need hashes for
          // the inline theme/JSON-LD scripts — audit SEC-11), only the cheap,
          // safe directives: no framing by other sites, plus CSP_BASE.
          // /sdk-bridge and /share/:token below replace it with their own
          // (later entries with the same key win), keeping CSP_BASE.
          // X-XSS-Protection is gone: browsers removed that filter, and "1"
          // could itself be abused in the old ones.
          {
            key: 'Content-Security-Policy',
            value: `frame-ancestors 'self'; ${CSP_BASE}`,
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Deny powerful features the site never uses. microphone stays
          // allowed for our own origin only: /try.html loads the page SDK,
          // whose screen recorder can add the mic for narration.
          // display-capture is left at its default for the same reason.
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()',
          },
          // Netlify already sends max-age=31536000 on the live site; declaring
          // it here keeps it with the rest of the headers (deploy previews and
          // any other host included).
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      {
        // SAMEORIGIN (not DENY) so a same-origin iframe can embed a page.
        // Still blocks external clickjacking. Every path except the two
        // framable routes below: Next has no way to unset a header a matching
        // entry set, and "ALLOWALL" (what they used to send to override it) is
        // not a valid value. Their CSP frame-ancestors governs framing instead.
        source: '/((?!sdk-bridge$|share/[^/]+$).*)',
        headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }],
      },
      {
        // SDK iframe bridge must be embeddable on customer sites:
        // frame-ancestors * here, and no X-Frame-Options (see above).
        source: '/sdk-bridge',
        headers: [{ key: 'Content-Security-Policy', value: `frame-ancestors *; ${CSP_BASE}` }],
      },
      {
        // Public share viewer should be embeddable in Jira, Linear, Notion,
        // and other tools where a dev would paste a TraceBug link. The
        // viewer itself sandboxes the report iframe with `allow-scripts`
        // only (no allow-same-origin) so even if the parent page is hostile
        // it cannot exfiltrate auth tokens from the embedded report.
        // The report iframe is srcdoc, so it inherits this CSP: CSP_BASE is safe
        // for it (exported reports use no <base>, <object> or <form>).
        source: '/share/:token',
        headers: [{ key: 'Content-Security-Policy', value: `frame-ancestors *; ${CSP_BASE}` }],
      },
    ];
  },
  async redirects() {
    return [
      {
        // /demo.html was retired in 1.11 (unreferenced, and still showing the
        // old logo, v1.6.0 and a "No API keys" claim that the BYO-key AI
        // debugger made false). It is a permanent move, not a temporary one,
        // and /try.html is the live equivalent: a page with real bugs to
        // capture. 308 so anything that linked to it keeps working.
        //
        // This belongs HERE and not in netlify.toml. The site is not a static
        // export (`next build`, `publish = ".next"`, @netlify/plugin-nextjs),
        // so the Next runtime serves requests — and as netlify.toml's own
        // comment notes, it runs BEFORE Netlify's redirect layer, which is why
        // the primary-domain 301 had to be forced there. A netlify.toml rule
        // for this path would be the less reliable of the two.
        // Verified against `next dev`: /demo.html -> 308 -> /try.html.
        source: '/demo.html',
        destination: '/try.html',
        permanent: true,
      },
    ];
  },
};

module.exports = nextConfig;
