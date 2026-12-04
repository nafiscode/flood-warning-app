import { getSessionProfile, isAdminRole } from "@/lib/auth";
import { supabaseConfigured } from "@/lib/supabase/env";
import { NO_STORE } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";

/**
 * How many flood reports wait for an admin's check, for the card on the home screen (the owner,
 * 4 Dec 2026). A number only: who sent them and what they say is on the moderation page, which an
 * admin opens from here. Counted through the admin's own session, so row-level security decides
 * what is counted; anyone else gets a refusal and nothing is read (safety rule 5).
 */
export async function GET() {
  const answer = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": NO_STORE } });
  if (!supabaseConfigured()) return answer({ error: "unavailable" }, 503);
  const session = await getSessionProfile();
  if (!session || !isAdminRole(session.role)) return answer({ error: "forbidden" }, 403);
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("reports")
    .select("id", { count: "exact", head: true })
    .eq("hazard_type", "flood")
    .eq("moderation_status", "pending");
  if (error || typeof count !== "number") return answer({ error: "unavailable" }, 503);
  return answer({ pending: count });
}
