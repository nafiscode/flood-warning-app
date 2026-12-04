import type { ReportMark } from "@/lib/flood-reports";
import type { SafePlace } from "@/lib/places";
import type { MapZone } from "@/lib/zone-layer";

/** Flood reports of the last 72 h in one hexagon of about 1 km2: a count, never a point. */
export type ReportBin = {
  hex: { type: "Polygon"; coordinates: number[][][] };
  count: number;
  /** The deepest water reported there, by the body-height scale of the report form. */
  deepest: string | null;
  /** Time of the newest report there, cut to the hour. */
  latest: string;
};

export const GAUGE_STATUSES = [
  "normal",
  "above_watch",
  "above_warning",
  "above_evacuate",
  "no_levels",
  "no_recent_data",
] as const;

export type Gauge = {
  id: string;
  name: Record<string, string>;
  lat: number;
  lon: number;
  /** Water level in metres above mean sea level. */
  value: number | null;
  observedAt: string | null;
  /**
   * Where the river stands against this gauge's own Watch, Warning and Evacuate levels - the levels
   * in `gauge_levels` that the admins' signals read too (A10, 21 Oct 2026). `above_watch` = higher
   * than the river normally runs; `above_warning` = close to its bank; `above_evacuate` = at or over
   * its bank (Evacuate is the bank level on every gauge that has one).
   */
  status: (typeof GAUGE_STATUSES)[number];
  code?: string;
  /** Metres risen (negative: fallen) since the reading nearest three hours before the newest. */
  rise3h?: number | null;
  /** The bank level, m MSL. */
  bank?: number | null;
  /**
   * This gauge's own Watch, Warning and Evacuate levels in m MSL - the very ones `status` above was
   * decided on (`station_status()`, 19 Nov 2026), so the cross-section drawn from them can never
   * disagree with the word. `provisionalLevels` is true unless an admin has reviewed this gauge's
   * row: Jaga's own figures from past floods, not an authority's published levels, and the card
   * says which. A level is not an alert (safety rule 2).
   */
  watch?: number | null;
  warning?: number | null;
  evacuate?: number | null;
  provisionalLevels?: boolean;
  /**
   * The channel at this station, where it is known (`public.gauge_channel`, 19 Nov 2026): the bed
   * and the two bank heights from ThaiWater's own record, and the width of the water measured
   * across OpenStreetMap's digitised rivers (pipeline/gauge_section). They are what lets the
   * cross-section be this river's shape rather than one schematic drawn for all of them. Any of
   * them may be missing, and missing is drawn as missing.
   */
  bed?: number | null;
  leftBank?: number | null;
  rightBank?: number | null;
  channelWidth?: number | null;
  /**
   * On how many of the last seven whole Bangkok days this river's daily low was higher than the day
   * before (0..7), and the metres the daily low has moved over the eight days behind that
   * (`station_status()`, 10 Nov 2026; science plan Module 11).
   *
   * `null` means **not judged**, never "it did not rise": a station the tide or a dam's turbines
   * move is left out of this measure altogether, as is one with a gap in the eight days or one
   * silent for 36 hours. A reader is told which (safety rule 10).
   */
  roseDays?: number | null;
  weekChange?: number | null;
  /**
   * The eight daily lows the two figures above were counted from, oldest first, m MSL, for the
   * line on the card (`week_floors`, 22 Nov 2026). Gated exactly as they are: the database sends
   * it only with the whole run of days behind it, so a partial week cannot be drawn.
   */
  weekFloors?: (number | null)[] | null;
  /** Only on a gauge the tide reaches, and only when the forecast could be read; see `SeaGate`. */
  sea?: SeaGate;
};

/**
 * What the sea is doing to a tidal gauge's drainage, as one word (`gauge_sea_gate()`, A10 25 Oct
 * 2026; science plan Module 10). Never a height and never a level (safety rules 2 and 8): it
 * compares the forecast low water with the same mouth's own flood-season record. `unknown` is
 * never shown as good news.
 */
export const SEA_STATES = ["open", "narrowing", "shut", "unknown"] as const;
export type SeaState = (typeof SEA_STATES)[number];
export type SeaGate = {
  state: SeaState;
  /** First day of the longest run of shut days (ISO), when there is one. */
  shutFrom: string | null;
  shutDays: number;
  /** When the sea forecast behind the word was issued (ISO). */
  issuedAt: string | null;
};

