/**
 * The area each gauge's automated alarm warns: a list of tambons per gauge, a review mark, and
 * gauge_area(). Until a gauge's list is marked reviewed its area is the whole warning zone, and
 * a reviewed list is never empty. The mark is lost when the list changes, or the station moves
 * or changes zone, so nobody's review ever stands for a list they did not see.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
/** Two seeded pattani_river gauges in one zone. */
let station: { id: string; zone_id: string; code: string };
let other: { id: string; zone_id: string; code: string };
let zoneCodes: string[];
/** A list shorter than the zone, sorted. */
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
  await db.query("delete from public.gauge_tambons");
  await db.query("delete from public.gauge_area_reviews");
  const pick = async (thaiwaterId: number) =>
    (
      await rows<typeof station>(
        db,
        "select id, zone_id, code from public.stations where thaiwater_id = $1",
        [thaiwaterId],
      )
    )[0]!;
  station = await pick(2583);
  other = await pick(2587);
  zoneCodes = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.warning_zone_tambons where zone_id = $1 order by 1",
      [station.zone_id],
    )
  ).map((r) => r.c);
  list = zoneCodes.slice(0, 2);
  expect(zoneCodes.length).toBeGreaterThan(3);
});
afterEach(async () => {
  await db.query("rollback");
});

const add = (codes: string[], stationId = station.id) =>
  db.query(
    `insert into public.gauge_tambons (station_id, tambon_code, reason)
     select $1, c, 'path' from unnest($2::text[]) c
     on conflict do nothing`,
    [stationId, codes],
  );
const area = async (stationId = station.id) => {
  await asOwner(db);
  return (await rows<{ a: string[] }>(db, "select public.gauge_area($1) as a", [stationId]))[0]!.a;
};
const isReviewed = async (stationId = station.id) => {
  await asOwner(db);
  return (
    await rows<{ r: boolean }>(db, "select public.gauge_area_is_reviewed($1) as r", [stationId])
  )[0]!.r;
};
const review = async (reviewed = true, stationId = station.id) => {
  await asOwner(db);
  const shown = (
    await rows<{ c: string }>(
      db,
      "select tambon_code as c from public.gauge_tambons where station_id = $1 order by 1",
      [stationId],
    )
  ).map((r) => r.c);
  await as(db, { uid: w.admin });
  await db.query("select public.admin_review_gauge_area($1, $2, $3)", [stationId, reviewed, shown]);
  await asOwner(db);
};
/** A list of two tambons, added and marked reviewed. */
const reviewedList = async () => {
  await add(list);
  await review();
  expect(await isReviewed()).toBe(true);
};

describe("who may read and write the lists", () => {
  it("anon, a resident and a unit read and write neither table", async () => {
    await reviewedList();
    for (const caller of [
      "anon" as const,
      { uid: w.requester },
      { uid: w.yalaRescue.user },
      { uid: w.yalaPlanning.user },
    ]) {
      await as(db, caller);
      for (const table of ["gauge_tambons", "gauge_area_reviews"]) {
        // Refused outright (anon) or no row shown (RLS): either way nothing is read.
        await db.query("savepoint read");
        let seen = 0;
        try {
          seen = (await rows(db, `select * from public.${table}`)).length;
        } catch (e) {
          expect((e as { code?: string }).code).toBe("42501");
          await db.query("rollback to savepoint read");
        }
        expect(seen).toBe(0);
      }
      expect(
        await expectDenied(
          db,
          "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'manual')",
          [station.id, zoneCodes[3]],
        ),
      ).toBe("42501");
      expect(
        await expectDenied(db, "insert into public.gauge_area_reviews (station_id) values ($1)", [
          other.id,
        ]),
      ).toBe("42501");
      for (const sql of [
        "update public.gauge_tambons set reason = 'manual'",
        "delete from public.gauge_tambons",
        "update public.gauge_area_reviews set reviewed_at = now()",
        "delete from public.gauge_area_reviews",
      ]) {
        // Without the privilege it errors; with it, RLS leaves no row to touch.
        await db.query("savepoint write");
        try {
          expect((await db.query(sql)).rowCount).toBe(0);
        } catch (e) {
          expect((e as { code?: string }).code).toBe("42501");
          await db.query("rollback to savepoint write");
        }
      }
    }
    await asOwner(db);
    expect(await rows(db, "select 1 from public.gauge_tambons where reason = 'path'")).toHaveLength(
      2,
    );
    expect(await rows(db, "select 1 from public.gauge_area_reviews")).toHaveLength(1);
  });

  it("an admin adds and removes rows and reads both tables", async () => {
    for (const uid of [w.admin, w.superAdmin]) {
      await as(db, { uid });
      await db.query(
        "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'path')",
        [station.id, list[0]],
      );
      expect(await rows(db, "select * from public.gauge_tambons")).toHaveLength(1);
      await db.query("select public.admin_review_gauge_area($1, true, $2)", [
        station.id,
        [list[0]],
      ]);
      expect(await rows(db, "select * from public.gauge_area_reviews")).toHaveLength(1);
      expect((await db.query("update public.gauge_tambons set reason = 'path'")).rowCount).toBe(1);
      expect((await db.query("delete from public.gauge_tambons")).rowCount).toBe(1);
      expect(await rows(db, "select * from public.gauge_area_reviews")).toHaveLength(0);
    }
  });

  it("the review mark is written only through the function, even by an admin", async () => {
    await add(list);
    await as(db, { uid: w.admin });
    expect(
      await expectDenied(db, "insert into public.gauge_area_reviews (station_id) values ($1)", [
        station.id,
      ]),
    ).toBe("42501");
  });

  it("only 'path' and 'manual' are reasons", async () => {
    expect(
      await expectDenied(
        db,
        "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'floodplain')",
        [station.id, list[0]],
      ),
    ).toBe("23514");
  });

  it("no client calls gauge_area or gauge_area_is_reviewed", async () => {
    for (const caller of ["anon" as const, { uid: w.admin }]) {
      await as(db, caller);
      for (const fn of ["gauge_area", "gauge_area_is_reviewed"]) {
        expect(await expectDenied(db, `select public.${fn}($1)`, [station.id])).toBe("42501");
      }
    }
  });
});

