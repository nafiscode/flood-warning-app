/**
 * The linked precautionary Watch: an automatic Sai Buri alarm also puts the four tambons of
 * Mai Kaen district on Watch (owner, 27 Dec 2026). See docs/linked-watch-handoff.md.
 *
 * What these guard:
 *  - it ships switched off, and switching it on sends nothing for an alert already in force;
 *  - it is only ever a Watch, only for 940801-940804, and changes nothing about the source alert,
 *    the Sai Buri zone's tambons or anybody's followed places;
 *  - only a real, fresh, automatic alarm of the Sai Buri zone sets it off;
 *  - it never sits over a stronger or equal alert that is in force, and never says "safe";
 *  - a person's cancel, replacement or all-clear is respected.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

const TARGETS = ["940801", "940802", "940803", "940804"];
const TOKEN = "linked-watch-test-token-0123456789abcdef";

let db: Client;
let w: World;
/** SKN003 in the Sai Buri zone, with levels this file sets itself. */
let gauge: { id: string; zone_id: string };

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
  await db.query("delete from public.push_subscriptions");
  await db.query("delete from public.auto_alarm_events");
  await db.query("update public.auto_alarm_gauges set enabled = false, suspect_since = null");
  await db.query("update public.auto_alarm_dams set enabled = false");
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  gauge = (
    await rows<{ id: string; zone_id: string }>(
      db,
      `select s.id, s.zone_id from public.stations s join public.warning_zones z on z.id = s.zone_id
        where s.code = 'SKN003' and z.basin = 'sai_buri'`,
    )
  )[0]!;
  await db.query(
    `insert into public.gauge_levels (station_id, watch_m, warning_m, evacuate_m, provisional)
     values ($1, 5, 6, 7, true)
     on conflict (station_id) do update set watch_m = 5, warning_m = 6, evacuate_m = 7`,
    [gauge.id],
  );
  await as(db, { uid: w.admin });
  await db.query("select public.admin_set_auto_alarm($1, true)", [gauge.id]);
  await asOwner(db);
  await db.query(
    `update public.system_settings
        set value = value || '{"mode":"real","confirm_readings":2,"max_age_h":3,"quiet_hours":12}'::jsonb
      where key = 'auto_alarm'`,
  );
  await db.query(
    `insert into public.push_gate (id, token) values (true, $1)
     on conflict (id) do update set token = excluded.token`,
    [TOKEN],
  );
});
afterEach(async () => {
  await db.query("rollback");
});

/** A steady river at this level: a ramp, never a jump the sanity guard would hold. */
async function river(v: number, stationId = gauge.id, endHoursAgo = 0.2) {
  await asOwner(db);
  await db.query(
    "delete from public.observations where station_id = $1 and variable = 'water_level_msl'",
    [stationId],
  );
  for (let i = 0; i < 4; i++) {
    await db.query(
      `insert into public.observations (station_id, ts, variable, value)
       values ($1, now() - make_interval(mins => $2::integer), 'water_level_msl', $3)`,
      [stationId, Math.round((endHoursAgo + (3 - i) * 0.5) * 60), Number((v - 0.02).toFixed(2))],
    );
  }
  await db.query(
    `update public.observations set value = $3
      where station_id = $1 and ts = now() - make_interval(mins => $2::integer)`,
    [stationId, Math.round(endHoursAgo * 60), v],
  );
}

async function arm(on = true) {
  await as(db, { uid: w.admin });
  await db.query("select public.admin_set_linked_watch($1)", [on]);
  await asOwner(db);
}

/** The Sai Buri alarm publishes its own alert, exactly as the five-minute job would. */
async function alarm(v = 5.1) {
  await river(v);
  await db.query("select public.auto_alarm_check()");
}

async function tick(): Promise<string> {
  await asOwner(db);
  return (await rows<{ r: string }>(db, "select public.linked_watch_tick() as r"))[0]!.r;
}

type Alert = {
  id: string;
  level: string;
  codes: string[];
  linked: boolean;
  reason: string;
  messages: Record<string, string>;
  channels: string[];
  cancelled: boolean;
  superseded_by: string | null;
  source: string | null;
};

