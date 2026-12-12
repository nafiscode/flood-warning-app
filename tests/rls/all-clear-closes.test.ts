/**
 * An all-clear closes itself an hour after it is published (the owner, 7 Dec 2026).
 *
 * On 7 December the alarm published a real all-clear over 76 tambons at 22:35 Bangkok and
 * somebody cancelled it by hand at 23:58. An all-clear is an announcement, not a state: once
 * people have had time to see it, the right thing for a place is to read normal.
 *
 * What these tests guard, and the first is the only one that really matters:
 *  - it can close NOTHING but an all-clear. A Watch, Warning or Evacuate of any age is left
 *    exactly as it was (safety rule 3: a level is never hidden or downgraded);
 *  - the hour is counted from when the alert was issued, and the setting can switch it off;
 *  - what a person already cancelled, or what has been superseded, is not touched again;
 *  - closing is written to `audit_log` with no actor, so it is never read as a person's doing;
 *  - no role may call it: it belongs to the cron.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let codes: string[];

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
  await db.query("update public.alerts set cancelled_at = now() where cancelled_at is null");
  await db.query(
    `update public.system_settings
        set value = jsonb_set(value, '{clear,close_after_h}', '1'::jsonb)
      where key = 'auto_alarm'`,
  );
  codes = [w.yala1, w.yala2];
});
afterEach(async () => {
  await db.query("rollback");
});

/** An alert of this level, published this many hours ago. */
const publish = async (level: string, hoursAgo: number, drill = false) => {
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
      "select * from public.alert_fill($1, $2, 'test')",
      [tpl, codes],
    )
  )[0]!;
  const a = (
    await rows<{ id: string }>(
      db,
      `insert into public.alerts (hazard_type, level, reason, messages, issued_by, issued_at,
                                  next_update_at, is_drill, template_id)
       values ($1, $2, $3, $4, $5, now() - make_interval(mins => $6::integer),
               now() + interval '24 hours', $7, $8) returning id`,
      [
        f.hazard_type,
        f.level,
        f.reason,
        f.messages,
        w.superAdmin,
        Math.round(hoursAgo * 60),
        drill,
        tpl,
      ],
    )
  )[0]!.id;
  await db.query(
    "insert into public.alert_tambons (alert_id, tambon) select $1, c from unnest($2::text[]) c",
    [a, codes],
  );
  return a;
};
const close = async () =>
  (await rows<{ n: number }>(db, "select public.alert_auto_close() as n"))[0]!.n;
const inForce = async (id: string) =>
  (
    await rows<{ at: Date | null }>(
      db,
      "select cancelled_at as at from public.alerts where id = $1",
      [id],
    )
  )[0]!.at === null;

describe("an all-clear that closes itself", () => {
  it("closes one that has stood its hour, and says so in the audit log with no actor", async () => {
    const old = await publish("return", 1.2);
    expect(await close()).toBe(1);
    expect(await inForce(old)).toBe(false);
    const log = await rows<{ actor: string | null; after: string }>(
      db,
      `select actor, details ->> 'after_hours' as after from public.audit_log
        where action = 'alert_auto_closed' and entity_id = $1::text`,
      [old],
    );
    expect(log).toHaveLength(1);
    expect(log[0]!.actor).toBeNull();
    expect(Number(log[0]!.after)).toBe(1);
    // Nothing is closed twice.
    expect(await close()).toBe(0);
  });

  it("leaves one that is still inside its hour", async () => {
    const young = await publish("return", 0.5);
    expect(await close()).toBe(0);
    expect(await inForce(young)).toBe(true);
    await db.query(
      "update public.alerts set issued_at = now() - interval '61 minutes' where id = $1",
      [young],
    );
    expect(await close()).toBe(1);
    expect(await inForce(young)).toBe(false);
  });

  it("can close no other level, however old it is", async () => {
    const kept: Record<string, string> = {};
    for (const level of ["watch", "warning", "evacuate"]) kept[level] = await publish(level, 72);
    expect(await close()).toBe(0);
    for (const level of ["watch", "warning", "evacuate"])
      expect(await inForce(kept[level]!)).toBe(true);
  });

  it("closes a drill all-clear too, and records that it was one", async () => {
    const drill = await publish("return", 2, true);
    expect(await close()).toBe(1);
    const log = await rows<{ drill: string }>(
      db,
      `select details ->> 'drill' as drill from public.audit_log
        where action = 'alert_auto_closed' and entity_id = $1::text`,
      [drill],
    );
    expect(log[0]!.drill).toBe("true");
  });

  it("does not touch one a person already cancelled, nor a superseded one", async () => {
    const gone = await publish("return", 5);
    await db.query(
      "update public.alerts set cancelled_at = now() - interval '1 hour' where id = $1",
      [gone],
    );
    const superseded = await publish("return", 5);
    const newer = await publish("watch", 0.1);
    await db.query("update public.alerts set superseded_by = $2 where id = $1", [
      superseded,
      newer,
    ]);
    expect(await close()).toBe(0);
    const log = await rows<{ n: number }>(
      db,
      `select count(*)::int as n from public.audit_log where action = 'alert_auto_closed'`,
    );
    expect(log[0]!.n).toBe(0);
  });

  it("is switched off by the setting, and its hour is the setting's", async () => {
    const off = await publish("return", 5);
    for (const v of ["0", "null"]) {
      await db.query(
        `update public.system_settings
            set value = jsonb_set(value, '{clear,close_after_h}', $1::jsonb)
          where key = 'auto_alarm'`,
        [v],
      );
      expect(await close()).toBe(0);
      expect(await inForce(off)).toBe(true);
    }
    await db.query(
      `update public.system_settings
          set value = jsonb_set(value, '{clear,close_after_h}', '3'::jsonb)
        where key = 'auto_alarm'`,
    );
    expect(await close()).toBe(1);
    expect(await inForce(off)).toBe(false);
  });

  it("belongs to the cron: no role may call it", async () => {
    for (const who of ["anon", { uid: w.requester }, { uid: w.admin }] as const) {
      await as(db, who);
      await expectDenied(db, "select public.alert_auto_close()");
      await asOwner(db);
    }
  });
});
