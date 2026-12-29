import { contrastRatio } from "@/lib/brand/contrast";
import { ALERT_LEVELS, brand, darkBrand, type AlertLevel } from "@/lib/brand/tokens";
import type { Dam, DamGrade } from "@/lib/dam";
import type { TambonReports } from "@/lib/flood-reports";
import { gaugeLook, isRising3h, type GaugeLook } from "@/lib/gauge-marks";
import { gaugesNear, GAUGES_NEAR_KM } from "@/lib/monitoring";
import type { GaugeReading } from "@/lib/map-data";
import { mostSevereAlert, type PublicAlert } from "@/lib/public-status";

/**
 * The laptop console's readout strip (the owner, 16 Oct 2026): the four figures a GIS or office
 * viewer wants before they read the map - what is in force, where the rivers stand, what the dam
 * is doing, and what residents are reporting.
 *
 * Every figure here is counted from the same public, edge-cached answers the map itself draws
 * (safety rule 6: nothing exact, nothing personal). Nothing in this file decides a level or
 * suggests one: the alert tally only repeats levels an admin published, and the river and dam
 * tallies are measurements, which is why they never carry an alert colour (safety rule 2).
 */

/** Counted worst first, and only levels that mean "act": Normal and Return are not a warning. */
export const CONSOLE_LEVELS: readonly AlertLevel[] = ["evacuate", "warning", "watch"];

export type LevelTally = { level: AlertLevel; tambons: number };

/**
 * How many tambons stand at each level. A tambon named by two alerts counts once, at the most
 * severe level in force on it - the same answer `alertForTambon` gives, so the strip can never
 * disagree with the map or with the tambon's own card. The alerts come newest first.
 */
export function levelTally(
  alerts: readonly Pick<PublicAlert, "level" | "tambons" | "drill">[],
): LevelTally[] {
  type Naming = (typeof alerts)[number];
  const naming = new Map<string, Naming[]>();
  for (const alert of alerts) {
    if (!ALERT_LEVELS.includes(alert.level)) continue;
    for (const code of alert.tambons) naming.set(code, [...(naming.get(code) ?? []), alert]);
  }
  const levels = [...naming.values()].map((named) => mostSevereAlert(named)!.level);
  return CONSOLE_LEVELS.map((level) => ({
    level,
    tambons: levels.filter((l) => l === level).length,
  }));
}

export type GaugeTally = {
  /** At or over its bank. */
  over: number;
  /** Near its bank. */
  near: number;
  /** Reporting, whatever they read. */
  reporting: number;
  /**
   * Reporting stations that have risen over the last three hours by at least `TREND_MIN_M` - the
   * same 5 cm the map draws a chevron for, so the count and the arrows can never disagree.
   *
   * It is a measurement of the hours behind, not a statement about the hours ahead: a river that
   * has risen 30 cm may rise 30 more or stop, and nothing here says which (safety rule 8).
   */
  rising: number;
  /** Silent for six hours or more: counted, never drawn as if it were current. */
  silent: number;
  total: number;
  /** The newest reading of any gauge, ISO, or null while none has one. */
  newestAt: string | null;
};

export function gaugeTally(gauges: readonly GaugeReading[]): GaugeTally {
  const looks = gauges.map((g): GaugeLook => gaugeLook(g.status));
  const count = (look: GaugeLook) => looks.filter((l) => l === look).length;
  return {
    over: count("over"),
    near: count("near"),
    reporting: gauges.length - count("quiet"),
    rising: gauges.filter(isRising3h).length,
    silent: count("quiet"),
    total: gauges.length,
    newestAt: gauges.reduce<string | null>(
      (best, g) => (g.observedAt && (!best || g.observedAt > best) ? g.observedAt : best),
      null,
    ),
  };
}

/**
 * How many of the last seven days' daily lows must be higher than the day before for a river to
 * count as rising for the week. Five, which is the figure the admins' own notice uses
 * (`system_settings.season_state.season.rose_days_min`, science plan Module 11): the public card
 * and the admin notice must never be able to say different things about the same river. An admin
 * who changes that setting has to change this with it.
 */
export const ROSE_DAYS_MIN = 5;

/**
 * What ordering a station needs: where it is and how it reads, an id, and its week where the
 * database could judge one. `roseDays` is optional because the home screen's smaller gauge feed
 * does not carry it - and a station without it is never counted as steady, only as unjudged.
 */
