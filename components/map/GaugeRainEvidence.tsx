"use client";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { OpenMeteoAttribution } from "@/components/OpenMeteoAttribution";
import { modelRain, type PointWeather } from "@/lib/place-rain";
import { gaugeRainId, nearbyGaugeRainStations } from "@/lib/gauge-rain";
import { nearbyThaiWaterRain, type RainStation } from "@/lib/thaiwater-rain";
import { stationName, type TmdStation } from "@/lib/tmd-stations";
import { useFetched } from "@/lib/use-public";
import { usePlaceWeather } from "./PlaceRain";

const BANGKOK = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Bangkok",
} as const;

export function GaugeRainEvidenceView({
  name,
  point,
  stations,
  official = [],
  checkedProvinces = 0,
  officialLoading = false,
  code,
  lat,
  lon,
  now,
}: {
  name: string;
  point?: PointWeather;
  stations: TmdStation[];
  official?: RainStation[];
  checkedProvinces?: number;
  officialLoading?: boolean;
  code?: string | null;
  lat: number;
  lon: number;
  now: number;
}) {
  const t = useTranslations("gaugeRain");
  const locale = useLocale();
  const format = useFormatter();
  const current = modelRain(point, now);
  const measured = nearbyGaugeRainStations(stations, { lat, lon }, now);
  const thaiWater = nearbyThaiWaterRain(official, { lat, lon, code }, now);
  const loc = (v: { th: string; en: string }) =>
    v[locale === "th" ? "th" : "en"] || v.th || v.en || "-";
  const amount = (v: number | null) => (v === null ? t("notReported") : v.toFixed(1));
  const time = (iso: string) => format.dateTime(new Date(iso), BANGKOK);
  return (
    <section
      className="rounded-xl border border-jaga-line bg-jaga-surface p-4 flex flex-col gap-3"
      data-gauge-rain-evidence
    >
      <h3 className="font-bold text-jaga-ink">
        {t("title")} / {name}
      </h3>
      <div>
        <h4 className="font-bold">{t("point")}</h4>
        <p>
          {current
            ? t("amount", {
                mm: current.mm.toFixed(1),
                minutes: current.intervalSeconds / 60,
                time: time(current.at),
              })
            : t("modelUnavailable")}
        </p>
        <p className="text-small text-jaga-text-2">{t("modelNote")}</p>
        <OpenMeteoAttribution />
      </div>
      <div>
        <h4 className="font-bold">{t("thaiWater")}</h4>
        {officialLoading ? (
          <p>{t("thaiWaterChecking")}</p>
        ) : thaiWater.length ? (
          <ul className="flex flex-col gap-2">
            {thaiWater.map((s) => (
              <li key={s.id} className="border-b border-jaga-line pb-2" data-thaiwater-observation>
                <p>
                  {t("thaiWaterRow", {
                    name: loc(s.name),
                    agency: loc(s.agency),
                    distance: s.distanceKm.toFixed(1),
                    time: time(s.at),
                  })}
                </p>
                {s.exact && <p className="text-small font-bold">{t("thaiWaterExact")}</p>}
                <p>
                  {t("thaiWaterAmounts", { rain1: amount(s.rain1h), rain24: amount(s.rain24h) })}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("thaiWaterUnavailable")}</p>
        )}
        {!officialLoading && (
          <p className="text-small text-jaga-text-2">
            {t("thaiWaterCoverage", { count: checkedProvinces })}
          </p>
        )}
        <p className="text-small text-jaga-text-2">{t("thaiWaterNote")}</p>
      </div>
      <div>
        <h4 className="font-bold">{t("station")}</h4>
        {measured.length ? (
          <ul>
            {measured.map((s) => (
              <li key={s.id}>
                {t("stationRow", {
                  name: stationName(s, locale),
                  mm: s.rain24hMm!.toFixed(1),
                  time: time(s.observedAt!),
                  km: s.distanceKm.toFixed(1),
                })}
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("stationUnavailable")}</p>
        )}
        <p className="text-small text-jaga-text-2">{t("stationNote")}</p>
      </div>
      <div className="rounded-lg bg-jaga-ground p-3" data-rain-contribution="insufficient">
        <h4 className="font-bold">{t("contribution")}</h4>
        <p className="text-small">{t("contributionNote")}</p>
      </div>
    </section>
  );
}

export function GaugeRainEvidence({
  name,
  id,
  code,
  lat,
  lon,
  now,
}: {
  name: string;
  id: string;
  code?: string | null;
  lat: number;
  lon: number;
  now: number;
}) {
  const places = useMemo(
    () => [{ id: gaugeRainId(id), lat, lon, home: false, gauge: true }],
    [id, lat, lon],
  );
  const points = usePlaceWeather(places);
  const { data } = useFetched<{ stations: TmdStation[] }>("/api/public/tmd/stations");
  const observedUrl = `/api/public/gauges/rain?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&code=${encodeURIComponent(code ?? "")}`;
  const { data: official, state: officialState } = useFetched<{
    stations: RainStation[];
    checkedProvinces: number;
  }>(observedUrl);
  return (
    <GaugeRainEvidenceView
      name={name}
      code={code}
      official={Array.isArray(official?.stations) ? official.stations : []}
      checkedProvinces={official?.checkedProvinces ?? 0}
      officialLoading={officialState === "loading"}
      point={points[0]}
      stations={Array.isArray(data?.stations) ? data.stations : []}
      lat={lat}
      lon={lon}
      now={now}
    />
  );
}
