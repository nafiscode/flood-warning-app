/**
 * "The water is going down": the marker a zone under an alert carries once its river is
 * measurably falling (the owner, 5 Dec 2026).
 *
 * It is a measurement, not a verdict. Everything here is read from `zone_water_falling()`, which
 * compares the newest fresh reading at a gauge behind the alert against the peak of the last
 * few hours. Nothing in this file, and nothing in the database behind it, can change an
 * alert's level, cancel it or supersede it - that is the automatic all-clear's job, and its test
 * is far harder (clearly below the line that fired it, for several readings, after six hours, and
 * with the rain asked too). Safety rule 3 is plain that a level is never hidden or downgraded;
 * this is one more honest line beside it, like the grey "not updated since" marker.
 *
 * So every screen that shows it must also say that the alert still stands. The wording keys do
 * exactly that: `alert.falling.line` is the figures, `alert.falling.note` is "this is not an
 * all-clear".
 */

/**
 * One gauge of one zone whose river is falling, as `zone_water_falling()` gives it. A zone may have
 * several rows; the database gives none where another river over the same ground is not falling.
 */
export type ZoneFalling = {
  zoneId: string;
  basin: string;
  /** The gauge the figures come from: one that fired an alert, or the zone's key gauge. */
  gauge: string;
  /** Its newest fresh reading, in metres above mean sea level. */
  value: number;
  /** The highest reading of the window the drop is measured against. */
  peak: number;
  /** How far it has come down from that peak, in metres. Always above zero. */
  drop: number;
  /** When the newest reading was taken (ISO, UTC). */
  observedAt: string;
  /** When the peak was reached (ISO, UTC). */
  since: string;
  /** The gauge's area (its reviewed list, else its whole zone), by six-digit DOPA code. */
  tambons: string[];
};

/**
 * A number, or NaN if the field was absent. `Number(null)` and `Number("")` are both 0, so a
 * reading the database never sent would otherwise be shown as "0.00 m" - a plausible-looking
 * figure that is not a measurement. Only a number or a numeric string counts.
 */
function num(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value === "string") {
    const t = Date.parse(value);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (value instanceof Date) return value.toISOString();
  return null;
}

/**
 * `zone_water_falling()`'s rows, checked one field at a time. A row missing any of its figures is
 * dropped rather than guessed: a marker that says "fallen NaN m" is worse than no marker.
 */
export function toZoneFalling(rows: unknown): ZoneFalling[] {
  if (!Array.isArray(rows)) return [];
  const out: ZoneFalling[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const value = num(r.value);
    const peak = num(r.peak_m);
    const drop = num(r.drop_m);
    const observedAt = isoOrNull(r.observed_at);
    const since = isoOrNull(r.since);
    if (
      typeof r.zone_id !== "string" ||
      typeof r.gauge !== "string" ||
      !Number.isFinite(value) ||
      !Number.isFinite(peak) ||
      !Number.isFinite(drop) ||
      drop <= 0 ||
      !observedAt ||
      !since
    ) {
      continue;
    }
    out.push({
      zoneId: r.zone_id,
      basin: typeof r.basin === "string" ? r.basin : "",
      gauge: r.gauge,
      value,
      peak,
      drop,
      observedAt,
      since,
      tambons: Array.isArray(r.tambons) ? r.tambons.map(String) : [],
    });
  }
  return out;
}

/** The biggest fall of several, so a tambon in two basins shows the river that has moved most. */
function deepest(found: ZoneFalling[]): ZoneFalling | null {
  if (found.length === 0) return null;
  return found.reduce((best, f) => (f.drop > best.drop ? f : best));
}

/**
 * The falling river behind an alert: a gauge whose area overlaps the tambons the alert names.
 *
 * Matching on the alert's own area rather than on the reader's tambon means every screen that
 * holds an alert can show the marker - the home hero, a watched place, the map's alert pager -
 * without any of them having to know where the reader is.
 */
export function fallingForAlert(
  falling: ZoneFalling[] | undefined,
  alertTambons: string[],
): ZoneFalling | null {
  if (!falling || falling.length === 0 || alertTambons.length === 0) return null;
  const named = new Set(alertTambons);
  return deepest(falling.filter((f) => f.tambons.some((t) => named.has(t))));
}

/** The same for one zone on the map, which knows its own id: the deepest of its rows. */
export function fallingForZone(
  falling: ZoneFalling[] | undefined,
  zoneId: string,
): ZoneFalling | null {
  if (!falling) return null;
  return deepest(falling.filter((f) => f.zoneId === zoneId));
}

/** Metres, as the rest of the app writes a gauge reading: two decimals. */
export function metres(value: number): string {
  return value.toFixed(2);
}