async function alerts(all = false): Promise<Alert[]> {
  await asOwner(db);
  return rows<Alert>(
    db,
    `select a.id, a.level::text as level, a.reason, a.messages, a.channels,
            a.cancelled_at is not null as cancelled, a.superseded_by,
            a.signals_snapshot ? 'linked' as linked,
            a.signals_snapshot -> 'linked' ->> 'source_alert' as source,
            array(select t.tambon from public.alert_tambons t where t.alert_id = a.id
                   order by 1) as codes
       from public.alerts a
      where ($1 or (a.cancelled_at is null and a.superseded_by is null))
        and not a.is_drill
      order by a.issued_at, a.id`,
    [all],
  );
}
const linked = async () => (await alerts()).filter((a) => a.linked);
const source = async () => (await alerts()).find((a) => !a.linked)!;

/** A person's alert over these tambons, straight into the tables. */
async function byHand(code: string, codes: string[], minutes = 0): Promise<string> {
  await asOwner(db);
  const tpl = (
    await rows<{ id: string }>(db, "select id from public.alert_templates where code = $1", [code])
  )[0]!.id;
  const f = (
    await rows<{ hazard_type: string; level: string; reason: string; messages: unknown }>(
      db,
      "select * from public.alert_fill($1, $2, null)",
      [tpl, codes],
    )
  )[0]!;
  const id = (
    await rows<{ id: string }>(
      db,
      `insert into public.alerts (hazard_type, level, reason, messages, issued_by, issued_at,
                                  next_update_at, template_id)
       values ($1, $2, $3, $4, $5, now() + make_interval(mins => $7),
               now() + interval '6 hours', $6) returning id`,
      [f.hazard_type, f.level, f.reason, f.messages, w.superAdmin, tpl, minutes],
    )
  )[0]!.id;
  await db.query(
    "insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c",
    [id, codes],
  );
  return id;
}

async function follow(tambons: string[], name = "one") {
  await asOwner(db);
  await db.query(
    `insert into public.push_subscriptions (user_id, endpoint, keys, tambons, locale)
     values (null, 'https://fcm.googleapis.com/linked-' || $1, '{"p256dh":"k","auth":"a"}', $2, 'th')`,
    [name, tambons],
  );
}

async function pushDue() {
  await as(db, "anon");
  const due = await rows<{ kind: string; endpoint: string; data: Record<string, unknown> }>(
    db,
    "select * from public.linked_watch_push_due($1)",
    [TOKEN],
  );
  await asOwner(db);
  return due;
}

describe("switched off", () => {
  it("ships off, and does nothing even while the alarm is in force", async () => {
    const setting = await rows<{ v: { enabled: boolean } }>(
      db,
      "select value as v from public.system_settings where key = 'linked_watch'",
    );
    expect(setting[0]!.v.enabled).toBe(false);
    await alarm();
    expect(await tick()).toBe("off");
    expect(await linked()).toHaveLength(0);
  });

  it("switching it on sends nothing for an alert already in force", async () => {
    await alarm();
    await db.query(
      "update public.alerts set issued_at = issued_at - interval '1 hour' where cancelled_at is null",
    );
    await arm();
    expect(await tick()).toBe("before_armed");
    expect(await linked()).toHaveLength(0);
  });

  it("an admin can catch up that one alert, by name, and it is logged", async () => {
    await alarm();
    await db.query(
      "update public.alerts set issued_at = issued_at - interval '1 hour' where cancelled_at is null",
    );
    const src = (await source()).id;
    await arm();
    await as(db, { uid: w.admin });
    const preview = await rows<{ p: { source: { id: string }; wouldCover: string[] } }>(
      db,
      "select public.admin_linked_watch_preview() as p",
    );
    expect(preview[0]!.p.source.id).toBe(src);
    expect(preview[0]!.p.wouldCover).toEqual(TARGETS);
    expect(await linked()).toHaveLength(0);

    await as(db, { uid: w.admin });
    const r = await rows<{ r: string }>(db, "select public.admin_linked_watch_catch_up($1) as r", [
      src,
    ]);
    expect(r[0]!.r).toBe("published");
    expect((await linked())[0]!.codes).toEqual(TARGETS);
    const log = await rows<{ actor: string }>(
      db,
      "select actor from public.audit_log where action = 'linked_watch_catch_up'",
    );
    expect(log[0]!.actor).toBe(w.admin);
  });

  it("catch-up refuses an alert that is not the Sai Buri alarm's, and refuses while off", async () => {
    const hand = await byHand("flood_watch", [w.yala1]);
    await as(db, { uid: w.admin });
    expect(await expectDenied(db, "select public.admin_linked_watch_catch_up($1)", [hand])).toBe(
      "55000",
    );
    await arm();
    await as(db, { uid: w.admin });
    const r = await rows<{ r: string }>(db, "select public.admin_linked_watch_catch_up($1) as r", [
      hand,
    ]);
    expect(r[0]!.r).toBe("no_source");
    expect(await linked()).toHaveLength(0);
  });

  it("only admins may switch it, preview it or catch up; nobody may run the tick", async () => {
    for (const caller of ["anon", { uid: w.otherUser }] as const) {
      await as(db, caller);
      for (const sql of [
        "select public.admin_set_linked_watch(true)",
        "select public.admin_linked_watch_preview()",
        "select public.admin_linked_watch_catch_up(gen_random_uuid())",
        "select public.linked_watch_tick()",
        "select public.linked_watch_sync(null)",
      ]) {
        expect(await expectDenied(db, sql)).toBe("42501");
      }
      expect(await expectDenied(db, "update public.linked_watch_state set alert_id = null")).toBe(
        "42501",
      );
      expect(await expectDenied(db, "select 1 from public.linked_watch_outbox")).toBe("42501");
    }
    await as(db, { uid: w.otherUser });
    expect(await rows(db, "select 1 from public.linked_watch_state")).toHaveLength(0);
  });
});

