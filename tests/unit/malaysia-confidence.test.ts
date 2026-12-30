import { describe, it, expect } from "vitest";
import { crossBorderReview, thaiGolokReference } from "@/lib/malaysia-confidence";
import { rantauReference } from "@/lib/malaysia-reference";

const now = Date.parse("2026-12-30T09:00:00Z");
const gauge = {
  id: "x119a",
  code: "X.119A",
  bank: 9.3,
  suspectSince: null,
  series: [["2026-12-30T08:00:00Z", 8.2]],
};
const zone = { id: "zone-golok", basin: "kolok", gauges: [gauge] };
const levels = {
  station_id: "x119a",
  watch_m: 7.8,
  warning_m: 8.8,
  evacuate_m: 9.3,
  provisional: false,
  method: {},
};
const thai = thaiGolokReference({ zones: [zone] }, [levels])!;
const my = {
  station_id: "_DPMS0003",
  station_code: "DPMS0003",
  state: "KELANTAN",
  main_basin: "Sungai Golok",
  water_level_status: "ON",
  station_status: "ON",
  water_level_update_datetime: "2026-12-30 16:45:00",
  water_level_current: 8.42,
  water_level_alert_level: 7,
  water_level_warning_level: 8,
  water_level_danger_level: 9,
};
const malaysia = rantauReference([my], now)!;
const status = (t = thai, m = malaysia) => crossBorderReview("kelantan", t, m, now).status;

describe("cross-border confidence only", () => {
  it("matches only the exact same-reach pair, not adjacent districts or other zones", () => {
    expect(thai.zoneId).toBe("zone-golok");
    expect(status()).toBe("supportsReview");
    expect(crossBorderReview("perlis", thai, malaysia, now).status).toBe("regionalOnly");
    expect(crossBorderReview("kedah", thai, malaysia, now).status).toBe("regionalOnly");
    expect(thaiGolokReference({ zones: [{ ...zone, basin: "utaphao" }] }, [levels])).toBeNull();
    expect(
      thaiGolokReference({ zones: [{ ...zone, gauges: [{ ...gauge, code: "X.119" }] }] }, [levels]),
    ).toBeNull();
  });
  it("never promotes a Thai below-watch reading, never delays Thai bank crossing", () => {
    expect(status({ ...thai, value: 7.79 })).toBe("thaiBelowWatch");
    expect(crossBorderReview("kelantan", { ...thai, value: 9.3 }, null, now).status).toBe(
      "localCritical",
    );
    expect(
      status({ ...thai, value: 8.9 }, rantauReference([{ ...my, water_level_current: 7.5 }], now)!),
    ).toBe("notCorroborated");
    expect(status({ ...thai, value: 8.9 })).toBe("supportsReview");
  });
  it("requires local threshold review and excludes suspect, missing or stale Thai data", () => {
    expect(status({ ...thai, reviewed: false })).toBe("thaiProvisional");
    expect(status({ ...thai, suspect: true })).toBe("thaiSuspect");
    expect(status({ ...thai, observedAt: now - 4 * 3600000 })).toBe("thaiStale");
    expect(status({ ...thai, observedAt: now + 1 })).toBe("thaiUnavailable");
    expect(crossBorderReview("kelantan", null, malaysia, now).status).toBe("thaiUnavailable");
    expect(thaiGolokReference({ zones: [zone] }, [{ ...levels, warning_m: 7 }])).toBeNull();
    expect(thaiGolokReference({ zones: [zone] }, [{ ...levels, evacuate_m: 12 }])).toBeNull();
    expect(
      thaiGolokReference(
        { zones: [{ ...zone, gauges: [{ ...gauge, suspectSince: undefined }] }] },
        [levels],
      )?.suspect,
    ).toBe(true);
    expect(thaiGolokReference({ zones: [zone, zone] }, [levels])).toBeNull();
    expect(thaiGolokReference({ zones: [zone] }, [levels, levels])).toBeNull();
  });
  it("withholds credit from stale, contradictory or mismatched Malaysian metadata", () => {
    expect(
      status(
        thai,
        rantauReference(
          [
            {
              ...my,
              water_level_update_datetime: "2024-02-23 14:45:00",
              water_level_warning_level: 5,
            },
          ],
          now,
        )!,
      ),
    ).toBe("malaysiaStale");
    expect(status(thai, rantauReference([{ ...my, water_level_warning_level: 5 }], now)!)).toBe(
      "malaysiaUnverified",
    );
    expect(status(thai, rantauReference([{ ...my, main_basin: "Sungai Kelantan" }], now)!)).toBe(
      "malaysiaUnverified",
    );
    expect(status(thai, rantauReference([{ ...my, water_level_status: "OFF" }], now)!)).toBe(
      "malaysiaUnavailable",
    );
    expect(
      status(
        thai,
        rantauReference([{ ...my, water_level_update_datetime: "2026-12-30 14:15:00" }], now)!,
      ),
    ).toBe("malaysiaStale");
    expect(
      status(
        thai,
        rantauReference([{ ...my, water_level_update_datetime: "2026-12-30 17:01:00" }], now)!,
      ),
    ).toBe("malaysiaUnavailable");
    expect(status(thai, rantauReference([my, my], now)!)).toBe("malaysiaUnavailable");
  });
  it("rejects malformed newest Thai data and duplicate reading timestamps", () => {
    const make = (series: unknown) =>
      thaiGolokReference({ zones: [{ ...zone, gauges: [{ ...gauge, series }] }] }, [levels]);
    expect(make([["2026-12-30T08:00:00", 8.2]])).toBeNull();
    expect(make([["2026-12-30T08:00:00Z", "8.2"]])).toBeNull();
    expect(
      make([
        ["2026-12-30T08:00:00Z", 8.2],
        ["2026-12-30T08:00:00Z", 8.5],
      ]),
    ).toBeNull();
    expect(make([["2026-12-30T08:00:00Z", -9999]])).toBeNull();
  });
});
