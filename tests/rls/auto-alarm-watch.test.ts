/**
 * The alarm publishes a Watch itself (the owner, 5 Dec 2026).
 *
 * Until this it graded at the Warning line and above, and the events table refused any other
 * level, so a Watch could only come from a person. These tests guard the widening of the one
 * exception to safety rule 2 - the only path by which code publishes an alert:
 *
 *  - a Watch needs the same evidence as any other level: two fresh readings, both at or above
 *    the line, and a jump a river could not make is still held as a broken sensor;
 *  - a key gauge grades on its zone's Watch line, any other gauge on its own;
 *  - `auto_alarm.watch_line` decides whether a Watch also goes out by LINE. These tests pin it
 *    themselves, both ways, so they do not depend on the live setting - which the owner turned
 *    ON on 7 Dec 2026, once the measured reach turned out to be 0-17 recipients a zone rather
 *    than the follower count;
 *  - it never crowds out what follows: a Warning still goes, and supersedes it;
 *  - a Watch the alarm published can close itself, by the same test as any other level, and its
 *    all-clear travels the roads the Watch travelled;
 *  - a Watch a person issued still stops an automatic one.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
/** The zone's key gauge, and one that is not. */
let key: Gauge;
let plain: Gauge;
let zoneCodes: string[];
let zoneWatch: number;

type Gauge = {
  id: string;
  zone_id: string;
  code: string;
  watch_m: number;
  warning_m: number;
  role: string | null;
};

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
  await db.query("update public.auto_alarm_gauges set enabled = false, suspect_since = null");
  await db.query("update public.auto_alarm_dams set enabled = false");
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  const pick = async (thaiwaterId: number) =>
    (
      await rows<Gauge>(
        db,
        `select s.id, s.zone_id, s.code, l.watch_m, l.warning_m, public.gauge_role(s.id) as role
           from public.stations s
           join public.gauge_levels l on l.station_id = s.id
           join public.warning_zones z on z.id = s.zone_id
          where s.thaiwater_id = $1 and z.basin = 'pattani_river'`,
        [thaiwaterId],
      )
    )[0]!;
  // 2583 (X.40A) is the pattani_river key gauge in signal_feed; 2587 (X.10A) is in the same zone
  // and has no role. Both are in the seed, so a fresh database has them.
  key = await pick(2583);
  plain = await pick(2587);
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [key.zone_id],
    )
  ).map((r) => r.c);
  zoneWatch = Number(
    (
      await rows<{ w: number }>(
        db,
        `select (levels ->> 'watch')::float as w from public.thresholds
          where zone_id = $1 and signal = 'key_level_m'`,
        [key.zone_id],
      )
    )[0]!.w,
  );
  // Ticked the way an admin ticks one: a fresh database has no auto_alarm_gauges row to update.
  await as(db, { uid: w.admin });
  for (const g of [key, plain]) {
    await db.query("select public.admin_set_auto_alarm($1, true)", [g.id]);
  }
  await asOwner(db);
  for (const g of [key, plain]) {
    await db.query(
      "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
      [g.id],
    );
  }
  await db.query("delete from public.forecasts where zone_id = $1", [key.zone_id]);
  await db.query(
    `update public.system_settings
        set value = value || '{"mode":"real","confirm_readings":2,"max_age_h":3,"watch_line":false}'::jsonb
      where key = 'auto_alarm'`,
  );
});
afterEach(async () => {
  await db.query("rollback");
});

const read = (g: Gauge, hoursAgo: number, v: number) =>
  db.query(
    `insert into public.observations (station_id, ts, variable, value)
     values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)
     on conflict (station_id, ts, variable) do update set value = excluded.value`,
    [g.id, Math.round(hoursAgo * 60), v],
  );
