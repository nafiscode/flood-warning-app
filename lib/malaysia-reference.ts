/** Read-only, non-dispatching cross-border references. Never import into alert or gauge logic. */
export const JPS_KELANTAN =
  "https://publicinfobanjir.water.gov.my/index.php/aras-air/data-paras-air/aras-air-data/?state=KEL&district=ALL&station=ALL";
export const JPS_RANTAU = "https://infobanjirjpskelantan.water.gov.my/WaterLevel/District/7";
export const JPS_JENOB_RAIN = "https://infobanjirjpskelantan.water.gov.my/Rainfall/District/9";
export const MET_DOCS = "https://developer.data.gov.my/realtime-api/weather.en";
export const OPEN_DATA_LICENSE = "https://developer.data.gov.my/faq";
export const WATER_URL = "https://api.data.gov.my/flood-warning?filter=KELANTAN@state";
export const WEATHER_URL = "https://api.data.gov.my/weather/warning?limit=100";
export const STATIONS = [
  { id: "_DTMH0008", name: "Jenob" },
  { id: "_DPMS0003", name: "Rantau Panjang" },
  { id: "_DPMS0008", name: "Kuala Jambu" },
] as const;

export type MalaysiaRegion = "kelantan" | "perlis" | "kedah";
export const REGIONS = ["kelantan", "perlis", "kedah"] as const;

export function malaysiaRegion(value: unknown): MalaysiaRegion {
  return value === "perlis" || value === "kedah" ? value : "kelantan";
}

const REGIONAL = {
  kelantan: {
    state: "KELANTAN",
    url: WATER_URL,
    water: STATIONS,
    rain: [
      { id: "_DTMH0008", name: "Jenob" },
      { id: "_DPMS0003", name: "Rantau Panjang" },
    ],
    match: /\b(kelantan|golok|rantau panjang|pasir mas|tanah merah|tumpat|jeli)\b/i,
    links: [
      [JPS_KELANTAN, "jpsKelantan"],
      [JPS_RANTAU, "jpsRantau"],
      [JPS_JENOB_RAIN, "jpsRain"],
    ],
  },
  perlis: {
    state: "PERLIS",
    url: "https://api.data.gov.my/flood-warning?filter=PERLIS@state",
    water: [
      { id: "6602004_", name: "Sg. Jarum (Kg. Masjid)" },
      { id: "6502011_", name: "Empangan Timah Tasuh" },
      { id: "26768", name: "Sg. Perlis (Tebing Tinggi)" },
    ],
    rain: [
      { id: "26443", name: "Lubuk Sireh" },
      { id: "6502011_", name: "Empangan Timah Tasuh" },
    ],
    match: /\b(perlis|padang besar|kangar|arau|timah tasoh|timah tasuh|lubuk sireh|kaki bukit)\b/i,
    links: [
      [
        "https://publicinfobanjir.water.gov.my/aras-air/data-paras-air/?state=PLS&type=NEGERI",
        "jpsWater",
      ],
      ["https://publicinfobanjir.water.gov.my/hujan-cfop/?state=PLS", "jpsRainfall"],
    ],
  },
  kedah: {
    state: "KEDAH",
    url: "https://api.data.gov.my/flood-warning?filter=KEDAH@state",
    water: [
      { id: "6404010_", name: "Sg. Laka (Kg. Padang Pasir)" },
      { id: "K000009_", name: "Sg. Badak (ABM)" },
      { id: "K000006_", name: "Sg. Durian Burung (Kota Putra)" },
    ],
    rain: [
      { id: "6504180_", name: "Bukit Kayu Hitam" },
      { id: "K000006_", name: "Durian Burung" },
    ],
    match:
      /\b(kedah|kubang pasu|padang terap|bukit kayu hitam|sintok|durian burung|kuala nerang|jitra)\b/i,
    links: [
      [
        "https://publicinfobanjir.water.gov.my/aras-air/data-paras-air/?state=KDH&type=NEGERI",
        "jpsWater",
      ],
      ["https://publicinfobanjir.water.gov.my/hujan-cfop/?state=KDH", "jpsRainfall"],
    ],
  },
} as const;

