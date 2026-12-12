import { toSocialPost, type SocialFeed, type SocialPost } from "@/lib/social-feed";
import { supabaseConfigured } from "@/lib/supabase/env";
import { CACHE_60S, createPublicClient, unavailable } from "@/lib/supabase/public";

/**
 * The social flood feed (A20): the posts an admin has approved, one answer for everyone, kept at
 * the edge for 60 s. A failure is an error, never an empty list.
 */
export async function GET() {
  if (!supabaseConfigured()) return unavailable();
  const { data, error } = await createPublicClient().rpc("public_social_feed");
  if (error || !Array.isArray(data)) return unavailable();
  const body: SocialFeed = {
    generatedAt: new Date().toISOString(),
    posts: (data as Record<string, unknown>[])
      .map(toSocialPost)
      .filter((p): p is SocialPost => p !== null),
  };
  return Response.json(body, { headers: { "Cache-Control": CACHE_60S } });
}
