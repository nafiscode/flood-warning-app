/**
 * The bell: what a person missed (the owner's request, 10 Oct).
 *
 * A notification reaches a phone once, at the moment it is sent. Someone asleep, out of signal,
 * or without notifications turned on never sees it. This builds the catch-up list they find when
 * they next open Jaga: the last fourteen days of everything that concerned them, newest first.
 *
 * Nothing here reads the database or the browser. It turns what the app already has — the feed
 * rows from public_notices(), the person's own places, and the SOS cases their phone remembers —
 * into one list of items, each with a stable id so "already read" can be remembered.
 */
import type { Area } from "@/lib/area";
import type { AlertLevel } from "@/lib/brand/tokens";
import { fieldNews, type MyFieldRescue } from "@/lib/field-rescue";
import { unitNews, type FieldWaiting, type UnitRequest } from "@/lib/journey";
import { ALERT_LEVELS } from "@/lib/brand/tokens";
import type { MyPlaces } from "@/lib/me";
import type { SosTimeline } from "@/lib/sos";

/** How far back the bell looks. Fourteen days covers a whole flood episode (owner, 10 Oct). */
export const WINDOW_DAYS = 14;
const WINDOW_MS = WINDOW_DAYS * 24 * 3600_000;

/** A place of the person's that an alert names, for "your home and Mum's house" (spec 4.8). */
export type NoticePlace = { label: string; tambon: string };

type Base = {
  /** Stable across reloads and phones: what "already read" is remembered by. */
  id: string;
  /** When it happened. The list is sorted on this, newest first. */
  at: string;
  /** Which of the person's places it concerns; empty for something sent to everyone. */
  places: NoticePlace[];
};

export type NoticeItem = Base &
  (
    | {
        kind: "alert";
        level: AlertLevel;
        hazard: string;
        reason: string;
        messages: Record<string, string>;
        nextUpdateAt: string | null;
        source: string | null;
        /** The alert this item is about, for the link to the full alert. */
        alertId: string;
        /** A drill the admins sent: the card says so instead of reading as a warning (A10). */
        drill?: boolean;
        /**
         * Set when none of the person's own places is in the alert: an admin who chose to hear
         * every alert, everywhere. How many tambons it covers, said instead of "your area".
         */
        elsewhere?: number;
      }
    | {
        kind: "alertEnded";
        level: AlertLevel;
        hazard: string;
        messages: Record<string, string>;
        alertId: string;
      }
    | { kind: "announcement"; messages: Record<string, string>; cta?: "share_app" }
    | {
        kind: "sos";
        caseId: string;
        event: SosNews;
        unitName: string | null;
        /** A request for food and water reads differently from a rescue. */
        supplies: boolean;
      }
    | {
        kind: "unit";
        /** The three decisions, and the three parts an admin may correct and tell the team of. */
        event:
          "verified" | "rejected" | "suspended" | "editedDetails" | "editedContact" | "editedScope";
        unitName: string;
        /** The admin's reason, when the registration was turned down. */
        reason?: string | null;
      }
    | { kind: "field"; event: "approved" | "rejected" }
    | {
        /**
         * For a verified team's people, on a device where Jaga is not installed (27 Nov 2026): put
         * Jaga on this device, so an offered case can reach it. Stays until it is installed; never
         * rings, and says nothing about any alert. `device` is in the id so a phone and a laptop
         * are each told once.
         */
        kind: "teamInstall";
        device: "phone" | "computer";
      }
    | { kind: "fieldWaiting"; count: number }
    | { kind: "adminQueue"; queue: AdminQueue; count: number }
    | { kind: "report"; event: "approved" | "hidden"; tambon: { th: string; en: string } | null }
    | ({ kind: "autoAlarm" } & Omit<AutoAlarm, "id" | "createdAt" | "decidedAt">)
    | {
        /**
         * A river near the person is at or over its bank (24 Nov 2026). A **measurement**, not an
         * alert: it carries the flood scene for that gauge and says in words it is not an official
         * alert. Where a published alert is in force, that alert rings on its own (safety rule 2).
         */
        kind: "bankReached";
        gaugeId: string;
        name: Record<string, string>;
      }
  );

