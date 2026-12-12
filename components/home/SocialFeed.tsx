"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { MessageIcon } from "@/components/icons";
import {
  postsFor,
  summaryIn,
  SOCIAL_FEED_URL,
  type SocialFeed as Feed,
  type SocialPost,
} from "@/lib/social-feed";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { useFetched } from "@/lib/use-public";
import { card, hint } from "@/lib/ui";

/** How many posts show before "Show more"; the rest stay folded so the page does not grow long. */
const FIRST = 3;

/**
 * "What people are posting" (A20): public posts about flooding in the four provinces, each
 * approved by an admin and shown as the admin's summary with a link out to the original. Never an
 * alert: no level, no alert colour, and the first line says Jaga has not checked them and points
 * to SOS and 1784. No embed and no thumbnail - nothing loads from the platforms until the person
 * taps a link, which keeps it light on slow 3G and tells no platform who opened Jaga.
 *
 * Asked for after the page is quiet (it is background), and **drawn not at all while it is
 * loading, failing or empty**: an empty list here says nothing about the water, and a section
 * saying "no posts" could be read as "no flooding" (safety rule 10).
 */
export function SocialFeed({ province }: { province: string | null }) {
  const t = useTranslations("socialFeed");
  const locale = useLocale();
  const format = useFormatter();
  const { data } = useFetched<Feed>(SOCIAL_FEED_URL, { afterIdle: true });
  const posts = postsFor(data?.posts ?? [], province);
  if (posts.length === 0) return null;

  const item = (post: SocialPost) => (
    <li key={post.id} className="flex flex-col gap-1 border-t border-jaga-line pt-3">
      <p className="text-body text-jaga-ink">{summaryIn(post, locale)}</p>
      <p className={hint}>
        {[
          t(`platform.${post.platform}`),
          post.author,
          format.dateTime(new Date(post.postedAt), BANGKOK_DATE_TIME),
          post.provinces.map((p) => t(`province.${p}`)).join(", "),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <a
        href={post.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="inline-flex min-h-tap items-center self-start text-jaga-teal-ink underline"
      >
        {t("open", { platform: t(`platform.${post.platform}`) })}
      </a>
    </li>
  );

  return (
    <section className={card} data-social-feed={posts.length} aria-labelledby="social-feed-title">
      <h2
        id="social-feed-title"
        className="flex items-center gap-2 text-h3 font-bold text-jaga-ink"
      >
        <MessageIcon size={26} />
        {t("title")}
      </h2>
      <p className={hint}>{t("notChecked")}</p>
      <ul className="flex flex-col gap-3">{posts.slice(0, FIRST).map(item)}</ul>
      {posts.length > FIRST && (
        <details>
          <summary className="min-h-tap cursor-pointer py-2 text-jaga-teal-ink underline">
            {t("more", { count: posts.length - FIRST })}
          </summary>
          <ul className="flex flex-col gap-3">{posts.slice(FIRST).map(item)}</ul>
        </details>
      )}
    </section>
  );
}
