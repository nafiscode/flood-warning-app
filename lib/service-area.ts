import { SERVICE_OUTLINE } from "@/lib/service-outline.generated";

/**
 * Is a place inside the four provinces Jaga serves (owner, 29 Nov 2026)?
 *
 * Somebody in Bangkok pressed SOS: nothing checked where they were, and the request sat on the
 * admins' board with "tambon unknown" and no team able to take it. The SOS, food-and-water and
 * flood-report screens now ask this before they offer to send, and outside the area they say so
 * and point to 1784 and 1669 instead (safety rule 10's wording for a place Jaga doesn't cover).
 *
 * It is made to be wrong in the safe direction, because a person who is really in the area must
 * never be turned away by a bad fix (safety rule 1):
 *  - "outside" needs the place to be more than `MARGIN_KM` beyond the outline, plus the fix's own
 *    stated accuracy. A coastline, a border village and a phone that places you a few kilometres
 *    off all stay inside.
 *  - No place at all, or one that is not a number, is "unknown", and unknown is never blocked.
 *  - The outline travels with the page (about 10 KB), so the answer needs no network and works
 *    with no signal (safety rule 7).
 * It is a screen on what a person is shown. The server still accepts every request it is sent
 * (safety rule 1): a request that gets through lands without a tambon, and the admins see that.
 */

/** How far past the outline a place must be before it counts as outside, before its accuracy. */
export const MARGIN_KM = 10;

export type AreaCheck = "inside" | "outside" | "unknown";

type Point = { lat: number; lon: number };

/** Kilometres east and north of `origin`, flat-earth: exact enough over a few hundred km. */
function offset(origin: Point, lon: number, lat: number): [number, number] {
  const kmPerLon = 111.32 * Math.cos((origin.lat * Math.PI) / 180);
  return [(lon - origin.lon) * kmPerLon, (lat - origin.lat) * 110.57];
}

/** Distance from the origin (0, 0) to the segment a-b, kilometres. */
function toSegment(a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / length2));
  return Math.hypot(a[0] + t * dx, a[1] + t * dy);
}

/** Whether the point is inside the ring, by ray casting. */
function within(point: Point, ring: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > point.lat !== yj > point.lat) {
      const x = ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
      if (point.lon < x) inside = !inside;
    }
  }
  return inside;
}

/** How far the place is from the nearest edge of the service area, in km; 0 when inside. */
export function distanceOutsideKm(point: Point): number {
  let nearest = Infinity;
  for (const ring of SERVICE_OUTLINE) {
    if (within(point, ring)) return 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = offset(point, ring[j]![0], ring[j]![1]);
      const b = offset(point, ring[i]![0], ring[i]![1]);
      nearest = Math.min(nearest, toSegment(a, b));
    }
  }
  return nearest;
}

/**
 * Inside, outside, or not known. `accuracyM` is the fix's own stated accuracy in metres; a place
 * that could be anywhere within it is only outside if all of that is outside.
 */
export function checkServiceArea(
  point: Point | null | undefined,
  accuracyM?: number | null,
): AreaCheck {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return "unknown";
  if (Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) return "unknown";
  const slack =
    Number.isFinite(accuracyM) && (accuracyM as number) > 0 ? (accuracyM as number) / 1000 : 0;
  return distanceOutsideKm(point) > MARGIN_KM + slack ? "outside" : "inside";
}

/** True only when the place is known and beyond the margin. Unknown is never "outside". */
export function isOutsideServiceArea(
  point: Point | null | undefined,
  accuracyM?: number | null,
): boolean {
  return checkServiceArea(point, accuracyM) === "outside";
}
