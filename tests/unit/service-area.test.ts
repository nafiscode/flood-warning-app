import { describe, expect, it } from "vitest";
import {
  MARGIN_KM,
  checkServiceArea,
  distanceOutsideKm,
  isOutsideServiceArea,
} from "@/lib/service-area";

const at = (lat: number, lon: number) => ({ lat, lon });

describe("who is inside the four provinces", () => {
  it("counts the towns of all four provinces as inside", () => {
    for (const [name, lat, lon] of [
      ["Hat Yai", 7.0086, 100.4747],
      ["Songkhla", 7.1897, 100.5951],
      ["Sadao, on the border", 6.6333, 100.4167],
      ["Pattani", 6.8696, 101.2501],
      ["Yala", 6.5411, 101.2804],
      ["Betong, the southern tip", 5.7739, 101.0733],
      ["Narathiwat", 6.4264, 101.8253],
      ["Sungai Kolok, on the border", 6.0289, 101.965],
    ] as const) {
      expect(checkServiceArea(at(lat, lon)), name).toBe("inside");
    }
  });

  it("counts the places the owner's own requests came from as inside", () => {
    // Taken from requests that were really sent and found a tambon.
    for (const [lat, lon] of [
      [6.59, 100.91],
      [6.87, 101.23],
      [7.15, 100.64],
      [6.08, 101.55],
      [6.04, 101.9],
    ] as const) {
      expect(checkServiceArea(at(lat, lon))).toBe("inside");
    }
  });
});

describe("who is outside", () => {
  it("counts Bangkok, where a request was sent from, as outside", () => {
    expect(checkServiceArea(at(13.87, 100.85))).toBe("outside");
    expect(isOutsideServiceArea(at(13.87, 100.85), 13.6)).toBe(true);
  });

  it("counts the neighbouring provinces and countries as outside", () => {
    for (const [name, lat, lon] of [
      ["Phatthalung", 7.6167, 100.0783],
      ["Satun", 6.6238, 100.0674],
      ["Nakhon Si Thammarat", 8.4304, 99.9631],
      ["Alor Setar", 6.1248, 100.3678],
      ["Kota Bharu", 6.1254, 102.2381],
      ["Kuala Lumpur", 3.139, 101.6869],
    ] as const) {
      expect(checkServiceArea(at(lat, lon)), name).toBe("outside");
    }
  });
});

describe("a person in the area is never turned away by a bad fix", () => {
  it("keeps a place a few kilometres off the coast inside, for a boat in trouble", () => {
    // About 6 km off the Pattani coast.
    expect(distanceOutsideKm(at(6.95, 101.4))).toBeGreaterThan(5);
    expect(checkServiceArea(at(6.95, 101.4))).toBe("inside");
  });

  it("adds the fix's own stated accuracy to the margin", () => {
    // Kota Bharu is about 16 km beyond the outline: outside, unless the fix could be 7 km out.
    const kotaBharu = at(6.1254, 102.2381);
    expect(distanceOutsideKm(kotaBharu)).toBeGreaterThan(MARGIN_KM);
    expect(checkServiceArea(kotaBharu, 20)).toBe("outside");
    expect(checkServiceArea(kotaBharu, 9_000)).toBe("inside");
  });

  it("is never outside when the place is not known, or is not a place", () => {
    expect(checkServiceArea(null)).toBe("unknown");
    expect(checkServiceArea(undefined)).toBe("unknown");
    expect(checkServiceArea({ lat: Number.NaN, lon: 100 })).toBe("unknown");
    expect(checkServiceArea({ lat: 95, lon: 100 })).toBe("unknown");
    expect(isOutsideServiceArea(null)).toBe(false);
  });
});
