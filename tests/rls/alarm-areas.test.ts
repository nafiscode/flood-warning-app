/**
 * The automated alarm warns a gauge's area and judges by it, not by its zone
 * (docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md, amended 24 Dec 2026).
 *
 * What these tests guard:
 *  - an alert reaches the gauge's reviewed list; an unreviewed gauge still reaches its whole zone;
 *  - one gauge's alert, draft or quiet time never silences another gauge for places it did not
 *    warn, and an alert stops a new one only when every tambon of the area is covered;
 *  - a new alert replaces what lies wholly inside it: lower ones, and at the same level only the
 *    alarm's own, never a person's;
 *  - a false alarm an admin cancels takes no other gauge's warning down with it;
 *  - a drill never counts as quiet time for a real alarm, a gauge's or a reservoir's.
 */
import { readFileSync } from "node:fs";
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
/** The same level, but reached by a jump no river makes, so the draft is held. */
const jumpTo = (g: Gauge, v: number) =>
  readings(g, [
    [150, v - 5],
    [60, v],
    [12, v + 0.01],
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

describe("which tambons an alert reaches", () => {
  it("an alert reaches the gauge's list, not the zone", async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "watch", gauge: up.code, codes: upList });
  });

  it("an unreviewed gauge reaches the whole zone", async () => {
    await db.query(
      "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'path')",
      [up.id, upList[0]],
    );
    await at(up, up.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.codes).toEqual(zoneCodes);
  });
});

describe("two gauges over the same ground", () => {
  it("upstream first, then downstream: both publish and the downstream one supersedes the upstream one", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.watch + 0.04);
    await check();
    const first = (await inForce())[0]!;
    expect(first.gauge).toBe(up.code);
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "watch", gauge: down.code, codes: downList });
    expect(await supersededBy(first.id)).toBe(f[0]!.id);
  });

  it("downstream first: the upstream gauge inside it publishes nothing", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(down, down.watch + 0.04);
    await check();
    await ageBy(1);
    await at(up, up.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.gauge).toBe(down.code);
    expect(await eventsOf(up)).toHaveLength(0);
  });

  it("both rising in one check: the larger area goes first and one alert is sent", async () => {
    // Whichever of the two has the larger list, so the order cannot come from the gauges' codes.
    for (const [large, small] of [
      [down, up],
      [up, down],
    ] as const) {
      await db.query("savepoint one_way");
      await review(small, upList);
      await review(large, downList);
      await at(large, large.watch + 0.04);
      await at(small, small.watch + 0.04);
      await check();
      const f = await inForce();
      expect(f).toHaveLength(1);
      expect(f[0]!.gauge).toBe(large.code);
      expect(await eventsOf(small)).toHaveLength(0);
      await db.query("rollback to savepoint one_way");
    }
  });

  it("an upstream Warning still goes out inside a downstream Watch, and both stand", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(down, down.watch + 0.04);
    await check();
    await ageBy(1);
    await at(up, up.warning + 0.04);
    await check();
    const f = await inForce();
    expect(f.map((x) => [x.gauge, x.level])).toEqual([
      [down.code, "watch"],
      [up.code, "warning"],
    ]);
  });

  it("partly overlapping lists: both stay in force", async () => {
    await review(up, sideList);
    await review(down, downList);
    await at(down, down.watch + 0.04);
    await check();
    await ageBy(1);
    await at(up, up.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f.map((x) => x.codes)).toEqual([downList, sideList]);
  });
});

describe("a person's alert", () => {
  it("at the same level over only part of the area does not stop the alarm, and is not superseded", async () => {
    await review(down, downList);
    const hand = await byHand("watch", upList);
    await at(down, down.watch + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.find((x) => x.id !== hand)).toMatchObject({ gauge: down.code, codes: downList });
    expect(await supersededBy(hand)).toBeNull();
  });

  it("two alerts that cover the area between them stop the alarm", async () => {
    await review(down, downList);
    await byHand("watch", downList.slice(0, 3));
    await byHand("warning", downList.slice(3));
    await at(down, down.watch + 0.04);
    await check();
    expect(await inForce()).toHaveLength(2);
    expect(await eventsOf(down)).toHaveLength(0);
  });
});

