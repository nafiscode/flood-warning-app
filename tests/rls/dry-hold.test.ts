/**
 * A dry river holds the alarm's Watch or Warning back for a while (the owner, 12 Dec 2026).
 *
 * The alarm is the one path by which code publishes an alert (safety rule 2), and this adds one
 * more reason to *delay* a draft, never to stop it. These tests pin both halves of that:
 *
 *  - what counts as dry, and that every piece of it must be readable: rain already fallen and
 *    forecast, a gauge that has stopped rising, and no reservoir upstream letting water go.
 *    Anything that cannot be read counts as not dry, so a feed that has stopped can never hold
 *    an alarm (safety rule 8);
 *  - Evacuate is never held;
 *  - the hold ends. At the deadline the gauge is read again and the draft publishes if the water
 *    is still at the level (and lapses if it is not, exactly as a sensor-suspect draft does);
 *  - the re-check releases it early the moment the zone is no longer dry;
 *  - a dry hold is not a suspect gauge: nothing is marked faulty.
 *
 * The settings are pinned here rather than read, so the tests do not depend on what the live
 * `auto_alarm` row says.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asOwner, connect, rows } from "./db";
import { buildWorld } from "./fixtures";

let db: Client;
/**
 * A gauge that grades on its own lines rather than its zone's. Which one it is does not matter,
 * so it is picked from whatever the seed holds and given its own levels below: the CI database is
 * built from the migrations and seed alone, and holds no gauge levels of its own.
 */
let plain: Gauge;
let zoneTambon: string;

type Gauge = { id: string; zone_id: string; code: string };

const HOLD_MINUTES = 120;
/** The lines this test gives its gauge. A gauge of its own has no Evacuate rung. */
const WATCH = 10;
const WARNING = 11;

beforeAll(async () => {
  db = await connect();
});
afterAll(async () => {
  await db?.end();
});

beforeEach(async () => {
  await db.query("begin");
  await buildWorld(db);
  await asOwner(db);
  await db.query("delete from public.auto_alarm_events");
  await db.query("update public.auto_alarm_gauges set enabled = false, suspect_since = null");
  await db.query("update public.auto_alarm_dams set enabled = false");
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  plain = (
    await rows<Gauge>(
      db,
      `select s.id, s.zone_id, s.code
         from public.stations s
        where s.zone_id is not null
          and coalesce(public.gauge_role(s.id), '') <> 'key'
          and exists (select 1 from public.warning_zone_tambons t where t.zone_id = s.zone_id)
        order by s.code
        limit 1`,
    )
  )[0]!;
  // Its own Watch and Warning, so the test does not depend on the levels the pipeline wrote.
  await db.query(
    `insert into public.gauge_levels (station_id, watch_m, warning_m, provisional, method)
     values ($1, $2, $3, true, '{"source": "dry-hold test"}'::jsonb)
     on conflict (station_id)
       do update set watch_m = excluded.watch_m, warning_m = excluded.warning_m,
                     evacuate_m = null`,
    [plain.id, WATCH, WARNING],
  );
  await db.query(
    `insert into public.auto_alarm_gauges (station_id, enabled) values ($1, true)
     on conflict (station_id) do update set enabled = true, suspect_since = null`,
    [plain.id],
  );
  await db.query(
    "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
    [plain.id],
  );
  await db.query("delete from public.forecasts where zone_id = $1", [plain.zone_id]);
  zoneTambon = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1 limit 1",
      [plain.zone_id],
    )
  )[0]!.c;
  // No reservoir reaches this zone unless a test says so. The seeded release paths are a
  // property of the real rivers, so the baseline is set here rather than assumed; the delete
  // is rolled back with the rest of the transaction.
  await db.query(
    `delete from public.dam_tambons
      where tambon_code in (select tambon_code from public.warning_zone_tambons where zone_id = $1)`,
    [plain.zone_id],
  );
  await db.query(
    `update public.system_settings
        set value = value
          || '{"mode":"real","confirm_readings":2,"max_age_h":3,"watch_line":false}'::jsonb
          || jsonb_build_object('dry', jsonb_build_object(
               'enabled', true,
               'levels', jsonb_build_array('watch', 'warning'),
               'rain_recent_mm', 5,
               'rain_next_mm', 10,
               'rise_window_h', 3,
               'max_rise_m', 0.05,
               'hold_minutes', jsonb_build_object('watch', $1::integer, 'warning', $1::integer)))
      where key = 'auto_alarm'`,
    [HOLD_MINUTES],
  );
});
afterEach(async () => {
  await db.query("rollback");
});

