import { useLocale, useTranslations } from "next-intl";
import { DropIcon } from "@/components/icons";
import type { DamsTally } from "@/lib/map-console";
import { localName } from "@/lib/places";
import { hint } from "@/lib/ui";

/**
 * The reservoirs on the monitoring card (the owner, 8 Dec 2026: on a phone "I can see only about
 * River gauges, while on the laptop view already warn about the Dam status").
 *
 * The laptop's dam readout is not drawn on a phone, and the card's one headline goes to whatever
 * leads, which a rising river nearly always does. This is that readout's answer, from the same
 * count and in the same words, so the two screens cannot disagree. Drawn only when a reservoir is
 * worth a look: with none, nothing is said, which is not the same as saying all is well.
 *
 * Measurements, not a level: no alert colour and no level icon (safety rule 2). The reading's own
 * time goes with it, and "not updated" when it is old (safety rules 3 and 8).
 */
export function MonitoringDams({ dams, time }: { dams: DamsTally; time: (iso: string) => string }) {
  const t = useTranslations("map.console.dam");
  const locale = useLocale();
  if (dams.watch === 0) return null;

  const mine = dams.mine;
  const said = mine
    ? [
        mine.percentFull !== null ? t("full", { percent: Math.round(mine.percentFull) }) : null,
        (mine.spilledCms ?? 0) > 0
          ? t("spillingOne")
          : mine.percentFull !== null &&
              mine.normalMark !== null &&
              mine.percentFull / 100 > mine.normalMark
            ? t("aboveNormalOne")
            : t("gradedOne"),
        dams.others > 0 ? t("others", { count: dams.others }) : null,
      ]
    : [
        dams.spilling > 0 ? t("spilling", { count: dams.spilling }) : null,
        dams.aboveNormal > 0 ? t("aboveNormal", { count: dams.aboveNormal }) : null,
        dams.graded > 0 ? t("graded", { count: dams.graded }) : null,
      ];
  const at = mine ? mine.observedAt : dams.newestAt;
  const stale = mine ? mine.stale : !dams.live;

  return (
    <div data-monitoring-dams={dams.watch} className="flex items-start gap-2">
      <DropIcon size={22} aria-hidden="true" className="mt-1 shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-body text-jaga-ink">
          <span className="font-bold">
            {mine ? localName(mine.dam.name, locale) : t("label")}
          </span>
          {" · "}
          {said.filter(Boolean).join(" · ")}
        </p>
        <p className={hint}>
          {[at ? time(at) : t("noReading"), stale ? t("stale") : null].filter(Boolean).join(" · ")}
        </p>
      </div>
    </div>
  );
}
