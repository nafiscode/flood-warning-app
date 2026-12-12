/**
 * "What people are posting" (A20, owner 12 Dec 2026): public social media posts about flooding in
 * the four provinces, each one approved by an admin, shown as the admin's own summary and a link
 * to the original. Jaga never copies, re-hosts or embeds the footage, and the card is never an
 * alert: no level, no alert colour, and it says plainly that Jaga has not checked it.
 */
export const SOCIAL_FEED_URL = "/api/public/social";

export const PLATFORMS = ["youtube", "facebook", "tiktok", "x", "instagram"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** The four provinces by DOPA code: Songkhla, Pattani, Yala, Narathiwat. */
export const SOCIAL_PROVINCES = ["90", "94", "95", "96"] as const;

export type SocialPost = {
  id: string;
  platform: Platform;
  url: string;
  author: string | null;
  /** The admin's summary per locale; Thai is always there. */
  summary: Record<string, string>;
  provinces: string[];
  postedAt: string;
};

export type SocialFeed = { generatedAt: string; posts: SocialPost[] };

const HOSTS: [Platform, RegExp][] = [
  ["youtube", /(^|\.)(youtube\.com|youtu\.be)$/],
  ["facebook", /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/],
  ["tiktok", /(^|\.)tiktok\.com$/],
  ["x", /(^|\.)(x\.com|twitter\.com)$/],
  ["instagram", /(^|\.)instagram\.com$/],
];

/**
 * Which platform a link belongs to, by its own host, or null for anything else. The same rule
 * as the database's social_platform(), which is the one that counts; this one only lets the
 * admin form say what is wrong before it is sent.
 */
export function platformOf(url: string): Platform | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port)
    return null;
  const host = parsed.hostname.toLowerCase();
  return HOSTS.find(([, re]) => re.test(host))?.[0] ?? null;
}

/** One row of public_social_feed(), checked; anything malformed is dropped, not guessed at. */
export function toSocialPost(row: Record<string, unknown>): SocialPost | null {
  const platform = PLATFORMS.find((p) => p === row.platform);
  const url = typeof row.url === "string" ? row.url : "";
  const summary = (row.summary ?? {}) as Record<string, unknown>;
  const postedAt = typeof row.posted_at === "string" ? row.posted_at : "";
  if (
    typeof row.id !== "string" ||
    !platform ||
    platformOf(url) !== platform ||
    typeof summary.th !== "string" ||
    summary.th.trim() === "" ||
    Number.isNaN(Date.parse(postedAt))
  )
    return null;
  return {
    id: row.id,
    platform,
    url,
    author: typeof row.author === "string" && row.author.trim() !== "" ? row.author : null,
    summary: Object.fromEntries(
      Object.entries(summary).filter(
        (e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "",
      ),
    ),
    provinces: Array.isArray(row.provinces)
      ? row.provinces.filter((p): p is string => typeof p === "string")
      : [],
    postedAt,
  };
}

/**
 * The posts for one person: their own province first, newest first within each group, then the
 * other three provinces. With no province (no area chosen yet) it is simply newest first.
 */
export function postsFor(posts: SocialPost[], province: string | null): SocialPost[] {
  const sorted = [...posts].sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
  if (!province) return sorted;
  const mine = sorted.filter((p) => p.provinces.includes(province));
  return [...mine, ...sorted.filter((p) => !p.provinces.includes(province))];
}

/** The summary in the reader's language, else Thai (nothing is translated by a machine). */
export function summaryIn(post: SocialPost, locale: string): string {
  return post.summary[locale] ?? post.summary.th ?? "";
}