export type GaugeInRun = GaugeReading & { id: string; roseDays?: number | null };

export type WeekRise = {
  /** Rivers whose daily low rose on `ROSE_DAYS_MIN` of the last seven days. */
  rising: number;
  /** Stations the week could be read for at all. */
  judged: number;
  /**
   * Stations it could not: the tide or a dam moves them, the eight days have a gap, or they have
   * been silent. Counted and said, never folded into "none rising" (safety rule 10).
   */
  unjudged: number;
};

/**
 * How many rivers have been rising for a week (the owner, 10 Nov 2026: the card "should also say
 * how many of the rivers level has risen for the past weeks consistantly").
 *
 * It counts what the database judged and nothing else. `station_status()` leaves `roseDays` null
 * for a station the tide or a dam's turbines move, and for one whose eight days are incomplete;
 * those are the `unjudged`, and a card that counted them as calm would be claiming a measurement
 * nobody made. This is a count of days, not a forecast and not a level (safety rules 2 and 8).
 */
export function weekRise(
  gauges: readonly { roseDays?: number | null }[],
  min: number = ROSE_DAYS_MIN,
): WeekRise {
  const judged = gauges.filter((g) => typeof g.roseDays === "number");
  return {
    rising: judged.filter((g) => (g.roseDays as number) >= min).length,
    judged: judged.length,
    unjudged: gauges.length - judged.length,
  };
}

/**
 * Whether the small home-screen feed carries this station's name (`GaugeReading`): one at or near
 * its bank, or one that has risen over the last three hours. Exactly the stations a sentence on
 * that screen can be about, and no others - see the field's own note for why the rest go unnamed.
 */
export function worthNaming(g: GaugeReading): boolean {
  const look = gaugeLook(g.status);
  return look === "over" || look === "near" || isRising3h(g);
}

/** Whether this station is one of the rivers that has been rising for a week. */
export function isRisingWeek(
  g: { roseDays?: number | null },
  min: number = ROSE_DAYS_MIN,
): boolean {
  return typeof g.roseDays === "number" && g.roseDays >= min;
}

/**
 * The run of river gauges a press on the rivers' readout walks through, and where it starts.
 *
 * Two rules, in this order, and the second was overruled by the first on 20 Oct 2026:
 *
 *   * **A river at or near its bank comes first, however far away it is.** The owner: "for the
 *     case that there are 3 gauges that says 'near the bank', when clicked it should show the
 *     worst 3 first, regardless they are near or not". The readout is counting all four
 *     provinces, so what it counts is what it opens.
 *   * **Then a river that has been rising for a week**, wherever it is (the owner, 10 Nov 2026:
 *     a press should "open the rivergauge details that their level has risen first then later on
 *     sort with which river is related to the location first"). So the week's rise sets the tier
 *     and the distance sorts within it, exactly as a bank reached already did - which puts their
 *     own rising river at the front of that tier.
 *   * **Otherwise their own rivers**: the stations within `GAUGES_NEAR_KM` of their area or of
 *     any place they watch - the same distance, and for the same reason, as the live monitoring
 *     uses (lib/monitoring.ts: the gauge feed carries a point and no province, and the
 *     provinces' boxes overlap). This was the whole rule until the sentence above (18 Oct).
 *
 * Distance never decides the pool now; it breaks a tie between two stations reading the same,
 * which is how the riskiest of several of their own places is still the one that opens.
 *
 * The order is total and never random: how it reads, then distance, then the longer rise, then
 * the newest reading, then the id. The same readings always give the same run, so a second press
 * cannot land elsewhere and Next cannot wander.
 */
export function gaugeRun<T extends GaugeInRun>(
  gauges: readonly T[],
  /** The person's own area and the places they watch. Empty for a visitor who has saved none. */
  places: readonly { lat: number; lon: number }[] = [],
): T[] {
  const near = places.flatMap((place) => gaugesNear(gauges, place));
  const mine = new Set(near.map((g) => g.id));
  const km = (g: T) =>
    places.length === 0
      ? 0
      : Math.min(...places.map((p) => Math.hypot(g.lat - p.lat, (g.lon - p.lon) * SCALE(p.lat))));
  return [...gauges].sort(
    (a, b) =>
      gaugeRank(gaugeLook(a.status), mine.has(a.id), isRisingWeek(a)) -
        gaugeRank(gaugeLook(b.status), mine.has(b.id), isRisingWeek(b)) ||
      km(a) - km(b) ||
      // Equally placed and reading the same: the river that has risen on more days opens.
      (b.roseDays ?? -1) - (a.roseDays ?? -1) ||
      (b.observedAt ?? "").localeCompare(a.observedAt ?? "") ||
      a.id.localeCompare(b.id),
  );
}

