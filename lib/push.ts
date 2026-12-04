/**
 * Web push (A7), the parts shared by the page, the service worker and the server. Nothing here
 * touches a browser API or a key, so all of it can be tested.
 *
 * A notification is the knock on the door, not the alert: it carries the level and the reviewed
 * message of an alert a person published (safety rule 2), and opening it shows the alert itself
 * with its area, issuer, time and next update (safety rule 3). A browser, not Jaga, chooses the
 * sound a notification makes.
 */
import { alertWords } from "@/lib/alert-words";
import { announcementLink } from "@/lib/announce-link";
export const ALERT_LEVELS_PUSHED = ["watch", "warning", "evacuate", "return"] as const;
export type PushLevel = (typeof ALERT_LEVELS_PUSHED)[number];

/**
 * How many times an alert knocks on a closed phone, and when (the owner, 21 Oct: "can we make
 * it ring even before app openning?").
 *
 * Jaga cannot ring a closed phone - a sound is made by an open page, and the web gives no way
 * to put one on a notification - so the next best thing is to knock more than once. Showing the
 * notification again with the same tag makes the phone sound and shake again, so an alert in a
 * pocket at night is a few knocks over half a minute instead of one blip that is finished
 * before the person has the phone in their hand.
 *
 * Only the two levels that ask something of people do it (the owner's choice of 21 Oct). A
 * watch and a safe-to-return knock once, because a notification that nags at 2am is how people
 * come to turn Jaga off before the season has started - and an alert nobody is subscribed to is
 * worth less than one they hear once. A drill knocks exactly as the real alert of its level
 * would, which is the point of sending one.
 *
 * Milliseconds from the first notification, not from each other. The worker stops early if the
 * person has dealt with the notification or has Jaga open in front of them.
 */
export const KNOCKS: Partial<Record<PushLevel, number[]>> = {
  evacuate: [8_000, 20_000],
  warning: [12_000],
};

/** What this notification should do after it has been shown once. */
export function knocksFor(payload: AnyPayload): number[] | null {
  if (payload.kind !== "alert") return null;
  return KNOCKS[payload.level] ?? null;
}

/** What travels in one push message. Kept small: a push service drops anything over about 4 kB. */
export type PushPayload = {
  kind: "alert";
  title: string;
  body: string;
  /** Where a tap goes: the home screen in the phone's language. */
  url: string;
  /** One alert, one notification: a replacement takes the place of the old one. */
  tag: string;
  level: PushLevel;
};

/**
 * A notification about one request for help: the offer to a team, the "nobody has accepted" to
 * the admins, or a step of the case to its sender. It names a tambon or a team, never a place or
 * a person: the detail is on the board, behind the sign-in (safety rules 5 and 6).
 */
export const CASE_KINDS = [
  "offer",
  // To one person on a team: the dispatcher handed them this case (24 Oct 2026).
  "assigned",
  "unclaimed",
  "accepted",
  "en_route",
  "on_site",
  "rescued",
  // Not about a case, but the same shape: a title, words, and a page of this app to open.
  "announcement",
  // To the admins: a gauge set to automatic crossed its threshold and a draft is waiting. Since
  // 9 Nov 2026 a draft waits only when its reading could not be believed; the ordinary crossing
  // publishes at once and sends `auto_alarm_sent` instead.
  "auto_alarm",
  // To every admin: the automated alarm has already published an alert (the owner, 9 Nov 2026:
  // "notify admin via notification bell when the alarm sent already ... notify to all Admins if
  // there are more than one"). It carries the alert's level so the phone shakes with that
  // level's pattern rather than the quiet notice one - an alert is in force by the time this
  // arrives - but it never repeats its knock: nobody has to act on it.
  "auto_alarm_sent",
  // Severe weather forecast for a tambon this phone follows. Advice, never an alert: the
  // ordinary notice vibration, no repeat knocks, and words that name Open-Meteo and its time
  // (safety rules 2, 8 and 10; lib/weather-advisory.ts).
  "weather",
] as const;
export type CaseKind = (typeof CASE_KINDS)[number];
export type CasePayload = {
  kind: CaseKind;
  title: string;
  body: string;
  url: string;
  tag: string;
  /** Stays on the screen until dealt with: an offer runs against a clock. */
  sticky: boolean;
  /**
   * Only `auto_alarm_sent` carries one: the level of the alert that has just gone out, so the
   * phone shakes the way that level shakes (app/sw.ts `vibrationFor`).
   */
  level?: PushLevel;
};
export type AnyPayload = PushPayload | CasePayload;

/**
 * The notification for an announcement from the admins: its own reviewed words in the phone's
 * language (Thai where there is no other), under a title that says it is from Jaga.
 */
