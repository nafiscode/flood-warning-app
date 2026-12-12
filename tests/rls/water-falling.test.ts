/**
 * Three lines added on 5 Dec 2026, after the owner asked that an alert close itself when the
 * river goes down, that rain be asked too, and that a zone whose water is falling say so.
 *
 * What these tests guard:
 *  - `zone_water_falling()` is public, and public means figures only: zone, gauge, metres, times
 *    and the zone's own tambon list - no reporter, no point, no phone (safety rule 6);
 *  - it can never touch an alert: a falling river keeps its level, its badge and its area
 *    (safety rule 3). Only the all-clear closes an alert, and its test is far harder;
 *  - heavy rain over the zone DELAYS the automatic all-clear, and a zone with no rain to read
 *    still clears on the river alone (the owner's choice, 5 Dec 2026);
 *  - the two new admin-bell lines - a ticked gauge gone silent under its own alert, and a river
 *    above its Watch - are console-only, and neither publishes anything.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let zone: string;
let gauge: string;
let levels: { watch: number; warning: number };

type Falling = {
  zone_id: string;
  basin: string;
  gauge: string;
  value: number;
  peak_m: number;
  drop_m: number;
  observed_at: Date;
  since: Date;
  tambons: string[];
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
  // A quiet database: the dev project carries real armed gauges, real readings and live alerts.
  await db.query("delete from public.auto_alarm_events");
  await db.query("update public.auto_alarm_gauges set enabled = false, suspect_since = null");
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  const z = await rows<{ id: string; station: string }>(
    db,
    `select z.id, s.id as station from public.warning_zones z
       join public.stations s on s.zone_id = z.id and s.thaiwater_id = 2583
      where z.basin = 'pattani_river'`,
  );
  zone = z[0]!.id;
  gauge = z[0]!.station;
  const l = await rows<{ watch: number; warning: number }>(
    db,
    "select watch_m as watch, warning_m as warning from public.gauge_levels where station_id = $1",
    [gauge],
  );
  levels = { watch: Number(l[0]!.watch), warning: Number(l[0]!.warning) };
  // No reading of any gauge in this zone, and no rain over it: every test writes its own.
  await db.query(
    `delete from public.observations o using public.stations s
      where s.id = o.station_id and s.zone_id = $1`,
    [zone],
  );
  await db.query("delete from public.forecasts where zone_id = $1", [zone]);
  await db.query(
    `update public.system_settings
        set value = value || '{"mode": "drill", "confirm_readings": 2, "max_age_h": 3}'::jsonb
      where key = 'auto_alarm'`,
  );
});
afterEach(async () => {
  await db.query("rollback");
});

/** A reading at the zone's gauge, so many hours back. */
const reading = (hoursAgo: number, value: number) =>
  db.query(
    `insert into public.observations (station_id, ts, variable, value)
     values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)
     on conflict (station_id, ts, variable) do update set value = excluded.value`,
    [gauge, Math.round(hoursAgo * 60), value],
  );

/** Rain over the zone: hour `h` from now (negative = already fallen), `mm` in that hour. */
const rain = (h: number, mm: number, variable = "rain_1h_mm") =>
  db.query(
    `insert into public.forecasts (source, zone_id, variable, issued_at, valid_at, value)
     values ('open_meteo', $1, $4, now(), date_trunc('hour', now()) + make_interval(hours => $2),
             $3)`,
    [zone, h, mm, variable],
  );

const arm = async () => {
  await as(db, { uid: w.admin });
  await db.query("select public.admin_set_auto_alarm($1, true)", [gauge]);
  await asOwner(db);
};
const check = () => db.query("select public.auto_alarm_check()");
const falling = () => rows<Falling>(db, "select * from public.zone_water_falling()");
const alertNow = () =>
  rows<{ level: string; superseded_by: string | null; cancelled_at: Date | null }>(
    db,
    `select level::text as level, superseded_by, cancelled_at from public.alerts
      where cancelled_at is null order by issued_at desc limit 1`,
  );

/** A Warning the alarm published itself, with the river down afterwards. Returns the alert id. */
const warningThenFalling = async () => {
  await arm();
  await reading(2.5, levels.warning + 0.1);
  await reading(2.0, levels.warning + 0.2);
  await check();
  const e = await rows<{ alert_id: string }>(
    db,
    "select alert_id from public.auto_alarm_events where zone_id = $1",
    [zone],
  );
  // Down from the peak, but nowhere near the all-clear's test (clearly below, six hours, two
  // fresh readings): this is only the marker's case.
  await reading(1.0, levels.warning - 0.3);
  await reading(0.3, levels.warning - 0.4);
  return e[0]!.alert_id;
};