/**
 * Where a station stands in the run. A bank reached or neared is the whole four provinces'
 * business, and so is a week of rising; below those, their own rivers are read before everybody
 * else's. The tiers are spaced so that one can be added between two of them without the ranks
 * of the others changing meaning.
 */
function gaugeRank(look: GaugeLook, mine: boolean, rising = false): number {
  if (look === "over") return 0;
  if (look === "near") return 10;
  if (rising) return 20;
  const rest = { high: 0, normal: 1, nolevels: 2, quiet: 3 }[look] ?? 3;
  return (mine ? 30 : 60) + rest;
}

/** Which station the rivers' readout opens: the first of the run. */
export function gaugeOfInterest<T extends GaugeInRun>(
  gauges: readonly T[],
  places: readonly { lat: number; lon: number }[] = [],
): T | null {
  return gaugeRun(gauges, places)[0] ?? null;
}

/**
 * How many marks the map frames and lights at once when a readout is pressed (the owner,
 * 20 Oct 2026: "the map should zoom the extents of the 3 not only one"). Three, because that is
 * what the readout itself counts; past that the frame would be the four provinces again and the
 * reader would be shown nothing in particular.
 */
export const LIT_MAX = 3;

/**
 * The stations a press lights: those at or near their bank, worst first, at most three - and
 * where no river is near its bank, the one station the card opens on, so the press always points
 * at something.
 */
export function gaugesLit<T extends GaugeInRun>(run: readonly T[]): T[] {
  const concern = run.filter((g) => {
    const look = gaugeLook(g.status);
    return look === "over" || look === "near";
  });
  /*
   * Then the three hours behind, and then the week - in that order, because that is the order the
   * words are in. The status line says "water rising at 4 river gauges" the moment nothing is at
   * a bank (`gaugeSay`), and a press has to light the rivers the sentence just named; the week's
   * rise is the slower line under it (the owner, 10 Nov 2026) and takes its turn after.
   *
   * Where no river is doing anything at all, the one station the card opens on, so that a press
   * always points at something.
   */
  const hours = run.filter(isRising3h);
  const week = run.filter((g) => isRisingWeek(g));
  const pick = [concern, hours, week].find((set) => set.length > 0) ?? run.slice(0, 1);
  return pick.slice(0, LIT_MAX);
}

/** Longitudes shrink towards the poles; at this latitude the small-angle form is exact enough. */
const SCALE = (lat: number) => Math.cos((lat * Math.PI) / 180);

/** How serious a station's reading is, worst first. Used to order the rising rivers. */
const LOOK_ORDER: Record<GaugeLook, number> = {
  over: 0,
  near: 1,
  high: 2,
  normal: 3,
  nolevels: 4,
  quiet: 5,
};

/**
 * The walk a reader is taken on when they ask to see the rising rivers on the map, from the
 * monitoring card's own sentence (the owner, 5 Dec 2026: "it should show the most critical risen
 * gauge first, then go next until the last one of the risen river, then go to the nearest one of
 * the user's location").
 *
 * So it is not the ordinary run. The ordinary run is the whole four provinces in the order the
 * readout walks them; this is the answer to one question the reader has just asked, and it holds
 * only the rivers that have risen - the ones the sentence beside the link counted - worst first.
 * Worst means how the river reads against its own bank (its Evacuate level, then Warning, then
 * Watch), because that is what being critical means for a gauge; and between two reading alike,
 * the one that has come up fastest in three hours, then the one that has been rising on more
 * days, then the nearer one.
 *
 * Then one more station on the end: **the one nearest to the reader**, where that is not already
 * one of the rising ones. A reader who has walked four rising rivers in other districts is owed
 * the answer to "and what about mine?", and without this the walk would hand them back to a list
 * of forty-odd stations to find it in. A station that has stopped reporting is passed over for
 * one that is reporting, because a silent gauge answers nothing; with no place saved there is no
 * "nearest" to go to and the walk is the rising rivers alone.
 *
 * The order is total - every tie is broken, down to the id - so Next always lands on the same
 * station and a second press from the home screen never walks a different way.
 */