export function announcementPayload(
  announcement: { id: string; messages: Record<string, string> },
  locale: string,
  title: string,
  /** Jaga's own address: when the words point at one of its pages, a tap opens that page. */
  origin = "",
): CasePayload | null {
  const body = announcement.messages[locale] ?? announcement.messages.th ?? "";
  if (!body) return null;
  return {
    kind: "announcement",
    title,
    body: clip(body),
    url: announcementLink(body, origin) ?? (locale === "th" ? "/" : `/${locale}`),
    tag: `announcement-${announcement.id}`,
    sticky: false,
  };
}

/** One row of `push_due()`. */
export type DueRow = {
  kind: string;
  sos_id: string;
  locale: string;
  data: {
    request?: string;
    tambon_th?: string | null;
    tambon_en?: string | null;
    unit?: string | null;
    expires_at?: string | null;
  } | null;
};

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

const CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/**
 * The notification for one due row, in the phone's language. `words` is the `push.send` group
 * of that language's messages. Null for a kind this app does not know.
 */
export function casePayload(row: DueRow, words: Record<string, string>): CasePayload | null {
  const kind = CASE_KINDS.find((k) => k === row.kind);
  if (
    !kind ||
    kind === "announcement" ||
    kind === "auto_alarm" ||
    kind === "auto_alarm_sent" ||
    kind === "weather" ||
    !/^[0-9a-f-]{36}$/i.test(row.sos_id)
  )
    return null;
  const data = row.data ?? {};
  const supplies = data.request === "supplies";
  const prefix = row.locale === "th" ? "" : `/${row.locale}`;
  const tambon =
    (row.locale === "th" ? data.tambon_th : data.tambon_en) ||
    data.tambon_th ||
    words.somewhere ||
    "";
  const expires = data.expires_at ? new Date(data.expires_at) : null;
  const values = {
    tambon,
    unit: data.unit || words.aTeam || "",
    time: expires && !Number.isNaN(expires.getTime()) ? CLOCK.format(expires) : "",
  };
  // A request for food and water is worded as one, for the team and for the sender alike.
  const key = (name: string) =>
    supplies && words[`${name}SuppliesTitle`] ? `${name}Supplies` : name;
  const name = {
    offer: "offer",
    assigned: "assigned",
    unclaimed: "unclaimed",
    accepted: "accepted",
    en_route: "enRoute",
    on_site: "onSite",
    rescued: "rescued",
  }[kind];
  const title = words[`${key(name)}Title`];
  const body = words[`${key(name)}Body`];
  if (!title || !body) return null;
  const forSender = kind !== "offer" && kind !== "unclaimed" && kind !== "assigned";
  return {
    kind,
    title: fill(title, values),
    body: clip(fill(body, values)),
    url: forSender
      ? `${prefix}/sos/${row.sos_id}`
      : kind === "offer"
        ? `${prefix}/authority`
        : kind === "assigned"
          ? `${prefix}/authority/mine`
          : `${prefix}/admin/war-room`,
    // One notification per case and audience: the next step replaces the last.
    tag: `${forSender ? "case" : kind}-${row.sos_id}`,
    sticky: kind === "offer",
  };
}

/**
 * "A number would help" (owner, 28 Nov 2026): the push that asks the sender of an open request
 * for a phone number, so a team can call them. It carries no place, name or number, only the words
 * and the link to the sender's own case page, where the field is. A case that has no words for
 * the phone's language yields nothing rather than a message in the wrong one.
 */
export type NeedNumberRow = { sos_id: string; locale: string };

export function needNumberPayload(
  row: NeedNumberRow,
  words: Record<string, string>,
): {
  kind: "announcement";
  title: string;
  body: string;
  url: string;
  tag: string;
  sticky: false;
} | null {
  if (!/^[0-9a-f-]{36}$/i.test(row.sos_id)) return null;
  const title = words.needNumberTitle;
  const body = words.needNumberBody;
  if (!title || !body) return null;
  const prefix = row.locale === "th" ? "" : `/${row.locale}`;
  return {
    kind: "announcement",
    title,
    body: clip(body),
    url: `${prefix}/sos/${row.sos_id}`,
    // Its own tag, so it does not replace "a team accepted" and is not replaced by it.
    tag: `need-number-${row.sos_id}`,
    sticky: false,
  };
}

/** One row of `weather_push_due()`: one advisory, for one phone, in that phone's language. */
export type WeatherDueRow = {
  advisory_id: string;
  kind: string;
  locale: string;
  tambon_th: string | null;
  tambon_en: string | null;
  starts_at: string;
  ends_at: string | null;
  peak: number | null;
  total_mm: number | null;
  issued_at: string;
};

/**
 * The notification for severe weather that is forecast, in the phone's language.
 *
 * Every one of these says three things before anything else: what is expected and when, that it
 * comes from Open-Meteo's model and the hour that model data is from, and that it is weather and
 * not a flood alert. The words come from `push.weather` in messages/*.json - reviewed copy,
 * never translated at runtime (CLAUDE.md, UI text) - and only the numbers are filled in here.
 */
