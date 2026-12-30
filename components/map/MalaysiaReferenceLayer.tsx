"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import type { MalaysiaPoint } from "@/lib/malaysia-live";
import { OPEN_DATA_LICENSE, REGIONS, jpsLinks } from "@/lib/malaysia-reference";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { buttonQuiet, card, hint } from "@/lib/ui";

const linkClass = "inline-flex min-h-12 items-center underline";

/** The hollow ring the map draws, in the map's ink: no status colour. */
function Ring() {
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 rounded-full border-[2.5px] border-current"
    />
  );
}

/** How long to wait for the first answer before saying there is no data (the source has 6 s). */
const FIRST_ANSWER_MS = 8_000;

/**
 * The switch for the Malaysian river layer, and what it says when on. With no live reading it says
 * so and points at the official sources: it never shows an old value or a remembered mark.
 */
export function MalaysiaSwitch({
  on,
  answered = true,
  count,
  onToggle,
  chipClass,
}: {
  on: boolean;
  /** False until the route has answered once. */
  answered?: boolean;
  count: number;
  onToggle: (on: boolean) => void;
  chipClass: string;
}) {
  const t = useTranslations("map.malaysia");
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setWaited(true), FIRST_ANSWER_MS);
    return () => {
      window.clearTimeout(timer);
      setWaited(false);
    };
  }, [on]);
  return (
    <div className="flex flex-col gap-1" data-malaysia-switch="true">
      <button
        type="button"
        aria-pressed={on}
        data-malaysia-toggle={on ? "on" : "off"}
        onClick={() => onToggle(!on)}
        className={`${chipClass} items-center gap-2`}
      >
        <Ring />
        {t("show")}
      </button>
      <span className={hint}>{t("note")}</span>
      {on && count > 0 && (
        <span className={hint} data-malaysia-state="live">
          {t("count", { count })} {t("source")}
        </span>
      )}
      {on && count === 0 && (answered || waited) && (
        <div role="status" data-malaysia-state="unavailable" className="flex flex-col gap-1">
          <p className="font-medium">{t("unavailable")}</p>
          <p className={hint}>{t("unavailableNote")}</p>
          <ul className="flex flex-col">
            {REGIONS.map((region) => (
              <li key={region}>
                <a
                  className={linkClass}
                  href={jpsLinks(region)[0][0]}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("link", { state: t(`state.${region}`) })}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The pop-up on the mark itself: on a phone the card opens below the fold. */
export function MalaysiaPeek({ point, onMore }: { point: MalaysiaPoint; onMore: () => void }) {
  const t = useTranslations("map.malaysia");
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-1 text-jaga-text" data-peek="malaysia">
      <p className="text-small text-jaga-text-2">
        {t("place", { state: t(`state.${point.region}`) })}
      </p>
      <p className="font-bold">{point.name}</p>
      <p className="text-small">
        {t("level", { metres: format.number(point.metres, { maximumFractionDigits: 2 }) })}
      </p>
      <p className="text-small">
        {t("observed", { time: format.dateTime(new Date(point.observedAt), BANGKOK_DATE_TIME) })}
      </p>
      <button type="button" onClick={onMore} className={buttonQuiet}>
        {t("more")}
      </button>
    </div>
  );
}

/** What a tap on a Malaysian mark opens. Only ever given a reading that is still live. */
export function MalaysiaCard({ point }: { point: MalaysiaPoint }) {
  const t = useTranslations("map.malaysia");
  const format = useFormatter();
  return (
    <section className={card} data-selected="malaysia">
      <h2 className="flex items-center gap-2 font-semibold">
        <Ring />
        {point.name}
      </h2>
      <p>{t("place", { state: t(`state.${point.region}`) })}</p>
      <p>{t("kind")}</p>
      <p className="font-medium">
        {t("level", { metres: format.number(point.metres, { maximumFractionDigits: 2 }) })}
      </p>
      <p>
        {t("observed", { time: format.dateTime(new Date(point.observedAt), BANGKOK_DATE_TIME) })}
      </p>
      <p className={hint}>{t("fresh")}</p>
      <p className={hint}>{t("note")}</p>
      <p className={hint}>{t("source")}</p>
      <a className={linkClass} href={OPEN_DATA_LICENSE} target="_blank" rel="noreferrer">
        {t("licence")}
      </a>
    </section>
  );
}