/** The state name the source uses and its fixed open-data address. */
export function regionSource(region: MalaysiaRegion): { state: string; url: string } {
  const { state, url } = REGIONAL[region];
  return { state, url };
}

export function jpsLinks(region: MalaysiaRegion) {
  return REGIONAL[region].links;
}

type RecordValue = Record<string, unknown>;
const record = (x: unknown): RecordValue | null =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? (x as RecordValue) : null;
const text = (x: unknown): string => (typeof x === "string" ? x.trim() : "");

/** Source timestamps have no zone: Malaysia standard time (UTC+08:00), never browser time. */
export function malaysiaTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, ys, ms, ds, hs, mins, ss] = match;
  const [y, m, d, h, min, s] = [ys, ms, ds, hs, mins, ss].map(Number);
  const local = Date.UTC(y!, m! - 1, d!, h!, min!, s!);
  const date = new Date(local);
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() + 1 !== m ||
    date.getUTCDate() !== d ||
    date.getUTCHours() !== h ||
    date.getUTCMinutes() !== min ||
    date.getUTCSeconds() !== s
  )
    return null;
  return local - 8 * 3_600_000;
}

type WaterStatus = "fresh" | "stale" | "unavailable";
export type WaterReference = {
  id: string;
  name: string;
  status: WaterStatus;
  observedAt: number | null;
  metres: number | null;
};

/** Reject stale, future, invalid, duplicate and offline readings. The feed's thresholds
 * are currently inconsistent, so never calculate or display a severity from this API. */
export function waterReferences(
  raw: unknown,
  now: number,
  region: MalaysiaRegion = "kelantan",
): WaterReference[] {
  const records = Array.isArray(raw) ? raw.map(record).filter((r) => r !== null) : [];
  const config = REGIONAL[region];
  return config.water.map(({ id, name }) => {
    const matches = records.filter((r) => r.station_id === id && r.state === config.state);
    const row = matches.length === 1 ? matches[0] : null;
    const at = malaysiaTime(row?.water_level_update_datetime);
    const base = { id, name, observedAt: at, metres: null };
    if (
      !row ||
      at === null ||
      at > now ||
      row.station_status !== "ON" ||
      row.water_level_status !== "ON" ||
      typeof row.water_level_current !== "number" ||
      !Number.isFinite(row.water_level_current) ||
      row.water_level_current <= -999
    )
      return { ...base, status: "unavailable" };
    if (now - at > 3_600_000) return { ...base, status: "stale" };
    return { ...base, status: "fresh", metres: row.water_level_current };
  });
}

export type RantauReference = { reading: WaterReference; thresholdsMatch: boolean };

/** Cross-check the open JSON station identity and three independent station thresholds
 * against the official Rantau Panjang JPS reference checked 30 Dec 2026 (7/8/9m).
 * A site change, stale or contradictory JSON, or missing station identity fails closed.
 * This is not a common datum conversion, and no website data is scraped into the app. */
export function rantauReference(raw: unknown, now: number): RantauReference | null {
  const candidates = waterReferences(raw, now, "kelantan").filter((r) => r.id === "_DPMS0003");
  const reading = candidates.length === 1 ? candidates[0]! : null;
  if (!reading) return null;
  const matches = Array.isArray(raw)
    ? raw
        .map(record)
        .filter((r) => r !== null && r.station_id === "_DPMS0003" && r.state === "KELANTAN")
    : [];
  const row = matches.length === 1 ? matches[0] : null;
  return {
    reading,
    thresholdsMatch:
      !!row &&
      row.station_code === "DPMS0003" &&
      row.main_basin === "Sungai Golok" &&
      row.water_level_alert_level === 7 &&
      row.water_level_warning_level === 8 &&
      row.water_level_danger_level === 9,
  };
}

export type RainReference = Omit<WaterReference, "metres"> & { millimetres: number | null };