/**
 * The queues an admin is the only one who can clear (A10, the owner on 22 Oct). The bell carries
 * one line each, so an admin away from the console still knows a team is waiting.
 *
 * They are backlogs rather than events, so none of them rings and none is pushed (the owner's
 * choice the same day): a count has no moment at which it happens, and a sound at 2am for a
 * flood report is how an admin comes to ignore the bell before the season. The one queue that
 * does ring is the pending automatic alarm, which was already here and publishes itself if
 * nobody acts.
 */
export const ADMIN_QUEUES = [
  "units",
  "reports",
  "damNotice",
  "spam",
  "duplicates",
  "unconfirmed",
  "staleAlerts",
  "operatorRelease",
  "seasonNotice",
  "silentGauge",
  "gaugeWatch",
  "heldClear",
] as const;
export type AdminQueue = (typeof ADMIN_QUEUES)[number];

/** Where each queue is cleared. A tap on the line goes straight there (the owner, 22 Oct). */
export const ADMIN_QUEUE_HREF: Record<AdminQueue, string> = {
  units: "/admin/authorities",
  reports: "/admin/moderation",
  damNotice: "/admin/war-room",
  spam: "/admin/moderation",
  duplicates: "/admin/duplicates",
  unconfirmed: "/admin/war-room",
  staleAlerts: "/admin/alerts",
  // Already sent, by the dam's own operator: the admin reads it, and extends, supersedes or
  // cancels it from the alert console (A12 part 2, 9 Nov).
  operatorRelease: "/admin/alerts",
  // A week of rising water with the rain behind it (science plan Module 11, 10 Nov). The figures
  // are on the signal dashboard, and so is the Watch draft if the admin agrees with them.
  seasonNotice: "/admin/signals",
  // An armed gauge that has stopped reporting while an alert it raised is still in force (5 Dec
  // 2026). Such an alert cannot close itself, because the automatic all-clear needs fresh
  // readings; a person must extend, supersede or cancel it. The gauge is on the signal dashboard.
  silentGauge: "/admin/signals",
  // A river standing above its own Watch line with nobody warned yet (5 Dec 2026). Advisory: the
  // figures are on the signal dashboard, and only a person issues a Watch (safety rule 2).
  gaugeWatch: "/admin/signals",
  // An alert whose own river is down, but whose automatic all-clear waits for something over the
  // same ground (29 Dec 2026): another gauge high or silent, a dam still full, another alert in
  // force. It may wait for ever on a silent gauge or a person's alert, so somebody has to look.
  heldClear: "/admin/signals",
};

/** One queue, as admin_attention() gives it: how many wait, and the newest of them. */
export type AdminAttention = {
  queue: AdminQueue;
  count: number;
  newestId: string | null;
  newestAt: string | null;
};

export function toAdminAttention(row: Record<string, unknown>): AdminAttention | null {
  const queue = ADMIN_QUEUES.find((q) => q === row.queue);
  const count = Number(row.waiting);
  if (!queue || !Number.isFinite(count) || count <= 0) return null;
  return {
    queue,
    count,
    newestId: typeof row.newest_id === "string" ? row.newest_id : null,
    newestAt: isoOrNull(row.newest_at),
  };
}

/** What became of one automatic alarm (A8, safety rule 2's one exception). */
export const AUTO_ALARM_STATUSES = [
  "pending",
  "sent",
  "dismissed",
  "auto_published",
  "lapsed",
  "replaced",
] as const;
export type AutoAlarmStatus = (typeof AUTO_ALARM_STATUSES)[number];

