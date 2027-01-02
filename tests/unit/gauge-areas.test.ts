import { describe, expect, it } from "vitest";
import { toGaugeAreas, toHeldClears } from "@/lib/gauge-areas";

describe("toGaugeAreas", () => {
  it("drops a row without a station id and keeps zoneWide true when absent", () => {
    expect(
      toGaugeAreas([
        { code: "X.1", tambons: [] },
        { station_id: "s1", code: "X.2" },
      ]),
    ).toEqual([
      {
        stationId: "s1",
        code: "X.2",
        armed: false,
        reviewedAt: null,
        zoneWide: true,
        tambons: [],
      },
    ]);
  });

  it("reads a reviewed list, and drops a tambon without a code", () => {
    const [area] = toGaugeAreas([
      {
        station_id: "s1",
        code: "X.119A",
        armed: true,
        reviewed_at: "2026-12-28T01:00:00Z",
        zone_wide: false,
        tambons: [
          { code: "961001", name_th: "สุไหงโก-ลก", name_en: "Su-ngai Kolok", reason: "path" },
          { name_th: "x" },
        ],
      },
    ]);
    expect(area).toMatchObject({
      armed: true,
      zoneWide: false,
      reviewedAt: "2026-12-28T01:00:00Z",
    });
    expect(area!.tambons).toEqual([
      { code: "961001", nameTh: "สุไหงโก-ลก", nameEn: "Su-ngai Kolok", reason: "path" },
    ]);
  });

  it("reads nothing from an error", () => {
    expect(toGaugeAreas(null)).toEqual([]);
  });
});

describe("toHeldClears", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const row = (entity_id: string, minsAgo: number, reason: string) => ({
    entity_id,
    ts: new Date(now - minsAgo * 60_000).toISOString(),
    details: { reason, zone: "z1" },
  });
  const inForce = ["a", "b", "c", "d", "e"].map((id) => ({ id, level: "warning" }));

  it("keeps the latest reason of each alert still in force", () => {
    const held = toHeldClears(
      [row("a", 50, "high:X.1"), row("a", 5, "silent:X.274"), row("gone", 5, "dam:bang_lang")],
      inForce,
      now,
    );
    expect(held).toEqual([
      {
        alertId: "a",
        level: "warning",
        zoneId: "z1",
        at: now - 5 * 60_000,
        kind: "silent",
        code: "X.274",
        drill: false,
      },
    ]);
  });

  it("names each kind of reason, and takes any other words as rain", () => {
    const held = toHeldClears(
      [
        row("a", 1, "high:X.1"),
        row("b", 2, "dam:bang_lang"),
        row("c", 3, "alert:0b9c"),
        row("d", 4, "12 mm in the last 6 hours"),
      ],
      inForce,
      now,
    );
    expect(held.map((h) => [h.kind, h.code])).toEqual([
      ["high", "X.1"],
      ["dam", "bang_lang"],
      ["alert", null],
      ["rain", null],
    ]);
  });

  it("marks a drill's alert", () => {
    const [held] = toHeldClears(
      [row("a", 1, "high:X.1")],
      [{ id: "a", level: "warning", is_drill: true }],
      now,
    );
    expect(held!.drill).toBe(true);
  });

  it("drops a line older than the check would have renewed it", () => {
    expect(toHeldClears([row("a", 71, "high:X.1")], inForce, now)).toEqual([]);
    expect(toHeldClears([row("a", 69, "high:X.1")], inForce, now)).toHaveLength(1);
  });
});
