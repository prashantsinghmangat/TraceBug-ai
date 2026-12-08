import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import DashboardClient from "./DashboardClient";
import { PHASE2_CLOUD_LIVE } from "@/lib/flags";

export const dynamic = "force-dynamic";

// Signed-in page: keep it out of search (it would otherwise inherit the home canonical).
export const metadata = { robots: { index: false, follow: false } };

// PHASE2-CLOUD: cloud dashboard is not live — 404 until Phase 2 ships (see auth/page.tsx).

// Server side: only enforce auth + pass identity to the client. Data fetch
// happens on the client via /api/sessions and /api/me — those endpoints are
// known to work, and using them avoids any Server Component caching surprises.
export default async function DashboardPage() {
  if (!PHASE2_CLOUD_LIVE) notFound();
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth");

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL!;
  return (
    <DashboardClient
      email={user.email ?? ""}
      siteUrl={siteUrl}
    />
  );
}