export function weatherPayload(
  row: WeatherDueRow,
  words: Record<string, string>,
  /** Clock in the place's own zone, for printing the hours (Asia/Bangkok for the whole service area). */
  clock: Intl.DateTimeFormat = CLOCK,
): CasePayload | null {
  const name = { heavy_rain: "heavyRain", thunder: "thunder", wind: "wind" }[row.kind];
  if (!name) return null;
  const title = words[`${name}Title`];
  const body = words[`${name}Body`];
  if (!title || !body) return null;
  const at = (iso: string | null): string => {
    const ms = iso ? Date.parse(iso) : Number.NaN;
    return Number.isFinite(ms) ? clock.format(new Date(ms)) : "";
  };
  const values = {
    place: (row.locale === "th" ? row.tambon_th : row.tambon_en) || row.tambon_th || "",
    from: at(row.starts_at),
    until: at(row.ends_at),
    issued: at(row.issued_at),
    mm: row.peak === null ? "" : String(Math.round(row.peak)),
    total: row.total_mm === null ? "" : String(Math.round(row.total_mm)),
    kmh: row.peak === null ? "" : String(Math.round(row.peak)),
    chance: row.peak === null ? "" : String(Math.round(row.peak)),
  };
  return {
    kind: "weather",
    title: fill(title, values),
    body: clip(fill(body, values)),
    // The weather page, not the home screen: this is weather, and that is where the hours are.
    url: row.locale === "th" ? "/weather" : `/${row.locale}/weather`,
    // One advisory, one notification; a later one for the same place replaces it.
    tag: `weather-${row.advisory_id}`,
    sticky: false,
  };
}

const BODY_MAX = 240;

/** The start of a message, cut at a word where there is one, with an ellipsis when cut. */
export function clip(text: string, max = BODY_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`;
}

export type PushAlert = {
  id: string;
  level: string;
  /** The reviewed template's words per language; Thai is always there. */
  messages: Record<string, string>;
  /** A drill that is being sent (A10). Its words are the drill's, not the template's. */
  drill?: boolean;
};

/**
 * The notification for an alert, in one language. Null for a level that is never pushed
 * ("normal" is the absence of an alert, not news).
 */
export function alertPayload(
  alert: PushAlert,
  locale: string,
  levelName: (level: PushLevel, locale: string) => string,
  /** "your area" in that language: said where the alert's own text lists all its tambons. */
  yourArea = "",
  /** "Drill" in that language, said before the level when the alert is one. */
  drillTag = "",
): PushPayload | null {
  const level = ALERT_LEVELS_PUSHED.find((l) => l === alert.level);
  if (!level) return null;
  const body = alertWords(alert.messages, locale, yourArea);
  if (!body) return null;
  /*
   * A drill says so first, in the one line a phone shows before anybody opens anything: the
   * level still follows it, because the point of the drill is that the real one would look and
   * sound exactly like this.
   */
  const head = alert.drill ? `${drillTag} · ${levelName(level, locale)}` : levelName(level, locale);
  return {
    kind: "alert",
    title: `Jaga · ${head}`,
    body: clip(body),
    url: locale === "th" ? "/" : `/${locale}`,
    tag: `alert-${alert.id}`,
    level,
  };
}

/** A path of this app, whatever the message says. */
const ownPath = (url: unknown) => (typeof url === "string" && /^\/(?!\/)/.test(url) ? url : "/");

/** What the service worker was sent, or null when it is not one of ours. */
export function readPayload(raw: unknown): AnyPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.title !== "string" || typeof p.body !== "string") return null;
  const caseKind = CASE_KINDS.find((k) => k === p.kind);
  if (caseKind) {
    return {
      kind: caseKind,
      title: p.title,
      body: p.body,
      url: ownPath(p.url),
      tag: typeof p.tag === "string" ? p.tag : `jaga-${caseKind}`,
      sticky: p.sticky === true,
    };
  }
  if (p.kind !== "alert") return null;
  const level = ALERT_LEVELS_PUSHED.find((l) => l === p.level);
  if (!level) return null;
  return {
    kind: "alert",
    title: p.title,
    body: p.body,
    url: ownPath(p.url),
    tag: typeof p.tag === "string" ? p.tag : "jaga-alert",
    level,
  };
}

/** Whether this phone can be asked, and what stands in the way when it cannot. */
export type PushState =
  | "unsupported" // this browser has no web push at all
  | "needsInstall" // an iPhone or iPad: only an installed app may ask
  | "ask" // can be asked now
  | "on"
  | "blocked"; // the person said no; only they can change it, in the phone's settings

export function pushState(env: {
  hasPush: boolean;
  permission: "default" | "granted" | "denied" | null;
  apple: boolean;
  standalone: boolean;
  subscribed: boolean;
}): PushState {
  // An iPhone in a browser tab has no push at all; added to the home screen it has.
  if (env.apple && !env.standalone) return "needsInstall";
  if (!env.hasPush || env.permission === null) return "unsupported";
  if (env.permission === "denied") return "blocked";
  if (env.permission === "granted" && env.subscribed) return "on";
  return "ask";
}

/** The public key as the bytes `pushManager.subscribe` wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