export function risingWalk<T extends GaugeInRun>(
  gauges: readonly T[],
  /** The person's own area and the places they watch. Empty for a visitor who has saved none. */
  places: readonly { lat: number; lon: number }[] = [],
): T[] {
  const km = (g: T) =>
    places.length === 0
      ? 0
      : Math.min(...places.map((p) => Math.hypot(g.lat - p.lat, (g.lon - p.lon) * SCALE(p.lat))));
  const walk = gauges
    .filter(isRising3h)
    .sort(
      (a, b) =>
        LOOK_ORDER[gaugeLook(a.status)] - LOOK_ORDER[gaugeLook(b.status)] ||
        (b.rise3h ?? 0) - (a.rise3h ?? 0) ||
        (b.roseDays ?? -1) - (a.roseDays ?? -1) ||
        km(a) - km(b) ||
        (b.observedAt ?? "").localeCompare(a.observedAt ?? "") ||
        a.id.localeCompare(b.id),
    );
  if (places.length === 0 || walk.length === 0) return walk;
  const walked = new Set(walk.map((g) => g.id));
  const rest = gauges.filter((g) => !walked.has(g.id));
  const byDistance = (a: T, b: T) => km(a) - km(b) || a.id.localeCompare(b.id);
  const reporting = rest.filter((g) => gaugeLook(g.status) !== "quiet");
  const nearest = [...(reporting.length > 0 ? reporting : rest)].sort(byDistance)[0];
  return nearest ? [...walk, nearest] : walk;
}

/**
 * The points a press on the rivers' readout frames: the stations it has lit, **and the reader's
 * own place beside them** (the owner, 19 Nov 2026: a press should zoom in "yet still need to show
 * the user's area, so the user can understand that how far the gauges are from their location").
 *
 * A frame holding only the stations answers "which rivers" and hides the one thing a resident
 * wants from it, which is whether those rivers are up the road or in the next province. So the
 * nearest of their own places goes into the frame, and the distance becomes something they can
 * see rather than something they have to be told.
 *
 * The frame is still allowed to be small. Only the lit stations within `GAUGES_NEAR_KM` of that
 * place join it; where every lit station is further off than that, the frame holds their place and
 * the nearest one alone - two points, so the distance is shown honestly instead of four provinces
 * at once saying nothing. With no place saved it is the stations by themselves, which is what a
 * visitor has always been shown.
 */
export function litFrame<T extends { lat: number; lon: number }>(
  lit: readonly T[],
  places: readonly { lat: number; lon: number }[] = [],
  km = GAUGES_NEAR_KM,
): { lon: number; lat: number }[] {
  const point = (g: { lat: number; lon: number }) => ({ lon: g.lon, lat: g.lat });
  if (lit.length === 0 || places.length === 0) return lit.map(point);
  /** Flat-earth square distance, in degrees: only ever compared, never shown. */
  const gap = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
    (a.lat - b.lat) ** 2 + ((a.lon - b.lon) * SCALE(b.lat)) ** 2;
  const mine = [...places].sort(
    (a, b) => Math.min(...lit.map((g) => gap(g, a))) - Math.min(...lit.map((g) => gap(g, b))),
  )[0]!;
  const near = gaugesNear(lit, mine, km);
  const keep = near.length > 0 ? near : [[...lit].sort((a, b) => gap(a, mine) - gap(b, mine))[0]!];
  return [point(mine), ...keep.map(point)];
}

export type ReportTally = {
  reports: number;
  people: number;
  tambons: number;
  /** Tambons where several different residents report the same. */
  confirmed: number;
  latestAt: string | null;
};

/**
 * What residents are reporting. These are the standing reports - a report stands for at most 72
 * hours, or until the area says the water has gone - so the strip says that window rather than
 * inventing a shorter one it cannot count (safety rule 8's habit: never imply more than we know).
 */
export function reportTally(rows: readonly TambonReports[]): ReportTally {
  return {
    reports: rows.reduce((n, r) => n + r.reports, 0),
    people: rows.reduce((n, r) => n + r.people, 0),
    tambons: rows.length,
    confirmed: rows.filter((r) => r.confirmed).length,
    latestAt: rows.reduce<string | null>(
      (best, r) => (r.latestAt && (!best || r.latestAt > best) ? r.latestAt : best),
      null,
    ),
  };
}