const read = (hoursAgo: number, v: number) =>
  db.query(
    `insert into public.observations (station_id, ts, variable, value)
     values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)
     on conflict (station_id, ts, variable) do update set value = excluded.value`,
    [plain.id, Math.round(hoursAgo * 60), v],
  );

/**
 * A river sitting at this level: two fresh readings above the line, and one four hours back for
 * the trend to be measured against. `rise` is how much it has come up over those four hours.
 */
const at = async (v: number, rise = 0.01) => {
  await db.query(
    "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
    [plain.id],
  );
  await read(4, v - rise);
  for (let i = 0; i < 5; i++) await read(2.5 - i * 0.5, Number((v - 0.02).toFixed(3)));
  await read(0.2, v);
};

/** Rain over the zone: hour `h` from now (negative = already fallen), `mm` in that hour. */
const rain = (h: number, mm: number, variable = "rain_1h_mm") =>
  db.query(
    `insert into public.forecasts (source, zone_id, variable, issued_at, valid_at, value)
     values ('open_meteo', $1, $4, now(), date_trunc('hour', now()) + make_interval(hours => $2), $3)
     on conflict do nothing`,
    [plain.zone_id, h, mm, variable],
  );

/** A fresh rain feed saying almost nothing is falling and almost nothing is coming. */
const dryRain = async () => {
  for (const h of [-1, -2]) await rain(h, 0.2);
  for (const h of [1, 2, 3]) await rain(h, 0.1, "rain_1h_mm_wettest");
};

const check = () => db.query("select public.auto_alarm_check()");
const recheck = async () =>
  Number((await rows<{ n: number }>(db, "select public.auto_alarm_dry_recheck() as n"))[0]!.n);

const inForce = () =>
  rows<{ id: string; level: string }>(
    db,
    `select a.id, a.level::text as level from public.alerts a
      where a.cancelled_at is null and a.superseded_by is null order by a.issued_at`,
  );

type Event = {
  id: string;
  level: string;
  status: string;
  hold_kind: string | null;
  held_reason: string | null;
  at_once: boolean | null;
  note: string | null;
  mins: number | null;
};
const events = () =>
  rows<Event>(
    db,
    `select id, level::text as level, status, hold_kind, held_reason,
            published_at_once as at_once, note,
            round(extract(epoch from deadline - now()) / 60)::int as mins
       from public.auto_alarm_events order by created_at`,
  );
const only = async () => {
  const e = await events();
  expect(e).toHaveLength(1);
  return e[0]!;
};

const audit = (action: string) =>
  rows<{ details: Record<string, unknown> }>(
    db,
    "select details from public.audit_log where action = $1",
    [action],
  );

/** The zone dry, the river steady, and a Watch reached: the case that is held. */
const dryWatch = async () => {
  await dryRain();
  await at(WATCH + 0.04);
  await check();
};

