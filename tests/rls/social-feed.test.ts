/**
 * The social flood feed (A20): only approved posts reach the public, through one function that
 * leaves out the review columns; only admins add and review; the YouTube key is unreadable to
 * every browser role. Each test runs in its own transaction and is rolled back.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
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
  await db.query("delete from social_posts");
});
afterEach(async () => {
  await db.query("rollback");
});

const SUMMARY = '{"th": "น้ำท่วมถนนในเมืองยะลา"}';

/** A post as the hourly search would leave it: pending, with the platform's own title. */
async function found(video: string, status = "pending"): Promise<string> {
  await asOwner(db);
  const [row] = await rows<{ id: string }>(
    db,
    `insert into social_posts (platform, url, external_id, title, provinces, summary, posted_at,
                               source, status)
     values ('youtube', 'https://www.youtube.com/watch?v=' || $1, $1, 'raw title', '{95}',
             case when $2 = 'approved' then $3::jsonb end, now() - interval '1 hour',
             'youtube_search', $2)
     returning id`,
    [video, status, SUMMARY],
  );
  return row!.id;
}

describe("the public feed", () => {
  it("a visitor sees approved posts only, without the raw title or who reviewed it", async () => {
    const ok = await found("aaaaaaaaaaa", "approved");
    await found("bbbbbbbbbbb", "pending");
    await found("ccccccccccc", "rejected");
    await as(db, "anon");
    const list = await rows<Record<string, unknown>>(db, "select * from public_social_feed()");
    expect(list.map((p) => p.id)).toEqual([ok]);
    expect(Object.keys(list[0]!)).not.toContain("title");
    expect(Object.keys(list[0]!)).not.toContain("reviewed_by");
    expect(Object.keys(list[0]!)).not.toContain("added_by");
  });

  it("a post older than the feed's window is no longer shown", async () => {
    const id = await found("ddddddddddd", "approved");
    await db.query("update social_posts set posted_at = now() - interval '8 days' where id = $1", [
      id,
    ]);
    await as(db, "anon");
    expect(await rows(db, "select * from public_social_feed()")).toEqual([]);
  });

  it("nobody but an admin reads the table itself", async () => {
    await found("eeeeeeeeeee");
    await as(db, "anon");
    expect(await rows(db, "select * from social_posts")).toEqual([]);
    await as(db, { uid: w.requester });
    expect(await rows(db, "select * from social_posts")).toEqual([]);
    await as(db, { uid: w.yalaRescue.user });
    expect(await rows(db, "select * from social_posts")).toEqual([]);
    await as(db, { uid: w.admin });
    expect(await rows(db, "select * from social_posts")).toHaveLength(1);
  });

  it("an approved post must carry a Thai summary and a province", async () => {
    await asOwner(db);
    await expectDenied(
      db,
      `insert into social_posts (platform, url, provinces, source, status)
       values ('youtube', 'https://youtu.be/x', '{95}', 'admin', 'approved')`,
    );
  });
});

describe("adding and reviewing", () => {
  it("an admin pastes a public link and it is approved at once", async () => {
    await as(db, { uid: w.admin });
    const [row] = await rows<{ id: string }>(
      db,
      `select admin_social_add('https://www.facebook.com/somepage/videos/123', $1::jsonb, '{94}')
         as id`,
      [SUMMARY],
    );
    await as(db, "anon");
    const list = await rows<{ id: string; platform: string }>(
      db,
      "select * from public_social_feed()",
    );
    expect(list).toEqual([expect.objectContaining({ id: row!.id, platform: "facebook" })]);
  });

  it("a link to any other site is refused", async () => {
    await as(db, { uid: w.admin });
    await expectDenied(
      db,
      `select admin_social_add('https://example.com/youtube.com', $1::jsonb, '{94}')`,
      [SUMMARY],
    );
  });

  it("only an admin may add or review", async () => {
    const id = await found("fffffffffff");
    for (const who of [w.requester, w.yalaRescue.user]) {
      await as(db, { uid: who });
      await expectDenied(
        db,
        `select admin_social_add('https://youtu.be/abcdefghijk', $1::jsonb, '{95}')`,
        [SUMMARY],
      );
      await expectDenied(db, "select admin_social_review($1, 'approved', $2::jsonb)", [
        id,
        SUMMARY,
      ]);
    }
    await as(db, "anon");
    await expectDenied(db, "select admin_social_review($1, 'approved', $2::jsonb)", [id, SUMMARY]);
    await expectDenied(
      db,
      "insert into social_posts (platform, url, source) values ('x', 'https://x.com/a', 'admin')",
    );
  });

  it("an admin approves a found video with their own summary, and it is logged", async () => {
    const id = await found("ggggggggggg");
    await as(db, { uid: w.admin });
    await db.query("select admin_social_review($1, 'approved', $2::jsonb)", [id, SUMMARY]);
    await asOwner(db);
    const log = await rows(
      db,
      "select 1 from audit_log where action = 'social_post_approved' and entity_id = $1",
      [id],
    );
    expect(log).toHaveLength(1);
    await as(db, "anon");
    expect(await rows(db, "select * from public_social_feed()")).toHaveLength(1);
  });

  it("approving without a Thai summary fails", async () => {
    const id = await found("hhhhhhhhhhh");
    await as(db, { uid: w.admin });
    await expectDenied(db, "select admin_social_review($1, 'approved')", [id]);
  });
});

describe("the key and the job", () => {
  it("no browser role reads the YouTube key or runs the search", async () => {
    await asOwner(db);
    await db.query(
      "insert into social_feed_key (youtube_key) values ('AIzaFakeKeyForTests_000000000000')",
    );
    for (const who of ["anon", { uid: w.admin }] as const) {
      await as(db, who);
      await expectDenied(db, "select * from social_feed_key");
      await expectDenied(db, "select social_youtube_fetch()");
    }
  });
});

describe("the text helpers", () => {
  it("know the four provinces by their Thai, English and Malay names", async () => {
    await asOwner(db);
    const [r] = await rows<{ a: string[]; b: string[]; c: boolean; d: boolean }>(
      db,
      `select social_provinces_in('น้ำท่วมหาดใหญ่ และ Sungai Kolok') as a,
              social_provinces_in('Bangkok traffic') as b,
              social_is_flood('banjir di Patani') as c,
              social_is_flood('bahasa Melayu') as d`,
    );
    expect(r!.a).toEqual(["90", "96"]);
    expect(r!.b).toEqual([]);
    expect(r!.c).toBe(true);
    expect(r!.d).toBe(false);
  });

  it("accept only the five platforms, by the link's own host", async () => {
    await asOwner(db);
    const [r] = await rows<Record<string, string | null>>(
      db,
      `select social_platform('https://youtu.be/abc') as a,
              social_platform('https://m.facebook.com/x') as b,
              social_platform('https://www.tiktok.com/@a/video/1') as c,
              social_platform('https://evil.com/?u=https://youtube.com') as d,
              social_platform('http://youtube.com/x') as e,
              social_platform('https://notyoutube.com/x') as f`,
    );
    expect(r).toEqual({ a: "youtube", b: "facebook", c: "tiktok", d: null, e: null, f: null });
  });
});
