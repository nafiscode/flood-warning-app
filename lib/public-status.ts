import { ALERT_LEVELS, type AlertLevel } from "@/lib/brand/tokens";
import type { ZoneFalling } from "@/lib/water-falling";

export { alertWords, fillArea } from "@/lib/alert-words";

/** One alert in force, as /api/public/status gives it. Times are ISO strings in UTC. */
export type PublicAlert = {
  id: string;
  hazard: string;
  level: AlertLevel;
  reason: string;
  /** Reviewed template text per language; Thai is always there. */
  messages: Record<string, string>;
  issuedAt: string;
  nextUpdateAt: string;
  /** Expected flooding and return windows: always ranges, always estimates (safety rule 8). */
  onset: [string, string] | null;
  returnWindow: [string, string] | null;
  /** Where the information came from. */
  source: string | null;
  tambons: string[];
  /**
   * Published by the automated alarm with no admin acting (safety rule 2's one exception), so the
   * issuer line must not say an admin issued it.
   */
  auto?: boolean;
  /** The river gauge whose reading set this alert off: its station code. Automatic alerts only. */
  gauge?: string | null;
  /**
   * A dam release notice carries the figures a screen needs to say when the water reaches **this**
   * place: the dam it came from and the time a person said the gates opened. Null on every other
   * alert (spec section 15).
   */
  release: DamRelease | null;
  /**
   * A drill the admins are sending on purpose (A10, the owner on 20 Oct). It keeps its level
   * badge, because the whole point is that it looks like the real thing - and every screen that
   * shows it must say, in words, that it is a drill and that nothing is being asked.
   */
  drill?: boolean;
};

export type DamRelease = {
  damCode: string;
  gatesOpenAt: string;
  releaseCms: number | null;
  expectedEndAt: string | null;
};

export type PublicStatus = {
  generatedAt: string;
  /**
   * False until the owner switches the service on at launch (decision 2026-10-08). While false,
   * a tambon without an alert shows "not in service yet", never Normal.
   */
  inService: boolean;
  /** Newest first. */
  alerts: PublicAlert[];
  /**
   * Zones under an alert whose river is measurably falling (5 Dec 2026). A marker beside the
   * level, never a level: see lib/water-falling.ts. Optional, so a payload from a database
   * without `zone_water_falling()` - or a fixture written before it existed - is still valid and
   * simply shows no marker.
   */
  falling?: ZoneFalling[];
};

/** What a tambon shows. "notInService" and "unknown" are not levels and never look like one. */
export type AreaStatus =
  { kind: "alert"; alert: PublicAlert } | { kind: "normal" } | { kind: "notInService" };

/** For ordering only ("most severe first"): return sits just above normal. */
const SEVERITY: Record<AlertLevel, number> = {
  normal: 0,
  return: 1,
  watch: 2,
  warning: 3,
  evacuate: 4,
};

type Ranked = { level: AlertLevel; drill?: boolean };

/**
 * How much an alert matters beside another: any real alert before any drill, then by level. The
 * one place this order is kept; every list and every "which one shows" goes through it.
 */
export function alertRank(a: Ranked): number {
  return (a.drill ? 0 : 10) + SEVERITY[a.level];
}

/** For sorting: real before drill, then the most severe, then the newest. */
export function mostSevereFirst(
  a: Ranked & Pick<PublicAlert, "issuedAt">,
  b: Ranked & Pick<PublicAlert, "issuedAt">,
): number {
  return alertRank(b) - alertRank(a) || Date.parse(b.issuedAt) - Date.parse(a.issuedAt);
}

/**
 * Of several alerts in force on one tambon, the one it shows: a real one before any drill, then
 * the most severe, then the newest. A later, lower alert never lowers the level (safety rule 3),
 * and one past its next-update time counts like any other. `tambon_level()` in the database keeps
 * the same rule, and leaves drills out altogether.
 */
export function mostSevereAlert<T extends Ranked>(newestFirst: readonly T[]): T | null {
  let best: T | null = null;
  for (const a of newestFirst) {
    if (!best || alertRank(a) > alertRank(best)) best = a;
  }
  return best;
}

/** The alert in force that decides what a tambon shows: the most severe naming it. */
export function alertForTambon(
  status: PublicStatus,
  tambon: string,
  hazard = "flood",
): PublicAlert | null {
  return mostSevereAlert(
    status.alerts.filter((a) => a.hazard === hazard && a.tambons.includes(tambon)),
  );
}

export function areaStatus(status: PublicStatus, tambon: string): AreaStatus {
  const alert = alertForTambon(status, tambon);
  if (alert) return { kind: "alert", alert };
  return status.inService ? { kind: "normal" } : { kind: "notInService" };
}

/**
 * The reason in the reader's language. An alert made in the console carries its template's
 * reason per language beside the Thai one (`reason_ms`, `reason_en`); anything older, or sent
 * another way, has the Thai reason only.
 */
export function reasonFor(alert: Pick<PublicAlert, "reason" | "messages">, locale: string): string {
  return alert.messages[`reason_${locale}`] ?? alert.reason;
}

/** Past its next-update time. A marker beside the level, never a change of level (rule 3). */
export function isStale(alert: Pick<PublicAlert, "nextUpdateAt">, now: number): boolean {
  return now > Date.parse(alert.nextUpdateAt);
}

export function severity(status: AreaStatus): number {
  return status.kind === "alert" ? SEVERITY[status.alert.level] : 0;
}

