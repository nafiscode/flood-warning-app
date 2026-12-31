/**
 * The automatic all-clear waits while anything over the same ground is high or in force
 * (docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md, "All-clear").
 *
 * What these tests guard: a wrong all-clear sends people back into flood water, so
 *  - an armed gauge over the same ground that is near its Watch line, or silent, holds it;
 *  - so does the gauge of an alert this one replaced, and a replaced dam alert still full;
 *  - no all-clear reaches a tambon where another alert will stay in force, however long the chain
 *    of overlapping alerts between them;
 *  - overlapping automatic alerts never wait for each other for ever;
 *  - the admins are told, and nothing here publishes or raises anything.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

type Gauge = { id: string; zone_id: string; code: string; watch: number; warning: number };

let db: Client;
let w: World;
/** Two gauges of one zone. `down` is the zone's key gauge, graded on the zone's own lines. */
let down: Gauge;
let up: Gauge;
/** A third gauge of the zone, armed only by the tests that use it. */
let third: Gauge;
let zoneCodes: string[];
/** Hand-made lists: `upList` lies inside `downList`; `sideList` only partly overlaps it. */
let downList: string[];
let upList: string[];
let sideList: string[];

beforeAll(async () => {
  db = await connect();
});
afterAll(async () => {
  await db?.end();
});
beforeEach(async () => {
  await db.query("begin");
  w = await buildWorld(db);
  await asOwner(db);
  await db.query("delete from public.auto_alarm_events");
  await db.query("delete from public.gauge_tambons");
  await db.query("delete from public.gauge_area_reviews");
  await db.query("update public.auto_alarm_gauges set enabled = false, suspect_since = null");
  await db.query("update public.auto_alarm_dams set enabled = false");
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  const pick = async (thaiwaterId: number) =>
    (
      await rows<Gauge>(
        db,
        `select s.id, s.zone_id, s.code,
                case when s.thaiwater_id = 2583 then (t.levels ->> 'watch')::float
                     else l.watch_m end as watch,
                case when s.thaiwater_id = 2583 then (t.levels ->> 'warning')::float
                     else l.warning_m end as warning
           from public.stations s
           join public.gauge_levels l on l.station_id = s.id
           join public.warning_zones z on z.id = s.zone_id
           join public.thresholds t on t.zone_id = z.id and t.signal = 'key_level_m'
          where s.thaiwater_id = $1 and z.basin = 'pattani_river'`,
        [thaiwaterId],
      )
    )[0]!;
  down = await pick(2583);
  up = await pick(2587);
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [down.zone_id],
    )
  ).map((r) => r.c);
  expect(zoneCodes.length).toBeGreaterThan(8);
  downList = zoneCodes.slice(0, 6);
  upList = zoneCodes.slice(1, 3);
  sideList = zoneCodes.slice(4, 8);
  third = (
    await rows<Gauge>(
      db,
      `select s.id, s.zone_id, s.code, l.watch_m as watch, l.warning_m as warning
         from public.stations s join public.gauge_levels l on l.station_id = s.id
        where s.zone_id = $1 and s.id <> all ($2::uuid[])
          and l.watch_m is not null and l.warning_m is not null
        order by s.code limit 1`,
      [down.zone_id, [down.id, up.id]],
    )
  )[0]!;
  await as(db, { uid: w.admin });
  for (const g of [down, up])
    await db.query("select public.admin_set_auto_alarm($1, true)", [g.id]);
  await asOwner(db);
  await db.query(
    `delete from public.observations o using public.stations s
      where s.id = o.station_id and s.zone_id = $1`,
    [down.zone_id],
  );
  await db.query("delete from public.forecasts where zone_id = $1", [down.zone_id]);
  await mode("real");
});
afterEach(async () => {
  await db.query("rollback");
});

const mode = (m: "real" | "drill") =>
  db.query(
    `update public.system_settings
        set value = value || jsonb_build_object('mode', $1::text, 'confirm_readings', 2,
                                                'max_age_h', 3, 'quiet_hours', 12,
                                                'chain_human', true)
      where key = 'auto_alarm'`,
    [m],
  );
/** A gauge's list, marked reviewed by an admin. */
const review = async (g: Gauge, codes: string[]) => {
  await db.query("delete from public.gauge_tambons where station_id = $1", [g.id]);
  await db.query(
    `insert into public.gauge_tambons (station_id, tambon_code, reason)
     select $1, c, 'path' from unnest($2::text[]) c`,
    [g.id, codes],
  );
  await as(db, { uid: w.admin });
  await db.query("select public.admin_review_gauge_area($1, true, $2)", [g.id, codes]);
  await asOwner(db);
};
const readings = async (g: Gauge, values: [minsAgo: number, v: number][]) => {
  await db.query("delete from public.observations where station_id = $1", [g.id]);
  for (const [mins, v] of values)
    await db.query(
      `insert into public.observations (station_id, ts, variable, value)
       values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)`,
      [g.id, mins, v],
    );
};
/** A steady river at this level: never a jump the sanity guard would hold. */
const at = (g: Gauge, v: number) =>
  readings(g, [
    [150, v],
    [90, v],
    [45, v],
    [12, v],
  ]);