describe("gauge_area", () => {
  it("is the whole zone until reviewed, then the list", async () => {
    expect(await area()).toEqual(zoneCodes);
    await add([...list].reverse());
    expect(await area()).toEqual(zoneCodes);
    expect(await isReviewed()).toBe(false);
    await review();
    expect(await area()).toEqual(list);
    // The other gauge in the zone has no list of its own, so it stays zone-wide.
    expect(await area(other.id)).toEqual(zoneCodes);
    await review(false);
    expect(await area()).toEqual(zoneCodes);
  });

  it("is the whole zone for a reviewed gauge with no rows", async () => {
    await asOwner(db);
    await db.query("insert into public.gauge_area_reviews (station_id) values ($1)", [station.id]);
    expect(await isReviewed()).toBe(false);
    expect(await area()).toEqual(zoneCodes);
  });
});

describe("the review mark", () => {
  it("is dropped by adding or removing a tambon", async () => {
    await reviewedList();
    await add([zoneCodes[2]!]);
    expect(await isReviewed()).toBe(false);
    expect(await area()).toEqual(zoneCodes);

    await review();
    await db.query("delete from public.gauge_tambons where station_id = $1 and tambon_code = $2", [
      station.id,
      zoneCodes[2],
    ]);
    expect(await isReviewed()).toBe(false);
  });

  it("is dropped when a row is changed to another tambon or gauge", async () => {
    await reviewedList();
    await db.query(
      "update public.gauge_tambons set tambon_code = $3 where station_id = $1 and tambon_code = $2",
      [station.id, list[1], zoneCodes[3]],
    );
    expect(await isReviewed()).toBe(false);

    await add(list, other.id);
    await review();
    await review(true, other.id);
    await db.query(
      "update public.gauge_tambons set station_id = $1 where station_id = $2 and tambon_code = $3",
      [other.id, station.id, zoneCodes[3]],
    );
    expect(await isReviewed()).toBe(false);
    expect(await isReviewed(other.id)).toBe(false);
  });

  it("is kept when the same rows are inserted again with on conflict do nothing", async () => {
    await reviewedList();
    await add(list);
    expect(await isReviewed()).toBe(true);
    expect(await area()).toEqual(list);
  });

  it("is dropped by moving the station or changing its zone, and kept by other updates", async () => {
    await reviewedList();
    await db.query(
      `update public.stations set bankfull_m = 99, name = name || '{"en": "renamed"}'::jsonb,
              point = point, zone_id = zone_id
        where id = $1`,
      [station.id],
    );
    expect(await isReviewed()).toBe(true);

    await db.query(
      `update public.stations set point = extensions.st_translate(point, 0.001, 0) where id = $1`,
      [station.id],
    );
    expect(await isReviewed()).toBe(false);

    await review();
    await db.query(
      `update public.stations set zone_id =
         (select id from public.warning_zones where id <> $2 order by id limit 1)
        where id = $1`,
      [station.id, station.zone_id],
    );
    expect(await isReviewed()).toBe(false);

    await review();
    await db.query("update public.stations set zone_id = null where id = $1", [station.id]);
    expect(await isReviewed()).toBe(false);
  });

  it("is dropped by a move made by an admin through the API", async () => {
    await reviewedList();
    await as(db, { uid: w.admin });
    await db.query("update public.stations set zone_id = null where id = $1", [station.id]);
    expect(await isReviewed()).toBe(false);
  });
});