/** `gauge_sea_gate()` rows, laid onto the gauges by station code. A gauge with no row keeps none. */
export function withSea(gauges: Gauge[], rows: unknown): Gauge[] {
  if (!Array.isArray(rows)) return gauges;
  const byCode = new Map<string, SeaGate>();
  for (const r of rows as Record<string, unknown>[]) {
    if (typeof r.code !== "string") continue;
    const state = (SEA_STATES as readonly string[]).includes(String(r.state))
      ? (r.state as SeaState)
      : "unknown";
    byCode.set(r.code, {
      state,
      shutFrom: typeof r.shut_from === "string" ? r.shut_from : null,
      shutDays: typeof r.shut_days === "number" ? r.shut_days : 0,
      issuedAt: typeof r.issued_at === "string" ? r.issued_at : null,
    });
  }
  return gauges.map((g) => {
    const sea = g.code ? byCode.get(g.code) : undefined;
    return sea ? { ...g, sea } : g;
  });
}

/** Answer of /api/public/gauges: the gauges alone, small enough to ask for again every few minutes. */
export type GaugeData = { gauges: Gauge[] };

/**
 * The least of a station the counting needs: where it is, what it reads, when it last spoke, and
 * which way it is going. The home screen asks for this alone (`/api/public/gauges/summary`),
 * because a phone on slow 3G should not download every station's name and bank level to be told
 * how its own rivers stand.
 *
 * The two trends joined it on 18 Nov 2026 (the owner: "Water at the nearest station is rising").
 * Until then the home screen could say a river was near its bank but never that one was climbing,
 * which is the earlier and more useful of the two sentences - and it was already being measured
 * for the map. Two numbers a station, from the same database read, is a few hundred bytes.
 */
export type GaugeReading = Pick<
  Gauge,
  "lat" | "lon" | "status" | "observedAt" | "rise3h" | "roseDays"
> & {
  /**
   * And its id and name, but **only for a station the screen may have to name**: one at or near
   * its bank, or one that has risen over the last three hours (`worthNaming`). The owner, 19 Nov
   * 2026: "if they want to know which rivers have been rising then they can click to see those
   * river gauge name".
   *
   * Left off every other station on purpose. Naming all forty-odd would put every station's name
   * in three languages on a phone on slow 3G to answer a question about four of them; this way
   * the extra bytes exist only when there is something to say, and are nothing when the rivers
   * are quiet. A screen that has no name for a station says the count and no list.
   */
  id?: string;
  name?: Record<string, string>;
};

/** Answer of /api/public/gauges/summary. */
export type GaugeSummary = { generatedAt: string; gauges: GaugeReading[] };

export const GAUGES_SUMMARY_URL = "/api/public/gauges/summary";

export function toGaugeReading(row: Record<string, unknown>, named = false): GaugeReading {
  const full = toGauge(row);
  const { lat, lon, status, observedAt, rise3h, roseDays } = full;
  const reading: GaugeReading = { lat, lon, status, observedAt, rise3h, roseDays };
  return named ? { ...reading, id: full.id, name: full.name } : reading;
}

/** One row of `station_status()` as the map draws it. */
export function toGauge(row: Record<string, unknown>): Gauge {
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  return {
    id: String(row.id),
    code: typeof row.code === "string" ? row.code : undefined,
    name: (row.name ?? {}) as Record<string, string>,
    lat: Number(row.lat),
    lon: Number(row.lon),
    value: typeof row.value === "number" ? row.value : null,
    observedAt: typeof row.observed_at === "string" ? row.observed_at : null,
    status: (GAUGE_STATUSES as readonly string[]).includes(String(row.status))
      ? (row.status as Gauge["status"])
      : "no_recent_data",
    rise3h: num(row.rise_3h),
    bank: num(row.bank_m),
    roseDays:
      typeof row.rose_days === "number" && Number.isInteger(row.rose_days) ? row.rose_days : null,
    weekChange: num(row.week_change_m),
    // An older `station_status()` still on the database sends no series at all, and the card then
    // keeps the sentence without the line rather than drawing a short one.
    weekFloors: Array.isArray(row.week_floors) ? row.week_floors.map(num) : null,
    watch: num(row.watch_m),
    warning: num(row.warning_m),
    evacuate: num(row.evacuate_m),
    // Absent (an older `station_status()` still on the database) is read as provisional, never as
    // reviewed: a figure is never dressed up as more settled than it is.
    provisionalLevels: row.levels_provisional !== false,
    bed: num(row.bed_m),
    leftBank: num(row.left_bank_m),
    rightBank: num(row.right_bank_m),
    channelWidth: num(row.channel_width_m),
  };
}

/** Answer of /api/public/map. */
/**
 * `zones` is optional, and deliberately so: a payload cached before the warning zones existed, or
 * a database where `warning_zone_map()` has not been applied, then draws no outline rather than
 * failing the whole map (lib/zone-layer.ts).
 */
export type MapData = {
  places: SafePlace[];
  reports: ReportBin[];
  /**
   * Flood reports an admin has accepted, one mark per hexagon (lib/flood-reports.ts). Optional: a
   * map that could not read them is still a map, and an old cached answer has none.
   */
  marks?: ReportMark[];
  gauges: Gauge[];
  zones?: MapZone[];
};
