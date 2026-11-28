/**
 * `map_places()` (a10_map_places_one_call, 29 Nov 2026): the public map's safe places in one call.
 * It replaces a paged read that worked out two computed fields row by row, so the first thing to
 * hold is that it says exactly what those fields say. It must also show a visitor no more than the
 * table's own policy does (it runs as the caller), and be open to the public like the read it
 * replaces.
 *
 * Meant for CI on a fresh database; the laptop does not run the RLS suite against jaga-dev.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;

beforeAll(async () => {
  db = await connect();
});
afterAll(async () => {
  await db?.end();
});
beforeEach(async () => {
  await db.query("begin");
  w = await buildWorld(db);
  // Only this test's own places count; the transaction is rolled back afterwards.
  await db.query("delete from safe_places");
});
afterEach(async () => {
  await db.query("rollback");
});

async function addPlace(
  name: string,
  tambon: string | null,
  extra: { status?: string; verification?: string; suitable?: string; checked?: boolean } = {},
) {
  await asOwner(db);
  await db.query(
    `insert into safe_places (name, type, point, tambon, capacity, status, verification_status,
                              suitable_for, checked_at, checked_source)
     select $1::jsonb, 'shelter', extensions.st_pointonsurface(t.geom), $2, 80,
            $3::safe_place_status, $4::verification_status, $5::hazard_type[],
            case when $6 then now() - interval '3 hours' end,
            case when $6 then 'admin'::place_check_source end
       from (select geom from tambons where code = coalesce($2, (select min(code) from tambons))) t`,
    [
      JSON.stringify({ th: name, en: name }),
      tambon,
      extra.status ?? "open",
      extra.verification ?? "verified",
      extra.suitable ?? "{flood}",
      extra.checked ?? false,
    ],
  );
}

const one = async <T>(sql: string, params: unknown[] = []) => (await rows<T>(db, sql, params))[0]!;
const firstTambon = async () =>
  (await one<{ code: string }>("select code from tambons order by code limit 1")).code;
const mapPlaces = async <T>() => (await one<{ j: T }>("select public.map_places() j")).j;

const names = (list: { name: { th: string } }[]) => list.map((p) => p.name.th).sort();

describe("map_places", () => {
  it("lists the open flood places and leaves out closed, rejected and non-flood ones", async () => {
    const code = await firstTambon();
    await addPlace("open one", code);
    await addPlace("closed one", code, { status: "closed" });
    await addPlace("rejected one", code, { verification: "rejected" });
    await addPlace("not for floods", code, { suitable: "{}" });
    await as(db, "anon");
    const j = await mapPlaces<{ name: { th: string } }[]>();
    expect(names(j)).toEqual(["open one"]);
  });

  it("gives an empty list, not null, when there are no places", async () => {
    await as(db, "anon");
    const j = await mapPlaces<unknown[]>();
    expect(j).toEqual([]);
  });

  it("is open to a visitor and to a signed-in user", async () => {
    for (const who of ["anon", { uid: w.requester }] as const) {
      await as(db, who);
      await expect(db.query("select public.map_places()")).resolves.toBeDefined();
    }
  });

  it("says what the computed fields said: the check-due time and the residents' word", async () => {
    const code = await firstTambon();
    await addPlace("checked", code, { checked: true });
    await addPlace("never checked", code);
    await addPlace("no tambon", null, { checked: true });
    await as(db, "anon");
    const j =
      await mapPlaces<{ id: string; check_due_at: string | null; residents_said: unknown }[]>();
    expect(j).toHaveLength(3);
    for (const p of j) {
      const old = await one<{ due: string | null; said: unknown }>(
        `select to_jsonb(public.check_due_at(sp)) #>> '{}' due, public.residents_said(sp) said
           from safe_places sp where sp.id = $1`,
        [p.id],
      );
      expect(p.check_due_at === null ? null : Date.parse(p.check_due_at)).toBe(
        old.due === null ? null : Date.parse(old.due),
      );
      expect(p.residents_said).toEqual(old.said);
    }
    expect(j.filter((p) => p.check_due_at !== null)).toHaveLength(2);
  });

  it("carries the point as lon and lat, as the old read's point did", async () => {
    const code = await firstTambon();
    await addPlace("pointed", code);
    await as(db, "anon");
    const j = await mapPlaces<{ id: string; lon: number; lat: number }[]>();
    const pt = await one<{ lon: number; lat: number }>(
      "select extensions.st_x(point) lon, extensions.st_y(point) lat from safe_places where id = $1",
      [j[0]!.id],
    );
    expect(j[0]!.lon).toBeCloseTo(pt.lon, 9);
    expect(j[0]!.lat).toBeCloseTo(pt.lat, 9);
  });
});