describe("quiet time belongs to the gauge", () => {
  it("after an admin cancels one gauge's alert, an overlapping gauge above its line publishes within 12 hours", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(down, down.watch + 0.04);
    await check();
    await at(up, up.watch + 0.04);
    await check();
    const wrong = await inForce();
    expect(wrong).toHaveLength(1);
    await ageBy(1);
    await cancel(wrong[0]!.id);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ gauge: up.code, codes: upList });
  });

  it("nor is the overlapping gauge silenced when its own alert had been folded into the false one", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    const wrong = await inForce();
    expect(wrong).toHaveLength(1);
    expect(wrong[0]!.gauge).toBe(down.code);
    await ageBy(1);
    await cancel(wrong[0]!.id);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ gauge: up.code, codes: upList });
  });

  it("the same gauge stays quiet for 12 hours", async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    await cancel((await inForce())[0]!.id);
    await ageBy(11);
    await check();
    expect(await inForce()).toHaveLength(0);
    await ageBy(2);
    await check();
    expect(await inForce()).toHaveLength(1);
  });

  it("the same gauge stays quiet after its own Warning, which replaced its Watch, is cancelled", async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(up, up.warning + 0.04);
    await check();
    await cancel((await inForce())[0]!.id);
    await check();
    expect(await inForce()).toHaveLength(0);
    await at(up, up.watch + 0.04);
    await check();
    expect(await inForce()).toHaveLength(0);
  });

  /** `up` warns, falls, and the alarm's own all-clear goes out. Returns that all-clear's id. */
  const warnedThenCleared = async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(7);
    await at(up, up.watch - 0.5);
    // The other armed gauge of the zone has to be reporting, and low, for an all-clear to go.
    await at(down, down.watch - 1);
    await check();
    const back = await inForce();
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ level: "return", codes: upList });
    return back[0]!.id;
  };

  it("the same gauge warns again when its river rises after the alarm's own all-clear", async () => {
    const allClear = await warnedThenCleared();
    // What alert_auto_close() does to an all-clear an hour later.
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [allClear]);
    await at(up, up.watch + 0.04);
    await check();
    expect(await inForce()).toMatchObject([{ level: "watch", gauge: up.code, codes: upList }]);
  });

  it("warns again while that all-clear is still showing: once, and replacing it", async () => {
    const allClear = await warnedThenCleared();
    await at(up, up.watch + 0.04);
    await check();
    await check();
    expect((await inForce()).map((x) => x.level)).toEqual(["watch"]);
    expect(await supersededBy(allClear)).toBe((await inForce())[0]!.id);
  });

  it("an all-clear reaching beyond the new alert stays for the others", async () => {
    const allClear = await warnedThenCleared();
    await review(up, upList.slice(0, 1));
    await at(up, up.watch + 0.04);
    await check();
    expect((await inForce()).map((x) => x.level).sort()).toEqual(["return", "watch"]);
    expect(await supersededBy(allClear)).toBeNull();
  });

  it.each([
    ["the same area", 2],
    ["only part of it", 1],
  ])(
    "a person's lower alert after the all-clear, over %s, never holds back a Warning",
    async (_what, n) => {
      const allClear = await warnedThenCleared();
      // As if the first alert had been a Warning.
      await db.query(
        "update public.auto_alarm_events set level = 'warning' where station_id = $1 and level = 'watch'",
        [up.id],
      );
      const theirs = await byHand("watch", upList.slice(0, n));
      await db.query("update public.alerts set superseded_by = $2 where id = $1", [
        allClear,
        theirs,
      ]);
      await at(up, up.warning + 0.04);
      await check();
      expect((await inForce()).filter((x) => x.level === "warning")).toMatchObject([
        { gauge: up.code, codes: upList },
      ]);
    },
  );

  const warnings = async () => (await inForce()).filter((x) => x.level === "warning");

  it("a person's all-clear over a later automatic Watch does not hold back a Warning", async () => {
    await warningThenCleared();
    await at(up, up.watch + 0.04);
    await check();
    const watch = (await inForce())[0]!;
    expect(watch.level).toBe("watch");
    await supersede(watch.id, await byHand("return", upList));
    await at(up, up.warning + 0.04);
    await check();
    expect(await warnings()).toMatchObject([{ gauge: up.code, codes: upList }]);
  });

  it("an all-clear for a person's Watch does not hold back a Warning", async () => {
    const allClear = await warningThenCleared();
    const theirs = await byHand("watch", upList);
    await supersede(allClear, theirs);
    await supersede(theirs, await byHand("return", upList));
    await at(up, up.warning + 0.04);
    await check();
    expect(await warnings()).toMatchObject([{ gauge: up.code, codes: upList }]);
  });

  it.each(["return", "watch"])(
    "a person's %s after the alarm's all-clear keeps the quiet time",
    async (level) => {
      const allClear = await warnedThenCleared();
      const theirs = await byHand(level, upList);
      await db.query("update public.alerts set superseded_by = $2 where id = $1", [
        allClear,
        theirs,
      ]);
      // Cancelled for a warning, so that only the quiet time can hold the alarm back.
      if (level === "watch") await cancel(theirs);
      await at(up, up.watch + 0.04);
      await check();
      expect((await inForce()).map((x) => x.level)).toEqual(level === "watch" ? [] : ["return"]);
    },
  );

  it("a gauge whose alert was folded into another's warns again after that one's all-clear", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    await ageBy(7);
    await at(up, up.watch - 0.5);
    await at(down, down.watch - 1);
    await check();
    expect((await inForce()).map((x) => x.level)).toEqual(["return"]);
    await at(up, up.watch + 0.04);
    await check();
    expect((await inForce()).filter((x) => x.level === "watch")).toMatchObject([
      { gauge: up.code, codes: upList },
    ]);
  });

  const supersede = (old: string, by: string) =>
    db.query("update public.alerts set superseded_by = $2 where id = $1", [old, by]);
  /** `up` publishes a Warning, its river falls, the alarm says all clear. */
  const warningThenCleared = async () => {
    await review(up, upList);
    await at(up, up.warning + 0.04);
    await check();
    await ageBy(6);
    await at(up, up.watch - 0.5);
    await at(down, down.watch - 1);
    await check();
    const back = await inForce();
    expect(back).toMatchObject([{ level: "return", codes: upList }]);
    return back[0]!.id;
  };
  /** `up`'s automatic Warning, over its whole list. */
  const warned = async () => {
    await review(up, upList);
    await at(up, up.warning + 0.04);
    await check();
    const f = await inForce();
    expect(f).toMatchObject([{ level: "warning", codes: upList }]);
    return f[0]!.id;
  };
  const automatic = async (level: string) =>
    (await inForce()).filter((x) => x.level === level && x.gauge === up.code);

  it("a person's all-clear put over the automatic Warning does not keep the gauge quiet", async () => {
    const first = await warned();
    await supersede(first, await byHand("return", upList));
    await check();
    expect(await automatic("warning")).toMatchObject([{ codes: upList }]);
    // And only once: the new Warning has its own quiet time.
    await check();
    await check();
    expect(await automatic("warning")).toHaveLength(1);
    expect(await eventsOf(up)).toHaveLength(2);
  });

  it("a person's all-clear for part of the area does not keep the gauge quiet", async () => {
    const allClear = await warningThenCleared();
    await supersede(allClear, await byHand("return", upList.slice(0, 1)));
    await at(up, up.warning + 0.04);
    await check();
    expect(await automatic("warning")).toMatchObject([{ codes: upList }]);
  });

  it("an admin stops a faulty gauge by unticking it before the all-clear", async () => {
    const first = await warned();
    await as(db, { uid: w.admin });
    await db.query("select public.admin_set_auto_alarm($1, false)", [up.id]);
    await asOwner(db);
    await supersede(first, await byHand("return", upList));
    await check();
    expect(await automatic("warning")).toHaveLength(0);
  });

  /** A person lowered the Warning to a Watch an hour ago, the river then `then` above its line. */
  const lowered = async (then: number) => {
    const first = await warned();
    const theirs = await byHand("watch", upList);
    await db.query("update public.alerts set issued_at = now() - interval '1 hour' where id = $1", [
      theirs,
    ]);
    await supersede(first, theirs);
    return async (now: number) => {
      await readings(up, [
        [100, up.warning + then],
        [70, up.warning + then],
        [20, up.warning + now],
        [8, up.warning + now],
      ]);
      await check();
    };
  };

  it("after a person lowered a Warning, the river at or below that level stays quiet", async () => {
    const river = await lowered(0.3);
    await river(0.3);
    expect(await automatic("warning")).toHaveLength(0);
    await river(0.1);
    expect(await automatic("warning")).toHaveLength(0);
  });

  it("and warns again once the river rises above the level it was lowered at", async () => {
    const river = await lowered(0.1);
    await river(0.3);
    expect(await automatic("warning")).toMatchObject([{ codes: upList }]);
    await river(0.4);
    expect(await automatic("warning")).toHaveLength(1);
  });

  it("a slow rise in steps stays quiet until it is 10 cm above where it was lowered", async () => {
    const river = await lowered(0.1);
    await river(0.13);
    await river(0.16);
    await river(0.19);
    expect(await automatic("warning")).toHaveLength(0);
    await river(0.2);
    expect(await automatic("warning")).toMatchObject([{ codes: upList }]);
  });

  it("takes the margin from the settings", async () => {
    await db.query(
      `update public.system_settings
          set value = jsonb_set(value, '{lowered,river_m}', '0.5') where key = 'auto_alarm'`,
    );
    const river = await lowered(0.1);
    await river(0.4);
    expect(await automatic("warning")).toHaveLength(0);
    await river(0.6);
    expect(await automatic("warning")).toHaveLength(1);
  });

  /** The same, with the admin's own Warning (a rewording, say) put in first. */
  const reworded = async (then: number) => {
    const first = await warned();
    const own = await byHand("warning", upList);
    await supersede(first, own);
    const theirs = await byHand("watch", upList);
    await db.query("update public.alerts set issued_at = now() - interval '1 hour' where id = $1", [
      theirs,
    ]);
    await supersede(own, theirs);
    return async (now: number) => {
      await readings(up, [
        [100, up.warning + then],
        [70, up.warning + then],
        [20, up.warning + now],
        [8, up.warning + now],
      ]);
      await check();
    };
  };

  it("counts a lowering with the admin's own alert in between, with the same margin", async () => {
    const river = await reworded(0.1);
    await river(0.19);
    expect(await automatic("warning")).toHaveLength(0);
    await river(0.2);
    expect(await automatic("warning")).toMatchObject([{ codes: upList }]);
  });

  it("warns again where the river had no reading to compare with", async () => {
    const first = await warned();
    const theirs = await byHand("watch", upList);
    await db.query("update public.alerts set issued_at = now() - interval '1 day' where id = $1", [
      theirs,
    ]);
    await supersede(first, theirs);
    await check();
    expect(await automatic("warning")).toHaveLength(1);
  });
});

