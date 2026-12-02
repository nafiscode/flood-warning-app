"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { buttonPrimary, buttonSecondary, card, hint } from "@/lib/ui";
import { isStaleBuild, problemCode, reloadOnce } from "@/lib/page-error";

/**
 * When a page breaks (the owner saw Next.js's bare "This page couldn't load" on the map, 2 Dec
 * 2026). This screen sits inside the layout, so the header and the hotline bar stay on screen
 * (safety rule 4), and it offers SOS as well as a reload (safety rule 1).
 *
 * A page that failed only because a newer deploy replaced its files reloads itself, once.
 * Otherwise the problem code is shown, small, so a screenshot says what went wrong.
 */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("pageError");
  const stale = isStaleBuild(error);

  useEffect(() => {
    console.error(error);
    if (stale && reloadOnce()) window.location.reload();
  }, [error, stale]);

  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 p-4">
      <section role="alert" className={card}>
        <h1 className="text-xl font-bold text-jaga-ink">{t("title")}</h1>
        <p className="text-jaga-text">{t("body")}</p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={buttonSecondary}
            onClick={() => {
              // A broken download needs the whole page fetched again; anything else, a re-render.
              if (stale) window.location.reload();
              else reset();
            }}
          >
            {t("reload")}
          </button>
          <Link
            href="/sos"
            prefetch={false}
            className={`${buttonPrimary} bg-sos text-sos-fg`}
            data-page-error-sos="true"
          >
            {t("sos")}
          </Link>
        </div>
        <p className={`${hint} break-all`} data-page-error-code="true">
          {t("code", { code: problemCode(error) })}
        </p>
      </section>
    </div>
  );
}