export type DamTally = {
  dam: Dam;
  percentFull: number | null;
  /** Going over the spillway, m3/s. */
  spilledCms: number | null;
  /** The share of the reservoir it is normally held at, 0-1, or null when it is not published. */
  normalMark: number | null;
  /** Everything leaving the dam, m3/s: turbines and spillway together. */
  outflowCms: number | null;
  inflowCms: number | null;
  observedAt: string | null;
  /**
   * What Jaga's own rules make of the figures (lib/dam.ts). It is in the tally because for the
   * five irrigation reservoirs the capacity at normal high water *is* the full capacity, so
   * "past its normal level" can only ever fire above 100% and a reservoir at 96% and filling
   * would have blinked at nobody (27 Oct 2026).
   */
  grade: DamGrade | null;
  /** The feed has not been updated: the figures are shown with their age, never as current. */
  stale: boolean;
};

/** The dam the strip reports on: the same one the chips and the home screen's tile mean. */
export function damTally(dam: Dam | undefined): DamTally | null {
  if (!dam) return null;
  const signal = dam.signal;
  const max = dam.storageMaxMcm;
  const normal = dam.storageNormalMcm;
  return {
    dam,
    percentFull: signal?.percentFull ?? null,
    spilledCms: signal?.spilledCms ?? null,
    normalMark: max && normal && max > 0 ? normal / max : null,
    outflowCms: signal?.outflowCms ?? signal?.releasedCms ?? null,
    inflowCms: signal?.inflowCms ?? null,
    observedAt: signal?.observedAt ?? null,
    grade: signal?.grade ?? null,
    stale: signal?.stale ?? false,
  };
}

/**
 * Where a reservoir stands in the run a press on the dam readout walks through: water going over
 * the spillway first, then a reservoir past the level it is normally held at, then one Jaga's own
 * rules have something to say about - releasing before watchful - then the rest. The same facts
 * `damAlarm` asks about, so the card and the pulse can never disagree.
 */
export const DAM_CONCERN_RANKS = 4;

function damRank(dam: Dam): number {
  const tally = damTally(dam);
  if (!tally) return DAM_CONCERN_RANKS;
  if ((tally.spilledCms ?? 0) > 0) return 0;
  const { percentFull, normalMark } = tally;
  if (percentFull !== null && normalMark !== null && percentFull / 100 > normalMark) return 1;
  if (tally.grade === "releasing") return 2;
  if (tally.grade === "watchful") return 3;
  return DAM_CONCERN_RANKS;
}

/**
 * How far gone a reservoir is within its rank: how much water is going over the spillway, or how
 * far past the level it is normally held at. Only ever compared between two reservoirs of the
 * same rank, where the question is the same for both; it says nothing across ranks.
 */
function damSeverity(dam: Dam): number {
  const tally = damTally(dam);
  if (!tally) return 0;
  const spilled = tally.spilledCms ?? 0;
  if (spilled > 0) return spilled;
  const { percentFull, normalMark } = tally;
  if (percentFull !== null && normalMark !== null && percentFull / 100 > normalMark) {
    return percentFull / 100 - normalMark;
  }
  // Within the graded ranks the question is how full it is, which is the figure the rules that
  // put it there are written on.
  return percentFull ?? 0;
}

/**
 * What makes a reservoir "relevant" to the person looking (the owner, 23 Oct 2026: "at the
 * reservoir card why still says Bang Lang dam when I select my area in Hat Yai ... it seems it's
 * for every place"). Two things, and only these:
 *
 *   * **On their river**: the reservoir's release path reaches their own area or a place they
 *     watch - the same test the quiet dam notice uses (`onPath` in lib/dam.ts), passed in as a set
 *     of codes because that module and this one are read by pages rendered on the server.
 *   * **Near them**: for the order only, never for the warning. A reservoir that is not on their
 *     river is not a warning for them however close it is.
 */
export type DamContext = {
  /** Codes of the reservoirs whose release path reaches the person's area or a watched place. */
  onPath: ReadonlySet<string>;
  /** Their own area and the places they watch; empty when they have chosen nothing. */
  places: readonly { lat: number; lon: number }[];
};

export const NO_DAM_CONTEXT: DamContext = { onPath: new Set(), places: [] };

