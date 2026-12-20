/**
 * A rising river is one alert, not a pile of them (the owner, 5 Dec 2026).
 *
 * On 5 December a Watch issued by hand and an automatic Warning stood side by side over the same
 * 16 tambons for two and a half hours, until somebody cancelled the Watch. Now a step up
 * supersedes what it covers.
 *
 * What these tests guard:
 *  - the chain only ever runs upwards (or, since 21 Dec 2026, sideways over the alarm's own
 *    alerts at the same level), and never reaches an alert whose area is not inside the new
 *    alert's - the gauge's area, which for an unreviewed gauge like this one is its zone - so
 *    nobody who was warned is dropped and no alert swells to cover a wider one;
 *  - a drill supersedes a drill and a real alert a real one, never across;
 *  - an upgrade is never lost because the alert it would have carried on from has gone;
 *  - `auto_alarm.chain_human` can take a person's alerts out of it in one statement;
 *  - the chain functions are the database's own: no role may call them.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let zone: string;
let gauge: string;
let zoneCodes: string[];
let levels: { warning: number; evacuate: number };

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
  const z = await rows<{ id: string; station: string }>(
    db,
    `select z.id, s.id as station from public.warning_zones z
       join public.stations s on s.zone_id = z.id and s.thaiwater_id = 2583
      where z.basin = 'pattani_river'`,
  );
  zone = z[0]!.id;
  gauge = z[0]!.station;
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [zone],
    )
  ).map((r) => r.c);
  const l = await rows<{ warning: number; evacuate: number }>(
    db,
    "select warning_m as warning, evacuate_m as evacuate from public.gauge_levels where station_id = $1",
    [gauge],
  );
  levels = { warning: Number(l[0]!.warning), evacuate: Number(l[0]!.evacuate) };
  await db.query(
    `delete from public.observations o using public.stations s
      where s.id = o.station_id and s.zone_id = $1`,
    [zone],
  );
  await db.query("delete from public.forecasts where zone_id = $1", [zone]);
  // Drill mode, so everything the alarm publishes here is a drill. A real alert is made by hand
  // only, where a test needs one to prove the two never cross.
  await db.query(
    `update public.system_settings
        set value = value || '{"mode":"drill","confirm_readings":2,"max_age_h":3,"chain_human":true}'::jsonb
      where key = 'auto_alarm'`,
  );
  await as(db, { uid: w.admin });
  await db.query("select public.admin_set_auto_alarm($1, true)", [gauge]);
  await asOwner(db);
});
afterEach(async () => {
  await db.query("rollback");
});

/** A ramp, never a jump: the alarm holds anything over 2 m/h as a broken sensor. */
const rampTo = async (target: number) => {
  await db.query(
    `delete from public.observations where station_id = $1 and variable = 'water_level_msl'`,
    [gauge],
  );
  for (let i = 0; i < 6; i++)
    await db.query(
      `insert into public.observations (station_id, ts, variable, value)
       values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)
       on conflict (station_id, ts, variable) do update set value = excluded.value`,
      [gauge, Math.round((2.5 - i * 0.4) * 60), Number((target - (5 - i) * 0.02).toFixed(2))],
    );
  await db.query(
    `insert into public.observations (station_id, ts, variable, value)
     values ($1, now() - interval '12 minutes', 'water_level_msl', $2)
     on conflict (station_id, ts, variable) do update set value = excluded.value`,
    [gauge, target],
  );
};
const check = () => db.query("select public.auto_alarm_check()");
const inForce = () =>
  rows<{ id: string; level: string; is_drill: boolean; kind: string | null; n: number }>(
    db,
    `select a.id, a.level::text as level, a.is_drill, a.signals_snapshot ->> 'kind' as kind,
            (select count(*)::int from public.alert_tambons t where t.alert_id = a.id) as n
       from public.alerts a
      where a.cancelled_at is null and a.superseded_by is null order by a.issued_at`,
  );
/** An alert published by hand over the given tambons. */
const byHand = async (level: string, codes: string[], drill: boolean) => {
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
    `insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c`,
    [a, codes],
  );
  return a;
};

