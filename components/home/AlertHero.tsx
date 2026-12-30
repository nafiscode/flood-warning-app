import { PublicGaugeReason } from "@/components/alerts/PublicGaugeReason";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AlertBadge } from "@/components/alerts/AlertBadge";
import { AlertBand } from "@/components/alerts/AlertBand";
import { DrillMark } from "@/components/alerts/DrillMark";
import { ClockIcon } from "@/components/icons";
import type { AlertLevel } from "@/lib/brand/tokens";
import { alertWords, type AreaStatus, type PublicAlert } from "@/lib/public-status";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { hint } from "@/lib/ui";
import { fallingForAlert, metres, type ZoneFalling } from "@/lib/water-falling";

/** "unknown": the status couldn't be loaded. Like "notInService", it is not a level. */
export type HeroStatus = AreaStatus | { kind: "unknown" };

const LEVEL_BORDER: Record<AlertLevel, string> = {
  normal: "border-alert-normal",
  watch: "border-alert-watch",
  warning: "border-alert-warning",
  evacuate: "border-alert-evacuate",
  return: "border-alert-return",
};

type Props = {
  status: HeroStatus;
  /** The area's name and the "change" control, shown above the level. */
  area: ReactNode;
  /** The tambon's name as the alert's text writes it; "your area" is said when it is not given. */
  areaName?: string;
  now: number;
  /** Shown under an "unknown" status. */
  onRetry?: () => void;
  /**
   * Every zone whose river is falling, straight from the status payload. The card picks the one
   * behind this alert itself, so no caller has to know which basin the reader is in.
   */
  falling?: ZoneFalling[];
};

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className={hint}>{term}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/**
 * Everything an alert says beyond its badge: what to do, the reviewed text, the expected times
 * as ranges, the reason, the issuer, when it was issued and when it will be updated next (safety
 * rule 3). The hero shows it for the person's own area; a watched place shows the same thing
 * behind a tap, so an alert for Mum's village is never only a coloured badge.
 *
 * The text names the one place it is shown for (`areaName`), not the alert's whole area: a list
 * of hundreds of other tambons tells the reader nothing about their own (the owner, 14 Oct).
 */
export function AlertDetails({
  alert,
  areaName,
  falling,
}: {
  alert: PublicAlert;
  areaName?: string;
  falling?: ZoneFalling[];
}) {
  const t = useTranslations("home");
  const tAlert = useTranslations("alert");
  const locale = useLocale();
  const format = useFormatter();
  const time = (iso: string) => format.dateTime(new Date(iso), BANGKOK_DATE_TIME);
  const range = (r: [string, string]) => t("range", { from: time(r[0]), to: time(r[1]) });
  const text = alertWords(alert.messages, locale, areaName || tAlert("yourArea"));
  // The river behind this alert, if it is on its way down. Never shown on the all-clear itself:
  // that one already says the water has gone.
  const down = alert.level === "return" ? null : fallingForAlert(falling, alert.tambons);
  return (
    <>
      {/*
        First, before anything else: a drill says so. The level's own "what to do" line is an
        instruction ("move to higher ground now"), so a drill does not get one at all - its
        badge still shows the level, and its words say what the real one would have asked.
      */}
      {alert.drill ? (
        <DrillMark why />
      ) : (
        <p className="text-h3 font-bold">{tAlert(`summary.${alert.level}`)}</p>
      )}
      {text !== "" && <p lang={alert.messages[locale] ? locale : "th"}>{text}</p>}
      {/*
        The water is going down. It is grey like the stale marker and carries no level colour,
        because it is not a level and must never read as an all-clear: the line right under it
        says the alert still stands (safety rule 3).
      */}
      {down && (
        <div
          className="flex flex-col gap-1 rounded-xl border-2 border-alert-stale bg-jaga-ground p-3"
          data-falling={down.gauge}
        >
          <p className="font-bold">
            {tAlert("falling.line", {
              gauge: down.gauge,
              drop: metres(down.drop),
              since: time(down.since),
            })}
          </p>
          <p className={hint}>{tAlert("falling.note")}</p>
          <p className={hint}>
            {tAlert("falling.at", { level: metres(down.value), time: time(down.observedAt) })}
          </p>
        </div>
      )}
      {(alert.onset || alert.returnWindow) && (
        <div className="flex flex-col gap-2 rounded-xl bg-jaga-ground p-3" data-estimate="true">
          <dl className="flex flex-col gap-2">
            {alert.onset && <Row term={t("onset")}>{range(alert.onset)}</Row>}
            {alert.returnWindow && <Row term={t("returnWindow")}>{range(alert.returnWindow)}</Row>}
          </dl>
          <p className={hint}>{t("estimate")}</p>
        </div>
      )}
      <dl className="flex flex-col gap-2">
        <Row term={t("reason")}>
          <PublicGaugeReason alert={alert} />
        </Row>
        <Row term={t("issuedBy")}>{t(alert.auto ? "issuerAuto" : "issuer")}</Row>
        {alert.source && <Row term={t("source")}>{alert.source}</Row>}
        <div className="grid grid-cols-2 gap-2">
          <Row term={t("issued")}>{time(alert.issuedAt)}</Row>
          <Row term={t("nextUpdate")}>{time(alert.nextUpdateAt)}</Row>
        </div>
      </dl>
    </>
  );
}