describe("the dry hold", () => {
  it("holds a Watch on a dry, steady river, and writes down why", async () => {
    await dryWatch();
    expect(await inForce()).toHaveLength(0);
    const e = await only();
    expect(e).toMatchObject({ level: "watch", status: "pending", hold_kind: "dry" });
    expect(e.held_reason).toMatch(/^dry: /);
    expect(e.at_once).not.toBe(true);
    expect(Number(e.mins)).toBeGreaterThan(HOLD_MINUTES - 5);
    expect(Number(e.mins)).toBeLessThanOrEqual(HOLD_MINUTES);
    const [row] = await audit("auto_alarm_held_dry");
    expect(row!.details).toMatchObject({ event: e.id, subject: plain.code, level: "watch" });
    expect(String(row!.details.why)).toMatch(/^dry: /);
  });

  it("does not call the gauge faulty: nothing is marked suspect", async () => {
    await dryWatch();
    const sus = await rows<{ s: boolean }>(
      db,
      "select suspect_since is not null as s from public.auto_alarm_gauges where station_id = $1",
      [plain.id],
    );
    expect(sus[0]!.s).toBe(false);
    expect(await audit("auto_alarm_held")).toHaveLength(0);
  });

  it("holds a Warning the same way", async () => {
    await dryRain();
    await at(WARNING + 0.04);
    await check();
    expect(await inForce()).toHaveLength(0);
    expect(await only()).toMatchObject({ level: "warning", hold_kind: "dry", status: "pending" });
  });

  it("never holds an Evacuate, however dry it looks", async () => {
    // Asked of the dry test itself: a gauge grading on its own lines has no Evacuate rung, so
    // there is no draft at that level to watch. Dry for a Watch, never dry for an Evacuate.
    await dryWatch();
    const asked = await rows<{ watch: string | null; evacuate: string | null }>(
      db,
      `select public.auto_alarm_dry($1, $2, 'watch') as watch,
              public.auto_alarm_dry($1, $2, 'evacuate') as evacuate`,
      [plain.id, plain.zone_id],
    );
    expect(asked[0]!.watch).toMatch(/^dry: /);
    expect(asked[0]!.evacuate).toBeNull();
  });

  it("publishes at once when rain has already fallen on the zone", async () => {
    await dryRain();
    await rain(-1, 6);
    await at(WATCH + 0.04);
    await check();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("publishes at once when the wettest model says more is coming", async () => {
    await dryRain();
    for (const h of [1, 2, 3]) await rain(h, 4, "rain_1h_mm_wettest");
    await at(WATCH + 0.04);
    await check();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("publishes at once when the gauge is still rising", async () => {
    await dryRain();
    await at(WATCH + 0.04, 1.0);
    await check();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("publishes at once when the zone has no rain feed to read", async () => {
    await at(WATCH + 0.04);
    await check();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("publishes at once when the rain feed has stopped", async () => {
    await dryRain();
    await db.query(
      "update public.forecasts set issued_at = now() - interval '2 days' where zone_id = $1",
      [plain.zone_id],
    );
    await at(WATCH + 0.04);
    await check();
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("publishes at once when the gauge has nothing older to be compared with", async () => {
    await dryRain();
    await db.query(
      "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
      [plain.id],
    );
    await read(1, WATCH + 0.02);
    await read(0.2, WATCH + 0.04);
    await check();
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  describe("a reservoir on the way down", () => {
    /** Tie one reservoir's release path to this zone, as the seed's geometry would. */
    const link = (dam: string) =>
      db.query(
        `insert into public.dam_tambons (dam_code, source, tambon_code, via, km_from_dam)
         select d.code, d.geometry_source, $2, 'main', 10 from public.dams d where d.code = $1`,
        [dam, zoneTambon],
      );
    const quiet = async (dam: string) => {
      await db.query("delete from public.dam_readings where dam_code = $1", [dam]);
      await db.query(
        `insert into public.dam_readings (dam_code, observed_at, fetched_at, window_h,
                                          storage_mcm, inflow_mcm_h, released_mcm_h, spilled_mcm_h)
         select $1, now() - make_interval(hours => h), now(), 1,
                d.storage_max_mcm * 0.3, 0.1, 0, 0
           from public.dams d, generate_series(0, 2) as t(h) where d.code = $1`,
        [dam],
      );
    };

    it("holds the draft while that reservoir is current and quiet", async () => {
      await link("bang_lang");
      await quiet("bang_lang");
      await dryWatch();
      expect(await inForce()).toHaveLength(0);
      expect(await only()).toMatchObject({ hold_kind: "dry", status: "pending" });
    });

    it("publishes at once when that reservoir has no current reading", async () => {
      await link("bang_lang");
      await db.query("delete from public.dam_readings where dam_code = 'bang_lang'");
      await dryWatch();
      expect((await inForce())[0]!.level).toBe("watch");
      expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
    });

    it("publishes at once when that reservoir is spilling", async () => {
      await link("bang_lang");
      await quiet("bang_lang");
      await db.query(
        `update public.dam_readings set spilled_mcm_h = 2
          where dam_code = 'bang_lang' and observed_at >= now() - interval '1 hour'`,
      );
      await dryWatch();
      expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
    });
  });

  describe("the hold ends", () => {
    it("publishes at the deadline if the river is still at the level", async () => {
      await dryWatch();
      const held = await only();
      await db.query("update public.auto_alarm_events set deadline = now() where id = $1", [
        held.id,
      ]);
      await check();
      expect((await inForce())[0]!.level).toBe("watch");
      expect((await only()).status).toBe("auto_published");
    });

    it("lets the draft lapse if the water has gone back down by then", async () => {
      await dryWatch();
      const held = await only();
      await db.query("update public.auto_alarm_events set deadline = now() where id = $1", [
        held.id,
      ]);
      await db.query(
        "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
        [plain.id],
      );
      await read(1, WATCH - 0.5);
      await read(0.2, WATCH - 0.6);
      await check();
      expect(await inForce()).toHaveLength(0);
      expect((await only()).status).toBe("lapsed");
    });

    it("releases the hold early, and publishes, once rain arrives", async () => {
      await dryWatch();
      expect(await recheck()).toBe(0);
      expect((await only()).status).toBe("pending");
      await rain(-1, 8);
      expect(await recheck()).toBe(1);
      expect((await inForce())[0]!.level).toBe("watch");
      const e = await only();
      expect(e.status).toBe("auto_published");
      expect(e.note).toMatch(/no longer dry/);
      expect(await audit("auto_alarm_dry_released")).toHaveLength(1);
    });

    it("leaves a draft held for a suspect reading alone", async () => {
      await dryRain();
      // A jump no river could make: held as a broken sensor, not as a dry river.
      await read(2.5, WATCH - 5);
      await read(1.0, WATCH + 0.1);
      await read(0.2, WATCH + 0.11);
      await check();
      const e = await only();
      expect(e).toMatchObject({ status: "pending", hold_kind: "suspect" });
      expect(e.held_reason).not.toMatch(/^dry: /);
      expect(await recheck()).toBe(0);
      expect((await only()).status).toBe("pending");
    });
  });

  it("holds nothing while the dry hold is turned off", async () => {
    await db.query(
      `update public.system_settings set value = jsonb_set(value, '{dry,enabled}', 'false')
        where key = 'auto_alarm'`,
    );
    await dryWatch();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("holds nothing at a level the settings leave out", async () => {
    await db.query(
      `update public.system_settings
          set value = jsonb_set(value, '{dry,levels}', '["warning"]'::jsonb)
        where key = 'auto_alarm'`,
    );
    await dryWatch();
    expect((await inForce())[0]!.level).toBe("watch");
    expect(await only()).toMatchObject({ status: "auto_published", at_once: true });
  });

  it("keeps the dry test away from anyone but the server", async () => {
    for (const role of ["anon", "authenticated"]) {
      const granted = await rows<{ dry: boolean; recheck: boolean }>(
        db,
        `select has_function_privilege($1, 'public.auto_alarm_dry(uuid, uuid, public.alert_level)',
                                      'execute') as dry,
                has_function_privilege($1, 'public.auto_alarm_dry_recheck()', 'execute') as recheck`,
        [role],
      );
      expect(granted[0]).toMatchObject({ dry: false, recheck: false });
    }
  });
});