describe("held drafts", () => {
  it("one gauge's held draft survives another gauge's draft", async () => {
    await review(up, upList);
    await review(down, downList);
    await jumpTo(up, up.watch + 0.04);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "pending" }]);
    await jumpTo(down, down.watch + 0.04);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "pending" }]);
    expect(await eventsOf(down)).toMatchObject([{ status: "pending" }]);
  });

  it("a held draft is marked sent only when people's alerts cover its whole area", async () => {
    await review(up, upList);
    await jumpTo(up, up.watch + 0.04);
    await check();
    await byHand("watch", upList.slice(0, 1));
    await db.query("savepoint held");
    await endGrace(up);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "auto_published" }]);
    expect(await inForce()).toHaveLength(2);

    await db.query("rollback to savepoint held");
    await byHand("warning", upList.slice(1));
    await endGrace(up);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "sent" }]);
    expect(await inForce()).toHaveLength(2);
  });

  it("a held draft publishes to the gauge's list", async () => {
    await review(up, upList);
    await jumpTo(up, up.watch + 0.04);
    await check();
    await endGrace(up);
    await check();
    expect((await inForce()).map((x) => x.codes)).toEqual([upList]);
  });

  it("another gauge's held draft does not hold back this gauge's all-clear", async () => {
    await review(up, upList);
    await review(down, zoneCodes.slice(5, 8));
    await at(up, up.watch + 0.04);
    await check();
    await ageBy(7);
    await at(up, up.watch - 0.5);
    await jumpTo(down, down.watch + 0.04);
    await check();
    expect(await eventsOf(down)).toMatchObject([{ status: "pending" }]);
    expect((await inForce()).map((x) => x.level)).toEqual(["return"]);
  });
});

