import { afterEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { PlaceRain } from "@/components/map/PlaceRain";
import { renderWithIntl } from "./render";
import type { Map as MapLibreMap } from "maplibre-gl";

const fake = vi.hoisted(() => ({ markers: [] as HTMLElement[], removed: 0 }));
vi.mock("maplibre-gl", () => ({
  Marker: class {
    element: HTMLElement;
    constructor(args: { element: HTMLElement }) {
      this.element = args.element;
    }
    setLngLat() {
      return this;
    }
    addTo() {
      fake.markers.push(this.element);
      return this;
    }
    remove() {
      fake.removed++;
    }
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  fake.markers.length = 0;
  fake.removed = 0;
});
describe("gauge marker map entry", () => {
  it("renders a labelled animated gauge cloud and removes it when the active place is removed", async () => {
    const place = { id: "gauge-rain:fixture", lat: 6.87, lon: 101.25, home: false, gauge: true };
    const at = new Date(Date.now() - 60_000).toISOString();
    const get = vi.fn(async () =>
      Response.json({
        points: [
          {
            lat: 6.87,
            lon: 101.25,
            code: 63,
            isDay: true,
            model: { at, intervalSeconds: 900, mm: 2, gridLat: 6.87, gridLon: 101.25 },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", get);
    const map = {} as MapLibreMap;
    const r = renderWithIntl(<PlaceRain map={map} places={[place]} />, "en");
    await waitFor(() => expect(fake.markers).toHaveLength(1));
    expect(fake.markers[0]?.dataset.gaugeRain).toBe("model");
    expect(fake.markers[0]?.dataset.placeRain).toBe("rain");
    expect(fake.markers[0]?.getAttribute("aria-label")).toContain("Model-estimated");
    expect(fake.markers[0]?.querySelector("[data-cloud-body]")).not.toBeNull();
    expect(get).toHaveBeenCalledWith(expect.stringContaining("/api/public/weather/now?at="));
    r.unmount();
    expect(fake.removed).toBeGreaterThanOrEqual(1);
  });
});
