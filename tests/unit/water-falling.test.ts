/**
 * "The water is going down" (5 Dec 2026): the marker beside an alert, never instead of it.
 *
 * These tests hold the two rules that matter for safety: a row whose figures are incomplete is
 * dropped rather than guessed, and nothing here ever reads or returns a level.
 */
import { describe, expect, it } from "vitest";
import {
  fallingForAlert,
  fallingForZone,
  metres,
  toZoneFalling,
  type ZoneFalling,
} from "@/lib/water-falling";

const row = (over: Record<string, unknown> = {}) => ({
  zone_id: "11111111-1111-1111-1111-111111111111",
  basin: "bang_nara",
  gauge: "X.73",
  value: 5.1,
  peak_m: 5.9,
  drop_m: 0.8,
  observed_at: "2026-12-05T01:00:00Z",
  since: "2026-12-04T19:00:00Z",
  tambons: ["960101", "960102"],
  ...over,
});

describe("toZoneFalling", () => {
  it("reads a whole row", () => {
    const f = toZoneFalling([row()])[0]!;
    expect(f.gauge).toBe("X.73");
    expect(f.drop).toBeCloseTo(0.8);
    expect(f.observedAt).toBe("2026-12-05T01:00:00.000Z");
    expect(f.tambons).toEqual(["960101", "960102"]);
  });

  it("takes nothing but an array", () => {
    expect(toZoneFalling(null)).toEqual([]);
    expect(toZoneFalling({ gauge: "X.73" })).toEqual([]);
    expect(toZoneFalling(undefined)).toEqual([]);
  });

  it("drops a row rather than show a figure it hasn't got", () => {
    expect(toZoneFalling([row({ value: null })])).toEqual([]);
    expect(toZoneFalling([row({ value: undefined })])).toEqual([]);
    expect(toZoneFalling([row({ value: "" })])).toEqual([]);
    expect(toZoneFalling([row({ peak_m: null })])).toEqual([]);
    expect(toZoneFalling([row({ drop_m: "x" })])).toEqual([]);
    expect(toZoneFalling([row({ observed_at: "not a time" })])).toEqual([]);
    expect(toZoneFalling([row({ since: null })])).toEqual([]);
    expect(toZoneFalling([row({ zone_id: 7 })])).toEqual([]);
    expect(toZoneFalling([row({ gauge: null })])).toEqual([]);
  });

  it("a drop of zero or less is not a fall", () => {
    expect(toZoneFalling([row({ drop_m: 0 })])).toEqual([]);
    expect(toZoneFalling([row({ drop_m: -0.2 })])).toEqual([]);
  });

  it("keeps the good rows of a mixed batch", () => {
    expect(
      toZoneFalling([row(), row({ drop_m: null }), row({ gauge: "X.174" })]).map((f) => f.gauge),
    ).toEqual(["X.73", "X.174"]);
  });
});

describe("fallingForAlert", () => {
  const list = toZoneFalling([
    row(),
    row({
      zone_id: "22222222-2222-2222-2222-222222222222",
      gauge: "X.174",
      drop_m: 1.4,
      tambons: ["901001"],
    }),
  ]);

  it("matches on the alert's own area, not the reader's", () => {
    expect(fallingForAlert(list, ["960102"])?.gauge).toBe("X.73");
    expect(fallingForAlert(list, ["901001"])?.gauge).toBe("X.174");
  });

  it("says nothing when no zone of the alert is falling", () => {
    expect(fallingForAlert(list, ["940101"])).toBeNull();
    expect(fallingForAlert(list, [])).toBeNull();
    expect(fallingForAlert([], ["960102"])).toBeNull();
    expect(fallingForAlert(undefined, ["960102"])).toBeNull();
  });

  it("a tambon in two basins shows the river that has moved most", () => {
    const both = toZoneFalling([
      row({ tambons: ["960101"] }),
      row({
        zone_id: "33333333-3333-3333-3333-333333333333",
        gauge: "X.273",
        drop_m: 1.1,
        tambons: ["960101"],
      }),
    ]);
    expect(fallingForAlert(both, ["960101"])?.gauge).toBe("X.273");
  });
});

describe("fallingForZone", () => {
  const list: ZoneFalling[] = toZoneFalling([row()]);

  it("finds the zone by its id", () => {
    expect(fallingForZone(list, "11111111-1111-1111-1111-111111111111")?.gauge).toBe("X.73");
    expect(fallingForZone(list, "44444444-4444-4444-4444-444444444444")).toBeNull();
    expect(fallingForZone(undefined, "11111111-1111-1111-1111-111111111111")).toBeNull();
  });

  it("returns the deepest of two rows for one zone", () => {
    const two = toZoneFalling([row(), row({ gauge: "X.174", drop_m: 1.4, tambons: ["960103"] })]);
    expect(fallingForZone(two, "11111111-1111-1111-1111-111111111111")?.gauge).toBe("X.174");
  });
});

describe("metres", () => {
  it("writes a reading the way the rest of the app does", () => {
    expect(metres(5.1)).toBe("5.10");
    expect(metres(0.8)).toBe("0.80");
    expect(metres(113.456)).toBe("113.46");
  });
});
