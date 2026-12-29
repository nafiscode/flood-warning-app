/**
 * The bell for a rising gauge and the public "water falling" marker follow each gauge's own area,
 * not its whole zone (docs/superpowers/specs/2026-12-20-per-gauge-warning-areas-design.md).
 *
 * What these tests guard:
 *  - a rising gauge whose tambons nobody warned still rings, whatever else its zone is under;
 *  - a falling row names only its own gauge's tambons, one row per zone and gauge;
 *  - no place is marked falling while another river behind an alert over the same zone or ground
 *    is not falling: a marker must never read as a reason to stand down.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

type Gauge = { id: string; zone_id: string; code: string; watch: number; warning: number };
type Falling = { zone_id: string; gauge: string; tambons: string[] };

let db: Client;
let w: World;
/** Two gauges of one zone; `down` is the zone's key gauge. */
let down: Gauge;
let up: Gauge;
let zoneCodes: string[];
/** Two hand-made lists that share no tambon. */
let downList: string[];
let upList: string[];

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
        `select s.id, s.zone_id, s.code, l.watch_m as watch, l.warning_m as warning
           from public.stations s
           join public.gauge_levels l on l.station_id = s.id
           join public.warning_zones z on z.id = s.zone_id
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
  downList = zoneCodes.slice(0, 4);
  upList = zoneCodes.slice(4, 8);
  await db.query(
    `delete from public.observations o using public.stations s
      where s.id = o.station_id and s.zone_id = $1`,
    [down.zone_id],
  );
  await db.query("delete from public.forecasts where zone_id = $1", [down.zone_id]);
});
afterEach(async () => {
  await db.query("rollback");
});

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
const goingDown = (g: Gauge) =>
  readings(g, [
    [150, g.warning + 0.2],
    [60, g.warning - 0.3],
    [12, g.warning - 0.4],
  ]);
const goingUp = (g: Gauge) =>
  readings(g, [
    [150, g.warning + 0.1],
    [60, g.warning + 0.2],
    [12, g.warning + 0.3],
  ]);

/** An alert a person published over the given tambons; returns its id. */
const byHand = async (level: string, codes: string[], drill = false) =>
  (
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
const tambonsFor = (id: string, codes: string[]) =>
  db.query(
    `insert into public.alert_tambons (alert_id, tambon)
     select $1, c from unnest($2::text[]) c on conflict do nothing`,
    [id, codes],
  );
const personAlert = async (level: string, codes: string[], drill = false) => {
  const id = await byHand(level, codes, drill);
  await tambonsFor(id, codes);
  return id;
};
/** A Warning in force that the alarm raised from this gauge, over these tambons. */
const gaugeAlert = async (g: Gauge, codes: string[]) => {
  const id = await personAlert("warning", codes);
  await db.query(
    `insert into public.auto_alarm_events
       (zone_id, station_id, level, value, threshold, observed_at, deadline, status, alert_id)
     values ($1, $2, 'warning', $3, $3, now(), now(), 'auto_published', $4)`,
    [g.zone_id, g.id, g.warning, id],
  );
  return id;
};
const falling = async () =>
  (await rows<Falling>(db, "select * from public.zone_water_falling()"))
    .filter((f) => f.zone_id === down.zone_id)
    .sort((a, b) => a.gauge.localeCompare(b.gauge));

describe("the falling marker follows each gauge's area", () => {
  it("two gauges of one zone give two rows, each with its own tambons", async () => {
    await review(down, downList);
    await review(up, upList);
    await gaugeAlert(down, downList);
    await gaugeAlert(up, upList);
    await goingDown(down);
    await goingDown(up);
    const f = await falling();
    expect(f.map((r) => [r.gauge, r.tambons])).toEqual(
      [
        [down.code, downList],
        [up.code, upList],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("a place is not marked falling because a gauge whose area excludes it is falling", async () => {
    await review(up, upList);
    await gaugeAlert(up, upList);
    await goingDown(up);
    const f = await falling();
    expect(f).toHaveLength(1);
    expect(f[0]!.tambons).toEqual(upList);
  });

  it("marks nothing in a zone where another alert's river is still rising", async () => {
    await review(down, downList);
    await review(up, upList);
    await gaugeAlert(down, downList);
    await gaugeAlert(up, upList);
    await goingUp(down);
    await goingDown(up);
    expect(await falling()).toEqual([]);
  });

  it("marks nothing where the other alert's gauge has gone silent: silent is not falling", async () => {
    await review(down, downList);
    await review(up, upList);
    await gaugeAlert(down, downList);
    await gaugeAlert(up, upList);
    await goingDown(up);
    expect(await falling()).toEqual([]);
  });

  it("a neighbouring zone's idle key gauge does not take the marker away", async () => {
    // Zones share tambons, so a zone-wide alert touches the neighbours: their key gauges, which
    // fired nothing, say nothing about this river.
    await personAlert("watch", zoneCodes);
    await goingDown(down);
    expect((await falling()).map((r) => r.gauge)).toEqual([down.code]);
  });

  it("another zone's river that raised an alert over this ground takes the marker away", async () => {
    const other = (
      await rows<Gauge>(
        db,
        `select s.id, s.zone_id, s.code, l.watch_m as watch, l.warning_m as warning
           from public.stations s
           join public.gauge_levels l on l.station_id = s.id
          where s.zone_id <> $1 and l.warning_m is not null limit 1`,
        [down.zone_id],
      )
    )[0]!;
    await db.query("delete from public.observations where station_id = $1", [other.id]);
    await review(down, downList);
    await gaugeAlert(down, downList);
    await goingDown(down);
    expect(await falling()).toHaveLength(1);
    await review(other, downList.slice(0, 1));
    await gaugeAlert(other, downList.slice(0, 1));
    expect(await falling()).toEqual([]);
  });

  it.each([
    ["flat", 0],
    ["down by less than the minimum drop", 0.05],
  ])("a sibling that is only %s takes the marker away", async (_, sag) => {
    await review(down, downList);
    await review(up, upList);
    await gaugeAlert(down, downList);
    await gaugeAlert(up, upList);
    await goingDown(down);
    await readings(up, [
      [60, up.warning + 0.2],
      [12, up.warning + 0.2 - sag],
    ]);
    expect(await falling()).toEqual([]);
  });

  it("still judges a replaced alert's gauge, which gets no row of its own", async () => {
    await review(down, downList);
    await review(up, upList);
    const first = await gaugeAlert(up, upList);
    const second = await gaugeAlert(up, upList);
    const last = await gaugeAlert(down, downList);
    // Two replacements deep: up -> up again -> down.
    for (const [old, by] of [
      [first, second],
      [second, last],
    ])
      await db.query("update public.alerts set superseded_by = $2 where id = $1", [old, by]);
    await goingDown(down);
    await goingDown(up);
    expect((await falling()).map((r) => r.gauge)).toEqual([down.code]);
    await goingUp(up);
    expect(await falling()).toEqual([]);
  });

  it("a person's alert reaching into another zone lets that zone's river veto", async () => {
    // A tambon of another zone alone, where that zone has a key gauge (silent here).
    const [far] = await rows<{ tambon: string; station: string }>(
      db,
      `select t.tambon_code as tambon, s.id as station
         from public.warning_zone_tambons t
         join public.stations s on s.zone_id = t.zone_id and public.gauge_role(s.id) = 'key'
        where t.zone_id <> $1
          and not exists (select 1 from public.warning_zone_tambons o
                           where o.tambon_code = t.tambon_code and o.zone_id <> t.zone_id)
        order by 1 limit 1`,
      [down.zone_id],
    );
    await db.query("delete from public.observations where station_id = $1", [far!.station]);
    await review(down, downList);
    await gaugeAlert(down, downList);
    await goingDown(down);
    await personAlert("watch", [far!.tambon]);
    expect(await falling()).toHaveLength(1); // not over this ground
    await personAlert("watch", [downList[0]!, far!.tambon]);
    expect(await falling()).toEqual([]);
  });

  it("adds the key gauge where a person's alert is also in force", async () => {
    await review(up, upList);
    await gaugeAlert(up, upList);
    await personAlert("watch", zoneCodes);
    await goingDown(up);
    await goingDown(down);
    const f = await falling();
    expect(f.map((r) => r.gauge)).toEqual([down.code, up.code].sort());
    expect(f.find((r) => r.gauge === down.code)!.tambons).toEqual(zoneCodes);
  });

  it("does not call in the key gauge for an automatic alert alone", async () => {
    await review(up, upList);
    await gaugeAlert(up, upList);
    await goingDown(up);
    await goingDown(down);
    expect((await falling()).map((r) => r.gauge)).toEqual([up.code]);
  });
});

// X.40A (`down`) has a baseflow record, so it can ring; X.10A does not.
describe("the bell for a rising gauge follows its area", () => {
  const rising = (g: Gauge) =>
    readings(g, [
      [90, g.watch + 0.01],
      [12, g.watch + 0.02],
    ]);
  const rings = async () =>
    (await rows<{ code: string }>(db, "select code from public.gauge_at_watch()")).some(
      (r) => r.code === down.code,
    );

  it("rings for a list nobody was warned, though the zone has an alert elsewhere", async () => {
    await review(down, downList);
    await rising(down);
    await personAlert("warning", upList);
    expect(await rings()).toBe(true);
  });

  it("rings while only part of the list is warned, and stops once all of it is", async () => {
    await review(down, downList);
    await rising(down);
    await personAlert("watch", downList.slice(0, 2));
    expect(await rings()).toBe(true);
    await personAlert("watch", downList.slice(2));
    expect(await rings()).toBe(false);
  });

  it("an unreviewed gauge is judged by its whole zone, and a drill warns nobody", async () => {
    await rising(down);
    await personAlert("warning", zoneCodes, true);
    await personAlert("warning", upList);
    expect(await rings()).toBe(true);
    await personAlert("warning", zoneCodes);
    expect(await rings()).toBe(false);
  });
});