/** Km to the nearest of the person's places, or null when they have none or the dam has no point. */
function damKm(dam: Dam, places: DamContext["places"]): number | null {
  if (places.length === 0 || !dam.point) return null;
  const [lon, lat] = dam.point.coordinates;
  return Math.min(
    ...places.map((p) => Math.hypot(lat - p.lat, (lon - p.lon) * SCALE((lat + p.lat) / 2)) * 111),
  );
}

/**
 * The reservoirs a press on the dam readout walks through (the owner, 20 Oct 2026: "same should
 * work for the dams card"; 23 Oct 2026, setting the order inside each half and what "relevant"
 * means).
 *
 *   * **Anything doing something comes first, worst first**: and among those, the one on their
 *     river before any other. "If any dam that relevant to the area selected then ... once
 *     clicked should bring the info of the most critical one, and able to click next for
 *     different dam." Over the spillway before past the normal level, and within each, the most
 *     water or the furthest past it.
 *   * **With every reservoir normal, the list is ordered by relevance**: the one on their river
 *     first, then the nearest to their area, and "otherwise just sort by largest capacity if no
 *     location selected".
 *
 * A total order, as the gauges' run is, so Next cannot wander and a second press cannot land
 * somewhere else.
 */
export function damRun(dams: readonly Dam[], context: DamContext = NO_DAM_CONTEXT): Dam[] {
  const size = (d: Dam) => d.storageMaxMcm ?? 0;
  const full = (d: Dam) => d.signal?.percentFull ?? -1;
  const mine = (d: Dam) => (context.onPath.has(d.code) ? 0 : 1);
  const km = (d: Dam) => damKm(d, context.places) ?? Infinity;
  return [...dams].sort((a, b) => {
    const doing = damRank(a) < 2;
    return (
      (damRank(a) < 2 ? 0 : 1) - (damRank(b) < 2 ? 0 : 1) ||
      mine(a) - mine(b) ||
      (doing ? damRank(a) - damRank(b) || damSeverity(b) - damSeverity(a) : 0) ||
      (doing ? 0 : km(a) - km(b)) ||
      size(b) - size(a) ||
      full(b) - full(a) ||
      a.code.localeCompare(b.code)
    );
  });
}

/**
 * The reservoirs the monitoring card counts as worth a look (spilling, past their normal level,
 * or met one of Jaga's own rules), in the readout's order, so the opened detail names exactly the
 * ones the card's line counted (the owner, 8 Dec 2026: the card said a reservoir was worth
 * watching and the detail said nothing about it).
 */
export function damConcerns(dams: readonly Dam[], context: DamContext = NO_DAM_CONTEXT): Dam[] {
  return damRun(dams, context).filter((d) => damRank(d) < DAM_CONCERN_RANKS);
}

/** The reservoirs a press lights: the ones doing something, at most three, else the first. */
export function damsLit(run: readonly Dam[]): Dam[] {
  const concern = run.filter((d) => damRank(d) < DAM_CONCERN_RANKS);
  return (concern.length > 0 ? concern : run.slice(0, 1)).slice(0, LIT_MAX);
}

export type DamsTally = {
  /** Reservoirs sending water over the spillway. */
  spilling: number;
  /** Reservoirs past the level they are normally held at. */
  aboveNormal: number;
  /**
   * Reservoirs Jaga's own rules have something to say about without their being over the
   * spillway or past their normal level: near full and still filling, a high release for their
   * size, a fast rise (27 Oct 2026).
   */
  graded: number;
  /** All three together: how many reservoirs are worth a look. */
  watch: number;
  total: number;
  /** How many have a reading at all. Zero means the card cannot say the situation is normal. */
  reporting: number;
  /**
   * The reservoir the card may name: the most critical one **on the person's river** that is
   * doing something. Null otherwise - and then the card names none, because "Bang Lang" on every
   * visitor's card, whatever their area, is what the owner objected to.
   */
  mine: DamTally | null;
  /** How many other reservoirs are doing something, besides the one named. */
  others: number;
  /** The newest reading of any reservoir, ISO, for the card's foot. */
  newestAt: string | null;
  /**
   * A current reading stands behind the card's figure. With a reservoir named it is that
   * reservoir's own feed - a dot fed by another reservoir's clock would say "live" about a number
   * that is a day old (safety rule 8). Without one, any reservoir reporting is enough: the card
   * is then about all of them.
   */
  live: boolean;
};