const check = () => db.query("select public.auto_alarm_check()");
/** Everything so far happened this much earlier (every statement of a test shares one now()). */
const ageBy = async (hours: number) => {
  await db.query(
    `update public.alerts set issued_at = issued_at - make_interval(hours => $1::integer)
      where cancelled_at is null`,
    [hours],
  );
  await db.query(
    `update public.auto_alarm_events
        set created_at = created_at - make_interval(hours => $1::integer),
            deadline = deadline - make_interval(hours => $1::integer)`,
    [hours],
  );
};
type Live = { id: string; level: string; gauge: string | null; is_drill: boolean; codes: string[] };
const inForce = () =>
  rows<Live>(
    db,
    `select a.id, a.level::text as level, a.signals_snapshot ->> 'gauge' as gauge, a.is_drill,
            array(select t.tambon from public.alert_tambons t
                   where t.alert_id = a.id order by 1) as codes
       from public.alerts a
      where a.cancelled_at is null and a.superseded_by is null order by a.issued_at, a.id`,
  );
const supersededBy = async (id: string) =>
  (
    await rows<{ by: string | null }>(
      db,
      "select superseded_by as by from public.alerts where id = $1",
      [id],
    )
  )[0]!.by;
const cancel = async (id: string) => {
  await as(db, { uid: w.admin });
  await db.query("select public.admin_cancel_alert($1)", [id]);
  await asOwner(db);
};
const eventsOf = (g: Gauge) =>
  rows<{ id: string; status: string; level: string }>(
    db,
    `select id, status, level::text as level from public.auto_alarm_events
      where station_id = $1 order by created_at, id`,
    [g.id],
  );
const endGrace = (g: Gauge) =>
  db.query(
    `update public.auto_alarm_events set deadline = now() - interval '1 minute'
      where station_id = $1 and status = 'pending'`,
    [g.id],
  );
/** An alert a person published over the given tambons. */
const byHand = async (level: string, codes: string[], drill = false) => {
  const id = (
    await rows<{ id: string }>(
      db,
      `insert into public.alerts (hazard_type, level, reason, messages, issued_by, next_update_at,
                                  is_drill, template_id)
       select f.hazard_type, f.level, f.reason, f.messages, $3, now() + interval '6 hours', $4, x.id
         from public.alert_templates x, public.alert_fill(x.id, $2, 'by hand') f
        where x.code = 'flood_' || $1::text and x.active returning id`,
      [level, codes, w.superAdmin, drill],
    )
  )[0]!.id;
  await db.query(
    "insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c",
    [id, codes],
  );
  return id;
};

const arm = async (g: Gauge, on: boolean) => {
  await as(db, { uid: w.admin });
  await db.query("select public.admin_set_auto_alarm($1, $2)", [g.id, on]);
  await asOwner(db);
};
/** Far below every line of the gauge. */
const low = (g: Gauge) => at(g, g.watch - 1);
/** The reasons written to the log, oldest first. */
const holds = async () =>
  (
    await rows<{ reason: string }>(
      db,
      `select details ->> 'reason' as reason from public.audit_log
        where action = 'auto_all_clear_held' order by id`,
    )
  ).map((r) => r.reason);
const levels = async () => (await inForce()).map((x) => x.level);
/** `up` publishes a Watch over upList, seven hours ago, and its river is down again. */
const upCouldClear = async () => {
  await review(up, upList);
  await review(down, downList);
  await low(down);
  await at(up, up.watch + 0.04);
  await check();
  const f = await inForce();
  expect(f).toMatchObject([{ level: "watch", gauge: up.code, codes: upList }]);
  await ageBy(7);
  await low(up);
  return f[0]!.id;
};
/** Two partly overlapping automatic Watches, `down`'s and `up`'s, seven hours old, rivers down. */
const twoCouldClear = async () => {
  await review(down, downList);
  await review(up, sideList);
  await at(down, down.watch + 0.04);
  await at(up, up.watch + 0.04);
  await check();
  expect((await inForce()).map((x) => x.gauge).sort()).toEqual([down.code, up.code].sort());
  await ageBy(7);
  await low(down);
  await low(up);
};
const idOf = async (g: Gauge) => (await inForce()).find((x) => x.gauge === g.code)!.id;
/** An alert the alarm raised for a reservoir, and how full that reservoir is now. */
const DAM = "khlong_chamrai";
const damAlert = async (codes: string[]) => {
  const id = await byHand("warning", codes);
  await db.query(
    `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                           deadline, status, alert_id)
       values ($2, 'warning', 5.9, 5.7, now(), now(), 'auto_published', $1)`,
    [id, DAM],
  );
  return id;
};
const damFull = async (share: number) => {
  await db.query("delete from public.dam_readings where dam_code = $1", [DAM]);
  await db.query(
    `insert into public.dam_readings (dam_code, observed_at, storage_mcm, window_h)
     select $1, now() - make_interval(hours => h), d.storage_max_mcm * $2, 24
       from public.dams d, unnest(array[2, 26]) h where d.code = $1`,
    [DAM, share],
  );
};
/** `up`'s river jumps down faster than a river can: its all-clear is drafted but held. */
const drafted = async (g: Gauge) => {
  await readings(g, [
    [150, g.watch + 4],
    [100, g.watch - 1],
    [12, g.watch - 1],
  ]);
  await check();
  expect((await eventsOf(g)).filter((e) => e.level === "return")).toMatchObject([
    { status: "pending" },
  ]);
};