describe("a held draft that somebody else's alert answered", () => {
  it("does not silence its gauge once a person's alert that covered it is cancelled", async () => {
    await review(up, upList);
    await jumpTo(up, up.watch + 0.04);
    await check();
    const hand = await byHand("watch", upList);
    await endGrace(up);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "sent" }]);
    await at(up, up.watch + 0.04);
    // Still covered: nothing more is said while the person's alert stands.
    await check();
    expect((await inForce()).map((x) => x.id)).toEqual([hand]);
    await cancel(hand);
    await check();
    expect(await inForce()).toMatchObject([{ gauge: up.code, level: "watch", codes: upList }]);
  });

  it("does not silence its gauge once another gauge's alert that covered it is cancelled", async () => {
    await review(up, upList);
    await review(down, downList);
    await jumpTo(up, up.watch + 0.04);
    await check();
    await at(down, down.watch + 0.04);
    await check();
    await endGrace(up);
    await check();
    expect(await eventsOf(up)).toMatchObject([{ status: "sent" }]);
    await at(up, up.watch + 0.04);
    const wrong = await inForce();
    expect(wrong).toMatchObject([{ gauge: down.code }]);
    await cancel(wrong[0]!.id);
    await check();
    expect(await inForce()).toMatchObject([{ gauge: up.code, level: "watch", codes: upList }]);
  });

  it("does not hold back the all-clear of the alert it would have replaced", async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    const watch = (await inForce())[0]!.id;
    await ageBy(1);
    await jumpTo(up, up.warning + 0.04);
    await check();
    const held = await rows(
      db,
      "select 1 from public.auto_alarm_events where status = 'pending' and supersedes = $1",
      [watch],
    );
    expect(held).toHaveLength(1);
    const hand = await byHand("warning", upList);
    await endGrace(up);
    await check();
    const sent = await rows(
      db,
      "select supersedes from public.auto_alarm_events where status = 'sent'",
    );
    expect(sent).toEqual([{ supersedes: null }]);
    await cancel(hand);
    await ageBy(7);
    await at(up, up.watch - 0.5);
    // The other armed gauge of the zone has to be reporting, and low, for an all-clear to go.
    await at(down, down.watch - 1);
    await check();
    const f = await inForce();
    expect(f).toMatchObject([{ level: "return", codes: upList }]);
    expect(await supersededBy(watch)).toBe(f[0]!.id);
  });

  it("nor does one the old alarm marked sent, once the migration's repair has run", async () => {
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    const watch = (await inForce())[0]!.id;
    await ageBy(7);
    // What the alarm before 20261221090100 left behind: 'sent', still naming the alert.
    await db.query(
      `insert into public.auto_alarm_events (zone_id, station_id, level, value, threshold,
                                             observed_at, deadline, status, supersedes)
         values ($1, $2, 'warning', 1, 1, now(), now(), 'sent', $3)`,
      [up.zone_id, up.id, watch],
    );
    await at(up, up.watch - 0.5);
    await at(down, down.watch - 1);
    await check();
    expect(await inForce()).toMatchObject([{ id: watch }]);
    const sql = readFileSync("supabase/migrations/20261221090100_a8_alarm_by_area.sql", "utf8");
    const repair = sql.match(/^update public\.auto_alarm_events set supersedes = null[^;]*;/m);
    expect(repair).not.toBeNull();
    await db.query(repair![0]);
    await check();
    expect(await inForce()).toMatchObject([{ level: "return", codes: upList }]);
  });
});

