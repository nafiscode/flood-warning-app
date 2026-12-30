import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { MalaysiaReference } from "@/components/admin/MalaysiaReference";
import {
  malaysiaTime,
  rainReferences,
  malaysiaRegion,
  jpsLinks,
  waterReferences,
  weatherReferences,
  readMalaysiaReference,
  WATER_URL,
  WEATHER_URL,
} from "@/lib/malaysia-reference";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import ms from "@/messages/ms.json";

const now = Date.parse("2026-12-30T08:00:00Z");
const fresh = {
  station_id: "_DPMS0003",
  state: "KELANTAN",
  station_status: "ON",
  water_level_status: "ON",
  water_level_current: 8.47,
  water_level_update_datetime: "2026-12-30 15:00:00",
  water_level_warning_level: 5,
  water_level_indicator: "NORMAL",
};
const warning = {
  warning_issue: { issued: "2026-12-30T15:00:00", title_en: "Weather", title_bm: "Cuaca" },
  valid_from: "2026-12-30T15:00:00",
  valid_to: "2026-12-30T19:00:00",
  heading_en: "Rain",
  text_en: "Rain in Kelantan",
  heading_bm: "Hujan",
  text_bm: "Hujan di Kelantan",
};

describe("Malaysia references", () => {
  it("interprets source timestamps in UTC+8 and rejects impossible dates", () => {
    expect(malaysiaTime("2026-12-30 16:00:00")).toBe(now);
    for (const bad of [null, "", "2026-02-30 12:00:00", "2026-12-30 25:00:00", "2026-12-30"]) {
      expect(malaysiaTime(bad)).toBeNull();
    }
  });

  it("shows recent readings but never source threshold or severity", () => {
    const row = waterReferences([fresh], now)[1];
    expect(row).toEqual({
      id: "_DPMS0003",
      name: "Rantau Panjang",
      status: "fresh",
      observedAt: now - 3600000,
      metres: 8.47,
    });
  });

  it("withholds the real stale snapshot and never shows stale or invalid levels", () => {
    expect(
      waterReferences([{ ...fresh, water_level_update_datetime: "2024-02-23 14:45:00" }], now)[1],
    ).toMatchObject({ status: "stale", metres: null });
    for (const input of [
      null,
      [],
      [fresh, fresh],
      [{ ...fresh, water_level_update_datetime: "2026-12-30 16:01:00" }],
      [{ ...fresh, water_level_status: "OFF" }],
      [{ ...fresh, water_level_current: "8.47" }],
      [{ ...fresh, water_level_current: Infinity }],
      [{ ...fresh, state: "JOHOR" }],
    ]) {
      expect(waterReferences(input, now)[1]).toMatchObject({ status: "unavailable", metres: null });
    }
  });

  it("accepts only active, valid, geographically relevant advisories and deduplicates", () => {
    expect(weatherReferences([warning, warning], now, "ms")).toMatchObject([
      { heading: "Hujan", language: "ms" },
    ]);
    expect(
      weatherReferences(
        [
          { ...warning, valid_to: "2026-12-30T16:00:00" },
          { ...warning, valid_from: "2026-12-30T17:00:00" },
          {
            ...warning,
            warning_issue: { ...warning.warning_issue, issued: "2026-12-31T00:00:00" },
          },
          { ...warning, text_en: "Rain in Johor", text_bm: "Hujan di Johor" },
          { ...warning, valid_to: "bad" },
        ],
        now,
        "en",
      ),
    ).toEqual([]);
    expect(weatherReferences(null, now, "en")).toBeNull();
  });

  it("handles each source failure independently and requests only fixed open-data URLs", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now);
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
        if (url === WATER_URL) throw new Error("offline");
        return Response.json([warning]);
      });
      const data = await readMalaysiaReference("en", "kelantan", fetcher);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([WATER_URL, WEATHER_URL]);
      expect(data.water.every((row) => row.status === "unavailable")).toBe(true);
      expect(data.weather).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("selects only the explicitly configured stations and suppresses sentinel or stale levels", () => {
    const perlis = { ...fresh, station_id: "6602004_", state: "PERLIS", water_level_current: 7.2 };
    const kedah = { ...fresh, station_id: "K000006_", state: "KEDAH", water_level_current: 80 };
    expect(waterReferences([fresh, perlis, kedah], now, "perlis")[0]).toMatchObject({
      status: "fresh",
      metres: 7.2,
    });
    expect(waterReferences([fresh, perlis, kedah], now, "kedah")[2]).toMatchObject({
      status: "fresh",
      metres: 80,
    });
    expect(
      waterReferences([{ ...perlis, water_level_current: -9999 }], now, "perlis")[0],
    ).toMatchObject({ status: "unavailable", metres: null });
    expect(
      waterReferences([fresh, kedah], now, "perlis").every((r) => r.status === "unavailable"),
    ).toBe(true);
  });

  it("never interprets stale, missing, offline, negative or future rain as dry weather", () => {
    const rain = {
      station_id: "6504180_",
      state: "KEDAH",
      station_status: "ON",
      rainfall_status: "ON",
      rainfall_latest_1hr: 0,
      rainfall_update_datetime: "2026-12-30 15:30:00",
    };
    expect(rainReferences([rain], now, "kedah")[0]).toMatchObject({
      status: "fresh",
      millimetres: 0,
    });
    expect(
      rainReferences(
        [{ ...rain, rainfall_update_datetime: "2024-02-23 14:45:00" }],
        now,
        "kedah",
      )[0],
    ).toMatchObject({ status: "stale", millimetres: null });
    for (const bad of [
      null,
      [rain, rain],
      [{ ...rain, rainfall_latest_1hr: -9999 }],
      [{ ...rain, rainfall_status: "OFF" }],
      [{ ...rain, rainfall_update_datetime: "2026-12-30 16:01:00" }],
    ]) {
      expect(rainReferences(bad, now, "kedah")[0]).toMatchObject({
        status: "unavailable",
        millimetres: null,
      });
    }
  });

  it("uses a fixed endpoint for each state, never a user-supplied URL", async () => {
    expect(malaysiaRegion("https://untrusted.example")).toBe("kelantan");
    expect(malaysiaRegion(["perlis"])).toBe("kelantan");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]));
    await readMalaysiaReference("en", "perlis", fetcher);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.data.gov.my/flood-warning?filter=PERLIS@state",
      WEATHER_URL,
    ]);
    fetcher.mockClear();
    await readMalaysiaReference("en", "kedah", fetcher);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.data.gov.my/flood-warning?filter=KEDAH@state",
      WEATHER_URL,
    ]);
    expect(jpsLinks("perlis").every(([url]) => url.includes("PLS"))).toBe(true);
    expect(jpsLinks("kedah").every(([url]) => url.includes("KDH"))).toBe(true);
  });

  it("filters weather to the selected state and surrounding names", () => {
    const perlis = { ...warning, text_en: "Rain in Perlis", text_bm: "Hujan di Perlis" };
    const kedah = { ...warning, text_en: "Rain in Kedah", text_bm: "Hujan di Kedah" };
    expect(
      weatherReferences([warning, perlis, kedah], now, "en", "perlis")?.map((r) => r.detail),
    ).toEqual(["Rain in Perlis"]);
    expect(
      weatherReferences([warning, perlis, kedah], now, "en", "kedah")?.map((r) => r.detail),
    ).toEqual(["Rain in Kedah"]);
  });

  it("renders stale state, source links and localized caution without displaying the stale value", () => {
    for (const [locale, messages] of [
      ["en", en],
      ["th", th],
      ["ms", ms],
    ] as const) {
      const ui = render(
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Kuala_Lumpur">
          <MalaysiaReference
            locale={locale}
            checkedAt={now}
            water={waterReferences(
              [{ ...fresh, water_level_update_datetime: "2024-02-23 14:45:00" }],
              now,
            )}
            rain={[]}
            weather={[]}
          />
        </NextIntlClientProvider>,
      );
      expect(screen.getByRole("heading", { name: messages.malaysiaReference.title })).toBeTruthy();
      expect(screen.getByText(messages.malaysiaReference.stale)).toBeTruthy();
      expect(screen.getByText(messages.malaysiaReference.noWeather)).toBeTruthy();
      expect(screen.queryByText("8.47 m")).toBeNull();
      expect(
        screen
          .getByRole("link", { name: messages.malaysiaReference.jpsRantau })
          .getAttribute("href"),
      ).toContain("infobanjirjpskelantan.water.gov.my");
      ui.unmount();
    }
  });
});
