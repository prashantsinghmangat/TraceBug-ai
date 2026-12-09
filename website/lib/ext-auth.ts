// Shared bits for the extension's Site Audit sign-in (ADR 009,
// docs/launch/sign-in-gate-plan.md): email → 6-digit code → verified.
// The extension calls these routes from its own pages (popup, signin.html),
// never from the audited site. Nothing about audits is sent — only the email,
// the code, and the marketing-consent box.

import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase-server";
import { isOurExtensionOrigin } from "@/lib/ext-origin";
import { clientIp } from "@/lib/client-ip";

// Only TraceBug's own extension pages may call these routes from a browser
// (lib/ext-origin.ts: Chrome by ID, Firefox by scheme). A request with no Origin
// (curl, server) is let through: browsers always send one on a cross-origin
// POST, and the DB limits in otpSendBudget cover scripts.
function extOrigin(req: Request): string | null {
  const o = req.headers.get("origin");
  return isOurExtensionOrigin(o) ? o : null;
}

/** False when a browser page that isn't one of ours is calling. */
export function originAllowed(req: Request): boolean {
  return !req.headers.get("origin") || !!extOrigin(req);
}

function corsHeaders(req: Request): Record<string, string> {
  const o = extOrigin(req);
  return o
    ? {
        "Access-Control-Allow-Origin": o,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
}

export const json = (req: Request, body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...corsHeaders(req), "Cache-Control": "no-store" } });