describe("what it publishes", () => {
  it("is one Watch over exactly the four, beside an untouched Sai Buri alert", async () => {
    const zoneBefore = await rows(
      db,
      "select tambon_code from public.warning_zone_tambons where zone_id = $1 order by 1",
      [gauge.zone_id],
    );
    await arm();
    await alarm();
    const before = await source();
    expect(await tick()).toBe("published");

    const mine = await linked();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ level: "watch", codes: TARGETS, source: before.id });
    expect(await source()).toEqual(before);
    expect(
      await rows(
        db,
        "select tambon_code from public.warning_zone_tambons where zone_id = $1 order by 1",
        [gauge.zone_id],
      ),
    ).toEqual(zoneBefore);
    for (const lang of ["th", "ms", "en"]) expect(mine[0]!.messages[lang]).toBeTruthy();
    expect(mine[0]!.messages.en).toContain("not confirmed");
    const log = await rows<{ d: Record<string, unknown> }>(
      db,
      "select details as d from public.audit_log where action = 'alert_linked_watch_published'",
    );
    expect(log[0]!.d).toMatchObject({ source_alert: before.id, tambons: TARGETS });
  });

  it.each(["warning", "evacuate"])("stays a Watch when the source is a %s", async (level) => {
    await arm();
    await alarm(6.1);
    // Only a zone's key gauge can grade Evacuate by itself, so the level is set on the source.
    for (const table of ["alerts", "auto_alarm_events"]) {
      await db.query(`update public.${table} set level = $1`, [level]);
    }
    expect((await source()).level).toBe(level);
    await tick();
    expect((await linked())[0]!.level).toBe("watch");
  });

  it("shows as automatic to the public, with no gauge to open", async () => {
    await arm();
    await alarm();
    await tick();
    const id = (await linked())[0]!.id;
    await as(db, "anon");
    const pub = await rows<{ details: unknown; level: string }>(
      db,
      "select details, level::text as level from public.public_alert_status() where alert_id = $1",
      [id],
    );
    expect(pub[0]).toEqual({ details: { kind: "auto_alarm" }, level: "watch" });
  });

  it("says nothing new on a repeated tick, or when the source steps up", async () => {
    await arm();
    await alarm();
    await tick();
    const first = (await linked())[0]!.id;
    expect(await tick()).toBe("unchanged");
    expect(await tick()).toBe("unchanged");
    await alarm(6.1);
    expect(await tick()).toBe("updated");
    const mine = await linked();
    expect(mine.map((a) => a.id)).toEqual([first]);
    expect(mine[0]!.source).toBe((await source()).id);
    const queued = await rows<{ n: number }>(
      db,
      "select count(*)::int as n from public.linked_watch_outbox where channel = 'push'",
    );
    expect(queued[0]!.n).toBe(TARGETS.length);
  });

  it("publishes nothing and half-writes nothing when its template is switched off", async () => {
    await db.query(
      "update public.alert_templates set active = false where code = 'linked_watch_sai_buri'",
    );
    await arm();
    await alarm();
    expect(await tick()).toBe("no_template");
    expect(await linked()).toHaveLength(0);
    expect(await rows(db, "select 1 from public.linked_watch_outbox")).toHaveLength(0);
  });
});

