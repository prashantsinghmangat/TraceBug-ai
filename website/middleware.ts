import { NextRequest, NextResponse } from "next/server";
import { PHASE2_CLOUD_LIVE, isCloudRoute } from "@/lib/flags";
import { isOurExtensionOrigin } from "@/lib/ext-origin";

// Two responsibilities, both API-scoped:
//   1. CORS — allow TraceBug's own extension origins (lib/ext-origin.ts)
//      to call /api/* with credentials. Same-origin browser callers (dashboard,
//      sdk-bridge iframe) don't need CORS — they share the cookie domain.
//   2. CSRF — reject mutating requests whose Origin header doesn't match an
//      allowlist. Supabase cookies are SameSite=Lax which already blocks most
//      cross-site POSTs, but Origin enforcement is the belt-and-suspenders.
//      GETs (including /api/share/[token] for public viewers) are NOT
//      Origin-checked because they're idempotent and the public viewer route
//      is by design open.

// /api/notify-me is NOT here: the SDK milestone card posts to it from whatever
// page the user is debugging, so an Origin check refused every signup. The
// route sets its own CORS (*), validates input and only inserts a pending,
// double-opt-in signup; a forged cross-site post gains nothing a direct POST
// (no Origin header at all, which always passed) could not.
const ALLOWED_API_PREFIXES = ["/api/me", "/api/sessions", "/api/share", "/api/upload", "/api/auth"];
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function allowedSameSiteOrigins(): string[] {
  // We accept the custom domain, the netlify default (kept — it 301s to the
  // custom domain, but old clients may still send it as Origin), the
  // NEXT_PUBLIC_SITE_URL env, and localhost in dev only (not production).
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "";
  const out = new Set<string>([
    "https://tracebug.dev",
    "https://www.tracebug.dev",
    "https://tracebug.netlify.app",
  ]);
  if (process.env.NODE_ENV !== "production") out.add("http://localhost:3001");
  if (siteUrl) {
    try { out.add(new URL(siteUrl).origin); } catch {}
  }
  return Array.from(out);
}

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;

  // Parked cloud feature (lib/flags.ts): its routes don't exist until it ships.
  if (!PHASE2_CLOUD_LIVE && isCloudRoute(path)) {
    return path.startsWith("/api/")
      ? new NextResponse(JSON.stringify({ error: "not_found" }), {
          status: 404,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        })
      // No such page: Next renders app/not-found.tsx with a 404.
      : NextResponse.rewrite(new URL("/__cloud-not-live", req.url));
  }

  const isApi = ALLOWED_API_PREFIXES.some((p) => path.startsWith(p));
  if (!isApi) return NextResponse.next();

  const origin = req.headers.get("origin") || "";
  // Only TraceBug's own extension (lib/ext-origin.ts); other extensions are treated like web pages.
  const isExtension = isOurExtensionOrigin(origin);
  const isSameSite = !!origin && allowedSameSiteOrigins().includes(origin);

  // ── CSRF guard on mutating methods ─────────────────────────────────────
  // Browser-issued cross-site form posts always send an Origin header in
  // modern browsers. If we see one and it's not in the allowlist, reject.
  // Same-site requests from our own pages either send our own origin or no
  // Origin header (legacy same-origin XHR). Both pass.
  if (MUTATING_METHODS.has(req.method)) {
    if (origin && !isSameSite && !isExtension) {
      return new NextResponse(
        JSON.stringify({ error: "origin_not_allowed" }),
        { status: 403, headers: { "content-type": "application/json" } },
      );
    }
  }

  // ── CORS for extension callers ─────────────────────────────────────────
  if (!isExtension) return NextResponse.next();

  // Preflight
  if (req.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: corsHeaders(origin),
    });
  }

  const res = NextResponse.next();
  for (const [k, v] of Object.entries(corsHeaders(origin))) {
    res.headers.set(k, v);
  }
  return res;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

export const config = {
  matcher: ["/api/:path*", "/share/:path*", "/auth/callback"],
};
