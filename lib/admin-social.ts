/**
 * The admin side of the social flood feed (A20): what the review page reads, with the admin's own
 * session, so RLS is what decides (safety rule 5). The posts' own titles and descriptions are
 * other people's words: they reach this page as plain text for the admin to judge, and never the
 * public screen, which carries the admin's summary instead.
 */
import { PLATFORMS, type Platform } from "@/lib/social-feed";
import { createClient } from "@/lib/supabase/server";

export const SOCIAL_STATUS = ["pending", "approved", "rejected"] as const;
export type SocialStatus = (typeof SOCIAL_STATUS)[number];

export type AdminSocialPost = {
  id: string;
  platform: Platform;
  url: string;
  author: string | null;
  /** The platform's own words, for the admin only. */
  title: string | null;
  description: string | null;
  provinces: string[];
  summary: Record<string, string>;
  postedAt: string | null;
  foundAt: string;
  source: "youtube_search" | "admin";
  status: SocialStatus;
};

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** The posts of one status, newest first. */
export async function readSocialPosts(status: SocialStatus): Promise<AdminSocialPost[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("social_posts")
    .select(
      "id, platform, url, author, title, description, provinces, summary, posted_at, found_at, source, status",
    )
    .eq("status", status)
    .order("found_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Row[]).flatMap((r) => {
    const platform = PLATFORMS.find((p) => p === r.platform);
    if (!platform || typeof r.id !== "string" || typeof r.url !== "string") return [];
    return [
      {
        id: r.id,
        platform,
        url: r.url,
        author: text(r.author),
        title: text(r.title),
        description: text(r.description),
        provinces: Array.isArray(r.provinces)
          ? r.provinces.filter((p): p is string => typeof p === "string")
          : [],
        summary: Object.fromEntries(
          Object.entries((r.summary ?? {}) as Row).filter(
            (e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "",
          ),
        ),
        postedAt: text(r.posted_at),
        foundAt: String(r.found_at),
        source: r.source === "admin" ? "admin" : "youtube_search",
        status: SOCIAL_STATUS.find((s) => s === r.status) ?? "pending",
      },
    ];
  });
}

export type SocialFeedState = {
  /** Whether a YouTube key is set. The key itself is readable by no browser role. */
  keySet: boolean;
  lastAt: string | null;
  lastOk: boolean | null;
  lastAdded: number | null;
  lastError: string | null;
};

/** Whether the hourly YouTube search can run at all, and how it last went. */
export async function readSocialFeedState(): Promise<SocialFeedState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_social_state");
  const row = (Array.isArray(data) ? data[0] : null) as Row | null;
  if (error || !row)
    return { keySet: false, lastAt: null, lastOk: null, lastAdded: null, lastError: null };
  return {
    keySet: row.key_set === true,
    lastAt: text(row.last_at),
    lastOk: typeof row.last_ok === "boolean" ? row.last_ok : null,
    lastAdded: typeof row.last_added === "number" ? row.last_added : null,
    lastError: text(row.last_error),
  };
}