describe("another gauge over the same ground", () => {
  it("holds the all-clear while it is within 0.3 m of its Watch, and lets it go below", async () => {
    await upCouldClear();
    await at(down, down.watch - 0.2);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`high:${down.code}`]);
    await at(down, down.watch - 0.4);
    await check();
    expect(await inForce()).toMatchObject([{ level: "return", codes: upList }]);
  });

  it("holds it while it is armed and silent; disarmed and silent it holds nothing", async () => {
    await upCouldClear();
    await db.query("delete from public.observations where station_id = $1", [down.id]);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`silent:${down.code}`]);
    await arm(down, false);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds nothing when its area does not touch the alert's", async () => {
    await upCouldClear();
    await review(down, zoneCodes.slice(4, 8));
    await at(down, down.watch - 0.2);
    await check();
    expect((await inForce()).map((x) => x.level)).toEqual(["return"]);
  });

  it("with no Watch line is judged on the lowest line it has; with none it holds nothing", async () => {
    await upCouldClear();
    await arm(down, false);
    await review(third, downList);
    await arm(third, true);
    await db.query("update public.stations set warning_m = null where id = $1", [third.id]);
    await db.query(
      "update public.gauge_levels set watch_m = null, evacuate_m = null where station_id = $1",
      [third.id],
    );
    await at(third, third.warning - 0.2);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`high:${third.code}`]);
    await db.query("update public.gauge_levels set warning_m = null where station_id = $1", [
      third.id,
    ]);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("is not down on one low reading after several above Watch", async () => {
    await upCouldClear();
    const w0 = down.watch;
    await readings(down, [
      [150, w0 - 0.1],
      [90, w0 - 0.1],
      [45, w0 - 0.1],
      [12, w0 - 1],
    ]);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`high:${down.code}`]);
    // Nor on a single reading with nothing before it: that is too little to go on.
    await readings(down, [[12, w0 - 1]]);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`high:${down.code}`, `silent:${down.code}`]);
    await readings(down, [
      [30, w0 - 1],
      [12, w0 - 1],
    ]);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("is judged on the line the alarm grades it on", async () => {
    const line = async (g: Gauge) =>
      (await rows<{ l: number }>(db, "select public.gauge_watch_line($1) as l", [g.id]))[0]!.l;
    // The key gauge reads the zone's line, even where its own row says something else.
    await db.query(
      "update public.gauge_levels set watch_m = $2::float, warning_m = null, evacuate_m = null where station_id = $1",
      [down.id, down.watch - 3],
    );
    expect(await line(down)).toBeCloseTo(down.watch, 6);
    expect(await line(up)).toBeCloseTo(up.watch, 6);
    // No Watch: the lowest of the lines it could still be graded on.
    await db.query(
      "update public.gauge_levels set watch_m = null, warning_m = 20, evacuate_m = 21 where station_id = $1",
      [up.id],
    );
    await db.query("update public.stations set warning_m = 19 where id = $1", [up.id]);
    expect(await line(up)).toBe(19);
    await db.query("update public.stations set warning_m = null where id = $1", [up.id]);
    expect(await line(up)).toBe(20);
  });
});

