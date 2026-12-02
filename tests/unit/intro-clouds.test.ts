import { describe, expect, it } from "vitest";

import { hazeAlpha, makeDeck, PUFF_FROM, PUFF_TO, puffAlpha } from "@/lib/intro-clouds";
import { INTRO_REGION_VERSION, introRegionUrl } from "@/lib/map";

describe("the opening flight's cloud deck", () => {
  it("spreads its puffs through the deck, the same every time", () => {
    const deck = makeDeck(3, 5.2);
    expect(deck).toHaveLength(28);
    for (const p of deck) {
      expect(p.passZoom).toBeGreaterThanOrEqual(3);
      expect(p.passZoom).toBeLessThanOrEqual(5.2);
    }
    expect(makeDeck(3, 5.2)).toEqual(deck);
  });

  it("shows a puff only around the moment the camera passes it", () => {
    expect(puffAlpha(PUFF_FROM)).toBe(0);
    expect(puffAlpha(PUFF_TO)).toBe(0);
    expect(puffAlpha(0)).toBeGreaterThan(0.9);
  });

  it("whites out at the heart of the deck and is clear above and below it", () => {
    expect(hazeAlpha(4.1, 3, 5.2)).toBeCloseTo(1, 1);
    expect(hazeAlpha(2, 3, 5.2)).toBeLessThan(0.01);
    expect(hazeAlpha(6.5, 3, 5.2)).toBeLessThan(0.01);
  });
});

describe("the approach picture", () => {
  it("comes from the tile bucket, never from the app", () => {
    expect(introRegionUrl(false, "https://tiles.example.org")).toBe(
      `https://tiles.example.org/assets/intro/${INTRO_REGION_VERSION}/region.webp`,
    );
    expect(introRegionUrl(true, "https://tiles.example.org")).toMatch(/region-night\.webp$/);
    expect(introRegionUrl(false, null)).toBeNull();
  });
});
