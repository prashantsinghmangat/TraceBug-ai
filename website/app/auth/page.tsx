import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import AuthClient from "./AuthClient";
import { PHASE2_CLOUD_LIVE } from "@/lib/flags";

export const dynamic = "force-dynamic";

// Signed-in page: keep it out of search (it would otherwise inherit the home canonical).
export const metadata = { robots: { index: false, follow: false } };

// PHASE2-CLOUD: accounts are not live. A sign-in page on a product whose hero
// says "no account required" reads as a contradiction — 404 until Phase 2 ships.

export default async function AuthPage() {
  if (!PHASE2_CLOUD_LIVE) notFound();
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");
  return <AuthClient />;
}