describe("the alert's own gauge", () => {
  /** Straight to `level`, with no Watch before it, seven hours ago; the lines a metre apart. */
  const straightTo = async (g: Gauge, level: string, reach: number) => {
    await arm(g === up ? down : up, false);
    await review(g, upList);
    await at(g, reach);
    await check();
    expect(await inForce()).toMatchObject([{ level, gauge: g.code }]);
    await ageBy(7);
  };
  const spread = async () => {
    up.warning = up.watch + 1;
    await db.query(
      "update public.gauge_levels set warning_m = $2, evacuate_m = null where station_id = $1",
      [up.id, up.warning],
    );
  };

  it("holds a Warning that had no Watch before it until the river is clear of Watch", async () => {
    await spread();
    await straightTo(up, "warning", up.warning + 0.04);
    await at(up, up.watch - 0.2);
    await check();
    expect(await levels()).toEqual(["warning"]);
    expect(await holds()).toEqual([`high:${up.code}`]);
    await at(up, up.watch - 0.4);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds an Evacuate at the key gauge on the zone's Watch line", async () => {
    await straightTo(down, "evacuate", down.warning + 3);
    await at(down, down.watch - 0.2);
    await check();
    expect(await levels()).toEqual(["evacuate"]);
    expect(await holds()).toEqual([`high:${down.code}`]);
    await at(down, down.watch - 0.4);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("lapses a held draft when the river is near Watch again as it comes due", async () => {
    await spread();
    await straightTo(up, "warning", up.warning + 0.04);
    await drafted(up);
    await at(up, up.watch - 0.2);
    await endGrace(up);
    await check();
    expect((await eventsOf(up))[1]).toMatchObject({ level: "return", status: "lapsed" });
    expect(await levels()).toEqual(["warning"]);
  });

  it("with no Watch line, clears on its lowest line, here its Warning", async () => {
    await spread();
    await db.query("update public.gauge_levels set watch_m = null where station_id = $1", [up.id]);
    // The station's own bank line would be lower than the Warning this test sets.
    await db.query("update public.stations set warning_m = null where id = $1", [up.id]);
    await straightTo(up, "warning", up.warning + 0.04);
    await at(up, up.warning - 0.4);
    await check();
    expect(await levels()).toEqual(["return"]);
  });
});

describe("what the alert replaced", () => {
  it("holds while the gauge of a replaced alert is high, armed or not", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    expect(await inForce()).toMatchObject([{ level: "watch", gauge: down.code }]);
    await ageBy(7);
    await low(down);
    await arm(up, false);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`high:${up.code}`]);
    await low(up);
    await check();
    expect(await inForce()).toMatchObject([{ level: "return", codes: downList }]);
  });

  it("holds while the gauge of a replaced alert is silent, armed or not, or has one low reading", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    await ageBy(7);
    await low(down);
    await arm(up, false);
    await db.query("delete from public.observations where station_id = $1", [up.id]);
    await check();
    expect(await levels()).toEqual(["watch"]);
    await readings(up, [
      [90, up.watch],
      [45, up.watch],
      [12, up.watch - 1],
    ]);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`silent:${up.code}`, `high:${up.code}`]);
  });

  it("never lifts a dam release notice it replaced, past its expected end or not", async () => {
    const release = await byHand("watch", upList);
    const notice = (kind: string, end: string | null) =>
      db.query(
        `update public.alerts set signals_snapshot = jsonb_build_object(
           'kind', $2::text, 'dam_code', 'bang_lang', 'expected_end_at', $3::text)
          where id = $1`,
        [release, kind, end],
      );
    // Replaced first by something else, so it is found down the chain.
    const between = await byHand("watch", upList);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [release, between]);
    const alert = await upCouldClearOver(between);
    const past = new Date(Date.now() - 3600_000).toISOString();
    for (const [kind, end] of [
      ["dam_release", past],
      ["dam_release", null],
      ["dam_release_end", past],
    ] as const) {
      await notice(kind, end);
      await check();
      expect(await levels()).toEqual(["watch"]);
    }
    expect(await holds()).toEqual(["dam:bang_lang"]);
    // A notice that had been cancelled is skipped; and a person can always end the alert.
    await db.query("savepoint s");
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [release]);
    await check();
    expect(await levels()).toEqual(["return"]);
    await db.query("rollback to savepoint s");
    await cancel(alert);
    expect(await inForce()).toEqual([]);
  });

  it("holds after Watch then Warning while the gauge itself is still near its Watch line", async () => {
    await arm(down, false);
    await review(up, upList);
    // Its own two lines may lie closer than the margin: set them a metre apart.
    up.warning = up.watch + 1;
    await db.query(
      "update public.gauge_levels set warning_m = $2, evacuate_m = null where station_id = $1",
      [up.id, up.warning],
    );
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(up, up.warning + 0.04);
    await check();
    expect(await inForce()).toMatchObject([{ level: "warning", gauge: up.code }]);
    await ageBy(7);
    // Clear of its Warning by more than the margin, but not of its Watch.
    await at(up, up.watch - 0.1);
    await check();
    expect(await levels()).toEqual(["warning"]);
    expect(await holds()).toEqual([`high:${up.code}`]);
    await at(up, up.watch - 0.4);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds while a dam whose warning it replaced is still full, directly or down the chain", async () => {
    await damFull(0.9);
    const dam = await damAlert(upList);
    const between = await byHand("watch", upList);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [dam, between]);
    const alert = await upCouldClearOver(between);
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([alert]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
    // No reading of the dam is not a dam that has gone down.
    await db.query("delete from public.dam_readings where dam_code = $1", [DAM]);
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([alert]);
    await damFull(0.8);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds an Evacuate that replaced a dam's Warning until the dam has cleared too", async () => {
    await review(down, downList);
    await arm(up, false);
    await damFull(0.9);
    const dam = await damAlert(upList);
    await at(down, down.warning + 3);
    await check();
    expect(await inForce()).toMatchObject([{ level: "evacuate", gauge: down.code }]);
    expect(await supersededBy(dam)).toBe(await idOf(down));
    await ageBy(7);
    await low(down);
    await check();
    expect(await levels()).toEqual(["evacuate"]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
    await damFull(0.8);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("does not look past an all-clear in the chain: that alert was answered already", async () => {
    const old = await damAlert(upList);
    await damFull(0.9);
    const back = await byHand("return", upList);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [old, back]);
    await upCouldClearOver(back);
    await check();
    expect(await levels()).toEqual(["return"]);
  });
});

/** `upCouldClear`, with its alert carrying on from `older`. */
const upCouldClearOver = async (older: string) => {
  const hidden = "update public.alerts set cancelled_at = $2::timestamptz where id = $1";
  await db.query(hidden, [older, new Date()]);
  const alert = await upCouldClear();
  await db.query(hidden, [older, null]);
  await db.query("update public.alerts set superseded_by = $2 where id = $1", [older, alert]);
  return alert;
};