/** True when any tambon has an alert above Normal: the map then opens on the live view. */
export function hasActiveAlerts(status: PublicStatus | null): boolean {
  return !!status && status.alerts.some((a) => a.level !== "normal");
}

/** Levels that mean an alert is in force and asks something of people - not Normal, not the all-clear. */
const IN_FORCE_LEVELS = new Set<AlertLevel>(["watch", "warning", "evacuate"]);

/**
 * How many tambons are under an in-force alert (Watch, Warning or Evacuate) right now, not
 * counting the reader's own areas. It is what the quiet "an alert is in force in N areas" line on
 * the home screen counts: the line says Jaga is live and points to the map, so a reader whose own
 * tambon is quiet still learns that something is happening elsewhere. It carries no level and no
 * alert colour of its own - the hero above it stays the one thing that says what level the reader
 * is at (safety rules 3 and 10). The all-clear is left out: it means the emergency is over, not
 * that an area needs attention now.
 */
export function alertsElsewhereCount(
  status: PublicStatus | null,
  mine: string[] = [],
  hazard = "flood",
): number {
  if (!status) return 0;
  const skip = new Set(mine);
  const codes = new Set<string>();
  for (const a of status.alerts) {
    if (a.hazard !== hazard || !IN_FORCE_LEVELS.has(a.level)) continue;
    for (const c of a.tambons) if (!skip.has(c)) codes.add(c);
  }
  return codes.size;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function range(from: unknown, to: unknown): [string, string] | null {
  const a = isoOrNull(from);
  const b = isoOrNull(to);
  return a && b ? [a, b] : null;
}

/**
 * One row of public_alert_status() as a PublicAlert, or null when it lacks what safety rule 3
 * requires. An alert that can't be shown properly is left out rather than shown half.
 */
export function toPublicAlert(row: Record<string, unknown>): PublicAlert | null {
  const level = row.level as AlertLevel;
  const issuedAt = isoOrNull(row.issued_at);
  const nextUpdateAt = isoOrNull(row.next_update_at);
  const messages = (row.messages ?? {}) as Record<string, unknown>;
  if (
    typeof row.alert_id !== "string" ||
    !ALERT_LEVELS.includes(level) ||
    !issuedAt ||
    !nextUpdateAt ||
    typeof row.reason !== "string" ||
    typeof messages.th !== "string" ||
    !Array.isArray(row.tambons)
  ) {
    return null;
  }
  return {
    id: row.alert_id,
    hazard: String(row.hazard_type),
    level,
    reason: row.reason,
    messages: Object.fromEntries(
      Object.entries(messages).filter((e): e is [string, string] => typeof e[1] === "string"),
    ),
    issuedAt,
    nextUpdateAt,
    onset: range(row.onset_from, row.onset_to),
    returnWindow: range(row.return_from, row.return_to),
    source: typeof row.source === "string" && row.source !== "" ? row.source : null,
    tambons: row.tambons.map(String),
    auto: isAutoAlarm(row.details),
    gauge: toTriggerGauge(row.details),
    drill: row.drill === true,
    release: toRelease(row.details),
  };
}

function isAutoAlarm(details: unknown): boolean {
  return (
    !!details &&
    typeof details === "object" &&
    (details as { kind?: unknown }).kind === "auto_alarm"
  );
}

function toTriggerGauge(details: unknown): string | null {
  if (!isAutoAlarm(details)) return null;
  const code = (details as { gauge?: unknown }).gauge;
  return typeof code === "string" && code !== "" ? code : null;
}

/**
 * The dam release half of an alert, if that is what it is. A notice with no time for the gates is
 * no use to the arrival sums and is dropped: better no clock than one counted from a guess.
 */
function toRelease(details: unknown): DamRelease | null {
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  if (d.kind !== "dam_release" || typeof d.damCode !== "string") return null;
  const gatesOpenAt = isoOrNull(d.gatesOpenAt);
  if (!gatesOpenAt) return null;
  const cms = Number(d.releaseCms);
  return {
    damCode: d.damCode,
    gatesOpenAt,
    releaseCms: Number.isFinite(cms) ? cms : null,
    expectedEndAt: isoOrNull(d.expectedEndAt),
  };
}

/**
 * When the gates of this dam opened, according to the notice in force for this person's tambon -
 * and nothing at all when no notice names them. This is the only way a clock time ever reaches
 * the dam screens; the hourly feed lags by hours and can never stand in for it.
 */
export function damReleaseAt(
  status: PublicStatus | null,
  damCode: string,
  tambon: string | null,
): string | null {
  if (!status || !tambon) return null;
  const naming = status.alerts.filter(
    (a) => a.release?.damCode === damCode && a.tambons.includes(tambon),
  );
  // A drill's gates never opened: its clock counts only where there is no real release.
  const alert = naming.find((a) => !a.drill) ?? naming[0];
  return alert?.release?.gatesOpenAt ?? null;
}

export const STATUS_URL = "/api/public/status";

declare global {
  interface Window {
    __jagaStatus?: Promise<PublicStatus | null>;
  }
}

/**
 * A few bytes of script for a page's HTML: ask for the alert status at once, while the rest of
 * the app is still downloading (slow 3G). usePublicStatus() picks the answer up.
 */
export const EARLY_STATUS_SCRIPT = `window.__jagaStatus=fetch("${STATUS_URL}",{cache:"no-store"}).then(function(r){return r.ok?r.json():null}).catch(function(){return null})`;