describe("what does not set it off", () => {
  beforeEach(async () => {
    await arm();
  });

  it("the alarm in drill mode", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"mode":"drill"}'::jsonb
        where key = 'auto_alarm'`,
    );
    await alarm();
    expect(await tick()).toBe("drill_mode");
    expect(await linked()).toHaveLength(0);
  });

  it("a drill alert, even one carrying the alarm's own marks", async () => {
    await alarm();
    await db.query("update public.alerts set is_drill = true where cancelled_at is null");
    expect(await tick()).toBe("no_source");
  });

  it("a person's alert on the Sai Buri zone", async () => {
    await byHand(
      "flood_warning",
      (
        await rows<{ c: string }>(
          db,
          "select tambon_code as c from public.warning_zone_tambons where zone_id = $1",
          [gauge.zone_id],
        )
      ).map((r) => r.c),
    );
    expect(await tick()).toBe("no_source");
  });

  it("another zone's alarm", async () => {
    await alarm();
    await db.query(
      `update public.auto_alarm_events set zone_id =
         (select id from public.warning_zones where basin <> 'sai_buri' limit 1)`,
    );
    expect(await tick()).toBe("no_source");
  });

  it("a source whose gauge has gone quiet", async () => {
    await alarm();
    await river(5.1, gauge.id, 4);
    expect(await tick()).toBe("source_stale");
    expect(await linked()).toHaveLength(0);
  });

  it("a source whose river is already back below its Watch line", async () => {
    await alarm();
    await river(4.5);
    expect(await tick()).toBe("source_stale");
  });
});

describe("beside other alerts", () => {
  beforeEach(async () => {
    await arm();
  });

  it.each(["flood_watch", "flood_warning", "flood_evacuate"])(
    "leaves out a tambon already under a person's %s",
    async (code) => {
      const hand = await byHand(code, ["940803"]);
      await follow(["940803"], "covered");
      await follow(["940802"], "linked");
      await alarm();
      expect(await tick()).toBe("published");
      expect((await linked())[0]!.codes).toEqual(["940801", "940802", "940804"]);
      expect((await alerts()).find((a) => a.id === hand)!.codes).toEqual(["940803"]);
      const due = await pushDue();
      expect(due.filter((d) => d.kind === "alert").map((d) => d.endpoint)).toEqual([
        "https://fcm.googleapis.com/linked-linked",
      ]);
    },
  );

  it("leaves out a tambon an independent local gauge has alerted", async () => {
    const zone = (
      await rows<{ id: string }>(
        db,
        `insert into public.warning_zones (name, basin)
         values ('{"th":"ทดสอบ","en":"Test"}', 'linked_test') returning id`,
      )
    )[0]!.id;
    await db.query(
      "insert into public.warning_zone_tambons (zone_id, tambon_code) values ($1, '940803')",
      [zone],
    );
    const local = (
      await rows<{ id: string }>(
        db,
        "update public.stations set zone_id = $1 where code = 'SKN001' returning id",
        [zone],
      )
    )[0]!.id;
    await db.query(
      `insert into public.gauge_levels (station_id, watch_m, warning_m, evacuate_m, provisional)
       values ($1, 5, 6, 7, true)
       on conflict (station_id) do update set watch_m = 5, warning_m = 6, evacuate_m = 7`,
      [local],
    );
    await as(db, { uid: w.admin });
    await db.query("select public.admin_set_auto_alarm($1, true)", [local]);
    await river(6.1, local);
    await alarm();
    await tick();
    expect((await linked())[0]!.codes).toEqual(["940801", "940802", "940804"]);
  });

  it("publishes nothing when all four are covered, and covers them once that ends", async () => {
    const hand = await byHand("flood_warning", TARGETS);
    await alarm();
    expect(await tick()).toBe("covered");
    expect(await linked()).toHaveLength(0);
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [hand]);
    expect(await tick()).toBe("published");
    expect((await linked())[0]!.codes).toEqual(TARGETS);
  });

  it("steps aside for a stronger alert written in the same instant", async () => {
    await alarm();
    await tick();
    await byHand("flood_warning", ["940801"]);
    expect(await tick()).toBe("updated");
    expect((await linked())[0]!.codes).toEqual(["940802", "940803", "940804"]);
  });

  it("keeps its tambon under a newer stronger alert, which already wins on every screen", async () => {
    await alarm();
    await tick();
    await byHand("flood_warning", ["940801"], 1);
    expect(await tick()).toBe("unchanged");
    expect((await linked())[0]!.codes).toEqual(TARGETS);
  });

  it("adds a tambon back when the other alert ends, telling only its followers", async () => {
    const hand = await byHand("flood_warning", ["940801"]);
    await follow(["940801"], "late");
    await follow(["940802"], "early");
    await alarm();
    await tick();
    expect((await pushDue()).filter((d) => d.kind === "alert").map((d) => d.endpoint)).toEqual([
      "https://fcm.googleapis.com/linked-early",
    ]);
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [hand]);
    expect(await tick()).toBe("updated");
    expect((await linked())[0]!.codes).toEqual(TARGETS);
    expect((await pushDue()).filter((d) => d.kind === "alert").map((d) => d.endpoint)).toEqual([
      "https://fcm.googleapis.com/linked-late",
    ]);
  });

  it("does not bring back a tambon a person has given the all-clear since the trigger", async () => {
    await byHand("flood_return", ["940804"], 1);
    await alarm();
    await tick();
    expect((await linked())[0]!.codes).toEqual(["940801", "940802", "940803"]);
    expect(await tick()).toBe("unchanged");
  });
});

describe("ending and coming back", () => {
  beforeEach(async () => {
    await arm();
    await alarm();
    await tick();
  });

  const sourceEnds = async () => {
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [
      (await source()).id,
    ]);
    await db.query("delete from public.auto_alarm_events");
  };

  it("never answers the source ending with an all-clear or by vanishing", async () => {
    const mine = (await linked())[0]!.id;
    await sourceEnds();
    expect(await tick()).toBe("no_source");
    expect((await linked()).map((a) => a.id)).toEqual([mine]);
    expect((await alerts(true)).filter((a) => a.level === "return")).toHaveLength(0);
  });

  it("does not speak again for a river that rebounds inside the quiet window", async () => {
    const mine = (await linked())[0]!.id;
    await sourceEnds();
    await tick();
    await alarm();
    await tick();
    expect((await linked()).map((a) => a.id)).toEqual([mine]);
  });

  it("is a new Watch, replacing the old one, after the quiet window", async () => {
    const old = (await linked())[0]!.id;
    await sourceEnds();
    await tick();
    await db.query(
      "update public.linked_watch_state set source_lost_at = now() - interval '13 hours'",
    );
    await alarm();
    expect(await tick()).toBe("published");
    const mine = await linked();
    expect(mine).toHaveLength(1);
    expect(mine[0]!.id).not.toBe(old);
    expect((await alerts(true)).find((a) => a.id === old)!.superseded_by).toBe(mine[0]!.id);
  });

  it("stays cancelled once a person cancels it, unless the river steps up", async () => {
    await db.query("update public.alerts set cancelled_at = now() where id = $1", [
      (await linked())[0]!.id,
    ]);
    expect(await tick()).toBe("dismissed");
    expect(await tick()).toBe("dismissed");
    expect(await linked()).toHaveLength(0);
    await alarm(6.1);
    expect(await tick()).toBe("published");
    expect((await linked())[0]!.level).toBe("watch");
  });

  it("switching it off stops delivery and leaves the standing Watch to a person", async () => {
    await follow(TARGETS);
    await arm(false);
    expect(await pushDue()).toHaveLength(0);
    expect(await tick()).toBe("off");
    expect(await linked()).toHaveLength(1);
    // Nothing that was owed comes out later.
    await arm(true);
    expect(await pushDue()).toHaveLength(0);
  });

  it("re-arming does not replace an old Watch on an alert issued before", async () => {
    const old = (await linked())[0]!.id;
    await sourceEnds();
    await tick();
    await db.query(
      "update public.linked_watch_state set source_lost_at = now() - interval '13 hours'",
    );
    await alarm();
    await db.query(
      "update public.alerts set issued_at = issued_at - interval '1 hour' where id = $1",
      [(await source()).id],
    );
    await arm(false);
    await arm(true);
    expect(await tick()).toBe("before_armed");
    expect((await linked()).map((a) => a.id)).toEqual([old]);
  });
});

describe("delivery", () => {
  beforeEach(async () => {
    await arm();
  });

  it("tells each follower of the four once, the admins once, and nobody else", async () => {
    await follow(["940801", "940802"], "two-places");
    await follow([w.yala1], "elsewhere");
    await db.query(
      `insert into public.push_subscriptions (user_id, endpoint, keys, tambons, locale)
       values ($1, 'https://fcm.googleapis.com/linked-admin', '{"p256dh":"k","auth":"a"}', '{}', 'en')`,
      [w.admin],
    );
    await alarm();
    await tick();
    const due = await pushDue();
    expect(due.filter((d) => d.kind === "alert").map((d) => d.endpoint)).toEqual([
      "https://fcm.googleapis.com/linked-two-places",
    ]);
    expect(due.filter((d) => d.kind === "auto_alarm_sent").map((d) => d.endpoint)).toEqual([
      "https://fcm.googleapis.com/linked-admin",
    ]);
    expect(due.find((d) => d.kind === "alert")!.data).toMatchObject({
      level: "watch",
      drill: false,
    });
    expect(await pushDue()).toHaveLength(0);
  });

  it("refuses a caller without the gate token", async () => {
    await as(db, "anon");
    for (const sql of [
      "select * from public.linked_watch_push_due('nope')",
      "select * from public.linked_watch_line_due('nope')",
      "select public.linked_watch_line_sent('nope', gen_random_uuid(), 0, 0, 0, 0)",
    ]) {
      expect(await expectDenied(db, sql)).toBe("42501");
    }
  });

  it("goes by LINE only when the alarm's Watches do, to people with a place in the four", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"line":true,"watch_line":true}'::jsonb
        where key = 'auto_alarm'`,
    );
    // The home tambon follows the home point (a trigger keeps them in step), so the point is set.
    const home = (
      await rows<{ wkt: string }>(
        db,
        "select extensions.st_astext(extensions.st_pointonsurface(geom)) as wkt from public.tambons where code = '940802'",
      )
    )[0]!.wkt;
    expect(
      await rows(
        db,
        `update public.profiles
            set line_user_id = 'U-linked', home_point = extensions.st_geomfromtext($2, 4326)
          where user_id = $1 returning home_tambon`,
        [w.requester, home],
      ),
    ).toEqual([{ home_tambon: "940802" }]);
    // Never chose a place: already told about the source alert itself.
    await db.query("update public.profiles set line_user_id = 'U-noplace' where user_id = $1", [
      w.otherUser,
    ]);
    await alarm();
    await tick();
    expect((await linked())[0]!.channels).toEqual(["push", "line"]);
    await as(db, "anon");
    const due = await rows<{ alert_id: string; line_user_id: string; placeless: boolean }>(
      db,
      "select * from public.linked_watch_line_due($1)",
      [TOKEN],
    );
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ line_user_id: "U-linked", placeless: false });
    expect(await rows(db, "select * from public.linked_watch_line_due($1)", [TOKEN])).toHaveLength(
      0,
    );
    await db.query("select public.linked_watch_line_sent($1, $2, 1, 0, 0, 500)", [
      TOKEN,
      due[0]!.alert_id,
    ]);
    await asOwner(db);
    expect(
      await rows(
        db,
        "select recipients from public.alert_deliveries where alert_id = $1 and channel = 'line'",
        [due[0]!.alert_id],
      ),
    ).toEqual([{ recipients: 1 }]);
  });

  it("goes by push alone when the alarm's Watches do", async () => {
    await db.query(
      `update public.system_settings set value = value || '{"watch_line":false}'::jsonb
        where key = 'auto_alarm'`,
    );
    await alarm();
    await tick();
    expect((await linked())[0]!.channels).toEqual(["push"]);
    expect(
      await rows(db, "select 1 from public.linked_watch_outbox where channel = 'line'"),
    ).toHaveLength(0);
  });
});

// Real collisions, with a second connection that holds a lock and writes nothing.
describe("colliding with another writer", () => {
  beforeEach(async () => {
    await arm();
    await alarm();
  });

  it.each([
    ["a person publishing", "lock table public.alerts in row exclusive mode"],
    ["another tick", "select 1 from public.linked_watch_state for update"],
  ])("gives way to %s rather than deciding beside it", async (_who, held) => {
    const other = await connect();
    try {
      await other.query("begin");
      await other.query(held);
      expect(await tick()).toBe("busy");
      expect(await linked()).toHaveLength(0);
    } finally {
      await other.query("rollback");
      await other.end();
    }
    expect(await tick()).toBe("published");
  });
});

describe("the ground it assumes", () => {
  it("none of the four is in a warning zone or dam area", async () => {
    // If this fails, an area now includes one of them: the linked Watch would count as "a Watch
    // already in force" there and stop that area's own automatic Watch. Revisit before release.
    for (const table of ["warning_zone_tambons", "dam_tambons"]) {
      expect(
        await rows(db, `select 1 from public.${table} where tambon_code = any ($1)`, [TARGETS]),
      ).toHaveLength(0);
    }
  });
});
