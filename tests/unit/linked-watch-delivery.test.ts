// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The server's half of the linked precautionary Watch: it asks for what the linked Watch owes
 * beside what the alarm owes, and neither can lose the other. Nothing here leaves the machine:
 * the database, web push and LINE are all stand-ins.
 */
type Answer = { data: unknown; error: unknown };
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let answers: Record<string, Answer> = {};
const sendNotification = vi.fn();

vi.mock("web-push", () => ({
  default: { setVapidDetails: vi.fn(), sendNotification },
}));
vi.mock("@/lib/supabase/public", () => ({
  NO_STORE: "no-store",
  createPublicClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return answers[fn] ?? { data: [], error: null };
    },
  }),
}));

const ok = (data: unknown): Answer => ({ data, error: null });
const missing: Answer = { data: null, error: { code: "PGRST202" } };

const pushRow = (name: string, id: string) => ({
  kind: "alert",
  endpoint: `https://fcm.googleapis.com/${name}`,
  keys: { p256dh: "k", auth: "a" },
  locale: "en",
  data: { id, level: "watch", messages: { th: "ข้อความ", en: "Words" }, drill: false },
});
const lineRow = (id: string, user: string) => ({
  alert_id: id,
  level: "watch",
  messages: { th: "ข้อความ", en: "Words" },
  template_messages: null,
  next_update_at: "2026-12-27T06:00:00Z",
  tambons: 4,
  line_user_id: user,
  locale: "en",
  placeless: false,
});

const lineSent: { to: string[] }[] = [];

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  lineSent.length = 0;
  answers = {};
  sendNotification.mockReset();
  vi.stubEnv("VAPID_PRIVATE_KEY", "test-private-key");
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "test-public-key");
  vi.stubEnv("CONTACT_EMAIL", "test@example.invalid");
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    if (String(url).endsWith("/message/multicast")) lineSent.push(JSON.parse(init!.body!));
    return new Response("{}", { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const sentTo = () => sendNotification.mock.calls.map((c) => c[0].endpoint).sort();

describe("web push", () => {
  beforeEach(() => vi.stubEnv("LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", ""));

  const tick = async () => (await import("@/lib/push-server")).runPushTick();

  it("sends what the linked Watch owes beside what the alarm owes", async () => {
    answers = {
      auto_alarm_push_due: ok([pushRow("zone", "a1")]),
      linked_watch_push_due: ok([pushRow("linked", "a2")]),
    };
    expect(await tick()).toMatchObject({ sent: 2, failed: 0 });
    expect(sentTo()).toEqual([
      "https://fcm.googleapis.com/linked",
      "https://fcm.googleapis.com/zone",
    ]);
    const asked = calls.find((c) => c.fn === "linked_watch_push_due")!;
    expect(asked.args.p_token).toMatch(/^[0-9a-f]{64}$/);
    const payload = JSON.parse(sendNotification.mock.calls[0]![1]);
    expect(payload).toMatchObject({ kind: "alert", level: "watch" });
  });

  it("still sends the alarm's own where the linked migration is not applied", async () => {
    answers = {
      auto_alarm_push_due: ok([pushRow("zone", "a1")]),
      linked_watch_push_due: missing,
    };
    expect(await tick()).toMatchObject({ sent: 1, failed: 0 });
  });

  it("still sends the linked Watch when the alarm's own question fails", async () => {
    answers = {
      auto_alarm_push_due: missing,
      linked_watch_push_due: ok([pushRow("linked", "a2")]),
    };
    expect(await tick()).toMatchObject({ sent: 1, failed: 0 });
  });
});

describe("LINE", () => {
  beforeEach(() => vi.stubEnv("LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "test-line-token"));

  const tick = async () => (await import("@/lib/line-server")).lineAutoAlertTick();
  const recorded = () =>
    calls.filter((c) => c.fn.endsWith("_sent")).map((c) => [c.fn, c.args.p_alert]);

  it("sends both, and records each through its own function", async () => {
    answers = {
      line_auto_alert_due: ok([lineRow("a1", "U-zone")]),
      linked_watch_line_due: ok([lineRow("a2", "U-linked")]),
    };
    expect(await tick()).toEqual({ sent: 2, failed: 0, alerts: 2 });
    expect(lineSent.map((m) => m.to)).toEqual([["U-zone"], ["U-linked"]]);
    expect(recorded()).toEqual([
      ["line_auto_alert_sent", "a1"],
      ["linked_watch_line_sent", "a2"],
    ]);
  });

  it("sends the linked Watch even when the alarm's own question is refused", async () => {
    answers = {
      line_auto_alert_due: { data: null, error: { code: "42501" } },
      linked_watch_line_due: ok([lineRow("a2", "U-linked")]),
    };
    expect(await tick()).toEqual({ sent: 1, failed: 0, alerts: 1 });
  });

  it("is unchanged where the linked migration is not applied", async () => {
    answers = {
      line_auto_alert_due: ok([lineRow("a1", "U-zone")]),
      linked_watch_line_due: missing,
    };
    expect(await tick()).toEqual({ sent: 1, failed: 0, alerts: 1 });
    expect(recorded()).toEqual([["line_auto_alert_sent", "a1"]]);
  });

  it("says it is not set up only when neither question can be asked", async () => {
    answers = { line_auto_alert_due: missing, linked_watch_line_due: missing };
    expect(await tick()).toEqual({ skipped: "not_set_up" });
  });
});
