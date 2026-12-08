// The client IP for rate limiting. Netlify sets x-nf-client-connection-ip at
// its edge, and a client cannot forge it. Fallback: the LAST x-forwarded-for
// entry (the hop the platform appended). The first entry is whatever the
// client sent, so trusting it would let anyone pick a fresh "IP" per request.
export function clientIp(req: Request): string {
  return (
    req.headers.get("x-nf-client-connection-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
    "unknown"
  );
}