describe("a zone whose water is falling", () => {
  it("says so, with the drop measured against the peak of the window", async () => {
    await warningThenFalling();
    const f = await falling();
    expect(f).toHaveLength(1);
    expect(f[0]!.zone_id).toBe(zone);
    expect(Number(f[0]!.peak_m)).toBeCloseTo(levels.warning + 0.2, 2);
    expect(Number(f[0]!.value)).toBeCloseTo(levels.warning - 0.4, 2);
    expect(Number(f[0]!.drop_m)).toBeCloseTo(0.6, 2);
    expect(new Date(f[0]!.since).getTime()).toBeLessThan(new Date(f[0]!.observed_at).getTime());
    expect(f[0]!.tambons.length).toBeGreaterThan(5);
  });

  it("says nothing of a river on its way back up", async () => {
    await warningThenFalling();
    await reading(0.1, levels.warning - 0.2);
    expect(await falling()).toHaveLength(0);
  });

  it("says nothing of a sag smaller than the minimum drop", async () => {
    await arm();
    await reading(2.5, levels.warning + 0.1);
    await reading(2.0, levels.warning + 0.2);
    await check();
    await reading(0.3, levels.warning + 0.17);
    expect(await falling()).toHaveLength(0);
  });

  it("says nothing of a gauge that has stopped reporting - silent is not falling", async () => {
    await warningThenFalling();
    await db.query(
      `delete from public.observations where station_id = $1 and ts > now() - interval '4 hours'`,
      [gauge],
    );
    expect(await falling()).toHaveLength(0);
  });

  it("is readable by a visitor and by a signed-in user, and carries nothing private", async () => {
    await warningThenFalling();
    for (const who of ["anon", { uid: w.requester }] as const) {
      await as(db, who);
      const f = await rows<Falling>(db, "select * from public.zone_water_falling()");
      expect(f).toHaveLength(1);
      expect(Object.keys(f[0]!).sort()).toEqual([
        "basin",
        "drop_m",
        "gauge",
        "observed_at",
        "peak_m",
        "since",
        "tambons",
        "value",
        "zone_id",
      ]);
      await asOwner(db);
    }
  });

  it("cannot touch the alert it sits beside", async () => {
    const id = await warningThenFalling();
    expect(await falling()).toHaveLength(1);
    await falling();
    const a = await alertNow();
    expect(a[0]).toMatchObject({ level: "warning", superseded_by: null, cancelled_at: null });
    const still = await rows<{ n: number }>(
      db,
      "select count(*)::int as n from public.alerts where superseded_by = $1",
      [id],
    );
    expect(still[0]!.n).toBe(0);
  });
});

describe("rain and the automatic all-clear", () => {
  /** The river clearly down, for long enough that only the rain can be in the way. */
  const readyToClear = async () => {
    await arm();
    // Raised on fresh readings, because the alarm reads nothing older than max_age_h; the whole
    // episode is then pushed nine hours back, so only the readings below are fresh.
    await reading(2.5, levels.warning + 0.2);
    await reading(2.0, levels.warning + 0.3);
    await check();
    await db.query(
      `update public.alerts set issued_at = now() - interval '9 hours' where cancelled_at is null`,
    );
    await db.query(
      "update public.auto_alarm_events set created_at = created_at - interval '9 hours'",
    );
    await db.query(
      `update public.observations set ts = ts - interval '9 hours' where station_id = $1`,
      [gauge],
    );
    await reading(1, levels.warning - 1.0);
    await reading(0.3, levels.warning - 1.0);
  };
  const cleared = async () =>
    (
      await rows<{ n: number }>(
        db,
        `select count(*)::int as n from public.auto_alarm_events
          where level = 'return' and status = 'auto_published'`,
      )
    )[0]!.n > 0;

  it("clears on the river alone where there is no rain to read", async () => {
    await readyToClear();
    await check();
    expect(await cleared()).toBe(true);
  });

  it("is delayed by rain that has just fallen on the zone, and says why in the audit log", async () => {
    await readyToClear();
    for (let h = -2; h <= 0; h++) await rain(h, 30);
    await check();
    expect(await cleared()).toBe(false);
    const a = await alertNow();
    expect(a[0]).toMatchObject({ level: "warning", superseded_by: null });
    const log = await rows<{ n: number }>(
      db,
      `select count(*)::int as n from public.audit_log
          where action = 'auto_all_clear_held' and ts > now() - interval '5 minutes'`,
    );
    expect(log[0]!.n).toBe(1);
    // The same wet spell, tick after tick, is one line in the log and not three.
    await check();
    await check();
    const again = await rows<{ n: number }>(
      db,
      `select count(*)::int as n from public.audit_log
          where action = 'auto_all_clear_held' and ts > now() - interval '5 minutes'`,
    );
    expect(again[0]!.n).toBe(1);
  });

  it("is delayed by a downpour the wettest model forecasts, and goes once the rain eases", async () => {
    await readyToClear();
    for (let h = 1; h <= 4; h++) await rain(h, 10, "rain_1h_mm_wettest");
    await check();
    expect(await cleared()).toBe(false);
    await db.query("delete from public.forecasts where zone_id = $1", [zone]);
    await check();
    expect(await cleared()).toBe(true);
  });

  it("only delays: rain can never raise a level or publish anything of its own", async () => {
    await readyToClear();
    const before = await rows<{ n: number }>(db, "select count(*)::int as n from public.alerts");
    for (let h = -2; h <= 6; h++) await rain(h, 40);
    await check();
    await check();
    const after = await rows<{ n: number }>(db, "select count(*)::int as n from public.alerts");
    expect(after[0]!.n).toBe(before[0]!.n);
    expect((await alertNow())[0]!.level).toBe("warning");
  });

  it("nobody outside the database may ask it about the rain", async () => {
    for (const who of ["anon", { uid: w.requester }] as const) {
      await as(db, who);
      await expectDenied(db, "select public.auto_alarm_rain_holds($1)", [zone]);
      await asOwner(db);
    }
  });
});

