/**
 * The alarm warns the gauge's area and judges by it (design 2026-12-20, per-gauge warning areas).
 *
 * A gauge's alert reaches `gauge_area()`: the list an admin reviewed, else the whole zone. What
 * these tests guard:
 *  - the alert reaches the list, and an unreviewed gauge still reaches the whole zone;
 *  - a gauge is skipped only when every tambon of its area is already warned at its level;
 *  - downstream after upstream leaves one alert (same level, the alarm's own, inside it), and
 *    upstream after downstream adds nothing; partly overlapping areas both stand;
 *  - a person's alert at the same level is never superseded, and over part of the area does not
 *    stop the alarm;
 *  - quiet time and held drafts belong to the gauge, so cancelling one gauge's alert never
 *    silences another gauge over the same ground;
 *  - a reservoir's automatic alert is never superseded by a gauge's at the same level, so it
 *    keeps its own all-clear.
 *
 * World: the two Pattani gauges of auto-alarm-watch.test.ts. `key` (X.40A) gets the larger list
 * `down`; `plain` (X.10A) gets `up` (inside `down`) or `side` (partly overlapping `down`).
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let key: Gauge;
let plain: Gauge;
let zoneCodes: string[];
let zoneWatch: number;
/** Hand-made reviewed lists. */
let down: string[];
let up: string[];
let side: string[];

type Gauge = { id: string; zone_id: string; code: string; watch_m: number; warning_m: number };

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
        `select s.id, s.zone_id, s.code, l.watch_m, l.warning_m
           from public.stations s
           join public.gauge_levels l on l.station_id = s.id
           join public.warning_zones z on z.id = s.zone_id
          where s.thaiwater_id = $1 and z.basin = 'pattani_river'`,
        [thaiwaterId],
      )
    )[0]!;
  key = await pick(2583);
  plain = await pick(2587);
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [key.zone_id],
    )
  ).map((r) => r.c);
  down = zoneCodes.slice(0, 20);
  up = zoneCodes.slice(0, 8);
  side = zoneCodes.slice(15, 30);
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
    await db.query("delete from public.gauge_tambons where station_id = $1", [g.id]);
    await db.query("delete from public.gauge_area_reviews where station_id = $1", [g.id]);
  }
  await db.query("delete from public.forecasts where zone_id = $1", [key.zone_id]);
  await db.query(
    `update public.system_settings
        set value = value || '{"mode":"real","confirm_readings":2,"max_age_h":3,"watch_line":false,"chain_human":true}'::jsonb
      where key = 'auto_alarm'`,
  );
});
afterEach(async () => {
  await db.query("rollback");
});

/** A reviewed list for this gauge. Rows first: writing rows drops the review mark. */
const setList = async (g: Gauge, codes: string[], reviewed = true) => {
  await db.query("delete from public.gauge_tambons where station_id = $1", [g.id]);
  await db.query(
    `insert into public.gauge_tambons (station_id, tambon_code, reason)
     select $1, c, 'manual' from unnest($2::text[]) c`,
    [g.id, codes],
  );
  if (reviewed)
    await db.query(
      `insert into public.gauge_area_reviews (station_id) values ($1)
       on conflict (station_id) do nothing`,
      [g.id],
    );
};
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
/** Each gauge just above its own Watch line (the key gauge grades on the zone's). */
const aboveWatch = (g: Gauge) =>
  at(g, g.id === key.id ? zoneWatch + 0.03 : Number(g.watch_m) + 0.04);
/** A jump no river makes, ending above the Watch line: the draft is held. */
const jump = async (g: Gauge) => {
  await db.query(
    "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
    [g.id],
  );
  await read(g, 2.5, Number(g.watch_m) - 5);
  await read(g, 1.0, Number(g.watch_m) + 0.1);
  await read(g, 0.2, Number(g.watch_m) + 0.11);
};
/** Let every held draft come due, with the suspect mark cleared as an admin would. */
const comeDue = async () => {
  await db.query(
    "update public.auto_alarm_events set deadline = now() - interval '1 minute' where status = 'pending'",
  );
  await db.query("update public.auto_alarm_gauges set suspect_since = null");
};
const check = () => db.query("select public.auto_alarm_check()");
const inForce = () =>
  rows<{ id: string; level: string; is_drill: boolean; gauge: string | null; kind: string | null }>(
    db,
    `select a.id, a.level::text as level, a.is_drill, a.signals_snapshot ->> 'gauge' as gauge,
            a.signals_snapshot ->> 'kind' as kind
       from public.alerts a
      where a.cancelled_at is null and a.superseded_by is null order by a.issued_at`,
  );
const tambonsOf = async (alert: string) =>
  (
    await rows<{ t: string }>(
      db,
      "select tambon as t from public.alert_tambons where alert_id = $1 order by 1",
      [alert],
    )
  ).map((r) => r.t);