/** One automatic alarm, as admin_auto_alarms() gives it. Admins only. */
export type AutoAlarm = {
  id: string;
  status: AutoAlarmStatus;
  level: "warning" | "evacuate" | "return";
  /**
   * What crossed its threshold, because each is read differently: a gauge in metres above sea
   * level, a reservoir as a share of its capacity, and `clear` is the all-clear that answers an
   * alert rather than raising one (27 Oct 2026). Named `subject` and not `kind` because a notice
   * of one of these already uses `kind` for its own place in the bell.
   */
  subject: "gauge" | "reservoir" | "clear";
  /** The warning zone's or reservoir's name, one string per language (lib/places.ts localName). */
  names: Record<string, string> | null;
  /** The same name in Thai, for a screen that has no locale to hand. */
  zone: string;
  gauge: string | null;
  /** The reservoir's code, where this is a reservoir. */
  dam: string | null;
  /** How full the reservoir was, as a percentage; null for a gauge. */
  percent: number | null;
  value: number | null;
  threshold: number | null;
  createdAt: string;
  deadline: string;
  decidedAt: string | null;
  decidedBy: string | null;
  note: string | null;
  alertId: string | null;
  /** Whether what it published was a drill; null when it published nothing. */
  drill: boolean | null;
  /**
   * Published in the very tick that found it, with no admin waited for (the owner, 9 Nov 2026).
   * False on a draft that was held back because its reading could not be believed, on one an
   * admin sent, and on everything from before that day.
   */
  atOnce: boolean;
  /** Why it was held rather than published at once. Null when nothing was wrong. */
  heldReason: string | null;
};

/** One row of admin_auto_alarms() as an AutoAlarm, or null when it is not one. */
export function toAutoAlarm(row: Record<string, unknown>): AutoAlarm | null {
  const createdAt = isoOrNull(row.createdAt);
  const deadline = isoOrNull(row.deadline);
  const status = AUTO_ALARM_STATUSES.find((s) => s === row.status);
  const level =
    row.level === "warning" || row.level === "evacuate" || row.level === "return"
      ? row.level
      : null;
  if (typeof row.id !== "string" || !createdAt || !deadline || !status || !level) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const text = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
  return {
    id: row.id,
    status,
    level,
    // The row's own column is `kind`; a row without one is a gauge alarm, which was the only
    // kind there was before the reservoirs.
    subject: row.kind === "reservoir" || row.kind === "clear" ? row.kind : "gauge",
    names:
      row.names && typeof row.names === "object" && !Array.isArray(row.names)
        ? (row.names as Record<string, string>)
        : null,
    zone: text(row.zone) ?? "",
    gauge: text(row.gauge),
    dam: text(row.dam),
    percent: num(row.percent),
    value: num(row.value),
    threshold: num(row.threshold),
    createdAt,
    deadline,
    decidedAt: isoOrNull(row.decidedAt),
    decidedBy: text(row.decidedBy),
    note: text(row.note),
    alertId: text(row.alertId),
    drill: typeof row.drill === "boolean" ? row.drill : null,
    atOnce: row.atOnce === true,
    heldReason: text(row.heldReason),
  };
}

/**
 * An admin's decision on one of the person's own flood reports (/api/me/requests, from
 * my_report_decisions): checked, or taken off the map. The latest decision per report.
 */
export type ReportDecision = {
  reportId: string;
  status: "approved" | "hidden";
  decidedAt: string;
  tambonTh: string | null;
  tambonEn: string | null;
};

/** One row of my_report_decisions() as a ReportDecision, or null when it is not one. */
export function toReportDecision(row: Record<string, unknown>): ReportDecision | null {
  const decidedAt = isoOrNull(row.decided_at);
  if (typeof row.report_id !== "string" || !decidedAt) return null;
  if (row.status !== "approved" && row.status !== "hidden") return null;
  return {
    reportId: row.report_id,
    status: row.status,
    decidedAt,
    tambonTh: typeof row.tambon_th === "string" ? row.tambon_th : null,
    tambonEn: typeof row.tambon_en === "string" ? row.tambon_en : null,
  };
}

/**
 * An admin corrected one of the person's own teams and left "tell the team" ticked
 * (/api/me/requests, from my_unit_edits, 26 Nov 2026). It says WHICH part changed and never the new
 * values: a contact's name and phone are personal data.
 */
export type UnitEdit = {
  id: string;
  unitId: string;
  unitName: string;
  part: "details" | "contact" | "scope";
  editedAt: string;
};