describe("a reservoir above the same ground", () => {
  /** The reservoir's own area is these tambons, and its alarm is on or off. */
  const damOver = async (codes: string[], on = true) => {
    await db.query("delete from public.dam_tambons where dam_code = $1", [DAM]);
    await db.query(
      `insert into public.dam_tambons (dam_code, source, tambon_code, via)
       select d.code, d.geometry_source, c, (enum_range(null::public.dam_reach_kind))[1]
         from public.dams d, unnest($2::text[]) c where d.code = $1`,
      [DAM, codes],
    );
    await db.query("update public.auto_alarm_dams set enabled = $2 where dam_code = $1", [DAM, on]);
  };
  const damDraft = (due: string) =>
    db.query(
      `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                             deadline, held_reason)
         values ($1, 'warning', 5.9, 5.7, now(), now() + $2::interval, 'test')`,
      [DAM, due],
    );
  const damReadings = async (before: number, newest: number) => {
    await damFull(before);
    await db.query(
      `update public.dam_readings r set storage_mcm = d.storage_max_mcm * $2
         from public.dams d where d.code = r.dam_code and r.dam_code = $1
          and r.observed_at > now() - interval '3 hours'`,
      [DAM, newest],
    );
  };

  it("holds while it is at its alarm share, even steady, and lets go below", async () => {
    await upCouldClear();
    await damOver([upList[0]!]);
    await damFull(0.96);
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
    // One reading below is not enough.
    await damReadings(0.96, 0.9);
    await check();
    expect(await levels()).toEqual(["watch"]);
    await damFull(0.94);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds nothing when it is not ticked, or its area does not touch the alert's", async () => {
    await upCouldClear();
    await damFull(0.96);
    await damOver([zoneCodes[9]!]);
    await db.query("savepoint s");
    await check();
    expect(await levels()).toEqual(["return"]);
    await db.query("rollback to savepoint s");
    await damOver([upList[0]!], false);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("holds while its own alarm is drafted and waiting, whatever it reads now", async () => {
    await upCouldClear();
    await damOver([upList[0]!]);
    await damFull(0.8);
    await damDraft("20 minutes");
    await check();
    expect(await levels()).toEqual(["watch"]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
  });

  it("its alarm and a gauge's all-clear due in one check: the all-clear does not go", async () => {
    await upCouldClear();
    await drafted(up);
    await endGrace(up);
    await damOver([upList[0]!]);
    await damReadings(0.955, 0.97);
    await damDraft("-1 minute");
    await check();
    expect((await levels()).sort()).toEqual(["warning", "watch"]);
    expect((await eventsOf(up))[1]).toMatchObject({ level: "return", status: "lapsed" });
    expect(
      await rows(db, "select 1 from public.alerts where level = 'return' and not is_drill"),
    ).toHaveLength(0);
  });

  it("filling up in the very check the all-clear would be drafted, it is warned of and holds", async () => {
    await upCouldClear();
    await damOver([upList[0]!]);
    await damReadings(0.955, 0.97);
    await check();
    expect((await levels()).sort()).toEqual(["warning", "watch"]);
  });
});

describe("another alert over the same ground", () => {
  it("a person's Watch on one of its tambons holds it until that is cancelled", async () => {
    await upCouldClear();
    const theirs = await byHand("watch", [upList[1]!, zoneCodes[7]!]);
    await check();
    expect((await levels()).sort()).toEqual(["watch", "watch"]);
    expect(await holds()).toEqual([`alert:${theirs}`]);
    await cancel(theirs);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("an all-clear, a cancelled alert or a drill does not hold a real one", async () => {
    await upCouldClear();
    await byHand("return", upList);
    await byHand("warning", upList, true);
    await cancel(await byHand("watch", upList));
    await check();
    expect((await inForce()).filter((x) => x.gauge === up.code)).toMatchObject([
      { level: "return" },
    ]);
  });

  it("a drill counts against a drill", async () => {
    await mode("drill");
    await upCouldClear();
    const drill = await byHand("watch", upList, true);
    await check();
    expect(await holds()).toEqual([`alert:${drill}`]);
  });

  it("a dam's alert holds it, whether or not the dam has gone down", async () => {
    await upCouldClear();
    await damFull(0.8);
    const dam = await damAlert([upList[0]!]);
    await check();
    expect(await holds()).toEqual([`alert:${dam}`]);
    expect((await inForce()).find((x) => x.gauge === up.code)!.level).toBe("watch");
  });

  it("two overlapping automatic alerts with both rivers down both clear in one check", async () => {
    await twoCouldClear();
    await check();
    expect((await inForce()).map((x) => [x.level, x.gauge]).sort()).toEqual(
      [
        ["return", down.code],
        ["return", up.code],
      ].sort(),
    );
    expect(await holds()).toEqual([]);
  });

  it("two overlapping automatic alerts, one too young: neither clears", async () => {
    await twoCouldClear();
    const young = await idOf(down);
    await db.query("update public.alerts set issued_at = now() where id = $1", [young]);
    await check();
    expect(await levels()).toEqual(["watch", "watch"]);
    expect(await holds()).toEqual([`alert:${young}`]);
    await db.query(
      "update public.alerts set issued_at = now() - interval '7 hours' where id = $1",
      [young],
    );
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  it("two overlapping automatic alerts, one river still up: neither clears", async () => {
    await twoCouldClear();
    await at(up, up.watch - 0.2);
    await check();
    expect(await levels()).toEqual(["watch", "watch"]);
  });

  it("one with a drafted upgrade waiting does not count as able to clear", async () => {
    await twoCouldClear();
    const other = await idOf(down);
    await db.query(
      `insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                             observed_at, deadline, supersedes)
         values ($1, $2, 'warning', 1, 1, now(), now() + interval '20 minutes', $3)`,
      [third.zone_id, third.id, other],
    );
    await check();
    expect(await holds()).toEqual([`alert:${other}`]);
    expect(await levels()).toEqual(["watch", "watch"]);
  });

  it("chain A-B-C: a person's alert touching only B holds A as well", async () => {
    await twoCouldClear();
    // B is `up` (sideList). C touches B's last tambon, which A (`down`) never had.
    expect(downList).not.toContain(sideList[3]);
    const theirs = await byHand("watch", [sideList[3]!]);
    await check();
    expect(await levels()).toEqual(["watch", "watch", "watch"]);
    expect(await holds()).toEqual([`alert:${theirs}`, `alert:${theirs}`]);
    // And once it is lifted, the whole chain goes.
    await cancel(theirs);
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  it("chain A-B-C, all automatic and all down: all three clear in one check", async () => {
    await review(down, downList);
    await review(up, sideList);
    await review(third, zoneCodes.slice(7, 10));
    await arm(third, true);
    for (const g of [down, up, third]) await at(g, g.watch + 0.04);
    await check();
    expect(await levels()).toEqual(["watch", "watch", "watch"]);
    await ageBy(7);
    for (const g of [down, up, third]) await low(g);
    await check();
    expect(await levels()).toEqual(["return", "return", "return"]);
    expect(await holds()).toEqual([]);
  });

  it("a person's alert that touches none of them holds none of them", async () => {
    await twoCouldClear();
    await byHand("watch", [zoneCodes[8]!]);
    await check();
    expect((await levels()).sort()).toEqual(["return", "return", "watch"]);
  });
});

describe("a held all-clear draft coming due", () => {
  it("lapses if a hold appears before its deadline, and is drafted again once that goes", async () => {
    await upCouldClear();
    await drafted(up);
    const theirs = await byHand("watch", upList);
    await endGrace(up);
    await check();
    expect(await eventsOf(up)).toMatchObject([
      { level: "watch", status: "auto_published" },
      { level: "return", status: "lapsed" },
    ]);
    expect((await levels()).sort()).toEqual(["watch", "watch"]);
    expect(await holds()).toEqual([`alert:${theirs}`]);
    await cancel(theirs);
    await low(up);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("lapses if a gauge over the same ground has come up meanwhile", async () => {
    await upCouldClear();
    await drafted(up);
    await at(down, down.watch - 0.2);
    await endGrace(up);
    await check();
    expect((await eventsOf(up))[1]).toMatchObject({ level: "return", status: "lapsed" });
    expect(await levels()).toEqual(["watch"]);
  });

  it("publishes when nothing holds it", async () => {
    await upCouldClear();
    await drafted(up);
    await endGrace(up);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("an overlapping alert waits for it, and both go in the check it comes due", async () => {
    await twoCouldClear();
    await drafted(up);
    expect(await levels()).toEqual(["watch", "watch"]);
    await endGrace(up);
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  it("two such drafts waiting on each other do not wait for ever", async () => {
    await twoCouldClear();
    for (const g of [down, up])
      await db.query(
        `insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                               observed_at, deadline, supersedes, held_reason)
         select zone_id, station_id, 'return', 1, threshold - 0.3, now(),
                now() - interval '1 minute', alert_id, 'test'
           from public.auto_alarm_events where station_id = $1 and status = 'auto_published'`,
        [g.id],
      );
    await check();
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });
});

describe("a reservoir's all-clear", () => {
  /** The reservoir's Warning, seven hours old, which replaced a release notice; and its fall. */
  const damOverRelease = async () => {
    const release = await byHand("watch", upList);
    await db.query(
      `update public.alerts set signals_snapshot = jsonb_build_object(
         'kind', 'dam_release', 'dam_code', $2::text) where id = $1`,
      [release, DAM],
    );
    const dam = await damAlert(upList);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [release, dam]);
    await low(down);
    await low(up);
    await ageBy(7);
    await damFull(0.8);
    return { release, dam };
  };
  const cancelNotice = (id: string) =>
    db.query("update public.alerts set cancelled_at = now() where id = $1", [id]);

  it("never lifts a release notice its alert replaced, and the bell says so", async () => {
    const { release, dam } = await damOverRelease();
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
    await as(db, { uid: w.admin });
    expect(
      await rows(
        db,
        "select waiting, newest_id from public.admin_attention() where queue = 'heldClear'",
      ),
    ).toEqual([{ waiting: 1, newest_id: dam }]);
    await asOwner(db);
    // A notice somebody had cancelled is no longer anything to lift.
    await cancelNotice(release);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("lapses when a held draft of it comes due over such a notice", async () => {
    const { release, dam } = await damOverRelease();
    const draft = () =>
      db.query(
        `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                               deadline, supersedes, held_reason)
           values ($1, 'return', 4.8, 5.1, now(), now() - interval '1 minute', $2, 'test')`,
        [DAM, dam],
      );
    await draft();
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(
      await rows(db, "select status from public.auto_alarm_events where level = 'return'"),
    ).toEqual([{ status: "lapsed" }]);
    expect(await holds()).toEqual([`dam:${DAM}`]);
    await cancelNotice(release);
    await draft();
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  /** An armed river's automatic Watch, folded into the reservoir's Warning; both seven hours old. */
  const damOverRiver = async () => {
    await review(up, upList);
    await review(down, downList);
    await low(down);
    await at(up, up.watch + 0.04);
    await check();
    const river = (await inForce())[0]!;
    const dam = await damAlert(upList);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [river.id, dam]);
    await ageBy(7);
    await damFull(0.8);
    return dam;
  };

  it("waits while a river folded into it is still high, and goes once it is down", async () => {
    const dam = await damOverRiver();
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(await holds()).toEqual([`high:${up.code}`]);
    await low(up);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("waits for an armed river over its area that never had an alert of its own", async () => {
    await review(down, downList);
    await at(down, down.watch - 0.1);
    await low(up);
    const dam = await damAlert(upList);
    await ageBy(7);
    await damFull(0.8);
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(await holds()).toEqual([`high:${down.code}`]);
    await low(down);
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("lapses when a held draft of it comes due with such a river up", async () => {
    const dam = await damOverRiver();
    await db.query(
      `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                             deadline, supersedes, held_reason)
         values ($1, 'return', 4.8, 5.1, now(), now() - interval '1 minute', $2, 'test')`,
      [DAM, dam],
    );
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(
      await rows(
        db,
        "select status from public.auto_alarm_events where dam_code is not null and level = 'return'",
      ),
    ).toEqual([{ status: "lapsed" }]);
  });

  it("waits while an armed river over its area is silent", async () => {
    await low(down);
    const dam = await damAlert(upList);
    await ageBy(7);
    await damFull(0.8);
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([dam]);
    expect(await holds()).toEqual([`silent:${up.code}`]);
  });

  it("waits for a river whose automatic alert is in force, though its gauge was unticked", async () => {
    await review(up, upList);
    await review(down, downList);
    await low(down);
    await at(up, up.watch + 0.04);
    await check();
    const dam = await damAlert(upList);
    await arm(up, false);
    await ageBy(7);
    await damFull(0.8);
    await check();
    expect((await inForce()).map((x) => x.id)).toContain(dam);
    expect(await levels()).not.toContain("return");
    expect((await holds()).join()).toMatch(/^alert:/);
    // Once that river is down, both go: nothing waits for ever.
    await low(up);
    await check();
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  /** Heavy rain, just now, on the zone of both gauges. */
  const rain = async () => {
    for (let h = -2; h <= 0; h++)
      await db.query(
        `insert into public.forecasts (source, zone_id, variable, issued_at, valid_at, value)
         values ('open_meteo', $1, 'rain_1h_mm', now(),
                 date_trunc('hour', now()) + make_interval(hours => $2), 30)`,
        [down.zone_id, h],
      );
  };
  const dry = () => db.query("delete from public.forecasts where zone_id = $1", [down.zone_id]);
  /** The reservoir's Warning, seven hours old and down again, every river low. */
  const damDown = async (codes = upList) => {
    await low(down);
    await low(up);
    const dam = await damAlert(codes);
    await ageBy(7);
    await damFull(0.8);
    return dam;
  };
  const inForceIds = async () => (await inForce()).map((x) => x.id);

  it("goes when the reservoir and the rivers are down and nothing else stands there", async () => {
    const dam = await damDown();
    await check();
    expect(await supersededBy(dam)).not.toBeNull();
    expect(await holds()).toEqual([]);
  });

  it("waits while rain is still falling on its area", async () => {
    const dam = await damDown();
    await rain();
    await check();
    expect(await inForceIds()).toEqual([dam]);
    expect((await holds())[0]).toMatch(/rain/);
    await dry();
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("does not say safe while the river alert beside it waits for the rain", async () => {
    await upCouldClear();
    await damAlert(upList);
    await ageBy(7);
    await damFull(0.8);
    await rain();
    await check();
    expect(await levels()).not.toContain("return");
    await dry();
    await check();
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  it("waits while a Warning a person issued stands there", async () => {
    await low(down);
    await low(up);
    const dam = await damAlert(upList);
    const theirs = await byHand("warning", upList);
    await ageBy(7);
    await damFull(0.8);
    await check();
    expect(await supersededBy(dam)).toBeNull();
    expect(await holds()).toEqual([`alert:${theirs}`]);
    await cancel(theirs);
    await check();
    expect(await supersededBy(dam)).not.toBeNull();
  });

  it("waits while a release notice it did not replace stands there", async () => {
    await low(down);
    await low(up);
    const dam = await damAlert(upList);
    const notice = await byHand("watch", upList);
    await db.query(
      `update public.alerts set signals_snapshot = jsonb_build_object(
         'kind', 'dam_release', 'dam_code', $2::text) where id = $1`,
      [notice, DAM],
    );
    await ageBy(7);
    await damFull(0.8);
    await check();
    expect(await supersededBy(dam)).toBeNull();
    expect(await holds()).toEqual([`alert:${notice}`]);
  });

  it("is held for the admins when a river reading there drops faster than a river can", async () => {
    const dam = await damAlert(upList);
    await low(down);
    await ageBy(7);
    await damFull(0.8);
    await readings(up, [
      [150, up.watch + 4],
      [100, up.watch - 1],
      [12, up.watch - 1],
    ]);
    await check();
    expect(await inForceIds()).toEqual([dam]);
    expect(
      await rows(
        db,
        `select status, held_reason like 'gauge %' as by_river from public.auto_alarm_events
          where dam_code is not null and level = 'return'`,
      ),
    ).toEqual([{ status: "pending", by_river: true }]);
    await db.query(
      `update public.auto_alarm_events set deadline = now() - interval '1 minute'
        where status = 'pending'`,
    );
    await check();
    expect(await levels()).toEqual(["return"]);
  });

  it("lapses when a held draft of it comes due in the rain", async () => {
    const dam = await damDown();
    await db.query(
      `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                             deadline, supersedes, held_reason)
         values ($1, 'return', 4.8, 5.1, now(), now() - interval '1 minute', $2, 'test')`,
      [DAM, dam],
    );
    await rain();
    await check();
    expect(await inForceIds()).toEqual([dam]);
  });

  it("its draft and a river's, due together, do not wait for ever", async () => {
    await upCouldClear();
    await damAlert(upList);
    await ageBy(7);
    await damFull(0.8);
    await db.query(
      `insert into public.auto_alarm_events (zone_id, station_id, dam_code, level, value,
                                             threshold, observed_at, deadline, supersedes,
                                             held_reason)
       select zone_id, station_id, dam_code, 'return', 1, threshold - 0.3, now(),
              now() - interval '1 minute', alert_id, 'test'
         from public.auto_alarm_events where status = 'auto_published'`,
    );
    for (let i = 0; i < 3; i++) await check();
    expect(await levels()).toEqual(["return", "return"]);
  });

  it("two overlapping reservoir alerts, both down, do not wait for each other", async () => {
    await low(down);
    await low(up);
    await damAlert(upList);
    await damAlert(upList.slice(0, 1));
    await db.query(
      `update public.auto_alarm_events set dam_code = 'ban_baik'
        where id = (select id from public.auto_alarm_events order by ctid desc limit 1)`,
    );
    await ageBy(7);
    await damFull(0.8);
    await db.query("delete from public.dam_readings where dam_code = 'ban_baik'");
    await db.query(
      `insert into public.dam_readings (dam_code, observed_at, storage_mcm, window_h)
       select d.code, now() - make_interval(hours => h), d.storage_max_mcm * 0.8, 24
         from public.dams d, unnest(array[2, 26]) h where d.code = 'ban_baik'`,
    );
    await check();
    await check();
    expect(await levels()).toEqual(["return", "return"]);
  });
});

describe("telling the admins", () => {
  type Line = { waiting: number; newest_id: string | null; newest_at: string | null };
  const bell = async () => {
    await as(db, { uid: w.admin });
    const r = await rows<Line>(
      db,
      "select waiting, newest_id, newest_at from public.admin_attention() where queue = 'heldClear'",
    );
    await asOwner(db);
    return r[0]!;
  };
  const ageLog = (mins: number) =>
    db.query(
      `update public.audit_log set ts = ts - make_interval(mins => $1::integer)
        where action = 'auto_all_clear_held'`,
      [mins],
    );

  it("logs a hold once an hour and puts it in the bell until the alert has gone", async () => {
    expect((await bell()).waiting).toBe(0);
    const alert = await upCouldClear();
    await at(down, down.watch - 0.2);
    await check();
    await check();
    expect(await holds()).toHaveLength(1);
    const first = await bell();
    expect(first).toMatchObject({ waiting: 1, newest_id: alert });
    // An hour on it is logged again, and the line keeps the time the wait began.
    await ageLog(61);
    // Between the hour and the next check the line must not blink out.
    expect((await bell()).waiting).toBe(1);
    await check();
    expect(await holds()).toHaveLength(2);
    const later = await bell();
    expect(later).toMatchObject({ waiting: 1, newest_id: alert });
    expect(new Date(later.newest_at!).getTime()).toBeLessThan(new Date(first.newest_at!).getTime());
    await low(down);
    await check();
    expect(await levels()).toEqual(["return"]);
    expect((await bell()).waiting).toBe(0);
  });

  it("logs a reason again when it comes back after another within the hour", async () => {
    const alert = await upCouldClear();
    const event = (
      await rows<{ id: string }>(
        db,
        "select id from public.auto_alarm_events where alert_id = $1",
        [alert],
      )
    )[0]!.id;
    const log = (reason: string) =>
      db.query("select public.auto_alarm_log_clear_hold($1, $2, 1, 1)", [event, reason]);
    for (const reason of ["high:A", "high:A", "silent:B", "high:A", "20 mm", "25 mm", "high:A"])
      await log(reason);
    const written = await rows<{ reason: string }>(
      db,
      `select details ->> 'reason' as reason from public.audit_log
        where action = 'auto_all_clear_held' order by id`,
    );
    // The last line is always the reason now; rain's changing figures count as one.
    expect(written.map((r) => r.reason)).toEqual([
      "high:A",
      "silent:B",
      "high:A",
      "20 mm",
      "high:A",
    ]);
  });

  it("counts a silent gauge, another alert and a dam as well, and one alert once", async () => {
    const alert = await upCouldClear();
    for (const reason of ["silent:X", "alert:X", "dam:X", "high:X"]) {
      await db.query("delete from public.audit_log where action = 'auto_all_clear_held'");
      await db.query(
        `insert into public.audit_log (action, entity, entity_id, details)
         select 'auto_all_clear_held', 'alerts', $1, jsonb_build_object('reason', $2::text)
           from generate_series(1, 2)`,
        [alert, reason],
      );
      expect((await bell()).waiting).toBe(1);
    }
  });

  it("leaves a rain hold out of the bell, and a rain hold never masks a gauge's", async () => {
    await upCouldClear();
    await db.query(
      `insert into public.audit_log (action, entity, entity_id, details)
         values ('auto_all_clear_held', 'alerts', $1,
                 '{"reason": "20 mm of rain in the last 3 h (limit 15)"}')`,
      [await idOf(up)],
    );
    expect((await bell()).waiting).toBe(0);
    await at(down, down.watch - 0.2);
    await check();
    expect((await bell()).waiting).toBe(1);
  });

  it("changes no alert while it waits", async () => {
    const alert = await upCouldClear();
    await at(down, down.watch - 0.2);
    const before = await rows(db, "select * from public.alerts order by id");
    await check();
    expect(await rows(db, "select * from public.alerts order by id")).toEqual(before);
    expect((await inForce())[0]!.id).toBe(alert);
  });
});

describe("the helpers", () => {
  it("an event that is not there never reads as nothing to wait for", async () => {
    const r = await rows<{ hold: string | null; can: boolean }>(
      db,
      `select public.auto_alarm_clear_hold(gen_random_uuid()) as hold,
              public.auto_alarm_clearable(gen_random_uuid()) as can`,
    );
    expect(r[0]!.hold).not.toBeNull();
    expect(r[0]!.can).toBe(false);
  });

  it("no role may call them", async () => {
    for (const who of ["anon", { uid: w.requester }, { uid: w.admin }] as const)
      for (const call of [
        "public.gauge_watch_line(gen_random_uuid())",
        "public.auto_alarm_gauges_hold(gen_random_uuid())",
        "public.auto_alarm_clearable(gen_random_uuid())",
        "public.auto_alarm_release_hold(gen_random_uuid())",
        "public.auto_alarm_clear_hold(gen_random_uuid())",
        "public.auto_alarm_log_clear_hold(gen_random_uuid(), 'x', 1, 1)",
      ]) {
        await as(db, who);
        await expectDenied(db, `select ${call}`);
        await asOwner(db);
      }
  });
});
