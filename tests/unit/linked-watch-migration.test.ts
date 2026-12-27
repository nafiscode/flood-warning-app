// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guard rails on the linked precautionary Watch's migration that can be checked without a
 * database. They do not show that the SQL runs or behaves: tests/rls/linked-watch.test.ts does
 * that, against a real one.
 */
const FILE = "20261227120000_a8_linked_watch.sql";
const raw = () => readFileSync(`supabase/migrations/${FILE}`, "utf8");
/** The statements without their comments, lower-cased. */
const sql = () =>
  raw()
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--.*$/gm, "")
    .toLowerCase();

const TEMPLATE = "linked_watch_sai_buri";
/** The `$xx$...$xx$` strings of the template's words, by tag. */
const words = (tag: string) => raw().split(`$${tag}$`)[1] ?? "";

describe("the migration only adds", () => {
  it("replaces, alters and drops nothing that already exists", () => {
    expect(sql()).not.toMatch(/create\s+or\s+replace/);
    expect(sql()).not.toMatch(/\bdrop\s+(function|table|policy|constraint|index|type)\b/);
    for (const [, table] of sql().matchAll(/alter\s+table\s+public\.(\w+)/g)) {
      expect(table).toMatch(/^linked_watch_/);
    }
    for (const [, fn] of sql().matchAll(/create\s+function\s+public\.(\w+)/g)) {
      expect(fn).toMatch(/linked_watch/);
    }
  });

  it("writes to no zone, gauge, threshold, follower or profile", () => {
    for (const table of [
      "warning_zones",
      "warning_zone_tambons",
      "stations",
      "gauge_levels",
      "thresholds",
      "auto_alarm_gauges",
      "auto_alarm_events",
      "push_subscriptions",
      "saved_places",
      "profiles",
      "tambons",
    ]) {
      expect(sql()).not.toMatch(
        new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${table}\\b`),
      );
    }
  });

  it("cannot deadlock a person's publish: table first, and no waiting for the row", () => {
    const body = sql();
    const table = body.indexOf("lock table public.alerts in share row exclusive mode");
    const row = body.indexOf("for update nowait");
    expect(table).toBeGreaterThan(-1);
    expect(row).toBeGreaterThan(table);
    expect(body).toMatch(/when\s+lock_not_available\s+then\s+return\s+'busy'/);
  });

  it("drops what was owed when switched off", () => {
    expect(sql()).toMatch(
      /update\s+public\.linked_watch_outbox\s+set\s+claimed_at\s*=\s*now\(\)\s+where/,
    );
  });

  it("has a version number of its own", () => {
    const versions = readdirSync("supabase/migrations").map((f) => f.slice(0, 14));
    expect(versions.filter((v) => v === FILE.slice(0, 14))).toHaveLength(1);
  });
});

describe("what it may publish", () => {
  it("ships switched off, and publishes nothing while being applied", () => {
    expect(raw()).toContain(`'{"enabled": false, "armed_since": null}'`);
    // The only call outside a function body is the cron job's, held as text.
    expect(sql()).not.toMatch(/^select\s+public\.(linked_watch|admin_)/m);
  });

  it("names exactly the four tambons of Mai Kaen district", () => {
    const codes = [...new Set(sql().match(/'\d{6}'/g))].sort();
    expect(codes).toEqual(["'940801'", "'940802'", "'940803'", "'940804'"]);
  });

  it("inserts an alert in one place only, and only at Watch", () => {
    const inserts = sql().match(/insert\s+into\s+public\.alerts\s*\([\s\S]*?returning/g) ?? [];
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toContain("'watch'");
    expect(inserts[0]).not.toMatch(/'(warning|evacuate|return)'/);
    expect(sql()).toMatch(/values\s*\(\s*'linked_watch_sai_buri',\s*'watch'/);
  });
});

describe("its words", () => {
  it.each([
    [
      "th",
      ["{area}", "ไว้ก่อน", "ลุ่มต่ำ", "คลอง", "แม่น้ำสายบุรี", "ยังไม่ยืนยัน", "1784", "1669"],
    ],
    [
      "ms",
      [
        "{area}",
        "langkah awal",
        "kawasan rendah",
        "terusan",
        "Sungai Saiburi",
        "belum disahkan",
        "1784",
        "1669",
      ],
    ],
    [
      "en",
      [
        "{area}",
        "Precautionary",
        "low-lying",
        "canals",
        "Sai Buri River",
        "not confirmed",
        "1784",
        "1669",
      ],
    ],
  ])("in %s say precaution, place and what is not known", (lang, needed) => {
    const message = words(`msg_${lang}`);
    for (const piece of needed) expect(message).toContain(piece);
    expect(words(`why_${lang}`).length).toBeGreaterThan(20);
  });

  it("never asks anyone to evacuate, and never says it is safe", () => {
    const all = ["th", "ms", "en"].flatMap((l) => [words(`msg_${l}`), words(`why_${l}`)]).join(" ");
    expect(all).not.toMatch(/อพยพ|ปลอดภัยแล้ว|กลับบ้าน/);
    expect(all).not.toMatch(/\bpindah\b|sudah selamat|balik rumah/i);
    expect(all).not.toMatch(/\bevacuat|all[- ]clear|safe to return|no risk/i);
    expect(raw()).toContain(TEMPLATE);
  });
});

describe("the ground it assumes", () => {
  it("no seeded warning zone or dam area contains any of the four", () => {
    // An area holding one would treat the linked Watch as its own Watch already in force.
    let statements = 0;
    for (const file of readdirSync("supabase/seed")) {
      const text = readFileSync(`supabase/seed/${file}`, "utf8");
      for (const [statement] of text.matchAll(
        /insert into public\.(warning_zone_tambons|dam_tambons)\b[\s\S]*?;/gi,
      )) {
        statements++;
        expect(statement, file).not.toMatch(/'94080[1-4]'/);
      }
    }
    expect(statements).toBeGreaterThan(0);
  });
});
