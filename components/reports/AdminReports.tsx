"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { WaveIcon } from "@/components/icons";
import { reportsMapHref } from "@/components/reports/ReportsNear";
import { Link } from "@/i18n/navigation";
import { pickName } from "@/lib/area";
import type { TambonReports } from "@/lib/flood-reports";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { useMyRole } from "@/lib/use-public";
import { buttonSecondary, card, hint } from "@/lib/ui";

/**
 * Flood reports, for an admin on the home screen (the owner, 4 Dec 2026): how many wait for a
 * check, the way to the page where they are accepted, and every tambon where a report stands now
 * with a link to it on the map. Counts only, like the public list; who sent what stays on the
 * moderation page. Shown to admins alone, and drawn from what it is given.
 */
export function AdminReportsView({
  pending,
  tambons,
}: {
  /** Null while it is being read, or when it could not be. */
  pending: number | null;
  tambons: TambonReports[];
}) {
  const t = useTranslations("reportsNear.admin");
  const tReport = useTranslations("report");
  const locale = useLocale();
  const format = useFormatter();
  return (
    <section className={card} data-admin-reports={pending ?? "unknown"}>
      <h2 className="flex items-start gap-3 text-h3 font-bold text-jaga-ink">
        <WaveIcon size={30} aria-hidden="true" className="mt-0.5 shrink-0" />
        {t("title")}
      </h2>
      <p className="font-medium" data-admin-reports-pending={pending ?? "unknown"}>
        {pending === null
          ? t("unknown")
          : pending === 0
            ? t("none")
            : t("waiting", { count: pending })}
      </p>
      <Link
        href="/admin/moderation"
        prefetch={false}
        className={`${buttonSecondary} self-start`}
        data-admin-reports-open="true"
      >
        {t("open")}
      </Link>
      <p className={hint}>{t("note")}</p>
      {tambons.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className={`${hint} font-bold`}>{t("standing")}</h3>
          <ul className="flex flex-col gap-3">
            {tambons.map((r) => (
              <li
                key={r.tambon}
                className="flex flex-col gap-1 border-t border-jaga-line pt-3 first:border-t-0 first:pt-0"
                data-admin-reports-tambon={r.tambon}
              >
                <p className="font-bold">
                  {pickName(locale, r.nameTh, r.nameEn)} ·{" "}
                  {pickName(locale, r.districtTh, r.districtEn)}
                </p>
                <p className={hint}>
                  {t("line", {
                    reports: r.reports,
                    people: r.people,
                    time: format.dateTime(new Date(r.latestAt), BANGKOK_DATE_TIME),
                  })}
                  {r.deepest ? ` · ${tReport(`depths.${r.deepest}`)}` : ""}
                </p>
                <Link
                  href={reportsMapHref(r)}
                  prefetch={false}
                  className="inline-flex min-h-tap items-center self-start font-medium underline"
                >
                  {t("seeMap")}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The live card: nothing at all for anyone who is not an admin, and nothing asked of the server. */
export function AdminReports({ tambons }: { tambons: TambonReports[] | null }) {
  const role = useMyRole();
  const admin = role === "admin" || role === "super_admin";
  const [pending, setPending] = useState<number | null>(null);

  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    fetch("/api/me/admin-reports", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ pending: number }>) : null))
      .then(
        (body) => {
          if (!cancelled && body && typeof body.pending === "number") setPending(body.pending);
        },
        () => {},
      );
    return () => {
      cancelled = true;
    };
  }, [admin]);

  if (!admin) return null;
  return <AdminReportsView pending={pending} tambons={tambons ?? []} />;
}