describe("the admin functions", () => {
  type Row = {
    station_id: string;
    code: string;
    armed: boolean;
    reviewed_at: Date | null;
    zone_wide: boolean;
    tambons: { code: string; name_th: string; name_en: string; reason: string }[];
  };

  it("are for admins only, and marking is audited", async () => {
    await add(list);
    for (const caller of ["anon" as const, { uid: w.requester }, { uid: w.yalaRescue.user }]) {
      await as(db, caller);
      expect(await expectDenied(db, "select * from public.admin_gauge_areas()")).toBe("42501");
      expect(
        await expectDenied(db, "select public.admin_review_gauge_area($1, true)", [station.id]),
      ).toBe("42501");
      expect(
        await expectDenied(db, "select public.admin_review_gauge_area($1, false)", [station.id]),
      ).toBe("42501");
    }
    await review();
    await review(false);
    const log = await rows<{ action: string; actor: string; entity: string; entity_id: string }>(
      db,
      `select action, actor, entity, entity_id from public.audit_log
        where action like 'gauge_area_%' order by id`,
    );
    expect(log).toEqual(
      ["gauge_area_reviewed", "gauge_area_review_removed"].map((action) => ({
        action,
        actor: w.admin,
        entity: "stations",
        entity_id: station.id,
      })),
    );
  });

  it("refuses to mark a gauge with no tambons", async () => {
    await as(db, { uid: w.admin });
    expect(
      await expectDenied(db, "select public.admin_review_gauge_area($1, true)", [station.id]),
    ).toBe("23514");
    await asOwner(db);
    expect(await rows(db, "select 1 from public.gauge_area_reviews")).toHaveLength(0);
    expect(
      await rows(db, "select 1 from public.audit_log where action like 'gauge_area_%'"),
    ).toHaveLength(0);
  });

  it("marks only the list the page showed, in any order", async () => {
    await add(list);
    const mark = "select public.admin_review_gauge_area($1, true, $2)";
    await as(db, { uid: w.admin });
    for (const shown of [null, [], [list[0]], [...list, zoneCodes[2]], [list[0], zoneCodes[2]]]) {
      expect(await expectDenied(db, mark, [station.id, shown])).toBe("23514");
    }
    expect(await rows(db, "select 1 from public.gauge_area_reviews")).toHaveLength(0);
    await db.query(mark, [station.id, [...list].reverse()]);
    expect(await rows(db, "select 1 from public.gauge_area_reviews")).toHaveLength(1);
    // Removing the mark only widens the area, so a stale page may do it.
    await db.query("select public.admin_review_gauge_area($1, false)", [station.id]);
    expect(await rows(db, "select 1 from public.gauge_area_reviews")).toHaveLength(0);
  });

  it("lists every gauge with a zone, with its proposed tambons and whether it is zone-wide", async () => {
    await add(list);
    await add(list, other.id);
    await db.query("delete from public.auto_alarm_gauges");
    await db.query("insert into public.auto_alarm_gauges (station_id, enabled) values ($1, true)", [
      station.id,
    ]);
    await review();
    const names = await rows<{ code: string; name_th: string; name_en: string }>(
      db,
      "select code, name_th, name_en from public.tambons where code = any($1) order by code",
      [list],
    );
    const tambons = names.map((n) => ({ ...n, reason: "path" }));

    await as(db, { uid: w.admin });
    const all = await rows<Row>(db, "select * from public.admin_gauge_areas()");
    await asOwner(db);
    const zoned = await rows<{ id: string }>(
      db,
      "select id from public.stations where zone_id is not null",
    );
    expect(all.map((r) => r.station_id).sort()).toEqual(zoned.map((r) => r.id).sort());

    const mine = all.find((r) => r.station_id === station.id)!;
    expect(mine).toMatchObject({ code: station.code, armed: true, zone_wide: false, tambons });
    expect(mine.reviewed_at).toBeInstanceOf(Date);

    // Proposed but not reviewed: the list is shown, and the alarm still warns the zone.
    const theirs = all.find((r) => r.station_id === other.id)!;
    expect(theirs).toMatchObject({ armed: false, zone_wide: true, reviewed_at: null, tambons });

    const bare = all.find((r) => r.station_id !== station.id && r.station_id !== other.id)!;
    expect(bare).toMatchObject({ zone_wide: true, reviewed_at: null, tambons: [] });
  });
});

describe("a list with no 'path' row", () => {
  const addManual = () =>
    db.query(
      "insert into public.gauge_tambons (station_id, tambon_code, reason) values ($1, $2, 'manual')",
      [station.id, list[0]],
    );

  it("cannot be marked reviewed", async () => {
    await addManual();
    await as(db, { uid: w.admin });
    expect(
      await expectDenied(db, "select public.admin_review_gauge_area($1, true, $2)", [
        station.id,
        [list[0]],
      ]),
    ).toBe("23514");
    expect(await area()).toEqual(zoneCodes);
  });

  it("never narrows the area, even with a mark already there", async () => {
    await addManual();
    await db.query("insert into public.gauge_area_reviews (station_id) values ($1)", [station.id]);
    expect(await isReviewed()).toBe(false);
    expect(await area()).toEqual(zoneCodes);
  });

  it("stops counting when its path rows are turned into manual ones", async () => {
    await reviewedList();
    await db.query("update public.gauge_tambons set reason = 'manual'");
    expect(await isReviewed()).toBe(false);
    expect(await area()).toEqual(zoneCodes);
  });
});
