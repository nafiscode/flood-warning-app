import { afterEach, describe, expect, it } from "vitest";

import { startIntroBars } from "@/lib/intro-bars";
import { INTRO_REGION_VERSION, introRegionUrl, introTiles, introWanted, nightNow } from "@/lib/map";

describe("the opening flight's letterbox bars", () => {
  it("draws no cloud: one canvas of bars, taken off when the flight lands", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const map = { getContainer: () => el, getZoom: () => 4, getBearing: () => 0 };
    const bars = startIntroBars(map as never);
    expect(el.querySelector("[data-intro-bars]")).not.toBeNull();
    expect(el.querySelector("[data-intro-clouds]")).toBeNull();
    bars.stop();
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
});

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