/** Observed hourly rain is separate from river stage, forecast, and Thai catchment rainfall. */
export function rainReferences(
  raw: unknown,
  now: number,
  region: MalaysiaRegion = "kelantan",
): RainReference[] {
  const records = Array.isArray(raw) ? raw.map(record).filter((r) => r !== null) : [];
  const config = REGIONAL[region];
  return config.rain.map(({ id, name }) => {
    const matches = records.filter((r) => r.station_id === id && r.state === config.state);
    const row = matches.length === 1 ? matches[0] : null;
    const at = malaysiaTime(row?.rainfall_update_datetime);
    const base = { id, name, observedAt: at, millimetres: null };
    if (
      !row ||
      at === null ||
      at > now ||
      row.station_status !== "ON" ||
      row.rainfall_status !== "ON" ||
      typeof row.rainfall_latest_1hr !== "number" ||
      !Number.isFinite(row.rainfall_latest_1hr) ||
      row.rainfall_latest_1hr < 0 ||
      row.rainfall_latest_1hr > 500
    )
      return { ...base, status: "unavailable" };
    if (now - at > 3_600_000) return { ...base, status: "stale" };
    return { ...base, status: "fresh", millimetres: row.rainfall_latest_1hr };
  });
}

export type WeatherReference = {
  issuedAt: number;
  startsAt: number;
  endsAt: number;
  heading: string;
  detail: string;
  language: "en" | "ms";
};
/** Only active, timestamp-valid MET advisories mentioning the selected state or nearby names.
 * No claim of applicability to Thai areas, even when the source mentions a border location. */
export function weatherReferences(
  raw: unknown,
  now: number,
  locale: string,
  region: MalaysiaRegion = "kelantan",
): WeatherReference[] | null {
  if (!Array.isArray(raw)) return null;
  const found: WeatherReference[] = [];
  for (const input of raw) {
    const row = record(input);
    if (!row) continue;
    const issue = record(row.warning_issue);
    const issuedAt = malaysiaTime(issue?.issued);
    const startsAt = malaysiaTime(row.valid_from);
    const endsAt = malaysiaTime(row.valid_to);
    if (
      issuedAt === null ||
      startsAt === null ||
      endsAt === null ||
      issuedAt > now ||
      startsAt > now ||
      endsAt <= now ||
      startsAt >= endsAt
    )
      continue;
    const en = [issue?.title_en, row.heading_en, row.text_en].map(text).join(" ");
    const ms = [issue?.title_bm, row.heading_bm, row.text_bm].map(text).join(" ");
    if (!REGIONAL[region].match.test(en + " " + ms)) continue;
    const useMalay = locale === "ms" ? !!text(row.text_bm) : !text(row.text_en);
    const detail = text(useMalay ? row.text_bm : row.text_en).replace(/[\u0000-\u001f]+/g, " ");
    const heading = text(
      useMalay ? row.heading_bm || issue?.title_bm : row.heading_en || issue?.title_en,
    );
    if (!detail || !heading) continue;
    if (found.some((w) => w.issuedAt === issuedAt && w.heading === heading && w.detail === detail))
      continue;
    found.push({ issuedAt, startsAt, endsAt, heading, detail, language: useMalay ? "ms" : "en" });
  }
  return found.sort((a, b) => b.issuedAt - a.issuedAt).slice(0, 10);
}

/** Fixed official URLs; short cache and timeout; no account details or dispatch side effects. */
export async function readMalaysiaReference(
  locale: string,
  region: MalaysiaRegion = "kelantan",
  fetcher: typeof fetch = fetch,
) {
  const read = async (url: string): Promise<unknown> => {
    try {
      const response = await fetcher(url, {
        next: { revalidate: 300 },
        signal: AbortSignal.timeout(6_000),
        headers: { Accept: "application/json" },
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  const [water, weather] = await Promise.all([read(REGIONAL[region].url), read(WEATHER_URL)]);
  const now = Date.now();
  return {
    water: waterReferences(water, now, region),
    rantau: region === "kelantan" ? rantauReference(water, now) : null,
    rain: rainReferences(water, now, region),
    weather: weatherReferences(weather, now, locale, region),
    checkedAt: now,
  };
}