/**
 * The hero of the home screen (spec 4.1): the level for the person's tambon with everything
 * safety rule 3 asks for: level, area, issuer, issue time, reason and next update. A late alert
 * keeps its level and gets the grey marker beside it. The two states that are not levels ("not
 * in service yet", "couldn't load") are grey cards without any level badge or color.
 */
export function AlertHero({ status, area, areaName, now, onRetry, falling }: Props) {
  const t = useTranslations("home");
  const tAlert = useTranslations("alert");

  if (status.kind === "notInService" || status.kind === "unknown") {
    const unknown = status.kind === "unknown";
    return (
      <section
        data-hero={status.kind}
        className="flex flex-col gap-3 rounded-2xl border-2 border-alert-stale bg-jaga-surface p-5"
      >
        {area}
        <h2 className="flex items-center gap-2 text-h3 font-bold text-jaga-text">
          <ClockIcon size={28} />
          {unknown ? t("status.unavailableTitle") : t("notInService.title")}
        </h2>
        <p>{unknown ? t("status.unavailableBody") : t("notInService.body")}</p>
        {!unknown && <p className="font-bold">{t("notInService.emergency")}</p>}
        {unknown && onRetry && (
          <button type="button" onClick={onRetry} className="min-h-tap self-start underline">
            {t("status.retry")}
          </button>
        )}
      </section>
    );
  }

  if (status.kind === "normal") {
    return (
      <section
        data-hero="normal"
        className={`flex flex-col gap-3 rounded-2xl border-4 bg-jaga-surface p-5 ${LEVEL_BORDER.normal}`}
      >
        {area}
        <AlertBadge level="normal" size="hero" />
        <p className="text-h3 font-bold">{tAlert("summary.normal")}</p>
        <p>{t("normalBody")}</p>
      </section>
    );
  }

  /*
   * An alert in force leads with a solid band of its level's colour, not a badge on a white card
   * (the owner, 5 Dec 2026: "too plain, people can neglect"). The card body carries a wash of the
   * same colour, so the whole card belongs to the alert rather than looking like every other card
   * on the screen. `normal` above keeps its quiet badge on white on purpose: the calm state must
   * not look like the ones that ask a reader to do something.
   */
  const { alert } = status;
  return (
    <section
      data-hero="alert"
      data-hero-level={alert.level}
      className={`flex flex-col overflow-hidden rounded-2xl border-4 bg-jaga-surface ${LEVEL_BORDER[alert.level]}`}
    >
      <AlertBand
        level={alert.level}
        nextUpdateAt={new Date(alert.nextUpdateAt)}
        now={new Date(now)}
      />
      <div className="flex flex-col gap-3 p-5">
        {area}
        <AlertDetails alert={alert} areaName={areaName} falling={falling} />
      </div>
    </section>
  );
}