/** One row of my_unit_edits() as a UnitEdit, or null when it is not one. */
export function toUnitEdit(row: Record<string, unknown>): UnitEdit | null {
  const editedAt = isoOrNull(row.edited_at);
  const id =
    typeof row.audit_id === "number" || typeof row.audit_id === "string"
      ? String(row.audit_id)
      : "";
  if (!id || !editedAt || typeof row.unit_id !== "string" || typeof row.unit_name !== "string") {
    return null;
  }
  if (row.part !== "details" && row.part !== "contact" && row.part !== "scope") return null;
  return { id, unitId: row.unit_id, unitName: row.unit_name, part: row.part, editedAt };
}

/** One row of public_notices(), as /api/public/notices gives it. */
export type NoticeRow = {
  kind: "alert" | "announcement";
  id: string;
  hazard: string | null;
  level: AlertLevel | null;
  reason: string;
  messages: Record<string, string>;
  issuedAt: string;
  nextUpdateAt: string | null;
  endedAt: string | null;
  source: string | null;
  tambons: string[];
  /** A drill the admins sent on purpose (A10): shown, and shown as a drill. */
  drill?: boolean;
  /** An announcement's call to action, when it carries one: for now only "share_app" (A10). */
  cta?: "share_app" | null;
};

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function texts(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/**
 * One row of public_notices() as a NoticeRow, or null when it lacks what it needs to be shown.
 * An alert without a level or Thai text is left out rather than shown half (safety rule 3).
 */
export function toNoticeRow(row: Record<string, unknown>): NoticeRow | null {
  const kind = row.kind === "announcement" ? "announcement" : "alert";
  const issuedAt = isoOrNull(row.issued_at);
  const messages = texts(row.messages);
  const level = row.level as AlertLevel | null;
  if (typeof row.id !== "string" || !issuedAt || typeof messages.th !== "string") return null;
  if (kind === "alert" && (!level || !ALERT_LEVELS.includes(level))) return null;
  return {
    kind,
    id: row.id,
    hazard: typeof row.hazard_type === "string" ? row.hazard_type : null,
    level: kind === "alert" ? level : null,
    drill: row.drill === true,
    reason: typeof row.reason === "string" ? row.reason : "",
    messages,
    issuedAt,
    nextUpdateAt: isoOrNull(row.next_update_at),
    endedAt: isoOrNull(row.ended_at),
    source: typeof row.source === "string" && row.source !== "" ? row.source : null,
    tambons: Array.isArray(row.tambons) ? row.tambons.map(String) : [],
    cta: row.cta === "share_app" ? "share_app" : null,
  };
}

/** The tambons a person cares about: the area they chose, their home, and the places they watch. */
export function myTambons(area: Area | null, me: MyPlaces | null): string[] {
  const codes = new Set<string>();
  if (area) codes.add(area.code);
  if (me?.signedIn) {
    if (me.home) codes.add(me.home.code);
    for (const place of me.places) if (place.area) codes.add(place.area.code);
  }
  return [...codes].sort();
}

/**
 * Which of the person's places an alert names. The area they chose is included under its own
 * name, so a visitor without an account still reads "Bana" rather than a code.
 */
function placesIn(
  tambons: string[],
  area: Area | null,
  me: MyPlaces | null,
  homeLabel: string,
  areaLabel: (area: Area) => string,
): NoticePlace[] {
  const found: NoticePlace[] = [];
  const seen = new Set<string>();
  const add = (label: string, tambon: string) => {
    const key = `${label}|${tambon}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ label, tambon });
  };
  if (me?.signedIn && me.home && tambons.includes(me.home.code)) add(homeLabel, me.home.code);
  if (me?.signedIn) {
    for (const place of me.places) {
      if (place.area && tambons.includes(place.area.code)) add(place.label, place.area.code);
    }
  }
  if (area && tambons.includes(area.code) && found.length === 0) add(areaLabel(area), area.code);
  return found;
}

/**
 * The steps of their own request that somebody else took (the owner, 13 Oct: a bell item as
 * each step is completed). "received" is not news to the person who pressed the button, and what
 * they did themselves is not either; the arrival estimate is left to the case page, where it is
 * shown as a band with the time it was given.
 */
export const SOS_NEWS = [
  "accepted",
  "assigned_by_admin",
  "en_route",
  "on_site",
  "rescued_by_team",
  "rescued",
  "confirmed",
  "released",
] as const;
export type SosNews = (typeof SOS_NEWS)[number];

const isSosNews = (event: string): event is SosNews =>
  (SOS_NEWS as readonly string[]).includes(event);

export type KnownCase = { id: string; timeline: SosTimeline | null };

/**
 * Everything the bell shows, newest first. `now` decides the fourteen-day window, so the tests
 * and the examples can pick their own moment.
 */
export function buildNotices(input: {
  rows: NoticeRow[];
  area: Area | null;
  me: MyPlaces | null;
  cases: KnownCase[];
  /** The teams this person registered, for news of their verification. */
  units?: UnitRequest[];
  /** Rescues their team found by itself, for news of an admin's decision. */
  field?: MyFieldRescue[];
  /** Corrections an admin made to the person's teams and chose to tell them of. */
  unitEdits?: UnitEdit[];
  /** For an admin: field rescues waiting to be checked. */
  fieldWaiting?: FieldWaiting | null;
  /** What an admin decided about the person's own flood reports. */
  reports?: ReportDecision[];
  /** For an admin: the automatic alarms of the last fourteen days. */
  autoAlarms?: AutoAlarm[];
  /** For an admin: every queue with something waiting in it. */
  attention?: AdminAttention[];
  /** For a verified team's people on a device without the installed app: the install guide. */
  teamInstall?: { device: "phone" | "computer" } | null;
  /** Rivers near the person that are at or over their bank (24 Nov 2026), newest reading in `at`. */
  bankReached?: { id: string; name: Record<string, string>; at: string | null }[];
  now: number;
  /** The word for the person's own home, and how to name a chosen area, both translated. */
  homeLabel: string;
  areaLabel: (area: Area) => string;
}): NoticeItem[] {
  const { rows, area, me, cases, units = [], field = [], now, homeLabel, areaLabel } = input;
  const { fieldWaiting, reports = [], autoAlarms = [], attention = [], bankReached = [] } = input;
  const { unitEdits = [], teamInstall = null } = input;
  const from = now - WINDOW_MS;
  const items: NoticeItem[] = [];
  const within = (at: string) => {
    const time = Date.parse(at);
    return Number.isFinite(time) && time >= from && time <= now + 60_000;
  };

  for (const row of rows) {
    const places = placesIn(row.tambons, area, me, homeLabel, areaLabel);
    if (row.kind === "announcement") {
      if (within(row.issuedAt)) {
        items.push({
          kind: "announcement",
          id: `ann:${row.id}`,
          at: row.issuedAt,
          places,
          messages: row.messages,
          ...(row.cta === "share_app" ? { cta: "share_app" as const } : {}),
        });
      }
      continue;
    }
    const level = row.level!;
    // An alert still in force is always in the bell, however long ago it was issued: someone who
    // starts using Jaga today must find the warning that has stood for three weeks.
    if (within(row.issuedAt) || (!row.endedAt && Date.parse(row.issuedAt) <= now + 60_000)) {
      items.push({
        kind: "alert",
        id: `alert:${row.id}`,
        at: row.issuedAt,
        places,
        level,
        hazard: row.hazard ?? "flood",
        reason: row.reason,
        messages: row.messages,
        nextUpdateAt: row.nextUpdateAt,
        source: row.source,
        alertId: row.id,
        ...(row.drill ? { drill: true } : {}),
        // None of the person's places is in it: an admin hearing every alert, everywhere.
        ...(places.length === 0 && row.tambons.length > 0 ? { elsewhere: row.tambons.length } : {}),
      });
    }
    // An alert that has been lifted or replaced is news of its own, and keeps its level, so the
    // list never reads as if the danger had simply disappeared (safety rule 3).
    if (row.endedAt && within(row.endedAt)) {
      items.push({
        kind: "alertEnded",
        id: `alert:${row.id}:ended`,
        at: row.endedAt,
        places,
        level,
        hazard: row.hazard ?? "flood",
        messages: row.messages,
        alertId: row.id,
      });
    }
  }

  for (const known of cases) {
    const timeline = known.timeline;
    if (!timeline) continue;
    for (const entry of timeline.events) {
      const at = isoOrNull(entry.at);
      if (!isSosNews(entry.event) || !at || !within(at)) continue;
      items.push({
        kind: "sos",
        // The time is part of the id: a case can be handed back and accepted again, and the
        // second time is news of its own.
        id: `sos:${known.id}:${entry.event}:${at}`,
        at,
        places: [],
        caseId: known.id,
        event: entry.event,
        unitName: entry.unit ?? timeline.unitName,
        supplies: timeline.kind === "supplies",
      });
    }
  }

  for (const unit of units) {
    const news = unitNews(unit);
    if (!news || !within(news.at)) continue;
    items.push({
      kind: "unit",
      id: news.id,
      at: news.at,
      places: [],
      event: news.event,
      unitName: unit.name,
      reason: news.event === "rejected" ? (unit.reviewNote ?? null) : null,
    });
  }

  // A correction to a team, told by an admin. The audit row's id is in the id: each correction is
  // news of its own, and none of them carries what the part was changed to.
  for (const edit of unitEdits) {
    const at = isoOrNull(edit.editedAt);
    if (!at || !within(at)) continue;
    items.push({
      kind: "unit",
      id: `unit:edit:${edit.id}`,
      at,
      places: [],
      event:
        edit.part === "details"
          ? "editedDetails"
          : edit.part === "contact"
            ? "editedContact"
            : "editedScope",
      unitName: edit.unitName,
      reason: null,
    });
  }

  // The install guide for a team's people (27 Nov). Not held to the fourteen days: it stays until
  // Jaga is installed on this device, which the caller knows and this function does not.
  if (teamInstall) {
    items.push({
      kind: "teamInstall",
      id: `teaminstall:${teamInstall.device}`,
      at: new Date(now).toISOString(),
      places: [],
      device: teamInstall.device,
    });
  }

  // One item for the admins, new again each time a newer record starts waiting. Not held to
  // the fourteen days: it stays while something waits.
  if (fieldWaiting && fieldWaiting.count > 0) {
    items.push({
      kind: "fieldWaiting",
      id: `fieldwait:${fieldWaiting.newestId}`,
      at: isoOrNull(fieldWaiting.newestAt) ?? new Date(now).toISOString(),
      places: [],
      count: fieldWaiting.count,
    });
  }

  /*
   * And the rest of what waits for an admin (A10). Keyed on the newest record in the queue, so
   * the line is unread again when something newer joins it and not before - an admin who has
   * seen "3 teams waiting" is not told again at every poll. Like the one above, it is not held
   * to the fourteen days: it stays while anything waits and goes when the queue is empty.
   */
  for (const queue of attention) {
    if (queue.count <= 0) continue;
    items.push({
      kind: "adminQueue",
      id: `adminq:${queue.queue}:${queue.newestId ?? queue.count}`,
      at: isoOrNull(queue.newestAt) ?? new Date(now).toISOString(),
      places: [],
      queue: queue.queue,
      count: queue.count,
    });
  }

  for (const record of field) {
    const news = fieldNews(record);
    if (!news || !within(news.at)) continue;
    items.push({ kind: "field", id: news.id, at: news.at, places: [], event: news.event });
  }

  // An automatic alarm is news each time its state changes: raised and published at once (the
  // ordinary way since 9 Nov 2026), held back for an admin because its reading could not be
  // believed, then sent, dismissed, published at the end of that wait, or let go because the
  // river fell back.
  for (const alarm of autoAlarms) {
    const at = alarm.status === "pending" ? alarm.createdAt : (alarm.decidedAt ?? alarm.createdAt);
    if (!within(at)) continue;
    items.push({
      kind: "autoAlarm",
      id: `auto:${alarm.id}:${alarm.status}`,
      at,
      places: [],
      status: alarm.status,
      level: alarm.level,
      subject: alarm.subject,
      names: alarm.names,
      zone: alarm.zone,
      gauge: alarm.gauge,
      dam: alarm.dam,
      percent: alarm.percent,
      value: alarm.value,
      threshold: alarm.threshold,
      deadline: alarm.deadline,
      decidedBy: alarm.decidedBy,
      note: alarm.note,
      alertId: alarm.alertId,
      drill: alarm.drill,
      atOnce: alarm.atOnce,
      heldReason: alarm.heldReason,
    });
  }

  for (const decision of reports) {
    const at = isoOrNull(decision.decidedAt);
    if (!at || !within(at)) continue;
    if (decision.status !== "approved" && decision.status !== "hidden") continue;
    items.push({
      kind: "report",
      // The decision and its time are in the id: a report checked and later hidden is news twice.
      id: `report:${decision.reportId}:${decision.status}:${at}`,
      at,
      places: [],
      event: decision.status,
      tambon:
        decision.tambonTh || decision.tambonEn
          ? {
              th: decision.tambonTh ?? decision.tambonEn ?? "",
              en: decision.tambonEn ?? decision.tambonTh ?? "",
            }
          : null,
    });
  }

  // A river near the person at or over its bank (24 Nov 2026). One standing item per river while
  // it is over - keyed on the gauge, not the reading, so it is marked read once and does not ring
  // again at every poll. A measurement, never an alert; it carries the flood scene.
  for (const river of bankReached) {
    const at = river.at ?? new Date(now).toISOString();
    if (!within(at)) continue;
    items.push({
      kind: "bankReached",
      id: `bank:${river.id}`,
      at,
      places: [],
      gaugeId: river.id,
      name: river.name,
    });
  }

  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  return items;
}

/** How many of them this person has not read yet: the number on the bell. */
export function unreadCount(items: NoticeItem[], read: readonly string[]): number {
  const seen = new Set(read);
  return items.filter((item) => !seen.has(item.id)).length;
}

/** The badge never grows past "9+": a bigger number says nothing more and breaks the row. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}

/** The read list, kept small: only ids still inside the window are worth remembering. */
export function keepRead(read: readonly string[], items: NoticeItem[]): string[] {
  const live = new Set(items.map((item) => item.id));
  return [...new Set(read.filter((id) => live.has(id)))].sort();
}

/**
 * Which sound, if any, the notices call for right now (docs/brand.md "Sound"): any alert for the
 * person's places that is still in force, has not been read and has not rung on this phone
 * before - whenever it was issued, so a person who opens Jaga for the first time hears the
 * alert that was already standing (the owner, 13 Oct). Announcements and anything already
 * lifted are silent. A dam release outranks the plain alert tone: its water is already coming.
 * Each level has its own sound; when several are due, the most serious one plays.
 *
 * `ids` is everything this ring answers for, so each alert rings once on a phone and no more.
 */
export function ringFor(
  items: readonly NoticeItem[],
  read: readonly string[],
  rung: readonly string[],
): { sound: RingSound | null; ids: string[] } {
  const ended = new Set(items.flatMap((i) => (i.kind === "alertEnded" ? [i.alertId] : [])));
  const seen = new Set([...read, ...rung]);
  const due = items.filter(
    (i): i is Extract<NoticeItem, { kind: "alert" }> =>
      i.kind === "alert" &&
      !ended.has(i.alertId) &&
      !seen.has(i.id) &&
      (i.level !== "normal" || isDamRelease(i.source)),
  );
  if (due.length === 0) return { sound: null, ids: [] };
  const has = (level: AlertLevel) => due.some((i) => i.level === level);
  return {
    // One sound for the most serious thing due: a dam release first, then by level.
    sound: due.some((i) => isDamRelease(i.source))
      ? "damRelease"
      : has("evacuate")
        ? "alertEvacuate"
        : has("warning")
          ? "alertWarning"
          : has("watch")
            ? "alertWatch"
            : "alertReturn",
    ids: due.map((i) => i.id),
  };
}

export type RingSound =
  "alertWatch" | "alertWarning" | "alertEvacuate" | "alertReturn" | "damRelease";

function isDamRelease(source: string | null): boolean {
  return !!source && source.startsWith("dam_release");
}
