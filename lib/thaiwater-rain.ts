import { distanceKm } from "@/lib/tmd-stations";

export const THAIWATER_PROVINCES = ["90", "94", "95", "96"] as const;
export const thaiWaterRainUrl = (province: (typeof THAIWATER_PROVINCES)[number]) =>
  `https://api-v3.thaiwater.net/api/v1/thaiwater30/provinces/rain24?include_zero=1&province_code=${province}`;

export type RainStation = {
  id: string;
  code: string | null;
  name: { th: string; en: string };
  agency: { th: string; en: string };
  lat: number;
  lon: number;
  at: string;
  rain1h: number | null;
  rain24h: number | null;
};
type RecordRow = Record<string, unknown>;
const obj = (v: unknown): RecordRow =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as RecordRow) : {};
const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 140) : "");
const number = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const rainfall = (v: unknown) => {
  const n = number(v);
  return n !== null && n >= 0 ? n : null;
};
const names = (v: unknown) => {
  const o = obj(v);
  return { th: text(o.th), en: text(o.en) };
};

export function thaiRainStamp(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) return null;
  const clock = v.replace(" ", "T") + ":00";
  const parsed = Date.parse(clock + "+07:00");
  if (
    !Number.isFinite(parsed) ||
    new Date(parsed + 7 * 3600_000).toISOString().slice(0, 19) !== clock
  )
    return null;
  return new Date(parsed).toISOString();
}

export function parseThaiWaterRain(raw: unknown): RainStation[] {
  const payload = obj(raw);
  if (payload.result !== "OK" || !Array.isArray(payload.data)) return [];
  return payload.data.flatMap((row) => {
    const r = obj(row),
      station = obj(r.station),
      agency = obj(r.agency);
    const lat = number(station.tele_station_lat),
      lon = number(station.tele_station_long);
    const at = thaiRainStamp(r.rainfall_datetime),
      rain1h = rainfall(r.rain_1h),
      rain24h = rainfall(r.rain_24h);
    const id = station.id;
    if (
      (typeof id !== "number" && typeof id !== "string") ||
      lat === null ||
      lon === null ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 ||
      !at ||
      (rain1h === null && rain24h === null)
    )
      return [];
    return [
      {
        id: String(id),
        code: text(station.tele_station_oldcode) || null,
        name: names(station.tele_station_name),
        agency: names(agency.agency_shortname),
        lat,
        lon,
        at,
        rain1h,
        rain24h,
      },
    ];
  });
}

/** Keep exact old code plus co-location first, then actual named neighbouring observations.
 * Do not infer upstream location, rainfall in the same catchment, or dry conditions elsewhere.
 */
export function nearbyThaiWaterRain(
  rows: RainStation[],
  place: { lat: number; lon: number; code?: string | null },
  now: number,
) {
  const dedup = new Map<string, RainStation>();
  for (const row of rows) {
    const at = Date.parse(row.at);
    if (!Number.isFinite(at) || at > now || now - at > 3 * 3600_000) continue;
    const old = dedup.get(row.id);
    if (!old || Date.parse(old.at) < at) dedup.set(row.id, row);
  }
  return [...dedup.values()]
    .map((row) => {
      const km = distanceKm(place, row);
      return { ...row, distanceKm: km, exact: !!place.code && place.code === row.code && km <= 1 };
    })
    .filter((row) => row.distanceKm <= 15)
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        Number(b.rain1h !== null) - Number(a.rain1h !== null) ||
        a.distanceKm - b.distanceKm,
    )
    .slice(0, 4);
}
