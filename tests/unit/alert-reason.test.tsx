/**
 * Correcting the reason of a flood Watch: the form an admin uses, the server action it posts to,
 * and what the public then reads. Synthetic alerts only; no database, no network.
 */
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { correctAlertReason } from "@/app/[locale]/admin/alerts/actions";
import { AutoGaugeReview } from "@/components/admin/AutoGaugeReview";
import { ReasonCorrection } from "@/components/admin/ReasonCorrection";
import { PublicGaugeReason } from "@/components/alerts/PublicGaugeReason";
import { canCorrectReason, checkCorrection, residentsSeeGeneratedReason } from "@/lib/alert-reason";
import { triggerEvidence } from "@/lib/automatic-gauge-evidence";
import type { PublicAlert } from "@/lib/public-status";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  session: vi.fn(),
  push: vi.fn(),
  line: vi.fn(),
  after: vi.fn(),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: mocks.after,
}));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<object>()),
  getSessionProfile: mocks.session,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/push-server", () => ({ pushAlert: mocks.push }));
vi.mock("@/lib/line-server", () => ({ lineAlert: mocks.line }));

const ID = "00000000-0000-4000-8000-000000000001";
const NEW = {
  reasonTh: "กรมชลประทานคาดว่าน้ำอาจล้นตลิ่งวันที่ 29 ธ.ค. ขณะนี้ยังต่ำกว่าระดับเฝ้าระวัง",
  reasonMs: "RID meramalkan air mungkin melimpah pada 29 Dis. Paras kini di bawah tahap awas.",
  reasonEn:
    "RID forecasts possible overtopping on 29 Dec. The observed level is below the trigger.",
  sourceName: "Royal Irrigation Department",
  sourceUrl: "https://example.invalid/forecast",
  justification: "The stored reason no longer matches the observed readings.",
};

function form(changes: Record<string, string> = {}) {
  const data = new FormData();
  const all = {
    alert: ID,
    expectedTh: "old th\r\nsecond line",
    expectedMs: "old ms",
    expectedEn: "old en",
    confirm: "yes",
    ...NEW,
    ...changes,
  };
  for (const [k, v] of Object.entries(all)) data.set(k, v);
  return data;
}
const send = (data: FormData, locale = "en") =>
  correctAlertReason(locale, data).then(
    () => "no redirect",
    (e: Error) => e.message,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ role: "admin" });
  mocks.rpc.mockResolvedValue({ error: null });
});
afterEach(cleanup);