describe("a reservoir's alert", () => {
  it("is not superseded by a gauge's Warning over a wider area", async () => {
    await review(down, downList);
    const dam = await byHand("warning", upList);
    await db.query(
      `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                             deadline, status, alert_id)
       select code, 'warning', 5, 4, now(), now(), 'auto_published', $1
         from public.dams order by code limit 1`,
      [dam],
    );
    await at(down, down.warning + 0.04);
    await check();
    expect(await supersededBy(dam)).toBeNull();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.find((x) => x.id !== dam)).toMatchObject({
      gauge: down.code,
      level: "warning",
      codes: downList,
    });
  });
});

describe("the level a tambon shows", () => {
  const shown = async (code: string) => {
    await as(db, "anon");
    const [r] = await rows<{ l: string }>(db, "select public.tambon_level($1)::text as l", [code]);
    await asOwner(db);
    return r!.l;
  };

  it("is not lowered by a later, lower alert from another gauge", async () => {
    await review(up, upList);
    await review(down, downList);
    await at(up, up.warning + 0.04);
    await check();
    await ageBy(1);
    await at(down, down.watch + 0.04);
    await check();
    expect(await inForce()).toHaveLength(2);
    expect(await shown(upList[0]!)).toBe("warning");
    expect(await shown(downList[0]!)).toBe("watch");
  });

  it("is the most severe in force, stale or not, and an all-clear never hides one", async () => {
    const high = await byHand("evacuate", upList);
    await db.query(
      `update public.alerts set issued_at = now() - interval '9 hours',
              next_update_at = now() - interval '3 hours' where id = $1`,
      [high],
    );
    await byHand("return", upList);
    expect(await shown(upList[0]!)).toBe("evacuate");
    await cancel(high);
    expect(await shown(upList[0]!)).toBe("return");
  });
});

