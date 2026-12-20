/**
 * Per-gauge warning areas (design 2026-12-20, task 1): the tambon list, its review mark and
 * gauge_area(). The area is the whole warning zone until an admin has reviewed the list; any
 * change to the list, or to the station's point or zone, takes the review away again.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let gauge: string;
let zone: string;
let zoneCodes: string[];
/** Three tambons outside a typical subset, taken from the zone itself. */
let list: string[];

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
  const g = (
    await rows<{ id: string; zone_id: string }>(
      db,
      `select s.id, s.zone_id from public.stations s
        where s.zone_id is not null
          and (select count(*) from public.warning_zone_tambons t where t.zone_id = s.zone_id) >= 4
        order by s.code limit 1`,
    )
  )[0]!;
  gauge = g.id;
  zone = g.zone_id;
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [zone],
    )
  ).map((r) => r.c);
  list = zoneCodes.slice(0, 2);
  await db.query("delete from public.gauge_tambons where station_id = $1", [gauge]);
  await db.query("delete from public.gauge_area_reviews where station_id = $1", [gauge]);
});
afterEach(async () => {
  await db.query("rollback");
});

const addRows = async (codes: string[]) => {
  for (const c of codes) {
    await db.query(
      "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'path')",
      [gauge, c],
    );
  }
};
const review = () =>
  db.query("insert into public.gauge_area_reviews (station_id) values ($1)", [gauge]);
const area = async () =>
  (await rows<{ a: string[] }>(db, "select public.gauge_area($1) as a", [gauge]))[0]!.a;
const hasReview = async () =>
  (await rows(db, "select 1 from public.gauge_area_reviews where station_id = $1", [gauge]))
    .length === 1;

