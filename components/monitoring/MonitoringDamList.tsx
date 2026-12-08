import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DropIcon } from "@/components/icons";
import type { Dam } from "@/lib/dam";
import { damConcerns, damTally, type DamContext } from "@/lib/map-console";
import { localName } from "@/lib/places";
import { hint } from "@/lib/ui";

/**
 * The reservoirs worth a look, in the opened monitoring detail (the owner, 8 Dec 2026: the card
 * said a reservoir was worth watching, and the detail behind it said nothing about any).
 *
 * The same reservoirs, in the same order, as the card's own line counts (`damConcerns`), so the
 * two can never disagree. Each says what it is doing in the dam card's own words, why (the rules
 * it met), its storage and release, and when it was read, with "not updated" when that is old
 * (safety rules 3 and 8). Measurements only: no alert colour and no level icon (safety rule 2).
 * With none worth a look, nothing is drawn.
 */
export function MonitoringDamList({
  dams,
  context,
  time,
  linkFor,
}: {
  dams: readonly Dam[];
  context?: DamContext;
  time: (iso: string) => string;
  /** The way to the reservoir's full card: a link from the home screen, a button on the map. */
  linkFor?: (dam: Dam) => ReactNode;
}) {
  const t = useTranslations("monitoring.detail");
  const tDam = useTranslations("dam");
  const tConsole = useTranslations("map.console.dam");
  const tCard = useTranslations("monitoring.dam");
  const locale = useLocale();
  const format = useFormatter();
  const concerns = damConcerns(dams, context);
  if (concerns.length === 0) return null;

  return (
    <section className="flex flex-col gap-3" data-monitoring-part="dams">
      <h3 className="text-h3 font-bold text-jaga-ink">{t("reservoirs")}</h3>
      <p className={hint}>{tCard("who")}</p>
      <ul className="flex flex-col gap-4">
        {concerns.map((dam) => {
          const tally = damTally(dam)!;
          const signal = dam.signal;
          const doing =
            (tally.spilledCms ?? 0) > 0
              ? tConsole("spillingOne")
              : tally.percentFull !== null &&
                  tally.normalMark !== null &&
                  tally.percentFull / 100 > tally.normalMark
                ? tConsole("aboveNormalOne")
                : tDam(`grade.${signal?.grade ?? "unknown"}`);
          const figures = [
            tally.percentFull !== null
              ? tConsole("full", { percent: Math.round(tally.percentFull) })
              : null,
            tally.outflowCms !== null
              ? tConsole("out", {
                  value: format.number(tally.outflowCms, { maximumFractionDigits: 0 }),
                })
              : tConsole("outUnknown"),
          ].filter(Boolean);
          return (
            <li
              key={dam.code}
              data-monitoring-dam-item={dam.code}
              className="flex items-start gap-2"
            >
              <DropIcon size={22} aria-hidden="true" className="mt-1 shrink-0" />
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-body font-bold text-jaga-ink">{localName(dam.name, locale)}</p>
                <p className="text-body text-jaga-ink">{doing}</p>
                {(signal?.reasons ?? []).map((reason) => (
                  <p key={reason} className="text-body text-jaga-ink">
                    {tDam(`reason.${reason}`, { hours: signal?.riseWindowH ?? 6 })}
                  </p>
                ))}
                <p className="text-body text-jaga-ink">{figures.join(" · ")}</p>
                <p className={hint}>
                  {[
                    tally.observedAt ? time(tally.observedAt) : tConsole("noReading"),
                    tally.stale ? tConsole("stale") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {linkFor?.(dam)}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
