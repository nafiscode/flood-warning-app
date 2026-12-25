/**
 * admin_correct_alert_reason(): only an admin, only a real flood Watch in force, only the reason,
 * never over a newer text, always logged, and nothing sent.
 *
 * Run on a throwaway database (CI). The last test creates a trigger inside its rolled-back
 * transaction, which locks `alerts` against writes until the rollback.
 */
import type { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, asOwner, connect, expectDenied, rows } from "./db";
import { buildWorld, type World } from "./fixtures";

let db: Client;
let w: World;
let tpl: Record<string, string>;

const soon = () => new Date(Date.now() + 3 * 3_600_000).toISOString();
const CALL = "select admin_correct_alert_reason($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
const NEW = [
  "เหตุผลใหม่ เป็นการคาดการณ์ ไม่ใช่การตรวจวัด",
  "Sebab baharu: ini ramalan, bukan cerapan.",
  "New reason: a forecast, not an observation.",
  "Example agency",
  "https://example.invalid/forecast",
  "The stored reason no longer matches the readings.",
];

type Row = Record<string, unknown> & { reason: string; messages: Record<string, string> };

async function read(id: string): Promise<Row> {
  await asOwner(db);
  return (await rows<Row>(db, "select * from alerts where id = $1", [id]))[0]!;
}

async function publish(template = "flood_watch", drill = false, supersedes: string | null = null) {
  await as(db, { uid: w.admin });
  const r = await rows<{ id: string }>(
    db,
    "select admin_publish_alert($1, $2, $3, p_drill => $4, p_supersedes => $5) as id",
    [tpl[template], [w.yala1, w.yala2], soon(), drill, supersedes],
  );
  return r[0]!.id;
}

async function args(id: string): Promise<unknown[]> {
  const a = await read(id);
  return [id, a.reason, a.messages.reason_ms, a.messages.reason_en, ...NEW];
}

/** Everything that would show a message had been queued or handed out. */
async function dispatched() {
  await asOwner(db);
  return (
    await rows(
      db,
      `select (select count(*) from alerts) as alerts,
              (select count(*) from alert_deliveries) as deliveries,
              (select count(*) from auto_alarm_pushed) as pushed,
              (select count(*) from audit_log
                where action in ('push_targets', 'line_targets', 'alert_published')) as handed_out`,
    )
  )[0];
}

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
  tpl = Object.fromEntries(
    (await rows<{ code: string; id: string }>(db, "select code, id from alert_templates")).map(
      (r) => [r.code, r.id],
    ),
  );
});
afterEach(async () => {
  await db.query("rollback");
});

describe("correcting a Watch's reason", () => {
  it("is refused to everyone but admins", async () => {
    const id = await publish();
    const call = await args(id);
    for (const caller of ["anon", { uid: w.requester }, { uid: w.yalaRescue.user }] as const) {
      await as(db, caller);
      expect(await expectDenied(db, CALL, call)).toBe("42501");
    }
  });

  it("changes the reason and nothing else, sends nothing, and logs old and new", async () => {
    const id = await publish();
    const before = await read(id);
    const tambons = "select tambon from alert_tambons where alert_id = $1 order by tambon";
    const areaBefore = await rows(db, tambons, [id]);
    const sentBefore = await dispatched();

    const call = await args(id);
    await as(db, { uid: w.admin });
    await db.query(CALL, call);

    const after = await read(id);
    expect(after).toEqual({
      ...before,
      reason: NEW[0],
      messages: {
        ...before.messages,
        reason_ms: NEW[1],
        reason_en: NEW[2],
        reason_corrected_at: expect.stringMatching(/Z$/),
      },
    });
    expect(await rows(db, tambons, [id])).toEqual(areaBefore);
    expect(await dispatched()).toEqual(sentBefore);

    const log = await rows<{ actor: string; details: Record<string, unknown> }>(
      db,
      "select actor, details from audit_log where action = 'alert_reason_corrected' and entity_id = $1",
      [id],
    );
    expect(log).toEqual([
      {
        actor: w.admin,
        details: {
          old: {
            th: before.reason,
            ms: before.messages.reason_ms,
            en: before.messages.reason_en,
          },
          new: { th: NEW[0], ms: NEW[1], en: NEW[2] },
          source_name: NEW[3],
          source_url: NEW[4],
          justification: NEW[5],
        },
      },
    ]);

    await as(db, "anon");
    const [shown] = await rows<Row>(db, "select * from public_alert_status() where alert_id = $1", [
      id,
    ]);
    expect(shown!.reason).toBe(NEW[0]);
  });

  it("refuses a screen that is out of date, in any language", async () => {
    const id = await publish();
    const call = await args(id);
    await as(db, { uid: w.admin });
    for (const i of [1, 2, 3]) {
      const stale = [...call];
      stale[i] = "what an older screen showed";
      expect(await expectDenied(db, CALL, stale)).toBe("55000");
    }
    await db.query(CALL, call);
    expect(await expectDenied(db, CALL, call)).toBe("55000");
  });

  it("refuses bad text and addresses", async () => {
    const id = await publish();
    const call = await args(id);
    await as(db, { uid: w.admin });
    for (const [i, bad] of [
      [4, "   "],
      [5, "short"],
      [6, "x".repeat(1001)],
      [6, "two\nlines of text"],
      [7, ""],
      [8, "http://example.invalid/"],
      [8, "https://user@example.invalid/"],
      [9, null],
    ] as const) {
      const wrong: unknown[] = [...call];
      wrong[i] = bad;
      expect(await expectDenied(db, CALL, wrong)).toBe("23514");
    }
  });

  it("refuses a drill, another level, and a cancelled or replaced alert", async () => {
    const drill = await publish("flood_watch", true);
    const warning = await publish("flood_warning");
    const cancelled = await publish();
    await db.query("select admin_cancel_alert($1, 'test')", [cancelled]);
    const replaced = await publish();
    await publish("flood_watch", false, replaced);
    for (const id of [drill, warning, cancelled, replaced]) {
      const call = await args(id);
      await as(db, { uid: w.admin });
      expect(await expectDenied(db, CALL, call)).toBe("P0002");
    }
  });

  it("keeps an automatic alert's triggering reading", async () => {
    const id = await publish();
    await asOwner(db);
    const record = "T.01 10.25 m (10.10 m) 24/12 18:45";
    await db.query(
      `update alerts set reason = reason || ' ' || $2,
              signals_snapshot = '{"kind":"auto_alarm","gauge":"T.01"}' where id = $1`,
      [id, record],
    );
    const call = await args(id);
    await as(db, { uid: w.admin });
    await db.query(CALL, call);
    expect((await read(id)).messages.reason_trigger).toBe(record);
  });

  it("fails closed when the table has a trigger nobody has reviewed", async () => {
    const id = await publish();
    const call = await args(id);
    await asOwner(db);
    await db.query(
      "create function public.test_noop() returns trigger language plpgsql as 'begin return new; end'",
    );
    await db.query(
      "create trigger test_noop before update on public.alerts for each row execute function public.test_noop()",
    );
    await as(db, { uid: w.admin });
    expect(await expectDenied(db, CALL, call)).toBe("0A000");
  });
});