/**
 * Every reservoir at once, not only the nearest (the owner, 23 Oct 2026: the readout "should
 * check and say the overall situation of the all reservoir cards"). It is the dam readout's
 * answer to `gaugeTally`, and like that one it only counts: nothing here decides a level, and
 * the count is a measurement, so the card never wears an alert colour (safety rule 2).
 */
export function damsTally(dams: readonly Dam[], context: DamContext = NO_DAM_CONTEXT): DamsTally {
  const run = damRun(dams, context);
  const ranks = run.map(damRank);
  const spilling = ranks.filter((r) => r === 0).length;
  const aboveNormal = ranks.filter((r) => r === 1).length;
  const graded = ranks.filter((r) => r === 2 || r === 3).length;
  const named = run.find((d) => context.onPath.has(d.code) && damRank(d) < DAM_CONCERN_RANKS);
  const mine = named ? damTally(named) : null;
  const tallies = run.map((d) => damTally(d)!).filter((t) => t.dam.signal);
  const current = (t: DamTally) => !t.stale && t.observedAt !== null;
  return {
    spilling,
    aboveNormal,
    graded,
    watch: spilling + aboveNormal + graded,
    total: run.length,
    reporting: tallies.length,
    mine,
    others: spilling + aboveNormal + graded - (mine ? 1 : 0),
    newestAt: tallies.reduce<string | null>(
      (best, t) => (t.observedAt && (!best || t.observedAt > best) ? t.observedAt : best),
      null,
    ),
    live: mine ? current(mine) : tallies.some(current),
  };
}

/** How old a reading is, in whole minutes; null when there is no reading or no clock yet. */
export function ageMinutes(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.floor((now - at) / 60000));
}

/*
 * The veil over the weather's sky behind the console (components/map/ConsoleSky.tsx).
 *
 * The console's own words are the theme's ink, not the sky's, so the veil has to carry them: it
 * is worked out here rather than chosen by eye, as the lightest veil that still leaves the
 * weakest text on the console - the secondary grey - at 4.5:1 against both ends of that sky
 * (CLAUDE.md, accessibility). A clear day therefore shows as a real blue sky, and a thunderstorm
 * is held back far enough to read through. If the palette or a sky ever changes, this follows
 * it; a test holds every sky in both themes to the same 4.5:1.
 */

/** The veil's own colour in each theme, the two ends the sky is mixed towards. */
export const VEIL_COLOR = { light: "#FAFCFD", dark: "#09141E" } as const;

/** A little more than the least that passes, so rounding never lands under it. */
const VEIL_MARGIN = 0.04;
const VEIL_MAX = 0.92;