describe("a step up carries on from the alert in force", () => {
  it("supersedes a Watch over the same zone and reaches everyone it reached", async () => {
    const watch = await byHand("watch", zoneCodes, true);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "warning", kind: "auto_alarm" });
    expect(f[0]!.n).toBe(zoneCodes.length);
    const old = await rows<{ by: string | null; cancelled: Date | null }>(
      db,
      "select superseded_by as by, cancelled_at as cancelled from public.alerts where id = $1",
      [watch],
    );
    // Superseded, not cancelled: the record of what was said stands.
    expect(old[0]!.by).toBe(f[0]!.id);
    expect(old[0]!.cancelled).toBeNull();
    const ev = await rows<{ supersedes: string | null }>(
      db,
      "select supersedes from public.auto_alarm_events where level = 'warning'",
    );
    expect(ev[0]!.supersedes).toBe(watch);
  });

  it("sweeps up every lower alert it covers, so none is left orphaned", async () => {
    await byHand("watch", zoneCodes, true);
    await byHand("watch", zoneCodes.slice(0, 3), true);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    const swept = await rows<{ n: number }>(
      db,
      "select count(*)::int as n from public.alerts where superseded_by = $1",
      [f[0]!.id],
    );
    expect(swept[0]!.n).toBe(2);
  });

  it("goes on up to Evacuate, still one alert, the whole chain linked", async () => {
    const watch = await byHand("watch", zoneCodes, true);
    await rampTo(levels.warning + 0.05);
    await check();
    const warning = (await inForce())[0]!.id;
    await db.query(
      `update public.auto_alarm_events set created_at = created_at - interval '13 hours',
              decided_at = decided_at - interval '13 hours'`,
    );
    await rampTo(levels.evacuate + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.level).toBe("evacuate");
    const chain = await rows<{ a: boolean; b: boolean }>(
      db,
      `select (select superseded_by from public.alerts where id = $1) = $2 as a,
              (select superseded_by from public.alerts where id = $2) = $3 as b`,
      [watch, warning, f[0]!.id],
    );
    expect(chain[0]).toMatchObject({ a: true, b: true });
  });

  it("leaves an alert reaching beyond the zone alone, and does not swell to cover it", async () => {
    const outside = (
      await rows<{ code: string }>(
        db,
        "select code from public.tambons where code <> all($1::text[]) order by code limit 1",
        [zoneCodes],
      )
    )[0]!.code;
    const wide = await byHand("watch", zoneCodes.concat([outside]), true);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(2);
    expect(f.find((x) => x.level === "warning")!.n).toBe(zoneCodes.length);
    const kept = await rows<{ n: number; by: string | null }>(
      db,
      `select (select count(*)::int from public.alert_tambons t where t.alert_id = a.id) as n,
              a.superseded_by as by from public.alerts a where a.id = $1`,
      [wide],
    );
    expect(kept[0]).toMatchObject({ n: zoneCodes.length + 1, by: null });
  });

  it("never crosses between a drill and a real alert", async () => {
    await byHand("watch", zoneCodes, false);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    // The alarm is in drill mode, so its Warning is a drill and the real Watch stands.
    expect(f).toHaveLength(2);
    expect(f.filter((x) => x.is_drill)).toHaveLength(1);
  });

  it("is not raised at all while something equal or higher is in force", async () => {
    await byHand("evacuate", zoneCodes, true);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.level).toBe("evacuate");
  });

  it("is not raised as a drill beside a real alert of that level or worse", async () => {
    await byHand("evacuate", zoneCodes, false);
    await rampTo(levels.warning + 0.05);
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "evacuate", is_drill: false });
  });

  it("is never stopped by a drill once the alarm is real (14 Dec 2026)", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"mode":"real"}'::jsonb
        where key = 'auto_alarm'`,
    );
    await byHand("evacuate", zoneCodes, true);
    await rampTo(levels.warning + 0.05);
    await check();
    const real = (await inForce()).filter((x) => !x.is_drill);
    expect(real).toHaveLength(1);
    expect(real[0]).toMatchObject({ level: "warning", kind: "auto_alarm" });
  });

  it("publishes the upgrade even when the alert it would have carried on from has gone", async () => {
    const doomed = await byHand("watch", zoneCodes, true);
    // A jump the sanity guard holds, so the draft waits out its grace period.
    await db.query(
      `delete from public.observations where station_id = $1 and variable = 'water_level_msl'`,
      [gauge],
    );
    for (const [mins, v] of [
      [150, levels.warning - 4],
      [60, levels.warning + 0.05],
      [12, levels.warning + 0.06],
    ] as const)
      await db.query(
        `insert into public.observations (station_id, ts, variable, value)
           values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)`,
        [gauge, mins, v],
      );
    await check();
    const held = await rows<{ id: string; status: string; supersedes: string | null }>(
      db,
      "select id, status, supersedes from public.auto_alarm_events order by created_at desc limit 1",
    );
    expect(held[0]).toMatchObject({ status: "pending", supersedes: doomed });
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [doomed]);
    await db.query(
      "update public.auto_alarm_events set deadline = now() - interval '1 minute' where id = $1",
      [held[0]!.id],
    );
    await db.query(
      "update public.auto_alarm_gauges set suspect_since = null where station_id = $1",
      [gauge],
    );
    await check();
    const f = await inForce();
    expect(f).toHaveLength(1);
    expect(f[0]!.level).toBe("warning");
    const ev = await rows<{ status: string; supersedes: string | null; note: string | null }>(
      db,
      "select status, supersedes, note from public.auto_alarm_events where id = $1",
      [held[0]!.id],
    );
    expect(ev[0]!.status).toBe("auto_published");
    expect(ev[0]!.supersedes).toBeNull();
    expect(ev[0]!.note).toMatch(/no longer in force/);
  });

  it("can be kept off a person's alerts with one setting", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"chain_human": false}'::jsonb
        where key = 'auto_alarm'`,
    );
    await byHand("watch", zoneCodes, true);
    await rampTo(levels.warning + 0.05);
    await check();
    expect(await inForce()).toHaveLength(2);
  });

  it("is the database's own: no role may ask it", async () => {
    for (const who of ["anon", { uid: w.requester }, { uid: w.admin }] as const) {
      await as(db, who);
      await expectDenied(
        db,
        "select * from public.auto_alarm_chain_area($1::text[], 'warning', false, true)",
        [zoneCodes],
      );
      await expectDenied(
        db,
        "select public.auto_alarm_covered($1::text[], 'warning', now() - interval '48 hours', false)",
        [zoneCodes],
      );
      await asOwner(db);
    }
  });
});