describe("the two new lines in the admins' bell", () => {
  const bell = async (queue: string) => {
    const r = await rows<{ waiting: number; newest_id: string | null }>(
      db,
      "select waiting, newest_id from public.admin_attention() where queue = $1",
      [queue],
    );
    return r[0]!;
  };

  it("rings when a ticked gauge goes silent under its own alert, and leaves the alert alone", async () => {
    await arm();
    await reading(2.5, levels.warning + 0.1);
    await reading(2.0, levels.warning + 0.2);
    await check();
    await as(db, { uid: w.admin });
    expect((await bell("silentGauge")).waiting).toBe(0);
    await asOwner(db);
    await db.query(
      `update public.observations set ts = ts - interval '72 hours' where station_id = $1`,
      [gauge],
    );
    await as(db, { uid: w.admin });
    const b = await bell("silentGauge");
    expect(b.waiting).toBe(1);
    await asOwner(db);
    expect((await alertNow())[0]).toMatchObject({ level: "warning", superseded_by: null });
    // The all-clear needs fresh readings, so it must not close the alert on silence either.
    await check();
    expect((await alertNow())[0]!.level).toBe("warning");
  });

  it("does not ring for a gauge nobody ticked, nor for one with no alert of its own", async () => {
    await reading(2, levels.warning + 0.2);
    await db.query(
      `update public.observations set ts = ts - interval '72 hours' where station_id = $1`,
      [gauge],
    );
    await as(db, { uid: w.admin });
    expect((await bell("silentGauge")).waiting).toBe(0);
    await asOwner(db);
    await arm();
    await as(db, { uid: w.admin });
    // Armed and silent, but nothing it raised is in force: not this line's business.
    expect((await bell("silentGauge")).waiting).toBe(0);
  });

  it("counts a river above its Watch with nothing in force, and publishes nothing", async () => {
    await reading(2, levels.watch + 0.05);
    await reading(0.5, levels.watch + 0.08);
    const before = await rows<{ n: number }>(db, "select count(*)::int as n from public.alerts");
    await as(db, { uid: w.admin });
    const b = await bell("gaugeWatch");
    expect(b.waiting).toBeGreaterThanOrEqual(1);
    await asOwner(db);
    const after = await rows<{ n: number }>(db, "select count(*)::int as n from public.alerts");
    expect(after[0]!.n).toBe(before[0]!.n);
    expect(
      (await rows<{ n: number }>(db, "select count(*)::int as n from public.auto_alarm_events"))[0]!
        .n,
    ).toBe(0);
  });

  it("leaves the floor to the alarm above the Warning line", async () => {
    await reading(2, levels.warning + 0.1);
    await reading(0.5, levels.warning + 0.2);
    await as(db, { uid: w.admin });
    expect((await bell("gaugeWatch")).waiting).toBe(0);
  });

  it("is for the console only: nobody else may read either line", async () => {
    for (const who of ["anon", { uid: w.requester }] as const) {
      await as(db, who);
      await expectDenied(db, "select * from public.gauge_at_watch()");
      await expectDenied(db, "select * from public.admin_attention()");
      await asOwner(db);
    }
  });
});