describe("drills", () => {
  it("a drill in force over the whole area stops the drill-mode alarm, over part of it does not", async () => {
    await mode("drill");
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await db.query("savepoint part");
    await byHand("watch", upList, true);
    await check();
    expect(await inForce()).toHaveLength(1);

    await db.query("rollback to savepoint part");
    await byHand("watch", upList.slice(0, 1), true);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.every((x) => x.is_drill)).toBe(true);
  });

  it("a gauge's drill is not quiet time for its real alarm, but is for its next drill", async () => {
    await mode("drill");
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    const drill = (await inForce())[0]!;
    expect(drill.is_drill).toBe(true);
    await cancel(drill.id);
    await ageBy(1);
    await check();
    expect(await inForce()).toHaveLength(0);

    await mode("real");
    await check();
    const f = await inForce();
    expect(f).toMatchObject([{ gauge: up.code, is_drill: false, codes: upList }]);
    // A real one still is.
    await cancel(f[0]!.id);
    await check();
    expect(await inForce()).toHaveLength(0);
  });

  it("a drill still in force does not silence the real alarm either", async () => {
    await mode("drill");
    await review(up, upList);
    await at(up, up.watch + 0.04);
    await check();
    await mode("real");
    await check();
    expect((await inForce()).map((x) => x.is_drill).sort()).toEqual([false, true]);
  });

  it("a reservoir's drill is not quiet time for its real alarm, but is for its next drill", async () => {
    const dam = "khlong_chamrai";
    await db.query("delete from public.dam_tambons where dam_code = $1", [dam]);
    await db.query(
      `insert into public.dam_tambons (dam_code, source, tambon_code, via)
       select d.code, d.geometry_source, c, (enum_range(null::public.dam_reach_kind))[1]
         from public.dams d, unnest($2::text[]) c where d.code = $1`,
      [dam, upList],
    );
    await as(db, { uid: w.admin });
    await db.query("select public.admin_set_auto_alarm_dam($1, true)", [dam]);
    await asOwner(db);
    await db.query("delete from public.dam_readings where dam_code = $1", [dam]);
    await db.query(
      `insert into public.dam_readings (dam_code, observed_at, storage_mcm, window_h)
       select $1, now() - make_interval(hours => r.h), d.storage_max_mcm * r.share, 24
         from public.dams d, (values (2, 0.99), (26, 0.97)) r (h, share) where d.code = $1`,
      [dam],
    );
    await mode("drill");
    await check();
    const drill = (await inForce())[0]!;
    expect(drill).toMatchObject({ is_drill: true, level: "warning", codes: upList });
    await cancel(drill.id);
    await check();
    expect(await inForce()).toHaveLength(0);

    await mode("real");
    await check();
    const f = await inForce();
    expect(f).toMatchObject([{ is_drill: false, level: "warning", codes: upList }]);
    await cancel(f[0]!.id);
    await check();
    expect(await inForce()).toHaveLength(0);
  });
});

