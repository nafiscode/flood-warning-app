/**
 * An admin cancelling an open SOS at any time (owner, 29 Nov 2026), for a request that comes from
 * outside the four provinces or cannot be acted on. What is checked: only an admin can; a fresh
 * case can be cancelled (no 72-hour wait); a reason is required; the case is closed, kept, and
 * written to its history and audit_log; a case a unit holds or a closed case is refused; and
 * Reopen undoes it. Each test runs in a transaction that is rolled back.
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
});
afterEach(async () => {
  await db.query("rollback");
});

const status = async (id: string) => {
  await asOwner(db);
  return (
    await rows<{ status: string; closed_at: string | null }>(
      db,
      "select status, closed_at from sos_requests where id = $1",
      [id],
    )
  )[0]!;
};

describe("cancelling an open case", () => {
  it("closes a fresh case at once, keeps it, and writes the reason to its history and the audit log", async () => {
    await as(db, { uid: w.admin });
    await db.query("select admin_sos_cancel($1, 'sent from outside the four provinces')", [
      w.yalaSos,
    ]);
    const after = await status(w.yalaSos);
    expect(after.status).toBe("dismissed");
    expect(after.closed_at).not.toBe(null);
    await asOwner(db);
    const ev = await rows<{ note: string }>(
      db,
      "select note from sos_events where sos_id = $1 and event = 'cancelled_by_admin'",
      [w.yalaSos],
    );
    expect(ev[0]!.note).toBe("sent from outside the four provinces");
    const log = await rows<{ n: string }>(
      db,
      "select count(*) as n from audit_log where action = 'cancel_sos' and entity_id = $1 and actor = $2",
      [w.yalaSos, w.admin],
    );
    expect(Number(log[0]!.n)).toBe(1);
  });

  it("needs a reason", async () => {
    await as(db, { uid: w.admin });
    expect(await expectDenied(db, "select admin_sos_cancel($1, '  ')", [w.yalaSos])).toBe("23514");
    expect((await status(w.yalaSos)).status).toBe("received");
  });

  it("refuses a case a unit holds, and a closed case", async () => {
    await asOwner(db);
    await db.query("insert into sos_claims (sos_id, unit_id) values ($1, $2)", [
      w.yalaSos,
      w.yalaRescue.id,
    ]);
    await db.query("update sos_requests set status = 'rescued', closed_at = now() where id = $1", [
      w.songkhlaSos,
    ]);
    await as(db, { uid: w.admin });
    expect(await expectDenied(db, "select admin_sos_cancel($1, 'held')", [w.yalaSos])).toBe(
      "23514",
    );
    expect(await expectDenied(db, "select admin_sos_cancel($1, 'closed')", [w.songkhlaSos])).toBe(
      "23514",
    );
    expect((await status(w.yalaSos)).status).toBe("received");
  });

  it("can be reopened, and reopening still undoes an obsolete clearing", async () => {
    await as(db, { uid: w.admin });
    await db.query("select admin_sos_cancel($1, 'test')", [w.yalaSos]);
    await db.query("select admin_sos_reopen($1)", [w.yalaSos]);
    expect((await status(w.yalaSos)).status).toBe("received");
    // A case not closed by an admin is still not reopenable.
    await asOwner(db);
    await db.query("update sos_requests set status = 'rescued', closed_at = now() where id = $1", [
      w.songkhlaSos,
    ]);
    await as(db, { uid: w.admin });
    expect(await expectDenied(db, "select admin_sos_reopen($1)", [w.songkhlaSos])).toBe("23514");
  });
});

describe("who may do this", () => {
  it("is for admins only", async () => {
    for (const caller of [w.requester, w.otherUser, w.yalaRescue.user, "anon" as const]) {
      await as(db, caller === "anon" ? "anon" : { uid: caller as string });
      const code = await expectDenied(db, `select admin_sos_cancel('${w.yalaSos}', 'no')`);
      expect(["42501"], String(caller)).toContain(code);
    }
    expect((await status(w.yalaSos)).status).toBe("received");
  });
});
