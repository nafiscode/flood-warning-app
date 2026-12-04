/**
 * A flood report an admin has accepted shows on the public map as a mark (the owner, 4 Dec 2026).
 *
 * What these tests are really guarding:
 *  - a mark exists only for a report an admin APPROVED, and only while it stands;
 *  - it is drawn at the centre of its hexagon, never at the point the reporter sent, and carries
 *    no reporter, no text and no exact point (safety rule 6);
 *  - everyone may read the marks, a visitor included; nobody can read a report's own point from
 *    them;
 *  - the reporter's own list says what an admin has decided and where the map should open.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;

type Mark = {
  lat: number;
  lon: number;
  tambon: string;
  reports: number;
  deepest: string;
  latest: Date;
};

const add = async (who: string, depth: string, status = "pending", age = "10 minutes") =>
  (
    await rows<{ id: string }>(
      db,
      `insert into reports (reporter_id, point, tambon, depth_ref, text, moderation_status, created_at)
       values ($1, extensions.st_geomfromtext($2, 4326), $3, $4::depth_ref, 'my street, house 12',
               $5::moderation_status, now() - $6::interval)
       returning id`,
      [who, w.yalaPoint, w.yala1, depth, status, age],
    )
  )[0]!.id;

const marks = async () => {
  await as(db, "anon");
  const out = await rows<Mark>(db, "select * from approved_report_marks()");
  await asOwner(db);
  return out;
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
  // Start from nothing: the fixture has a report of its own, and the dev database may have more.
  await db.query("delete from reports");
});
afterEach(async () => {
  await db.query("rollback");
});

describe("which reports become a mark", () => {
  it("nothing until an admin has approved the report", async () => {
    await add(w.requester, "knee", "pending");
    expect(await marks()).toEqual([]);
  });

  it("an approved report is one mark, even from one person alone", async () => {
    await add(w.requester, "knee", "approved");
    const all = await marks();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ tambon: w.yala1, reports: 1, deepest: "knee" });
  });

  it("a hidden, a dry, an ended and an old report make no mark", async () => {
    await add(w.requester, "roof", "hidden");
    await add(w.requester, "dry", "approved");
    const gone = await add(w.otherUser, "waist", "approved");
    await db.query("update reports set ended_at = now() where id = $1", [gone]);
    await add(w.otherUser, "chest", "approved", "80 hours");
    expect(await marks()).toEqual([]);
  });

  it("hiding an approved report takes its mark down", async () => {
    const id = await add(w.requester, "knee", "approved");
    expect(await marks()).toHaveLength(1);
    await db.query("update reports set moderation_status = 'hidden' where id = $1", [id]);
    expect(await marks()).toEqual([]);
  });

  it("two approved reports in one hexagon are one mark with a count", async () => {
    await add(w.requester, "knee", "approved");
    await add(w.otherUser, "waist", "approved");
    const all = await marks();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ reports: 2, deepest: "waist" });
  });
});

describe("what a mark gives away", () => {
  it("is the hexagon's centre, not the point sent, and names nobody", async () => {
    await add(w.requester, "knee", "approved");
    const all = await marks();
    const mark = all[0]!;
    const text = JSON.stringify(all);
    expect(text).not.toContain(w.requester);
    expect(text).not.toContain("house 12");
    expect(Object.keys(mark).sort()).toEqual(
      ["deepest", "latest", "lat", "lon", "reports", "tambon"].sort(),
    );
    // The centre of a hexagon with 600 m sides is within 600 m of any point of it, and is only
    // the reporter's own point by a one-in-a-million chance.
    const [{ metres, same } = { metres: NaN, same: true }] = await rows<{ metres: number; same: boolean }>(
      db,
      `select extensions.st_distance(
                extensions.st_transform(extensions.st_geomfromtext($1, 4326), 32647),
                extensions.st_transform(extensions.st_setsrid(extensions.st_makepoint($3, $2), 4326), 32647)
              ) as metres,
              (extensions.st_x(extensions.st_geomfromtext($1, 4326)) = $3
               and extensions.st_y(extensions.st_geomfromtext($1, 4326)) = $2) as same`,
      [w.yalaPoint, mark.lat, mark.lon],
    );
    expect(metres).toBeLessThanOrEqual(600);
    expect(same).toBe(false);
    // The time is cut to the hour.
    expect(mark.latest.getUTCMinutes()).toBe(0);
  });

  it("a visitor and a signed-in resident may both read the marks", async () => {
    await add(w.requester, "knee", "approved");
    await as(db, "anon");
    expect(await rows(db, "select * from approved_report_marks()")).toHaveLength(1);
    await as(db, { uid: w.otherUser });
    expect(await rows(db, "select * from approved_report_marks()")).toHaveLength(1);
  });

  it("the helper that finds the centre is not callable from outside", async () => {
    await as(db, "anon");
    await expectDenied(db, "select report_hex_centre(extensions.st_geomfromtext($1, 4326))", [
      w.yalaPoint,
    ]);
    await as(db, { uid: w.requester });
    await expectDenied(db, "select report_hex_centre(extensions.st_geomfromtext($1, 4326))", [
      w.yalaPoint,
    ]);
  });
});

describe("the reporter's own list", () => {
  it("says what an admin has decided and where the map opens, never their own point", async () => {
    const pending = await add(w.requester, "knee", "pending");
    const approved = await add(w.requester, "waist", "approved", "20 minutes");
    await as(db, { uid: w.requester });
    const list = await rows<{
      id: string;
      moderation: string;
      mark_lat: number;
      mark_lon: number;
    }>(db, "select * from my_flood_reports()");
    expect(list).toHaveLength(2);
    const byId = new Map(list.map((r) => [r.id, r]));
    expect(byId.get(pending)!.moderation).toBe("pending");
    expect(byId.get(approved)!.moderation).toBe("approved");
    // Same hexagon, same centre, as the mark everybody sees.
    expect(byId.get(approved)!.mark_lat).toBeCloseTo(
      (await marks())[0]!.lat,
      6,
    );
    expect(Object.keys(list[0]!)).not.toContain("point");
    expect(JSON.stringify(list)).not.toContain("house 12");
  });
});