const eventsOf = (g: Gauge) =>
  rows<{ id: string; status: string; alert_id: string | null }>(
    db,
    "select id, status, alert_id from public.auto_alarm_events where station_id = $1 order by created_at",
    [g.id],
  );
/** An alert published by hand over the given tambons. */
const byHand = async (level: string, codes: string[], drill = false) => {
  const tpl = (
    await rows<{ id: string }>(
      db,
      "select id from public.alert_templates where code = $1 and active",
      ["flood_" + level],
    )
  )[0]!.id;
  const f = (
    await rows<{ hazard_type: string; level: string; reason: string; messages: unknown }>(
      db,
      "select * from public.alert_fill($1, $2, 'by hand')",
      [tpl, codes],
    )
  )[0]!;
  const a = (
    await rows<{ id: string }>(
      db,
      `insert into public.alerts (hazard_type, level, reason, messages, issued_by, next_update_at,
                                  is_drill, template_id)
       values ($1, $2, $3, $4, $5, now() + interval '6 hours', $6, $7) returning id`,
      [f.hazard_type, f.level, f.reason, f.messages, w.superAdmin, drill, tpl],
    )
  )[0]!.id;
  await db.query(
    "insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c",
    [a, codes],
  );
  return a;
};

describe("the alarm warns the gauge's area", () => {
  it("an alert reaches the gauge's list, not the zone", async () => {
    await setList(plain, up);
    await aboveWatch(plain);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "watch", kind: "auto_alarm", gauge: plain.code });
    expect(await tambonsOf(f[0]!.id)).toEqual([...up].sort());
  });

  it("an unreviewed gauge reaches the whole zone", async () => {
    // Rows written, but never marked reviewed.
    await setList(plain, up, false);
    await aboveWatch(plain);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(await tambonsOf(f[0]!.id)).toEqual(zoneCodes);
  });

  it("upstream first, then downstream: both publish and the downstream one supersedes the upstream one", async () => {
    await setList(key, down);
    await setList(plain, up);
    await aboveWatch(plain);
    await check();
    const upstream = (await inForce())[0]!;
    expect(upstream.gauge).toBe(plain.code);
    await aboveWatch(key);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "watch", gauge: key.code });
    expect(await tambonsOf(f[0]!.id)).toEqual([...down].sort());
    const old = await rows<{ by: string | null; cancelled: Date | null }>(
      db,
      "select superseded_by as by, cancelled_at as cancelled from public.alerts where id = $1",
      [upstream.id],
    );
    expect(old[0]!.by).toBe(f[0]!.id);
    expect(old[0]!.cancelled).toBeNull();
  });

  it("downstream first: the upstream gauge inside it publishes nothing", async () => {
    await setList(key, down);
    await setList(plain, up);
    // Both above in the same tick: the larger area is visited first.
    await aboveWatch(key);
    await aboveWatch(plain);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.gauge).toBe(key.code);
    expect(await eventsOf(plain)).toHaveLength(0);
  });

  it("partly overlapping lists: both stay in force", async () => {
    await setList(key, down);
    await setList(plain, side);
    await aboveWatch(key);
    await aboveWatch(plain);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.map((a) => a.gauge).sort()).toEqual([key.code, plain.code].sort());
    expect(f.every((a) => a.level === "watch")).toBe(true);
  });

  it("a person's alert at the same level over only part of the area does not stop the alarm, and is not superseded", async () => {
    await setList(plain, up);
    const hand = await byHand("watch", up.slice(0, 3));
    await aboveWatch(plain);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.find((a) => a.id === hand)).toBeTruthy();
    const auto = f.find((a) => a.id !== hand)!;
    expect(auto).toMatchObject({ level: "watch", gauge: plain.code });
    expect(await tambonsOf(auto.id)).toEqual([...up].sort());
  });

  it("after an admin cancels one gauge's alert, an overlapping gauge above its line publishes within 12 hours", async () => {
    await setList(key, down);
    await setList(plain, up);
    await aboveWatch(key);
    await aboveWatch(plain);
    await check();
    const first = await inForce();
    expect(first).toHaveLength(1);
    expect(first[0]!.gauge).toBe(key.code);
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [first[0]!.id]);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "watch", gauge: plain.code });
    expect(await tambonsOf(f[0]!.id)).toEqual([...up].sort());
    // The cancelled gauge itself stays quiet.
    expect(await eventsOf(key)).toHaveLength(1);
  });

  it("the same gauge stays quiet for 12 hours", async () => {
    await setList(plain, up);
    await aboveWatch(plain);
    await check();
    const first = (await inForce())[0]!;
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [first.id]);
    await check();
    expect(await inForce()).toHaveLength(0);
    expect(await eventsOf(plain)).toHaveLength(1);
    await db.query(
      `update public.auto_alarm_events set created_at = created_at - interval '13 hours',
              decided_at = decided_at - interval '13 hours'`,
    );
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.gauge).toBe(plain.code);
  });

  it("one gauge's held draft survives another gauge's draft", async () => {
    await setList(key, down);
    await setList(plain, side);
    await jump(plain);
    await check();
    const held = await eventsOf(plain);
    expect(held).toHaveLength(1);
    expect(held[0]!.status).toBe("pending");
    await aboveWatch(key);
    await check();
    expect((await inForce()).map((a) => a.gauge)).toEqual([key.code]);
    const still = await rows<{ status: string }>(
      db,
      "select status from public.auto_alarm_events where id = $1",
      [held[0]!.id],
    );
    expect(still[0]!.status).toBe("pending");
  });

  it("a held draft is marked sent only when people's alerts cover its whole area", async () => {
    await setList(plain, up);
    // Part of the area: the held draft still publishes when it comes due.
    await jump(plain);
    await check();
    const first = (await eventsOf(plain))[0]!;
    expect(first.status).toBe("pending");
    const part = await byHand("watch", up.slice(0, 3));
    await comeDue();
    await check();
    let ev = await rows<{ status: string }>(
      db,
      "select status from public.auto_alarm_events where id = $1",
      [first.id],
    );
    expect(ev[0]!.status).toBe("auto_published");
    expect((await inForce()).map((a) => a.id)).toContain(part);

    // The whole area: it is marked sent and publishes nothing.
    await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
    await db.query(
      `update public.auto_alarm_events set created_at = created_at - interval '13 hours',
              decided_at = decided_at - interval '13 hours'`,
    );
    await jump(plain);
    await check();
    const second = (await eventsOf(plain)).find((e) => e.status === "pending")!;
    expect(second).toBeTruthy();
    const whole = await byHand("watch", up);
    await comeDue();
    await check();
    ev = await rows<{ status: string }>(
      db,
      "select status from public.auto_alarm_events where id = $1",
      [second.id],
    );
    expect(ev[0]!.status).toBe("sent");
    expect((await inForce()).map((a) => a.id)).toEqual([whole]);
  });

  it("a drill in force over the whole area stops the drill-mode alarm, over part of it does not", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"mode":"drill"}'::jsonb
        where key = 'auto_alarm'`,
    );
    await setList(plain, up);
    const whole = await byHand("warning", up, true);
    await aboveWatch(plain);
    await check();
    expect((await inForce()).map((a) => a.id)).toEqual([whole]);
    expect(await eventsOf(plain)).toHaveLength(0);

    await db.query("update public.alerts set cancelled_at = now() where id = $1", [whole]);
    const part = await byHand("warning", up.slice(0, 3), true);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.find((a) => a.id === part)).toBeTruthy();
    expect(f.find((a) => a.id !== part)).toMatchObject({
      level: "watch",
      is_drill: true,
      gauge: plain.code,
    });
  });

  it("a dam's automatic Warning inside a gauge's area stays in force when the gauge publishes at the same level", async () => {
    await setList(plain, up);
    // A reservoir notice the alarm published, over part of the gauge's area.
    const dam = await byHand("warning", up.slice(0, 3));
    await db.query(
      `insert into public.auto_alarm_events (dam_code, level, value, threshold, observed_at,
                                             deadline, status, alert_id, decided_at)
       values ('khlong_chamrai', 'warning', 1, 1, now(), now(), 'auto_published', $1, now())`,
      [dam],
    );
    await at(plain, Number(plain.warning_m) + 0.04);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    const gauge = f.find((a) => a.id !== dam)!;
    expect(gauge).toMatchObject({ level: "warning", gauge: plain.code });
    const kept = await rows<{ by: string | null; cancelled: Date | null }>(
      db,
      "select superseded_by as by, cancelled_at as cancelled from public.alerts where id = $1",
      [dam],
    );
    expect(kept[0]).toMatchObject({ by: null, cancelled: null });
  });

  it("auto_alarm_covered is false for an empty area", async () => {
    await byHand("warning", up);
    const ask = async (area: string[] | null) =>
      (
        await rows<{ c: boolean }>(
          db,
          `select public.auto_alarm_covered($1::text[], 'watch', now() - interval '48 hours',
                                            false) as c`,
          [area],
        )
      )[0]!.c;
    expect(await ask([])).toBe(false);
    expect(await ask(null)).toBe(false);
    // And, for contrast: the area a Warning covers is covered at Watch, a wider one is not.
    expect(await ask(up)).toBe(true);
    expect(await ask(up.concat([zoneCodes[40]!]))).toBe(false);
  });
});
