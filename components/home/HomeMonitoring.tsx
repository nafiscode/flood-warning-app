"use client";

import { useFormatter, useLocale } from "next-intl";
import { localName } from "@/lib/places";
import type { Dam } from "@/lib/dam";
import type { TambonReports } from "@/lib/flood-reports";
import { monitoring, type Feed, type Point } from "@/lib/monitoring";
import { useKeptRain } from "@/lib/use-rain";
import { litHref } from "@/lib/map-focus";
import { GAUGES_SUMMARY_URL, type GaugeSummary } from "@/lib/map-data";
import { useFetched } from "@/lib/use-public";
import { handBack, reveal } from "@/lib/reveal";
import { BANGKOK_DATE_TIME } from "@/lib/time";
import { MonitoringCard } from "@/components/monitoring/MonitoringCard";
import { MonitoringDetail } from "@/components/monitoring/MonitoringDetail";
import { Link } from "@/i18n/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";

/**
 * The live monitoring on the home screen (the owner, 17 Oct 2026): one card with the status in a
 * line, and the same detail the map's band holds behind a tap.
 *
 * The one thing it asks for that the home screen did not already have is the gauge counts, and
 * those come from the small counts-and-points answer rather than the whole station list, after
 * the page has gone quiet: the hero, the checklist and the SOS button must never wait behind a
 * background figure on a slow phone.
 *
 * The detail leaves out the person's own level, which the hero already carries a few inches
 * above: a second copy of the same badge would only invite a reader to wonder which is current.
 */
export type HomeMonitoringProps = {
  /** The person's own tambon codes: their area and their watched places. */
  myCodes: string[];
  /** Every reservoir, for the card's own dam line, and those on the person's river. */
  dams: Dam[];
  damsOnPath: string[];
  /** Their own area as a point, for the rivers' distance filter. */
  myPoint: Point | null;
  /** The dam the home screen already picked, and whether it is on the person's own river. */
  dam: Dam | null;
  damsState: Feed<Dam>["state"];
  onMyRiver: boolean;
  /** The tambon of theirs the dam's river runs through, named. */
  damTambon: string | null;
  reports: readonly TambonReports[] | null;
  reportsState: Feed<readonly TambonReports[]>["state"];
  now: number;
};

export function HomeMonitoring(props: HomeMonitoringProps) {
  const locale = useLocale();
  const format = useFormatter();
  const tMonitoring = useTranslations("monitoring");
  const tDam = useTranslations("dam");
  const [open, setOpen] = useState(false);
  const gauges = useFetched<GaugeSummary>(GAUGES_SUMMARY_URL, { afterIdle: true });
  const rain = useKeptRain(props.now);

  const summary = monitoring({
    now: props.now,
    myCodes: props.myCodes,
    myPoint: props.myPoint,
    narrowed: false,
    gauges: { state: gauges.state, data: gauges.data?.gauges ?? null },
    dam: { state: props.damsState, data: props.dam },
    onMyRiver: props.onMyRiver,
    reports: { state: props.reportsState, data: props.reports },
    rain: { state: rain.state, data: rain.data },
  });

  const time = (iso: string) => format.dateTime(new Date(iso), BANGKOK_DATE_TIME);
  /* Shut from the foot of the detail, and back up to the card that opened it (the owner, 17 Oct). */
  const hide = () => {
    setOpen(false);
    handBack('[data-monitoring-card="home"] [data-monitoring-open]');
    reveal(() => document.querySelector<HTMLElement>('[data-monitoring-card="home"]'), {
      mark: false,
      focus: false,
    });
  };
  const damName = props.dam ? localName(props.dam.name, locale) : null;
  const damContext = {
    onPath: new Set(props.damsOnPath),
    places: props.myPoint ? [props.myPoint] : [],
  };

  return (
    <MonitoringCard
      summary={summary}
      time={time}
      open={open}
      onToggle={() => setOpen((was) => !was)}
      place="home"
      dams={props.dams}
      damContext={damContext}
      detail={
        <MonitoringDetail
          summary={summary}
          scopeWords={{ myPlace: rain.place?.name ?? null }}
          damName={damName}
          damTambon={props.damTambon}
          rainPlace={rain.place?.name ?? null}
          time={time}
          place="home"
          now={props.now}
          onHide={hide}
          gauges={gauges.data?.gauges ?? null}
          gaugeScope={
            props.myPoint ? tMonitoring("scope.nearMe") : tMonitoring("scope.fourProvinces")
          }
          weather={rain.weather}
          dam={props.dam}
          dams={props.dams}
          damContext={damContext}
          /* The dam's code travels in the address, so the map opens with its card showing. */
          damLinkFor={(dam) => (
            <Link
              href={{ pathname: "/map", query: { dam: dam.code } }}
              prefetch={false}
              data-monitoring-dam-link={dam.code}
              className="inline-flex min-h-tap items-center self-start underline"
            >
              {tDam("legend.open", { dam: localName(dam.name, locale) })}
            </Link>
          )}
          /*
           * The home screen has no map of its own, so "which rivers?" is answered by the map:
           * it opens with the gauges drawn, the rising ones lit and the frame holding both them
           * and the reader's own area, so the distance between the two can be seen (the owner,
           * 19 Nov 2026).
           */
          risingLink={
            <Link
              href={litHref("rising")}
              data-monitoring-rising-link="home"
              className="inline-flex min-h-tap items-center self-start underline"
            >
              {tMonitoring("gauges.seeOnMap")}
            </Link>
          }
        />
      }
    />
  );
}
