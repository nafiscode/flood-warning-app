/**
 * The warning area of each river gauge's automated alarm, and why an automatic all-clear is
 * waiting, as the signals console reads them. Pure: the database answers admin_gauge_areas()
 * and the audit log, and this only shapes them.
 */

export type AreaTambon = { code: string; nameTh: string; nameEn: string; reason: string };

export type GaugeArea = {
  stationId: string;
  code: string;
  armed: boolean;
  reviewedAt: string | null;
  /** True: the alarm warns the whole warning zone, whatever `tambons` proposes. */
  zoneWide: boolean;
  tambons: AreaTambon[];
};

type Row = Record<string, unknown>;

const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const objects = (v: unknown): Row[] =>
  Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : [];

export function toGaugeAreas(rows: unknown): GaugeArea[] {
  return objects(rows).flatMap((row) => {
    const stationId = text(row.station_id);
    if (!stationId) return [];
    return [
      {
        stationId,
        code: text(row.code) ?? "",
        armed: row.armed === true,
        reviewedAt: text(row.reviewed_at),
        zoneWide: row.zone_wide !== false,
        tambons: objects(row.tambons).flatMap((t) => {
          const code = text(t.code);
          return code
            ? [
                {
                  code,
                  nameTh: text(t.name_th) ?? code,
                  nameEn: text(t.name_en) ?? code,
                  reason: t.reason === "manual" ? "manual" : "path",
                },
              ]
            : [];
        }),
      },
    ];
  });
}

export type HeldClear = {
  alertId: string;
  level: string;
  zoneId: string | null;
  /** When the alarm last wrote the reason down. */
  at: number;
  kind: "rain" | "silent" | "high" | "dam" | "alert";
  /** The gauge or dam that holds it. */
  code: string | null;
  /** A drill's alert, never to be read as a real one. */
  drill: boolean;
};

/**
 * The alarm writes a hold down at most once an hour and checks every five minutes, so an older
 * line no longer holds. The same window as the admin bell's (admin_alarm_watch).
 */
const HELD_FRESH_MS = 70 * 60_000;

/** The latest auto_all_clear_held line of each alert still in force. */
export function toHeldClears(log: unknown, inForce: unknown, now: number): HeldClear[] {
  const alerts = new Map(objects(inForce).map((a) => [text(a.id), a]));
  const latest = new Map<string, HeldClear>();
  for (const row of objects(log)) {
    const alertId = text(row.entity_id);
    const details = (row.details ?? {}) as Row;
    const reason = text(details.reason);
    const at = Date.parse(text(row.ts) ?? "");
    const alert = alertId ? alerts.get(alertId) : undefined;
    const level = text(alert?.level);
    if (!alertId || !level || !reason || !(now - at <= HELD_FRESH_MS)) continue;
    if ((latest.get(alertId)?.at ?? -Infinity) >= at) continue;
    const area = /^(silent|high|dam|alert):(.*)$/.exec(reason);
    const kind = (area?.[1] ?? "rain") as HeldClear["kind"];
    latest.set(alertId, {
      alertId,
      level,
      zoneId: text(details.zone),
      at,
      kind,
      // An alert's id says nothing to a reader.
      code: area && kind !== "alert" ? area[2]! : null,
      drill: alert?.is_drill === true,
    });
  }
  return [...latest.values()].sort((a, b) => b.at - a.at);
}
