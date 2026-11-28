import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The public map's places (29 Nov 2026): one database call, the old paged read as a fallback for a
 * database without the function, and a short memory so repeat visits do not ask again.
 */
const placeJson = {
  id: "p1",
  name: { th: "วัด" },
  type: "temple",
  status: "open",
  verification_status: "verified",
  lon: 101.2,
  lat: 6.0,
  freeboard_m: 2,
  flooded_2024: false,
  flooded_2025: false,
  capacity: 100,
  needs: null,
  updated_at: "2026-11-01T00:00:00+00:00",
  checked_at: null,
  checked_source: null,
  check_due_at: null,
  residents_said: null,
};
const pagedRow = (() => {
  const { lon: _lon, lat: _lat, ...rest } = placeJson;
  void _lon;
  void _lat;
  return { ...rest, id: "p2", point: { coordinates: [100.5, 7.1] } };
})();

const calls: string[] = [];
let mapPlaces: { data: unknown; error: unknown };
let paged: { data: unknown[]; error: unknown };

vi.mock("@/lib/supabase/env", () => ({ supabaseConfigured: () => true }));
vi.mock("@/lib/supabase/public", () => ({
  CACHE_60S: "public, s-maxage=60",
  unavailable: () => new Response("{}", { status: 503 }),
  createPublicClient: () => ({
    rpc: async (name: string) => {
      calls.push(name);
      if (name === "map_places") return mapPlaces;
      if (name === "report_hex_bins") return { data: [], error: null };
      if (name === "station_status") return { data: [], error: null };
      if (name === "gauge_sea_gate") return { data: null, error: null };
      return { data: [], error: null };
    },
    from: () => {
      calls.push("paged");
      const q: Record<string, unknown> = {};
      for (const m of ["select", "neq", "contains", "order"]) q[m] = () => q;
      q.range = async () => paged;
      return q;
    },
  }),
}));

async function freshRoute() {
  vi.resetModules();
  return (await import("@/app/api/public/map/route")).GET;
}

beforeEach(() => {
  calls.length = 0;
  mapPlaces = { data: [placeJson], error: null };
  paged = { data: [pagedRow], error: null };
});

describe("GET /api/public/map places", () => {
  it("reads every place with one call and not the paged read", async () => {
    const GET = await freshRoute();
    const body = await (await GET()).json();
    expect(body.places).toHaveLength(1);
    expect(body.places[0]).toMatchObject({ id: "p1", lon: 101.2, lat: 6.0, verified: true });
    expect(calls).toContain("map_places");
    expect(calls).not.toContain("paged");
  });

  it("falls back to the paged read when the database has no map_places yet", async () => {
    mapPlaces = { data: null, error: { code: "PGRST202", message: "not found" } };
    const GET = await freshRoute();
    const body = await (await GET()).json();
    expect(body.places).toHaveLength(1);
    expect(body.places[0]).toMatchObject({ id: "p2", lon: 100.5, lat: 7.1 });
    expect(calls).toContain("paged");
  });

  it("keeps the places for the next visitor instead of asking the database again", async () => {
    const GET = await freshRoute();
    await GET();
    await GET();
    expect(calls.filter((c) => c === "map_places")).toHaveLength(1);
  });

  it("gives the map's own unavailable answer when neither way works", async () => {
    mapPlaces = { data: null, error: { message: "down" } };
    paged = { data: [], error: { message: "down" } };
    const GET = await freshRoute();
    expect((await GET()).status).toBe(503);
  });
});