function overlay(veil: string, alpha: number, under: string): string {
  const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [vr, vg, vb] = parts(veil);
  const [ur, ug, ub] = parts(under);
  const mix = (a: number, b: number) => Math.round(a * alpha + b * (1 - alpha));
  return `#${[mix(vr!, ur!), mix(vg!, ug!), mix(vb!, ub!)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** The lightest veil of `veil` that keeps `ink` readable on every colour in `sky`. */
export function veilAlpha(sky: readonly string[], ink: string, veil: string): number {
  for (let step = 25; step <= VEIL_MAX * 100; step += 1) {
    const alpha = step / 100;
    if (sky.every((colour) => contrastRatio(ink, overlay(veil, alpha, colour)) >= 4.5)) {
      return Math.min(VEIL_MAX, Math.round((alpha + VEIL_MARGIN) * 100) / 100);
    }
  }
  return VEIL_MAX;
}

/** The veil for one sky in each theme: the console picks between them by the clock, as it does. */
export function consoleVeil(sky: readonly string[]): { light: number; dark: number } {
  return {
    light: veilAlpha(sky, brand["jaga-text-2"], VEIL_COLOR.light),
    dark: veilAlpha(sky, darkBrand["jaga-text-2"], VEIL_COLOR.dark),
  };
}

/*
 * When a readout asks for an admin's eye (the owner, 16 Oct 2026: the four cards blink for
 * admins on a laptop). It is a nudge, never a level: only the alerts card wears the alert
 * palette, because only it repeats levels an admin published. The river, the dam and residents'
 * reports pulse in a plain colour, because a reading is a measurement and a resident's report is
 * not an alert - neither may be dressed as a level Jaga issued (safety rules 2 and 3; the same
 * reason gauges are drawn in the water colour and not in alert colours).
 *
 * Nothing here decides anything. The card says in words what it says either way; the pulse only
 * asks someone to look, so a reader who cannot see it loses nothing.
 */
export type TileAlarm = AlertLevel | "attention" | null;

/** The worst level in force, when it is one that means act. Watch does not blink. */
export function alertsAlarm(tally: readonly LevelTally[]): TileAlarm {
  for (const level of ["evacuate", "warning"] as const) {
    if (tally.some((x) => x.level === level && x.tambons > 0)) return level;
  }
  return null;
}

/** A river at or over its bank. Near the bank is not enough: it would blink most of a wet week. */
export function gaugeAlarm(tally: Pick<GaugeTally, "over">): TileAlarm {
  return tally.over > 0 ? "attention" : null;
}

/**
 * Water going over the spillway, a reservoir past the level it is normally held at, or one Jaga's
 * own rules have something to say about.
 *
 * The third was added on 27 Oct 2026 with the reservoirs' own alarm: for the five irrigation
 * reservoirs the capacity at normal high water *is* the full capacity, so the second test can
 * only fire above 100%, and a reservoir at 96% and still filling - the very state that now rings
 * every admin's phone - lit nothing on the map. The grade is where those rules live, so the tile
 * blinks exactly when the card beside it says something (safety rule 2: still plain attention,
 * never an alert colour).
 */
export function damAlarm(tally: DamTally | null): TileAlarm {
  if (!tally) return null;
  if ((tally.spilledCms ?? 0) > 0) return "attention";
  const { percentFull, normalMark } = tally;
  if (percentFull !== null && normalMark !== null && percentFull / 100 > normalMark) {
    return "attention";
  }
  if (tally.grade === "watchful" || tally.grade === "releasing") return "attention";
  return null;
}

/**
 * Any reservoir going over its spillway or sitting past the level it is normally held at - all
 * four of them, not just the one the card is titled by (the owner, 23 Oct 2026: "why Dam Card
 * doesn't have pulse like the river gauges?"). The rivers' readout has always counted every
 * station; this one counted one reservoir, so a dam spilling two provinces away asked nobody to
 * look. Plain attention, never an alert colour, exactly as the rivers blink (safety rule 2).
 */
export function damsAlarm(tally: Pick<DamsTally, "watch">): TileAlarm {
  return tally.watch > 0 ? "attention" : null;
}

/** A tambon where several different residents report the same thing. */
export function reportsAlarm(tally: Pick<ReportTally, "confirmed">): TileAlarm {
  return tally.confirmed > 0 ? "attention" : null;
}

/** A river gauge an alert in force was set off by, and that alert. */
export type Trigger = { gaugeId: string; alert: PublicAlert };

/**
 * The gauges to open on the map (the owner, 20 Dec 2026): those that set off a Watch, Warning or
 * Evacuate still in force, worst first, then an alert naming one of the reader's own tambons, then
 * the newest. Only automatic alerts carry a gauge. A code the feed does not have is left out.
 */
export function triggeredGauges(
  alerts: readonly PublicAlert[],
  gauges: readonly { id: string; code?: string | null }[],
  /** A province code, or "" for all four. */
  province: string,
  myTambons: readonly string[],
): Trigger[] {
  const mine = (a: PublicAlert) => (a.tambons.some((c) => myTambons.includes(c)) ? 0 : 1);
  const ordered = alerts
    .filter(
      (a) =>
        a.hazard === "flood" &&
        CONSOLE_LEVELS.includes(a.level) &&
        a.tambons.some((c) => c.startsWith(province)),
    )
    .sort(
      (a, b) =>
        CONSOLE_LEVELS.indexOf(a.level) - CONSOLE_LEVELS.indexOf(b.level) ||
        mine(a) - mine(b) ||
        Date.parse(b.issuedAt) - Date.parse(a.issuedAt),
    );
  const found = new Map<string, Trigger>();
  for (const alert of ordered) {
    const gauge = alert.gauge ? gauges.find((g) => g.code === alert.gauge) : undefined;
    if (gauge && !found.has(gauge.id)) found.set(gauge.id, { gaugeId: gauge.id, alert });
  }
  return [...found.values()];
}
