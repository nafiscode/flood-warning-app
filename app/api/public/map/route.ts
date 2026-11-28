import { toGauge, withSea, type MapData } from "@/lib/map-data";
import { toMapZones } from "@/lib/zone-layer";
import { toSafePlace } from "@/lib/places";
import { createPlacesCache } from "@/lib/places-cache";
import { supabaseConfigured } from "@/lib/supabase/env";
import { CACHE_60S, createPublicClient, unavailable } from "@/lib/supabase/public";

type PlaceRow = Record<string, unknown> & { point: { coordinates: [number, number] } };

/**
 * What the public map draws besides the alerts: safe places, flood reports as counts per
 * hexagon, river gauges, and the warning zones' outlines. One address for everyone, kept at the
 * edge for 60 s - the zone geometry is static, and which zone is under an alert is worked out in
 * the browser from the live alert status, so the cache cannot hold a stale level. Reports never
 * leave the database as points (safety rule 6); the counting happens in report_hex_bins().
 */
/** The API hands back at most this many rows per request, whatever `limit` asks for. */
const PAGE = 1000;
const MAX_PAGES = 6;

/**
 * The places are kept in the running server for 5 minutes (they barely change), and for up to 30
 * if the database cannot answer. See lib/places-cache.ts.
 */
const placesMemory = createPlacesCache<unknown[]>(5 * 60_000, 30 * 60_000);

export async function GET() {
  if (!supabaseConfigured()) return unavailable();
  const supabase = createPublicClient();
  /*
   * Every safe place in one call: map_places() (migration ..a10_map_places_one_call) looks each
   * tambon's level up once. The old way - a page of 1,000 at a time, with the two computed fields
   * worked out row by row - cost about a second a page and 10 GB of temporary files on the free
   * database. It stays as the fallback for a database that does not have the function yet.
   */
  const placesOneCall = async () => {
    const { data, error } = await supabase.rpc("map_places");
    if (error || !Array.isArray(data)) {
      return { data: null, error: error ?? new Error("map_places gave no list") };
    }
    return { data: data as unknown[], error: null };
  };
  /*
   * The fallback reads a page at a time. One request with a large limit looked right and silently
   * returned the first thousand: the map said "1000" when the table held 2,566.
   */
  const placesPaged = async () => {
    const rows: unknown[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data, error } = await supabase
        .from("safe_places")
        .select(
          // check_due_at is a computed field (migration ..a10_place_check_due): when the last
          // check goes stale, from the level in force where the place is.
          "id, name, type, status, verification_status, point, freeboard_m, flooded_2024, flooded_2025, capacity, needs, updated_at, checked_at, checked_source, check_due_at, residents_said",
        )
        .neq("status", "closed")
        .contains("suitable_for", ["flood"])
        .order("id")
        .range(page * PAGE, (page + 1) * PAGE - 1);
      if (error) return { data: null, error };
      rows.push(
        ...((data ?? []) as PlaceRow[]).map((row) => ({
          ...row,
          lon: row.point.coordinates[0],
          lat: row.point.coordinates[1],
        })),
      );
      if ((data ?? []).length < PAGE) break;
    }
    return { data: rows, error: null };
  };
  const allPlaces = () =>
    placesMemory(async () => {
      const one = await placesOneCall();
      return one.error ? placesPaged() : one;
    });
  const [places, reports, gauges, sea, zones] = await Promise.all([
    allPlaces(),
    supabase.rpc("report_hex_bins"),
    supabase.rpc("station_status"),
    supabase.rpc("gauge_sea_gate"),
    // The warning zones' outlines (the owner, 22 Nov). Not in the guard below: a basin boundary
    // is context, and losing it must never cost a reader the alerts, places and gauges.
    supabase.rpc("warning_zone_map"),
  ]);
  if (places.error || reports.error || gauges.error) return unavailable();
  const body: MapData = {
    places: ((places.data ?? []) as Record<string, unknown>[]).map(toSafePlace),
    reports: ((reports.data ?? []) as Record<string, unknown>[]).map((row) => ({
      hex: row.hex as MapData["reports"][number]["hex"],
      count: Number(row.reports),
      deepest: (row.deepest as string | null) ?? null,
      latest: String(row.latest),
    })),
    gauges: withSea(
      ((gauges.data ?? []) as Record<string, unknown>[]).map(toGauge),
      sea.error ? null : sea.data,
    ),
    zones: zones.error ? [] : toMapZones(zones.data),
  };
  return Response.json(body, { headers: { "Cache-Control": CACHE_60S } });
}