/** A steady river at this level: a ramp, never a jump the sanity guard would hold. */
const at = async (g: Gauge, v: number) => {
  await db.query(
    `delete from public.observations where station_id = $1 and variable = 'water_level_msl'
      and ts > now() - interval '6 hours'`,
    [g.id],
  );
  for (let i = 0; i < 5; i++) await read(g, 2.5 - i * 0.5, Number((v - 0.02).toFixed(2)));
  await read(g, 0.2, v);
};
const check = () => db.query("select public.auto_alarm_check()");
const inForce = () =>
  rows<{
    id: string;
    level: string;
    is_drill: boolean;
    channels: string[];
    kind: string | null;
    gauge: string | null;
    reason: string;
    n: number;
  }>(
    db,
    `select a.id, a.level::text as level, a.is_drill, a.channels, a.reason,
            a.signals_snapshot ->> 'kind' as kind, a.signals_snapshot ->> 'gauge' as gauge,
            (select count(*)::int from public.alert_tambons t where t.alert_id = a.id) as n
       from public.alerts a
      where a.cancelled_at is null and a.superseded_by is null order by a.issued_at`,
  );

describe("the alarm's own Watch", () => {
  it("grades a gauge on its own Watch line and publishes at once, by push alone", async () => {
    await at(plain, Number(plain.watch_m) + 0.04);
    const graded = await rows<{ level: string; threshold: number }>(
      db,
      "select level::text as level, threshold from public.auto_alarm_reading($1)",
      [plain.id],
    );
    expect(graded).toHaveLength(1);
    expect(graded[0]!.level).toBe("watch");
    expect(Number(graded[0]!.threshold)).toBeCloseTo(Number(plain.watch_m), 2);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      level: "watch",
      is_drill: false,
      kind: "auto_alarm",
      gauge: plain.code,
    });
    expect(f[0]!.n).toBe(zoneCodes.length);
    expect(f[0]!.reason).toBeTruthy();
    expect(f[0]!.channels).toEqual(["push"]);
    const ev = await rows<{ at_once: boolean; status: string }>(
      db,
      "select published_at_once as at_once, status from public.auto_alarm_events",
    );
    expect(ev[0]).toMatchObject({ at_once: true, status: "auto_published" });
  });

  it("grades the key gauge on the zone's Watch line", async () => {
    await at(key, zoneWatch + 0.03);
    const graded = await rows<{ level: string; threshold: number }>(
      db,
      "select level::text as level, threshold from public.auto_alarm_reading($1)",
      [key.id],
    );
    expect(graded[0]!.level).toBe("watch");
    expect(Number(graded[0]!.threshold)).toBeCloseTo(zoneWatch, 2);
  });

  it("carries LINE as well once watch_line is turned on", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"watch_line": true}'::jsonb
        where key = 'auto_alarm'`,
    );
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    expect((await inForce())[0]!.channels).toEqual(["push", "line"]);
  });

  it("needs two fresh readings, both above the line", async () => {
    await at(plain, Number(plain.watch_m) - 0.02);
    await check();
    expect(await inForce()).toHaveLength(0);
    await db.query(
      "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
      [plain.id],
    );
    await read(plain, 0.2, Number(plain.watch_m) + 0.5);
    await check();
    expect(await inForce()).toHaveLength(0);
  });

  it("still holds a jump no river could make, and marks the gauge suspect", async () => {
    await read(plain, 2.5, Number(plain.watch_m) - 5);
    await read(plain, 1.0, Number(plain.watch_m) + 0.1);
    await read(plain, 0.2, Number(plain.watch_m) + 0.11);
    await check();
    const ev = await rows<{ level: string; status: string }>(
      db,
      "select level::text as level, status from public.auto_alarm_events",
    );
    expect(ev[0]).toMatchObject({ level: "watch", status: "pending" });
    expect(await inForce()).toHaveLength(0);
    const sus = await rows<{ s: boolean }>(
      db,
      "select suspect_since is not null as s from public.auto_alarm_gauges where station_id = $1",
      [plain.id],
    );
    expect(sus[0]!.s).toBe(true);
  });

  it("does not speak twice for a river hovering on its line", async () => {
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    await at(plain, Number(plain.watch_m) + 0.06);
    await check();
    expect(await inForce()).toHaveLength(1);
    const ev = await rows<{ n: number }>(
      db,
      "select count(*)::int as n from public.auto_alarm_events",
    );
    expect(ev[0]!.n).toBe(1);
  });

  it("never stands in the way of the Warning that follows", async () => {
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    const watch = (await inForce())[0]!.id;
    await at(plain, Number(plain.warning_m) + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.level).toBe("warning");
    expect(f[0]!.channels).toEqual(["push", "line"]);
    const old = await rows<{ by: string | null }>(
      db,
      "select superseded_by as by from public.alerts where id = $1",
      [watch],
    );
    expect(old[0]!.by).toBe(f[0]!.id);
  });

  it("closes itself when the river goes back down, by the roads it travelled", async () => {
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    const watch = (await inForce())[0]!;
    expect(watch.channels).toEqual(["push"]);
    await db.query(
      "update public.alerts set issued_at = now() - interval '9 hours' where id = $1",
      [watch.id],
    );
    await db.query(
      "update public.auto_alarm_events set created_at = created_at - interval '9 hours'",
    );
    await db.query(
      "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
      [plain.id],
    );
    await read(plain, 1.0, Number(plain.watch_m) - 0.5);
    await read(plain, 0.2, Number(plain.watch_m) - 0.5);
    // The zone's other armed gauge is reporting, and low: a silent one would hold the all-clear.
    await at(key, zoneWatch - 1);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.level).toBe("return");
    expect(f[0]!.channels).toEqual(["push"]);
  });

  it("is still held back by rain on the zone when it would clear", async () => {
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    const watch = (await inForce())[0]!;
    await db.query(
      "update public.alerts set issued_at = now() - interval '9 hours' where id = $1",
      [watch.id],
    );
    await db.query(
      "update public.auto_alarm_events set created_at = created_at - interval '9 hours'",
    );
    await db.query(
      "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
      [plain.id],
    );
    await read(plain, 1.0, Number(plain.watch_m) - 0.5);
    await read(plain, 0.2, Number(plain.watch_m) - 0.5);
    // The zone's other armed gauge is reporting, and low: a silent one would hold the all-clear.
    await at(key, zoneWatch - 1);
    for (let h = -2; h <= 0; h++)
      await db.query(
        `insert into public.forecasts (source, zone_id, variable, issued_at, valid_at, value)
         values ('open_meteo', $1, 'rain_1h_mm', now(),
                 date_trunc('hour', now()) + make_interval(hours => $2), 30)`,
        [plain.zone_id, h],
      );
    await check();
    expect((await inForce()).every((a) => a.level !== "return")).toBe(true);
  });

  it("stays quiet while a Watch a person issued is in force", async () => {
    const tpl = (
      await rows<{ id: string }>(
        db,
        "select id from public.alert_templates where code = 'flood_watch' and active",
      )
    )[0]!.id;
    const f = (
      await rows<{ hazard_type: string; level: string; reason: string; messages: unknown }>(
        db,
        "select * from public.alert_fill($1, $2, 'by hand')",
        [tpl, zoneCodes],
      )
    )[0]!;
    const hand = (
      await rows<{ id: string }>(
        db,
        `insert into public.alerts (hazard_type, level, reason, messages, issued_by,
                                    next_update_at, is_drill, template_id)
         values ($1, $2, $3, $4, $5, now() + interval '6 hours', false, $6) returning id`,
        [f.hazard_type, f.level, f.reason, f.messages, w.superAdmin, tpl],
      )
    )[0]!.id;
    await db.query(
      "insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c",
      [hand, zoneCodes],
    );
    await at(plain, Number(plain.watch_m) + 0.04);
    await check();
    const live = await inForce();
    expect(live).toHaveLength(1);
    expect(live[0]!.id).toBe(hand);
  });

  it("a gauge nobody ticked is still never read", async () => {
    await db.query("update public.auto_alarm_gauges set enabled = false where station_id = $1", [
      plain.id,
    ]);
    await at(plain, Number(plain.watch_m) + 0.5);
    await check();
    expect(await inForce()).toHaveLength(0);
  });
});