export const preflight = (req: Request) => new NextResponse(null, { status: 204, headers: corsHeaders(req) });

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normEmail(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return e && e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export function configured(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/** Anon client with no session storage: each request stands alone. */
export function anonClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const PER_EMAIL_PER_HOUR = 3;
const MAX_WRONG_CODES_PER_HOUR = 5;
const HOUR = 60 * 60 * 1000;

const emailHash = (email: string) => createHash("sha256").update(email).digest("hex");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message);

/**
 * Wrong-code lockout (migration 0010). Seconds until this address may try a code
 * again, or 0. Locked once it has had MAX_WRONG_CODES_PER_HOUR wrong codes in the
 * last hour; a new code does not unlock it (that would give 5 more guesses per
 * email). Fails open (0) if the table is missing or the DB errors.
 */
export async function codeLockSeconds(email: string): Promise<number> {
  const now = Date.now();
  try {
    const { data, error } = await createSupabaseAdminClient()
      .from("otp_fail_log")
      .select("created_at")
      .eq("email_hash", emailHash(email))
      .gte("created_at", new Date(now - HOUR).toISOString())
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (data.length < MAX_WRONG_CODES_PER_HOUR) return 0;
    // Unlocked when enough failures age out to drop below the limit.
    const freeAt = Date.parse(data[data.length - MAX_WRONG_CODES_PER_HOUR].created_at) + HOUR;
    return Math.max(1, Math.ceil((freeAt - now) / 1000));
  } catch (e) {
    console.error("[ext/otp] fail log unavailable, allowing", errMsg(e));
    return 0;
  }
}

/**
 * Claim a code attempt BEFORE checking the code (audit A-31). The attempt's row
 * goes in first, then the address's rows in the last hour are counted with it,
 * so parallel requests can't all pass a "fewer than 5" check made before any of
 * them recorded a failure. Refused (retryAfter > 0) when the count including this
 * attempt exceeds MAX_WRONG_CODES_PER_HOUR; the refused row is removed again, so
 * waiting while locked doesn't extend the lock. The caller keeps the row on a
 * wrong code (recordCodeFailure with its id), clears all rows on a right one, and
 * releases it (releaseCodeAttempt) when the code was never checked. Fails open
 * ({ retryAfter: 0 }) like codeLockSeconds.
 */
export async function claimCodeAttempt(email: string): Promise<{ retryAfter: number; id: number | null }> {
  const now = Date.now();
  let id: number | null = null;
  try {
    const db = createSupabaseAdminClient();
    const ins = await db.from("otp_fail_log").insert({ email_hash: emailHash(email) }).select("id").single();
    if (ins.error) throw ins.error;
    id = ins.data.id as number;
    const { data, error } = await db
      .from("otp_fail_log")
      .select("id, created_at")
      .eq("email_hash", emailHash(email))
      .gte("created_at", new Date(now - HOUR).toISOString())
      .order("created_at", { ascending: true });
    if (error) throw error;
    const earlier = data.filter((r) => r.id !== id);
    if (earlier.length + 1 <= MAX_WRONG_CODES_PER_HOUR) return { retryAfter: 0, id };
    await releaseCodeAttempt(id);
    // Unlocked when enough failures age out to drop below the limit.
    const freeAt = Date.parse(earlier[earlier.length - MAX_WRONG_CODES_PER_HOUR].created_at) + HOUR;
    return { retryAfter: Math.max(1, Math.ceil((freeAt - now) / 1000)), id: null };
  } catch (e) {
    console.error("[ext/otp] fail log unavailable, allowing", errMsg(e));
    return { retryAfter: 0, id };
  }
}

/** Remove an attempt row whose code was never checked (refused, or Supabase unavailable). Best effort. */
export async function releaseCodeAttempt(id: number | null): Promise<void> {
  if (id === null) return;
  try {
    await createSupabaseAdminClient().from("otp_fail_log").delete().eq("id", id);
  } catch {}
}

/**
 * Record a wrong code (and prune rows older than two days). Best effort.
 * `attemptId`: the row claimCodeAttempt already inserted, which becomes the
 * failure record; without one (the claim failed open) a row is inserted here.
 */
export async function recordCodeFailure(email: string, attemptId: number | null = null): Promise<void> {
  try {
    const db = createSupabaseAdminClient();
    if (attemptId === null) {
      const ins = await db.from("otp_fail_log").insert({ email_hash: emailHash(email) });
      if (ins.error) throw ins.error;
    }
    await db.from("otp_fail_log").delete().lt("created_at", new Date(Date.now() - 48 * HOUR).toISOString());
  } catch (e) {
    console.error("[ext/otp] could not record failure", errMsg(e));
  }
}

/** A correct code clears the address's wrong-code count. Best effort. */
export async function clearCodeFailures(email: string): Promise<void> {
  try {
    await createSupabaseAdminClient().from("otp_fail_log").delete().eq("email_hash", emailHash(email));
  } catch {}
}

/**
 * DB-backed limit on sign-in code emails (migration 0009). Records the send
 * when allowed. "email" = this address asked too often (retryAfter seconds);
 * "global" = the daily cap is reached (the route answers 503, the extension
 * fails open). If the table is missing or the DB errors, allow: the in-memory
 * IP limit and Supabase's own caps still apply, and sign-in keeps working.
 */
export async function otpSendBudget(
  email: string,
): Promise<{ ok: true } | { ok: false; reason: "email"; retryAfter: number } | { ok: false; reason: "global" }> {
  const hash = emailHash(email);
  const now = Date.now();
  const cap = Number(process.env.OTP_DAILY_CAP) || 50;
  try {
    const db = createSupabaseAdminClient();
    const recent = await db
      .from("otp_send_log")
      .select("created_at")
      .eq("email_hash", hash)
      .gte("created_at", new Date(now - HOUR).toISOString())
      .order("created_at", { ascending: true })
      .limit(PER_EMAIL_PER_HOUR);
    if (recent.error) throw recent.error;
    if (recent.data.length >= PER_EMAIL_PER_HOUR) {
      const oldest = Date.parse(recent.data[0].created_at);
      return { ok: false, reason: "email", retryAfter: Math.max(1, Math.ceil((oldest + HOUR - now) / 1000)) };
    }
    const day = await db
      .from("otp_send_log")
      .select("id", { count: "exact", head: true })
      .gte("created_at", new Date(now - 24 * HOUR).toISOString());
    if (day.error) throw day.error;
    if ((day.count ?? 0) >= cap) return { ok: false, reason: "global" };

    const ins = await db.from("otp_send_log").insert({ email_hash: hash });
    if (ins.error) throw ins.error;
    // Keep the table tiny: nothing older than two days is needed.
    await db.from("otp_send_log").delete().lt("created_at", new Date(now - 48 * HOUR).toISOString());
  } catch (e) {
    console.error("[ext/otp] send log unavailable, allowing", errMsg(e));
  }
  return { ok: true };
}

// Per-IP limit, in memory, best effort (one warm instance). Supabase Auth's own
// per-hour email limit is the real cap on codes sent.
// Map order = least recently hit first (each hit re-inserts its key). Above
// MAX_IP_KEYS, expired keys go first, then the least recently hit ones: clearing
// the whole map would let rotating IPs flush everyone's counts (audit A-31).
const MAX_IP_KEYS = 5000;
const hits = new Map<string, { t: number[]; windowMs: number }>();
export function ipLimited(req: Request, max: number, windowMs: number, bucket: string): boolean {
  const ip = clientIp(req);
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const list = (hits.get(key)?.t ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.delete(key);
  hits.set(key, { t: list, windowMs });
  if (hits.size > MAX_IP_KEYS) {
    for (const [k, v] of hits) if (now - v.t[v.t.length - 1] >= v.windowMs) hits.delete(k);
    for (const k of hits.keys()) {
      if (hits.size <= MAX_IP_KEYS) break;
      hits.delete(k);
    }
  }
  return list.length > max;
}
