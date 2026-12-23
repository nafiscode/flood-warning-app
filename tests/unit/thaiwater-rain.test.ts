import { describe, expect, it, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/public/gauges/rain/route";
import { GET as modelGET } from "@/app/api/public/weather/now/route";
import { nearbyThaiWaterRain, parseThaiWaterRain, thaiRainStamp } from "@/lib/thaiwater-rain";

const now = Date.parse("2026-12-01T12:00:00Z");
const point = { lat: 6.87, lon: 101.25, code: "T.1" };
const row = {
  rain_24h: 65.4,
  rain_1h: 5.2,
  rainfall_datetime: "2026-12-01 18:00",
  station: {
    id: 1,
    tele_station_oldcode: "T.1",
    tele_station_lat: 6.87,
    tele_station_long: 101.25,
    tele_station_name: { en: "Fixture station", th: "Fixture station" },
  },
  agency: { agency_shortname: { en: "HII" } },
};
const body = (rows: unknown[]) => ({ result: "OK", data: rows });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("observed ThaiWater rain evidence", () => {
  it("parses Thailand timestamps, exact code and no invented amount", () => {
    expect(thaiRainStamp(row.rainfall_datetime)).toBe("2026-12-01T11:00:00.000Z");
    expect(thaiRainStamp("2026-02-31 18:00")).toBeNull();
    const rows = parseThaiWaterRain(
      body([
        row,
        {
          ...row,
          station: { ...row.station, id: 2, tele_station_oldcode: "T.2", tele_station_lat: 6.88 },
          rain_1h: null,
          rain_24h: 0,
        },
      ]),
    );
    expect(nearbyThaiWaterRain(rows, point, now)).toMatchObject([
      { exact: true, rain1h: 5.2, rain24h: 65.4 },
      { exact: false, rain1h: null, rain24h: 0 },
    ]);
    expect(parseThaiWaterRain(body([{ ...row, rain_1h: -1, rain_24h: null }]))).toEqual([]);
    expect(nearbyThaiWaterRain(rows, point, now + 4 * 3600_000)).toEqual([]);
  });
  it("returns sanitized nearby rows only from fixed public URLs with partial coverage", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const far = { ...row, station: { ...row.station, id: 3, tele_station_lat: 7.8 } };
    const get = vi.fn(async (url: string) =>
      url.includes("province_code=96")
        ? Response.json(body([row, far]))
        : new Response(null, { status: 503 }),
    );
    vi.stubGlobal("fetch", get);
    const answer = await GET(
      new NextRequest("https://test.invalid/api/public/gauges/rain?lat=6.87&lon=101.25&code=T.1"),
    );
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({
      checkedProvinces: 1,
      stations: [{ id: "1", exact: true, rain1h: 5.2, rain24h: 65.4 }],
    });
    expect(get).toHaveBeenCalledTimes(4);
    expect(
      get.mock.calls.every(([url]) =>
        url.startsWith("https://api-v3.thaiwater.net/api/v1/thaiwater30/provinces/rain24?"),
      ),
    ).toBe(true);
  });
  it("rejects invalid coordinate without external requests", async () => {
    const get = vi.fn();
    vi.stubGlobal("fetch", get);
    expect(
      (await GET(new NextRequest("https://test.invalid/api/public/gauges/rain?lat=0&lon=101.25")))
        .status,
    ).toBe(400);
    expect(get).not.toHaveBeenCalled();
  });
  it("weather route returns model interval and grid metadata from a synthetic fresh answer", async () => {
    const get = vi.fn(async () =>
      Response.json({
        latitude: 6.87,
        longitude: 101.25,
        utc_offset_seconds: 0,
        current_units: { precipitation: "mm" },
        current: {
          weather_code: 63,
          is_day: 1,
          precipitation: 2.1,
          interval: 900,
          time: "2026-12-01T11:45",
        },
      }),
    );
    vi.stubGlobal("fetch", get);
    const response = await modelGET(
      new NextRequest("https://test.invalid/api/public/weather/now?at=6.87,101.25"),
    );
    expect(await response.json()).toMatchObject({
      points: [{ code: 63, model: { mm: 2.1, intervalSeconds: 900, at: "2026-12-01T11:45Z" } }],
    });
  });
});
