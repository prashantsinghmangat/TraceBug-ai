import { createSupabaseAdminClient } from "@/lib/supabase-server";
import {
  anonClient, claimCodeAttempt, clearCodeFailures, configured, ipLimited, json, normEmail, originAllowed, preflight, recordCodeFailure,
  releaseCodeAttempt,
} from "@/lib/ext-auth";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;

// Step 2 of Site Audit sign-in (ADR 009): check the 6-digit code.
//   intent "signin" (default): returns { ok, email, userId }. If the user ticked
//     the separate marketing box, adds a CONFIRMED row to email_signups (the code
//     proves they own the address) with source "ext-signin".
//   intent "delete": deletes the account and every email_signups row for the address.
// No session token is returned or kept: the extension only needs to know the
// address was verified. Responses:
//   200 { ok, ... } · 400 { error: "invalid_code" | "invalid_email" } · 429 rate_limited
//   · 429 { error: "locked", retryAfter } (5 wrong codes this hour) · 503 unavailable (fail open)
export async function POST(req: Request) {
  if (!originAllowed(req)) return json(req, { error: "origin_not_allowed" }, 403);
  let body: { email?: unknown; code?: unknown; marketing?: unknown; intent?: unknown };
  try { body = await req.json(); } catch { return json(req, { error: "invalid_json" }, 400); }
  const email = normEmail(body.email);
  const code = String(body.code ?? "").replace(/\s+/g, "");
  const intent = body.intent === "delete" ? "delete" : "signin";
  if (!email) return json(req, { error: "invalid_email" }, 400);
  if (!/^\d{6,10}$/.test(code)) return json(req, { error: "invalid_code" }, 400);
  if (!configured()) return json(req, { error: "unavailable" }, 503);
  if (ipLimited(req, 12, 15 * 60 * 1000, "otp-verify")) return json(req, { error: "rate_limited" }, 429);
  // Per address, in the DB (migration 0010): 5 wrong codes an hour, then wait.
  // The attempt is recorded before the code is checked, so parallel requests
  // can't all get under the limit (audit A-31).
  const attempt = await claimCodeAttempt(email);
  if (attempt.retryAfter) return json(req, { error: "locked", retryAfter: attempt.retryAfter }, 429);

  let userId: string;
  let accessToken: string | null;
  try {
    const { data, error } = await anonClient().auth.verifyOtp({ email, token: code, type: "email" });
    if (error || !data.user) {
      // 4xx from Supabase = wrong or expired code; anything else = the service.
      const st = error?.status ?? 0;
      if (st >= 400 && st < 500 && st !== 429) {
        await recordCodeFailure(email, attempt.id);
        return json(req, { error: "invalid_code" }, 400);
      }
      console.error("[ext/otp/verify]", st, error?.code, error?.message);
      await releaseCodeAttempt(attempt.id);
      return json(req, { error: "unavailable" }, 503);
    }
    userId = data.user.id;
    accessToken = data.session?.access_token ?? null;
  } catch (e) {
    console.error("[ext/otp/verify]", e instanceof Error ? e.message : e);
    await releaseCodeAttempt(attempt.id);
    return json(req, { error: "unavailable" }, 503);
  }

  const admin = createSupabaseAdminClient();
  await clearCodeFailures(email);
  // verifyOtp opened a Supabase session nobody will use (the extension keeps no
  // token): end it so sessions don't pile up. Best effort.
  if (accessToken) {
    try { await admin.auth.admin.signOut(accessToken); } catch {}
  }

  if (intent === "delete") {
    const { error: delUser } = await admin.auth.admin.deleteUser(userId);
    const { error: delRows } = await admin.from("email_signups").delete().eq("email", email);
    if (delUser || delRows) {
      console.error("[ext/otp/verify] delete", delUser?.message, delRows?.message);
      return json(req, { error: "unavailable" }, 503);
    }
    return json(req, { ok: true, deleted: true });
  }

  if (body.marketing === true) {
    const now = new Date().toISOString();
    const { error } = await admin.from("email_signups").insert({
      email,
      source: "ext-signin",
      confirmed_at: now,
      confirm_sent_at: now,
      user_agent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    });
    // The sign-in itself succeeded; a failed list insert must not block the audit.
    if (error) console.error("[ext/otp/verify] marketing row", error.message);
  }

  return json(req, { ok: true, email, userId });
}
