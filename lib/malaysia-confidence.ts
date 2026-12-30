/** Non-dispatching evidence only. Never imported by public or automatic alert logic.
 * The only currently verified direct pair is the same Golok river reach:
 * Thai RID X.119A and Malaysian DID Rantau Panjang (0740121WL / _DPMS0003).
 * These observations share river conditions, not a surveyed common stage datum or flood extent.
 */
import type { MalaysiaRegion, RantauReference } from "@/lib/malaysia-reference";

const HOUR = 3_600_000;
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const rows = (v: unknown) => (Array.isArray(v) ? v.map(record).filter((x) => x !== null) : []);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const unique = <T>(xs: T[]): T | null => (xs.length === 1 ? xs[0]! : null);
export const RID_GOLOK =
  "https://water.rid.go.th/hyd/Report/2567/รายงานออกสนาม_สงขลา-ใต้ออกล่าง_2567.pdf#page=56";

export type ThaiGolok = {
  zoneId: string;
  observedAt: number;
  value: number;
  bank: number;
  watch: number;
  warning: number;
  reviewed: boolean;
  suspect: boolean;
};

/** Read only the exact gauge within the exact current Thai basin. Missing suspect/level
 * metadata is not treated as cleared, a guessed reading, or a reviewed threshold. */
export function thaiGolokReference(signals: unknown, levels: unknown): ThaiGolok | null {
  const zone = unique(rows(record(signals)?.zones).filter((z) => z.basin === "kolok"));
  if (!zone || typeof zone.id !== "string" || !zone.id) return null;
  const gauge = unique(rows(zone.gauges).filter((g) => g.code === "X.119A"));
  if (!gauge || typeof gauge.id !== "string" || !Object.hasOwn(gauge, "suspectSince")) return null;
  const level = unique(rows(levels).filter((l) => l.station_id === gauge.id));
  if (
    !level ||
    !finite(level.watch_m) ||
    !finite(level.warning_m) ||
    !finite(level.evacuate_m) ||
    !finite(gauge.bank) ||
    !(level.watch_m < level.warning_m && level.warning_m < level.evacuate_m) ||
    level.evacuate_m !== gauge.bank
  )
    return null;
  if (!Array.isArray(gauge.series) || !gauge.series.length) return null;
  const points: [number, number][] = [];
  for (const point of gauge.series) {
    if (
      !Array.isArray(point) ||
      typeof point[0] !== "string" ||
      !/(?:Z|[+-]\d{2}:\d{2})$/i.test(point[0]) ||
      !finite(point[1]) ||
      point[1] <= -999
    )
      return null;
    const at = Date.parse(point[0]);
    if (!Number.isFinite(at)) return null;
    points.push([at, point[1]]);
  }
  points.sort((a, b) => b[0] - a[0]);
  const latest = points[0]!;
  if (points.filter(([at]) => at === latest[0]).length !== 1) return null;
  return {
    zoneId: zone.id,
    observedAt: latest[0],
    value: latest[1],
    bank: gauge.bank,
    watch: level.watch_m,
    warning: level.warning_m,
    reviewed: level.provisional === false && record(level.method)?.bank_suspect !== true,
    suspect: gauge.suspectSince !== null || record(level.method)?.bank_suspect === true,
  };
}

export type CrossBorderReviewStatus =
  | "regionalOnly"
  | "thaiUnavailable"
  | "thaiSuspect"
  | "thaiStale"
  | "localCritical"
  | "thaiBelowWatch"
  | "malaysiaUnavailable"
  | "malaysiaStale"
  | "malaysiaUnverified"
  | "timeMismatch"
  | "thaiProvisional"
  | "supportsReview"
  | "notCorroborated";

export type CrossBorderReview = {
  status: CrossBorderReviewStatus;
  thai: ThaiGolok | null;
  malaysia: RantauReference | null;
};

/** Positive corroboration only, with a deliberately conservative 1h pairing window for
 * the nearby gauges. No automatic confidence score, travel-time estimate, geographic
 * expansion, alert severity, activation, delay, cancellation or return decision. */
export function crossBorderReview(
  region: MalaysiaRegion,
  thai: ThaiGolok | null,
  malaysia: RantauReference | null,
  now: number,
): CrossBorderReview {
  const result = (status: CrossBorderReviewStatus): CrossBorderReview => ({
    status,
    thai,
    malaysia,
  });
  if (region !== "kelantan") return { status: "regionalOnly", thai: null, malaysia: null };
  if (!thai || !finite(thai.value) || !finite(thai.observedAt) || thai.observedAt > now)
    return result("thaiUnavailable");
  if (thai.suspect) return result("thaiSuspect");
  if (now - thai.observedAt > HOUR) return result("thaiStale");
  // No foreign data is needed for a critical measured Thai level.
  if (thai.value >= thai.bank) return result("localCritical");
  if (thai.value < thai.watch) return result("thaiBelowWatch");
  if (!malaysia || malaysia.reading.status === "unavailable") return result("malaysiaUnavailable");
  const { reading } = malaysia;
  if (reading.status === "stale" || (finite(reading.observedAt) && now - reading.observedAt > HOUR))
    return result("malaysiaStale");
  if (
    !finite(reading.observedAt) ||
    reading.observedAt > now ||
    !finite(reading.metres) ||
    reading.id !== "_DPMS0003" ||
    reading.status !== "fresh"
  )
    return result("malaysiaUnavailable");
  // Reject the demonstrably inconsistent JSON thresholds (notably Warning=5 in Feb 2024).
  if (!malaysia.thresholdsMatch) return result("malaysiaUnverified");
  if (Math.abs(thai.observedAt - reading.observedAt) > HOUR) return result("timeMismatch");
  if (!thai.reviewed) return result("thaiProvisional");
  // Compare each gauge only with its OWN warning/alert line; never subtract levels across the river.
  const supportingLevel = thai.value >= thai.warning ? 8 : 7;
  return result(reading.metres >= supportingLevel ? "supportsReview" : "notCorroborated");
}