describe("gauge areas", () => {
  it("anon, a resident and a unit read and write neither table", async () => {
    await addRows(list);
    await review();
    await as(db, "anon");
    await expectDenied(db, "select * from public.gauge_tambons");
    await expectDenied(db, "select * from public.gauge_area_reviews");
    for (const uid of [w.requester, w.yalaRescue.user]) {
      await as(db, { uid });
      expect(await rows(db, "select * from public.gauge_tambons")).toHaveLength(0);
      expect(await rows(db, "select * from public.gauge_area_reviews")).toHaveLength(0);
      await expectDenied(
        db,
        "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'manual')",
        [gauge, zoneCodes[3]],
      );
      await expectDenied(db, "insert into public.gauge_area_reviews (station_id) values ($1)", [
        gauge,
      ]);
      // RLS hides the rows, so an update or delete touches none of them.
      const u = await db.query("update public.gauge_tambons set reason = 'manual'");
      expect(u.rowCount).toBe(0);
      const d = await db.query("delete from public.gauge_tambons");
      expect(d.rowCount).toBe(0);
      await expectDenied(db, "update public.gauge_area_reviews set reviewed_by = null");
      await expectDenied(db, "delete from public.gauge_area_reviews");
    }
    await asOwner(db);
    expect(
      await rows(db, "select 1 from public.gauge_tambons where station_id = $1", [gauge]),
    ).toHaveLength(2);
    expect(await hasReview()).toBe(true);
  });

  it("an admin adds and removes rows and reads both tables", async () => {
    await as(db, { uid: w.admin });
    for (const c of list) {
      await db.query(
        "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'floodplain')",
        [gauge, c],
      );
    }
    expect(
      await rows(db, "select 1 from public.gauge_tambons where station_id = $1", [gauge]),
    ).toHaveLength(2);
    await db.query(
      "update public.gauge_tambons set reason = 'backwater' where station_id = $1 and tambon_code = $2",
      [gauge, list[0]],
    );
    await db.query("select public.admin_review_gauge_area($1, true)", [gauge]);
    expect(
      await rows(db, "select 1 from public.gauge_area_reviews where station_id = $1", [gauge]),
    ).toHaveLength(1);
    await db.query("delete from public.gauge_tambons where station_id = $1 and tambon_code = $2", [
      gauge,
      list[1],
    ]);
    expect(
      await rows(db, "select 1 from public.gauge_tambons where station_id = $1", [gauge]),
    ).toHaveLength(1);
  });

  it("gauge_area is the whole zone until reviewed, then the list", async () => {
    await addRows(list);
    expect(await area()).toEqual(zoneCodes);
    await review();
    expect(await area()).toEqual([...list].sort());
  });

  it("a reviewed gauge with no rows is the whole zone", async () => {
    await review();
    expect(
      (await rows<{ b: boolean }>(db, "select public.gauge_area_is_reviewed($1) as b", [gauge]))[0]!
        .b,
    ).toBe(false);
    expect(await area()).toEqual(zoneCodes);
  });

  it("adding or removing a tambon drops the review", async () => {
    await addRows(list);
    await review();
    await addRows([zoneCodes[3]!]);
    expect(await hasReview()).toBe(false);
    await review();
    await db.query("delete from public.gauge_tambons where station_id = $1 and tambon_code = $2", [
      gauge,
      list[0],
    ]);
    expect(await hasReview()).toBe(false);
    expect(await area()).toEqual(zoneCodes);
  });

  it("re-inserting the same rows with on conflict do nothing keeps the review", async () => {
    await addRows(list);
    await review();
    for (const c of list) {
      await db.query(
        "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'path') on conflict do nothing",
        [gauge, c],
      );
    }
    expect(await hasReview()).toBe(true);
    expect(await area()).toEqual([...list].sort());
  });

  it("moving the station or changing its zone drops the review; other station updates keep it", async () => {
    await addRows(list);
    await review();
    await db.query("update public.stations set name = name where id = $1", [gauge]);
    await db.query("update public.stations set point = point, zone_id = zone_id where id = $1", [
      gauge,
    ]);
    expect(await hasReview()).toBe(true);

    await db.query(
      "update public.stations set point = extensions.st_setsrid(extensions.st_makepoint(extensions.st_x(point) + 0.01, extensions.st_y(point)), 4326) where id = $1",
      [gauge],
    );
    expect(await hasReview()).toBe(false);

    await review();
    let other = (
      await rows<{ id: string }>(db, "select id from public.warning_zones where id <> $1 limit 1", [
        zone,
      ])
    )[0];
    if (!other) {
      other = (
        await rows<{ id: string }>(
          db,
          `insert into public.warning_zones (name, basin) values ('{"en": "Second test zone"}'::jsonb, 'test_second') returning id`,
        )
      )[0]!;
    }
    await db.query("update public.stations set zone_id = $2 where id = $1", [gauge, other.id]);
    expect(await hasReview()).toBe(false);
  });

  it("changing a row's tambon drops the review; changing only its reason keeps it", async () => {
    await addRows(list);
    await review();
    await db.query("update public.gauge_tambons set reason = 'manual' where station_id = $1", [
      gauge,
    ]);
    expect(await hasReview()).toBe(true);
    await db.query(
      "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'floodplain') on conflict (station_id, tambon_code) do update set reason = excluded.reason",
      [gauge, list[0]],
    );
    expect(await hasReview()).toBe(true);
    await db.query(
      "update public.gauge_tambons set tambon_code = $3 where station_id = $1 and tambon_code = $2",
      [gauge, list[0], zoneCodes[3]],
    );
    expect(await hasReview()).toBe(false);
  });

  it("only an admin can call admin_gauge_areas and admin_review_gauge_area, and marking is audited", async () => {
    await addRows(list);
    for (const who of [null, w.requester, w.yalaRescue.user]) {
      await as(db, who ? { uid: who } : "anon");
      await expectDenied(db, "select * from public.admin_gauge_areas()");
      await expectDenied(db, "select public.admin_review_gauge_area($1, true)", [gauge]);
    }
    await as(db, { uid: w.admin });
    const before = await rows<{ station_id: string; zone_wide: boolean; tambons: unknown[] }>(
      db,
      "select * from public.admin_gauge_areas() where station_id = $1",
      [gauge],
    );
    expect(before).toHaveLength(1);
    expect(before[0]!.zone_wide).toBe(true);
    expect(before[0]!.tambons).toHaveLength(2);

    await db.query("select public.admin_review_gauge_area($1, true)", [gauge]);
    const after = await rows<{ zone_wide: boolean; reviewed_at: Date | null }>(
      db,
      "select * from public.admin_gauge_areas() where station_id = $1",
      [gauge],
    );
    expect(after[0]!.zone_wide).toBe(false);
    expect(after[0]!.reviewed_at).not.toBeNull();

    await db.query("select public.admin_review_gauge_area($1, false)", [gauge]);
    await asOwner(db);
    expect(await hasReview()).toBe(false);
    const log = await rows<{ action: string; actor: string }>(
      db,
      `select action, actor from public.audit_log
        where entity = 'stations' and entity_id = $1
          and action in ('gauge_area_reviewed', 'gauge_area_review_removed') order by id`,
      [gauge],
    );
    expect(log.map((l) => l.action)).toEqual(["gauge_area_reviewed", "gauge_area_review_removed"]);
    expect(log[0]!.actor).toBe(w.admin);
  });

  it("refuses to review a gauge with no rows", async () => {
    await as(db, { uid: w.admin });
    await expectDenied(db, "select public.admin_review_gauge_area($1, true)", [gauge]);
  });
});
