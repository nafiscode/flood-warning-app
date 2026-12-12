import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DualTime } from "@/components/admin/DualTime";
import { Link } from "@/i18n/navigation";
import { isAdminHere } from "@/lib/admin-guard";
import {
  readSocialFeedState,
  readSocialPosts,
  SOCIAL_STATUS,
  type AdminSocialPost,
  type SocialStatus,
} from "@/lib/admin-social";
import { SOCIAL_PROVINCES } from "@/lib/social-feed";
import {
  buttonPrimary,
  buttonSecondary,
  card,
  checkBox,
  checkRow,
  errorNotice,
  hint,
  input,
  label,
  notice,
} from "@/lib/ui";
import { addSocialPost, reviewSocialPost } from "../social-actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/social">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "adminSocial" });
  return { title: t("title") };
}

export const dynamic = "force-dynamic";

const ERRORS = ["url", "thai", "province", "save"] as const;
const DONE = ["added", "approved", "rejected", "hidden"] as const;

/**
 * The social flood feed's review page (A20, the owner 12 Dec 2026).
 *
 * Two things happen here. An admin pastes the link of a public post with their own one-line
 * summary, which is approved as it is added; and the hourly YouTube search's finds wait in
 * "pending" until an admin writes a summary for one and approves it.
 *
 * The post's own title is shown **to the admin only**, as plain text, so they can judge it; the
 * public card carries the admin's summary instead, which is what keeps a misleading title or an
 * old clip re-posted as new off the home screen (safety rule 6). Nothing here is an alert: no
 * level, no alert colour (safety rules 2 and 10).
 */
export default async function AdminSocial({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/social">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  if (!(await isAdminHere())) return null;
  const t = await getTranslations("adminSocial");
  const status: SocialStatus = SOCIAL_STATUS.find((s) => s === query.status) ?? "pending";
  const [posts, state] = await Promise.all([readSocialPosts(status), readSocialFeedState()]);
  const error = ERRORS.find((e) => e === query.error);
  const done = DONE.find((d) => d === query.done);

  /** The three boxes for the summary, used by both the add form and each review form. */
  const summaryFields = (post: AdminSocialPost | null) =>
    (["th", "ms", "en"] as const).map((lang) => (
      <div key={lang} className="flex flex-col gap-1">
        <label htmlFor={`${post?.id ?? "new"}-${lang}`} className={label}>
          {t(`summary.${lang}`)}
        </label>
        <textarea
          id={`${post?.id ?? "new"}-${lang}`}
          name={lang}
          lang={lang}
          required={lang === "th"}
          maxLength={400}
          rows={2}
          defaultValue={post?.summary[lang] ?? ""}
          className={input}
        />
      </div>
    ));

  const provinceBoxes = (post: AdminSocialPost | null) => (
    <fieldset className="flex flex-col">
      <legend className={label}>{t("provinces")}</legend>
      {SOCIAL_PROVINCES.map((code) => (
        <label key={code} className={checkRow}>
          <input
            type="checkbox"
            name="province"
            value={code}
            defaultChecked={post ? post.provinces.includes(code) : false}
            className={checkBox}
          />
          <span>{t(`province.${code}`)}</span>
        </label>
      ))}
    </fieldset>
  );

  return (
    <div className="flex flex-col gap-5" data-social={status}>
      <h1 className="text-h3 font-bold text-jaga-ink">{t("title")}</h1>
      <p className={hint}>{t("intro")}</p>
      <p className={errorNotice}>{t("notAnAlert")}</p>
      <p className={hint}>{t("onlyPublic")}</p>
      {!state.keySet && <p className={notice}>{t("noKey")}</p>}
      {state.lastAt && (
        <p className={hint}>
          {t("found")} <DualTime iso={state.lastAt} />
          {state.lastAdded !== null ? ` · +${state.lastAdded}` : ""}
          {state.lastOk === false ? " · " + t("error.save") : ""}
        </p>
      )}
      {done && (
        <p role="status" className={notice}>
          {t(`done.${done}`)}
        </p>
      )}
      {error && (
        <p role="alert" className={errorNotice}>
          {t(`error.${error}`)}
        </p>
      )}

      <form action={addSocialPost.bind(null, locale)} className={card} data-social-add="true">
        <h2 className="text-body font-bold">{t("new")}</h2>
        <label htmlFor="url" className={label}>
          {t("url")}
        </label>
        <input
          id="url"
          name="url"
          type="url"
          inputMode="url"
          required
          maxLength={500}
          className={input}
        />
        <p className={hint}>{t("urlHint")}</p>
        <label htmlFor="author" className={label}>
          {t("author")}
        </label>
        <input id="author" name="author" maxLength={200} className={input} />
        {provinceBoxes(null)}
        {summaryFields(null)}
        <button type="submit" className={buttonPrimary}>
          {t("add")}
        </button>
      </form>

      <nav className="flex flex-wrap gap-x-4" aria-label={t("title")}>
        {SOCIAL_STATUS.map((s) => (
          <Link
            key={s}
            href={`/admin/social?status=${s}`}
            aria-current={s === status ? "page" : undefined}
            className={`inline-flex min-h-tap items-center underline ${s === status ? "font-bold" : ""}`}
          >
            {t(s === "pending" ? "queue" : s === "approved" ? "live" : "reject")}
          </Link>
        ))}
      </nav>
      {status === "pending" && <p className={hint}>{t("queueIntro")}</p>}
      {posts.length === 0 && (
        <p className="font-medium">{t(status === "approved" ? "liveEmpty" : "queueEmpty")}</p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {posts.map((post) => (
          <article key={post.id} className={card} data-social-post={post.id}>
            <p className="font-bold text-jaga-ink">
              {t(`platform.${post.platform}`)}
              <span className={`block font-normal ${hint}`}>
                {post.author}
                {post.author ? " · " : ""}
                <DualTime iso={post.postedAt ?? post.foundAt} />
              </span>
            </p>
            {/* The poster's own words, shown as plain text and never sent to the public screen. */}
            {post.title && <p className="whitespace-pre-wrap">{post.title}</p>}
            <a
              href={post.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex min-h-tap items-center self-start break-all text-jaga-teal-ink underline"
            >
              {post.url}
            </a>
            <form
              action={reviewSocialPost.bind(null, locale)}
              className="flex flex-col gap-3 border-t border-jaga-line pt-3"
            >
              <input type="hidden" name="post" value={post.id} />
              <input type="hidden" name="from" value={status} />
              {provinceBoxes(post)}
              {summaryFields(post)}
              <button
                type="submit"
                name="to"
                value="approved"
                className={buttonPrimary}
                data-social-to="approved"
              >
                {t("approve")}
              </button>
              {status === "approved" ? (
                <button
                  type="submit"
                  name="to"
                  value="pending"
                  className={buttonSecondary}
                  formNoValidate
                  data-social-to="pending"
                >
                  {t("hide")}
                </button>
              ) : (
                <button
                  type="submit"
                  name="to"
                  value="rejected"
                  className={buttonSecondary}
                  formNoValidate
                  data-social-to="rejected"
                >
                  {t("reject")}
                </button>
              )}
            </form>
          </article>
        ))}
      </div>
    </div>
  );
}