describe("the server action", () => {
  it("calls only the correction function, and sends nothing", async () => {
    expect(await send(form())).toBe("redirect:/en/admin/alerts?done=corrected");
    expect(mocks.rpc.mock.calls).toEqual([
      [
        "admin_correct_alert_reason",
        {
          p_alert: ID,
          p_expected_th: "old th\nsecond line",
          p_expected_ms: "old ms",
          p_expected_en: "old en",
          p_reason_th: NEW.reasonTh,
          p_reason_ms: NEW.reasonMs,
          p_reason_en: NEW.reasonEn,
          p_source_name: NEW.sourceName,
          p_source_url: NEW.sourceUrl,
          p_justification: NEW.justification,
        },
      ],
    ]);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.line).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it.each([null, { role: "user" }, { role: "authority" }])(
    "refuses %j before touching the database",
    async (session) => {
      mocks.session.mockResolvedValue(session);
      expect(await send(form())).toContain("error=save");
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it.each<Record<string, string>>([
    { alert: "not-an-id" },
    { confirm: "" },
    { reasonTh: "   " },
    { reasonMs: "short" },
    { reasonEn: "x".repeat(1001) },
    { sourceName: "" },
    { sourceUrl: "http://example.invalid/" },
    { sourceUrl: "javascript:alert(1)" },
    { sourceUrl: "https://user:pass@example.invalid/" },
    { justification: "because" },
  ])("refuses %j", async (change) => {
    expect(await send(form(change))).toContain("error=correction");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["P0002", "gone"],
    ["55000", "stale"],
    ["0A000", "blocked"],
    ["42501", "save"],
  ])("reports database refusal %s as %s", async (code, why) => {
    mocks.rpc.mockResolvedValue({ error: { code } });
    expect(await send(form())).toBe(`redirect:/en/admin/alerts?error=${why}`);
  });
});

describe("which alerts offer it", () => {
  const base = {
    hazard: "flood",
    level: "watch",
    drill: false,
    supersededBy: null,
    cancelledAt: null,
  } as const;
  it("only a real flood Watch in force", () => {
    expect(canCorrectReason(base)).toBe(true);
    for (const change of [
      { hazard: "landslide" },
      { level: "warning" as const },
      { level: "return" as const },
      { drill: true },
      { supersededBy: "x" },
      { cancelledAt: "2026-12-25T00:00:00Z" },
    ])
      expect(canCorrectReason({ ...base, ...change })).toBe(false);
  });

  it("turns line breaks into spaces", () => {
    const checked = checkCorrection({ ...NEW, reasonEn: "  Observed level\r\n is low.  " });
    expect(checked.ok && checked.value.reasonEn).toBe("Observed level is low.");
  });
});

describe("the form", () => {
  const MESSAGES = { th, ms, en };
  const fill = (root: HTMLElement, name: string, value: string) =>
    fireEvent.change(root.querySelector(`[name="${name}"]`)!, { target: { value } });

  it.each(["th", "ms", "en"] as const)(
    "shows before and after in all three languages, then asks to confirm (%s screen)",
    (locale) => {
      const t = MESSAGES[locale].alertConsole.reasonFix;
      const { container } = renderWithIntl(
        <ReasonCorrection
          alertId={ID}
          current={{ th: "เหตุผลเดิมของประกาศ", ms: "Sebab yang lama", en: "The old reason" }}
          generated={false}
          action={vi.fn()}
        />,
        locale,
      );
      expect(container.textContent).toContain(t.scope);
      expect(container.querySelector('[data-reason-save="true"]')).toBeNull();
      for (const [name, value] of Object.entries(NEW)) fill(container, name, value);
      fireEvent.click(container.querySelector('[data-reason-preview="true"]')!);
      const compared = [...container.querySelectorAll("[data-reason-compare]")];
      expect(compared.map((c) => c.querySelector("[data-after]")!.textContent)).toEqual([
        NEW.reasonTh,
        NEW.reasonMs,
        NEW.reasonEn,
      ]);
      expect(compared[2]!.querySelector("[data-before]")!.textContent).toBe("The old reason");
      expect(container.querySelector<HTMLInputElement>('[name="confirm"]')!.required).toBe(true);
      expect(container.textContent).not.toContain("alertConsole.");

      // Any later edit takes the preview, and with it the way to save, away.
      fill(container, "reasonEn", `${NEW.reasonEn} Edited.`);
      expect(container.querySelector('[data-reason-save="true"]')).toBeNull();
    },
  );

  it.each([true, false])("says whether the stored text is the public one (%s)", (generated) => {
    const t = en.alertConsole.reasonFix;
    const { container } = renderWithIntl(
      <ReasonCorrection
        alertId={ID}
        current={{ th: "เหตุผลเดิมของประกาศ", ms: "Sebab yang lama", en: "The old reason" }}
        generated={generated}
        publicNow={<span>Generated gauge sentence</span>}
        action={vi.fn()}
      />,
      "en",
    );
    for (const [name, value] of Object.entries(NEW)) fill(container, name, value);
    fireEvent.click(container.querySelector('[data-reason-preview="true"]')!);
    const review = container.querySelector('[data-reason-review="true"]')!;
    expect(review.textContent).toContain(t.publicEffect);
    expect(review.textContent!.includes(t.beforeHidden)).toBe(generated);
    expect(review.textContent!.includes("Generated gauge sentence")).toBe(generated);
  });

  it("offers no save for unchanged or invalid text", () => {
    const current = { th: NEW.reasonTh, ms: NEW.reasonMs, en: NEW.reasonEn };
    const { container } = renderWithIntl(
      <ReasonCorrection alertId={ID} current={current} generated action={vi.fn()} />,
      "en",
    );
    const preview = () => fireEvent.click(container.querySelector('[data-reason-preview="true"]')!);
    for (const name of ["sourceName", "sourceUrl", "justification"] as const)
      fill(container, name, NEW[name]);
    preview();
    expect(container.textContent).toContain(en.alertConsole.reasonFix.unchanged);
    fill(container, "reasonEn", "short");
    preview();
    expect(container.querySelector('[name="reasonEn"]')!.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector('[data-reason-save="true"]')).toBeNull();
    expect(container.textContent).toContain(en.alertConsole.reasonFix.automatic);
  });
});

describe("what is read after a correction to an automatic gauge alert", () => {
  const corrected: PublicAlert = {
    id: ID,
    hazard: "flood",
    level: "watch",
    auto: true,
    gauge: "T.01",
    reason: NEW.reasonTh,
    messages: {
      th: "คำแนะนำ",
      reason_ms: NEW.reasonMs,
      reason_en: NEW.reasonEn,
      reason_corrected_at: "2026-12-25T03:00:00Z",
      reason_trigger: "T.01 10.25 m (10.10 m) 24/12 18:45",
    },
    issuedAt: "2026-12-24T11:50:00Z",
    nextUpdateAt: "2026-12-25T14:00:00Z",
    onset: null,
    returnWindow: null,
    source: null,
    tambons: ["a"],
    release: null,
  };

  it.each([
    ["th", NEW.reasonTh],
    ["ms", NEW.reasonMs],
    ["en", NEW.reasonEn],
  ] as const)("is the admin's text in %s", (locale, words) => {
    const { container } = renderWithIntl(<PublicGaugeReason alert={corrected} />, locale);
    expect(container.textContent).toBe(words);
  });

  it("knows when residents read a generated sentence, not the stored reason", () => {
    const uncorrected = { ...corrected, messages: { th: "คำแนะนำ" } };
    const stored = { kind: "auto_alarm", messages: {} };
    expect(residentsSeeGeneratedReason(stored, uncorrected)).toBe(true);
    // The public answer could not be read: warn all the same.
    expect(residentsSeeGeneratedReason(stored)).toBe(true);
    // A reservoir's automatic alert has no gauge, and a manual alert is not automatic.
    expect(residentsSeeGeneratedReason(stored, { ...uncorrected, gauge: null })).toBe(false);
    expect(residentsSeeGeneratedReason({ kind: null, messages: {} })).toBe(false);
    expect(
      residentsSeeGeneratedReason({ kind: "auto_alarm", messages: corrected.messages }, corrected),
    ).toBe(false);
  });

  it("keeps the triggering reading for the admins", () => {
    expect(triggerEvidence(corrected)).toMatchObject({ value: 10.25, threshold: 10.1 });
    const { container } = renderWithIntl(
      <AutoGaugeReview alert={corrected} gauges={[]} now={Date.parse("2026-12-25T04:00:00Z")} />,
      "en",
    );
    expect(container.querySelector('[data-original-trigger="true"]')!.textContent).toContain(
      "10.25",
    );
  });
});
