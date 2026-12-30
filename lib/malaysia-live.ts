/**
 * Live Malaysian river readings: a cross-border reference, never Jaga coverage and never an alert
 * input. One validated observation object serves both the public map and the non-dispatching
 * confidence review. River gauges only; rain and MET advisories stay on the admin page.
 *
 * Everything here fails closed: a reading that is missing, offline, duplicated, malformed, from
 * the future or more than 60 minutes old by its own timestamp is simply not there.
 */
import {
  REGIONS,
  malaysiaTime,
  rantauReference,
  regionSource,
  waterReferences,
  type MalaysiaRegion,
} from "@/lib/malaysia-reference";

export const MALAYSIA_LIVE_URL = "/api/malaysia/stations";
export const MALAYSIA_MAX_AGE_MS = 3_600_000;
/** How often an open map with the layer switched on asks again. */
export const MALAYSIA_POLL_MS = 5 * 60_000;

/** Reservoirs on the reviewed station list: a dam's level is not a river gauge. */
const NOT_RIVER = new Set(["6502011_"]);

export type MalaysiaObservation = {
  id: string;
  region: MalaysiaRegion;
  name: string;
  status: "fresh";
  observedAt: number;
  /** Metres on the station's own datum: never comparable with a Thai level. */
  metres: number;
  /** The source row's own coordinates, or null: never filled in from anywhere else. */
  position: { lat: number; lon: number } | null;
  /** Rantau Panjang only: the source's station identity and 7/8/9 m lines still match. */
  thresholdsMatch: boolean;
};

/** What the public route sends: an observation with a place to draw it, and nothing about levels. */
export type MalaysiaPoint = {
  id: string;
  region: MalaysiaRegion;
  name: string;
  lat: number;
  lon: number;
  metres: number;
  observedAt: number;
};
export type MalaysiaLiveData = { points: MalaysiaPoint[] };

const record = (x: unknown): Record<string, unknown> | null =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;

function coordinate(value: unknown, min: number, max: number): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())
        ? Number(value)
        : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** The range is Peninsular Malaysia: a swapped pair or a 0,0 placeholder is refused. */
function position(row: Record<string, unknown>): MalaysiaObservation["position"] {
  const lat = coordinate(row.latitude, 1, 7.5);
  const lon = coordinate(row.longitude, 99, 105);
  return lat === null || lon === null ? null : { lat, lon };
}

export function malaysiaObservations(
  raw: unknown,
  now: number,
  region: MalaysiaRegion,
): MalaysiaObservation[] {
  const rows = Array.isArray(raw) ? raw.map(record).filter((r) => r !== null) : [];
  const { state } = regionSource(region);
  const rantau = region === "kelantan" ? rantauReference(raw, now) : null;
  return waterReferences(raw, now, region).flatMap((reading) => {
    if (NOT_RIVER.has(reading.id)) return [];
    if (reading.status !== "fresh" || reading.metres === null || reading.observedAt === null)
      return [];
    // waterReferences has already refused a duplicated station, so there is exactly one row.
    const row = rows.find(
      (r) =>
        r.station_id === reading.id &&
        r.state === state &&
        malaysiaTime(r.water_level_update_datetime) === reading.observedAt,
    );
    if (!row) return [];
    return [
      {
        id: reading.id,
        region,
        name: reading.name,
        status: "fresh" as const,
        observedAt: reading.observedAt,
        metres: reading.metres,
        position: position(row),
        thresholdsMatch: reading.id === rantau?.reading.id && rantau.thresholdsMatch,
      },
    ];
  });
}

export function malaysiaPoints(observations: MalaysiaObservation[]): MalaysiaPoint[] {
  return observations.flatMap(({ id, region, name, metres, observedAt, position: at }) =>
    at ? [{ id, region, name, lat: at.lat, lon: at.lon, metres, observedAt }] : [],
  );
}

/** useNow()'s tick is rounded down to 30 s, so a point is dropped that much early, never late. */
const TICK_MARGIN_MS = 30_000;

/**
 * The same 60 minutes again, on the phone: an answer that was fresh when it arrived must leave the
 * map by itself when it ages, whether or not another answer ever comes.
 */
export function stillLive(points: MalaysiaPoint[], now: number): MalaysiaPoint[] {
  if (!Array.isArray(points) || !Number.isFinite(now) || now <= 0) return [];
  return points.filter(
    (p) =>
      !!p &&
      Number.isFinite(p.observedAt) &&
      p.observedAt <= now &&
      Number.isFinite(p.metres) &&
      p.metres > -999 &&
      Number.isFinite(p.lat) &&
      p.lat >= 1 &&
      p.lat <= 7.5 &&
      Number.isFinite(p.lon) &&
      p.lon >= 99 &&
      p.lon <= 105 &&
      typeof p.id === "string" &&
      typeof p.name === "string" &&
      REGIONS.includes(p.region) &&
      now - p.observedAt <= MALAYSIA_MAX_AGE_MS - TICK_MARGIN_MS,
  );
}

/**
 * How long one upstream answer is reused. Three states once every five minutes leaves headroom under
 * the source's limit of 4. Two layers: Next's data cache, which server instances share, and this
 * process's own copy, which also joins requests that arrive together. A reused answer can never
 * show an old reading as live, because age is judged again from the reading's own timestamp.
 */
const REUSE_MS = 5 * 60_000;

export function createMalaysiaSource(
  // Looked up at call time, so a test's stand-in for fetch is the one that gets used.
  fetcher: typeof fetch = (...args) => fetch(...args),
  clock: () => number = Date.now,
) {
  let cached: { at: number; raw: Promise<unknown[]> } | null = null;

  const read = async (url: string): Promise<unknown> => {
    try {
      const response = await fetcher(url, {
        next: { revalidate: REUSE_MS / 1000 },
        // A moved feed is a feed nobody has checked: refuse it rather than follow it.
        redirect: "error",
        signal: AbortSignal.timeout(6_000),
        headers: { Accept: "application/json" },
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };

  return async function readLive(): Promise<MalaysiaLiveData> {
    if (!cached || clock() - cached.at >= REUSE_MS) {
      // Kept before it is answered, so requests arriving together share one fetch. A failure is
      // kept for the five-minute window too, so a broken source is not asked again and again.
      cached = {
        at: clock(),
        raw: Promise.all(REGIONS.map((region) => read(regionSource(region).url))),
      };
    }
    const answers = await cached.raw;
    // Age is judged when the answer is given, not when it was fetched.
    const now = clock();
    return {
      points: REGIONS.flatMap((region, i) =>
        malaysiaPoints(malaysiaObservations(answers[i], now, region)),
      ),
    };
  };
}

export const readMalaysiaLive = createMalaysiaSource();
