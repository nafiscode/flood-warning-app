import { afterEach, describe, expect, it } from "vitest";

import {
  hazeAlpha,
  makeDeck,
  PUFF_FROM,
  PUFF_TO,
  puffAlpha,
  startIntroClouds,
} from "@/lib/intro-clouds";
import { INTRO_REGION_VERSION, introRegionUrl, introTiles, introWanted, nightNow } from "@/lib/map";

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

describe("day and night", () => {
  afterEach(() => {
    delete document.documentElement.dataset.daylight;
    delete document.documentElement.dataset.theme;
  });

  it("follows the sun the app goes by, not the theme picked", () => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.dataset.daylight = "day";
    expect(nightNow()).toBe(false);
    document.documentElement.dataset.theme = "light";
    document.documentElement.dataset.daylight = "night";
    expect(nightNow()).toBe(true);
  });

  it("shows the Earth by day, and its city lights by night", () => {
    expect(introTiles(false).tiles[0]).toMatch(/BlueMarble/);
    expect(introTiles(true).tiles[0]).toMatch(/Black_Marble/);
  });

  it("approaches over the day or the night picture of the provinces", () => {
    expect(introRegionUrl(false, "https://t.example")).toMatch(/\/region\.webp$/);
    expect(introRegionUrl(true, "https://t.example")).toMatch(/\/region-night\.webp$/);
  });

  it("draws the cloud deck for night as well as day", () => {
    const night = setUpClouds(true);
    const day = setUpClouds(false);
    expect(night.canvas).not.toBeNull();
    expect(day.canvas).not.toBeNull();
    night.stop();
    day.stop();
  });
});

function setUpClouds(night: boolean) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const map = { getContainer: () => el, getZoom: () => 4, getBearing: () => 0 };
  const clouds = startIntroClouds(map as never, { bottom: 3, top: 5, night });
  return { canvas: el.querySelector("[data-intro-clouds]"), stop: clouds.stop };
}

describe("who gets the flight", () => {
  it("never a browser driven by a test or a robot", () => {
    const desc = Object.getOwnPropertyDescriptor(navigator, "webdriver");
    Object.defineProperty(navigator, "webdriver", { value: true, configurable: true });
    try {
      expect(introWanted()).toBe(false);
    } finally {
      if (desc) Object.defineProperty(navigator, "webdriver", desc);
      else delete (navigator as { webdriver?: boolean }).webdriver;
    }
  });
});