describe("the rules themselves", () => {
  const covered = async (codes: string[] | null, level = "watch", drill = false) =>
    (
      await rows<{ c: boolean }>(
        db,
        "select public.auto_alarm_covered($1::text[], $2, now() - interval '48 hours', $3) as c",
        [codes, level, drill],
      )
    )[0]!.c;

  it("auto_alarm_covered is false for an empty area", async () => {
    await byHand("evacuate", zoneCodes);
    expect(await covered([])).toBe(false);
    expect(await covered(null)).toBe(false);
  });

  it("auto_alarm_covered counts only alerts in force, recent, high enough and of the right kind", async () => {
    const real = await byHand("warning", upList);
    expect(await covered(upList, "watch")).toBe(true);
    expect(await covered(upList, "warning")).toBe(true);
    expect(await covered(upList, "evacuate")).toBe(false);
    expect(await covered(downList, "watch")).toBe(false);
    await db.query(
      "update public.alerts set issued_at = now() - interval '49 hours' where id = $1",
      [real],
    );
    expect(await covered(upList)).toBe(false);
    await db.query(
      "update public.alerts set issued_at = now(), cancelled_at = now() where id = $1",
      [real],
    );
    expect(await covered(upList)).toBe(false);
    const drill = await byHand("warning", upList, true);
    expect(await covered(upList, "warning", false)).toBe(false);
    expect(await covered(upList, "warning", true)).toBe(true);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [drill, real]);
    expect(await covered(upList, "warning", true)).toBe(false);
  });

  it("no role may ask them, and the zone-wide chain is gone", async () => {
    for (const who of ["anon", { uid: w.requester }, { uid: w.admin }] as const) {
      await as(db, who);
      await expectDenied(
        db,
        "select public.auto_alarm_covered($1::text[], 'watch', now(), false)",
        [upList],
      );
      await expectDenied(
        db,
        "select * from public.auto_alarm_chain_area($1::text[], 'warning', false, true)",
        [upList],
      );
      await expectDenied(db, "select public.auto_alarm_folded_into_cancelled($1)", [up.id]);
      await asOwner(db);
    }
    const old = await rows(
      db,
      "select 1 from pg_proc where proname in ('auto_alarm_chain', 'auto_alarm_chain_head')",
    );
    expect(old).toHaveLength(0);
  });
});

