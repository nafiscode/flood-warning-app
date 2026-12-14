"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { AlertDetails } from "@/components/home/AlertHero";
import { AlertStatus } from "@/components/alerts/AlertStatus";
import { severity, type PublicAlert } from "@/lib/public-status";
import type { ZoneFalling } from "@/lib/water-falling";
import { buttonQuiet, hint } from "@/lib/ui";

export type PagedAlert = { alert: PublicAlert; tambons: string[] };

/** Most severe first, then the newest: the first page is the one that matters most. */
export function sortPaged(alerts: readonly PagedAlert[]): PagedAlert[] {
  return [...alerts].sort(
    (a, b) =>
      severity({ kind: "alert", alert: b.alert }) - severity({ kind: "alert", alert: a.alert }) ||
      Date.parse(b.alert.issuedAt) - Date.parse(a.alert.issuedAt),
  );
}

/**
 * Every alert in force, one at a time, under the map (the owner, 5 Dec 2026: "when there is alert,
 * it should also show somewhere under the map ... if there are more than one, the user can click
 * 1 of x or next to see more. Right now for users that are not in the zone, may only see on the
 * map, not the details of the alert").
 *
 * It is for everyone, whoever's tambon it is: an alert is public information, and a reader one
 * tambon outside it, upstream on the same river, should be able to read what it says. It gives
 * everything safety rule 3 asks for - level, area, issuer, issue time, reason, next update - by
 * using the same `AlertDetails` as the home screen's hero, so there is no second wording. A late
 * alert keeps its level and gets the grey marker beside it.
 */
export function AlertPager({
  alerts,
  tambonName,
  now,
  falling,
}: {
  alerts: readonly PagedAlert[];
  tambonName: (code: string) => string;
  now: number;
  falling?: ZoneFalling[];
}) {
  const t = useTranslations("map.alertsList");
  const [at, setAt] = useState(0);
  const list = sortPaged(alerts);
  if (list.length === 0) return null;
  const i = Math.min(at, list.length - 1);
  const { alert, tambons } = list[i]!;
  const names = tambons.map(tambonName);
  const go = (step: number) => setAt((list.length + i + step) % list.length);

  return (
    <div className="flex flex-col gap-3" data-alert-pager={list.length} data-alert-id={alert.id}>
      {list.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-alert-prev="true"
            onClick={() => go(-1)}
            className={buttonQuiet}
          >
            {t("prev")}
          </button>
          <p className="font-bold" aria-live="polite" data-alert-position="true">
            {t("position", { n: i + 1, total: list.length })}
          </p>
          <button
            type="button"
            data-alert-next="true"
            onClick={() => go(1)}
            className={buttonQuiet}
          >
            {t("next")}
          </button>
        </div>
      )}
      <AlertStatus
        level={alert.level}
        nextUpdateAt={new Date(alert.nextUpdateAt)}
        now={new Date(now)}
      />
      <AlertDetails
        alert={alert}
        areaName={
          names.length > 1 ? t("more", { name: names[0]!, count: names.length - 1 }) : names[0]
        }
        falling={falling}
      />
      <p>
        <span className={`block ${hint}`}>{t("areas")}</span>
        {names.join(", ")}
      </p>
    </div>
  );
}
