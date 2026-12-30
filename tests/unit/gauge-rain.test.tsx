import { describe, expect, it } from "vitest";
import { gaugeRainPlaces, nearbyGaugeRainStations } from "@/lib/gauge-rain";
import { rainClouds, toPointWeather, modelRain, cloudLift } from "@/lib/place-rain";
import { RainPeek } from "@/components/map/RainCard";
import { GaugeRainEvidenceView } from "@/components/map/GaugeRainEvidence";
import { renderWithIntl } from "./render";
import type { PublicAlert, PublicStatus } from "@/lib/public-status";
import type { Gauge } from "@/lib/map-data";
import type { TmdStation } from "@/lib/tmd-stations";

const now = Date.parse("2026-12-01T12:00:00Z");
const point = { lat: 6.87, lon: 101.25 };
const gauge: Gauge = {
  id: "station",
  code: "T.1",
  name: { en: "Fixture" },
  ...point,
  value: 10,
  observedAt: "2026-12-01T11:55:00Z",
  status: "above_warning",
};
const alert: PublicAlert = {
  id: "a",
  hazard: "flood",
  level: "warning",
  auto: true,
  gauge: "T.1",
  reason: "",
  messages: { th: "" },
  issuedAt: "2026-12-01T11:50:00Z",
  nextUpdateAt: "2026-12-01T14:00:00Z",
  onset: null,
  returnWindow: null,
  source: null,
  tambons: ["a"],
  release: null,
};
const status: PublicStatus = {
  generatedAt: "2026-12-01T11:58:00Z",
  inService: true,
  alerts: [alert],
};
const model = {
  latitude: 6.87,
  longitude: 101.25,
  utc_offset_seconds: 0,
  current_units: { precipitation: "mm" },
  current: {
    weather_code: 65,
    is_day: 1,
    time: "2026-12-01T11:45",
    interval: 900,
    precipitation: 2.3,
  },
};
const weather = toPointWeather([point], model);
const station: TmdStation = {
  id: "weather",
  nameTh: "Station",
  nameEn: "Station",
  provinceTh: "X",
  ...point,
  observedAt: "2026-12-01T11:00:00Z",
  rain24hMm: 12.5,
  tempC: null,
  humidity: null,
};

describe("rain over real triggering river gauges", () => {
  it("adds only active real automatic alert gauges, not manual, drill, return or old public status", () => {
    expect(gaugeRainPlaces(status, [gauge], now)).toEqual([
      { id: "gauge-rain:station", ...point, home: false, gauge: true },
    ]);
    for (const patch of [
      { auto: false },
      { drill: true },
      { level: "return" as const },
      { gauge: "wrong" },
      { hazard: "dam" },
    ]) {
      expect(
        gaugeRainPlaces({ ...status, alerts: [{ ...alert, ...patch }] }, [gauge], now),
      ).toEqual([]);
    }
    expect(gaugeRainPlaces(status, [gauge], now + 360_000)).toEqual([]);
    expect(gaugeRainPlaces({ ...status, alerts: [] }, [gauge], now)).toEqual([]);
  });
  it("draws only fresh model-positive rain, validates timestamp, amount, distance and missing units", () => {
    const places = gaugeRainPlaces(status, [gauge], now);
    expect(cloudLift({ home: false, gauge: true })).toBeGreaterThan((64 * 1.1) / 2);
    expect(rainClouds(places, weather, now)).toMatchObject([
      { id: "gauge-rain:station", gauge: true, kind: "heavy" },
    ]);
    for (const current of [
      { ...model.current, precipitation: 0 },
      { ...model.current, time: "2026-12-01T09:00" },
      { ...model.current, time: "2026-12-01T12:15" },
      { ...model.current, weather_code: 0 },
      { ...model.current, precipitation: null },
    ]) {
      expect(rainClouds(places, toPointWeather([point], { ...model, current }), now)).toEqual([]);
    }
    expect(rainClouds(places, toPointWeather([point], { ...model, latitude: 7.5 }), now)).toEqual(
      [],
    );
    expect(
      rainClouds(places, toPointWeather([point], { ...model, current_units: {} }), now),
    ).toEqual([]);
    expect(modelRain(weather[0], now + 3600_001)).toBeNull();
  });
  it("keeps only valid named station totals; dry zero is data, missing is not", () => {
    expect(
      nearbyGaugeRainStations(
        [
          station,
          { ...station, id: "far", lat: 9 },
          { ...station, id: "stale", observedAt: "2026-11-30T00:00:00Z" },
          { ...station, id: "missing", rain24hMm: null },
        ],
        point,
        now,
      ),
    ).toHaveLength(1);
    expect(nearbyGaugeRainStations([{ ...station, rain24hMm: 0 }], point, now)[0]?.rain24hMm).toBe(
      0,
    );
  });
  it("a pinned gauge rain peek stops calling old model data current", () => {
    const r = renderWithIntl(
      <RainPeek
        name="Fixture"
        kind="rain"
        gauge
        modelAt="2026-12-01T09:00Z"
        now={now}
        onMore={() => {}}
      />,
      "en",
    );
    expect(r.container.textContent).toContain("No fresh, reliable");
    expect(r.container.textContent).not.toContain("Model-estimated current rain");
  });
  it.each(["en", "th", "ms"] as const)(
    "shows distinct point model and measured station data; no causal inference in %s",
    (locale) => {
      const r = renderWithIntl(
        <GaugeRainEvidenceView
          name="Fixture"
          point={weather[0]}
          stations={[station]}
          official={[
            {
              id: "synthetic-rain",
              code: "T.1",
              name: { en: "Example", th: "Example" },
              agency: { en: "HII", th: "HII" },
              ...point,
              at: "2026-12-01T11:00:00Z",
              rain1h: 3.7,
              rain24h: 55.2,
            },
          ]}
          checkedProvinces={1}
          code="T.1"
          {...point}
          now={now}
        />,
        locale,
      );
      expect(r.container.textContent).toContain("2.3");
      expect(r.container.textContent).toContain("12.5");
      expect(r.container.textContent).toContain("3.7");
      expect(r.container.textContent).toContain("55.2");
      expect(r.container.querySelector("[data-thaiwater-observation]")).not.toBeNull();
      expect(r.container.querySelector('[data-rain-contribution="insufficient"]')).not.toBeNull();
      expect(r.container.textContent).not.toContain("gaugeRain.");
      expect(r.container.textContent).not.toContain("????");
    },
  );
});
