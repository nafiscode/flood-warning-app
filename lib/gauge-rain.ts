import { isAutomaticGaugeAlert } from "@/lib/automatic-gauge-evidence";
import type { Gauge } from "@/lib/map-data";
import type { PublicStatus } from "@/lib/public-status";
import { distanceKm, type TmdStation } from "@/lib/tmd-stations";
import type { RainPlace } from "@/lib/place-rain";

const PREFIX = "gauge-rain:";
export const gaugeRainId = (id: string) => PREFIX + id;
export const gaugeRainCode = (id: string) =>
  id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null;

export function gaugeRainPlaces(
  status: PublicStatus | null,
  gauges: Gauge[],
  now: number,
): RainPlace[] {
  const at = Date.parse(status?.generatedAt ?? "");
  // Do not animate a saved status after the public feed stopped updating.
  if (!status?.inService || !Number.isFinite(at) || at > now || now - at > 5 * 60_000) return [];
  const codes = new Set(status.alerts.filter(isAutomaticGaugeAlert).map((a) => a.gauge));
  return gauges
    .filter(
      (g) =>
        codes.has(g.code) &&
        Number.isFinite(g.lat) &&
        Number.isFinite(g.lon) &&
        Math.abs(g.lat) <= 90 &&
        Math.abs(g.lon) <= 180,
    )
    .map((g) => ({
      id: gaugeRainId(g.id),
      lat: g.lat,
      lon: g.lon,
      home: false,
      gauge: true,
    }));
}

/** Named station observations are not gauge-vicinity observations or catchment averages.
 * 25 km is a display cutoff only, not a claim rainfall is spatially representative.
 */
export function nearbyGaugeRainStations(
  stations: TmdStation[],
  place: { lat: number; lon: number },
  now: number,
) {
  return stations
    .filter(
      (s) =>
        !!s.observedAt &&
        Number.isFinite(Date.parse(s.observedAt)) &&
        Date.parse(s.observedAt) <= now &&
        now - Date.parse(s.observedAt) <= 6 * 3600_000 &&
        typeof s.rain24hMm === "number" &&
        Number.isFinite(s.rain24hMm) &&
        s.rain24hMm >= 0 &&
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lon),
    )
    .map((s) => ({ ...s, distanceKm: distanceKm(place, s) }))
    .filter((s) => s.distanceKm <= 25)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 3);
}