describe("a reservoir, and what a person does to its alert", () => {
  const DAM = "ban_baik";
  let area: string[];
  beforeEach(async () => {
    area = (
      await rows<{ c: string }>(
        db,
        `select t.tambon_code as c from public.dam_tambons t
           join public.dams d on d.code = t.dam_code and d.geometry_source = t.source
          where d.code = $1 order by 1`,
        [DAM],
      )
    ).map((r) => r.c);
    expect(area.length).toBeGreaterThan(1);
    await db.query(
      `insert into public.auto_alarm_dams (dam_code, enabled) values ($1, true)
       on conflict (dam_code) do update set enabled = true`,
      [DAM],
    );
    await db.query("delete from public.dam_readings where dam_code = $1", [DAM]);
    // The rivers over the same ground are low and reporting: a silent one holds an all-clear.
    for (const g of [down, up]) await at(g, g.watch - 1);
  });
  /** A reading of the reservoir at this share of its capacity, so many hours ago. */
  const stored = (hoursAgo: number, share: number) =>
    db.query(
      `insert into public.dam_readings (dam_code, observed_at, storage_mcm, window_h)
       select code, now() - make_interval(mins => $2::integer), storage_max_mcm * $3, 24
         from public.dams where code = $1`,
      [DAM, Math.round(hoursAgo * 60), share],
    );
  const supersede = (old: string, by: string) =>
    db.query("update public.alerts set superseded_by = $2 where id = $1", [old, by]);
  const warnings = async () => (await inForce()).filter((x) => x.level === "warning");
  /** The reservoir's automatic Warning, on a reservoir filling past its share. */
  const warned = async () => {
    await stored(30, 0.955);
    await stored(20, 0.96);
    await check();
    const f = await warnings();
    expect(f).toMatchObject([{ codes: area }]);
    return f[0]!.id;
  };
  /** Then it fell, and the alarm said all clear; then it fills again. */
  const clearedThenFull = async () => {
    await warned();
    await ageBy(7);
    await stored(12, 0.8);
    await stored(11, 0.79);
    await check();
    const back = await inForce();
    expect(back).toMatchObject([{ level: "return" }]);
    return back[0]!.id;
  };
  const fills = async () => {
    await stored(2, 0.96);
    await stored(1, 0.97);
    await check();
  };

  it("a person's all-clear put over its automatic Warning does not keep it quiet", async () => {
    await supersede(await warned(), await byHand("return", area));
    await check();
    await check();
    expect(await warnings()).toMatchObject([{ codes: area }]);
  });

  it("a person's all-clear over the alarm's own, for the whole area, keeps it quiet", async () => {
    await supersede(await clearedThenFull(), await byHand("return", area));
    await fills();
    expect(await warnings()).toHaveLength(0);
  });

  it("a person's all-clear for part of its area does not keep it quiet", async () => {
    await supersede(await clearedThenFull(), await byHand("return", area.slice(0, 1)));
    await fills();
    expect(await warnings()).toMatchObject([{ codes: area }]);
  });

  /** A person lowered the automatic Warning to a Watch ten hours ago, the reservoir at 96%. */
  const lowered = async () => {
    const first = await warned();
    const theirs = await byHand("watch", area);
    await db.query(
      "update public.alerts set issued_at = now() - interval '10 hours' where id = $1",
      [theirs],
    );
    await supersede(first, theirs);
  };

  it("after a lowering, a slow rise under 1% of capacity stays quiet, and 1% warns", async () => {
    await lowered();
    for (const [hoursAgo, share] of [
      [8, 0.963],
      [6, 0.966],
      [4, 0.969],
    ] as const) {
      await stored(hoursAgo, share);
      await check();
    }
    expect(await warnings()).toHaveLength(0);
    await stored(2, 0.97);
    await check();
    expect(await warnings()).toMatchObject([{ codes: area }]);
  });

  it("counts a lowering with the admin's own alert in between", async () => {
    const first = await warned();
    const own = await byHand("warning", area);
    await supersede(first, own);
    const theirs = await byHand("watch", area);
    await db.query(
      "update public.alerts set issued_at = now() - interval '10 hours' where id = $1",
      [theirs],
    );
    await supersede(own, theirs);
    await stored(8, 0.969);
    await check();
    expect(await warnings()).toHaveLength(0);
    await stored(2, 0.97);
    await check();
    expect(await warnings()).toMatchObject([{ codes: area }]);
  });

  it("warns again where the reservoir had no reading to compare with", async () => {
    const first = await warned();
    const theirs = await byHand("watch", area);
    await db.query(
      "update public.alerts set issued_at = now() - interval '10 days' where id = $1",
      [theirs],
    );
    await supersede(first, theirs);
    await check();
    expect(await warnings()).toHaveLength(1);
  });
});
