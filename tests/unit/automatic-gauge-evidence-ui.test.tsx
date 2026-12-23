import { describe, expect, it } from "vitest";
import { PublicGaugeReason } from "@/components/alerts/PublicGaugeReason";
import { AutoGaugeReview } from "@/components/admin/AutoGaugeReview";
import type { PublicAlert } from "@/lib/public-status";
import { renderWithIntl } from "./render";

const alert: PublicAlert = {
  id: "fictional",
  hazard: "flood",
  level: "warning",
  auto: true,
  gauge: "T.01",
  reason: "Generic forecast T.01 10.25 m (10.10 m) 01/12 18:45",
  messages: { th: "Protective action", reason_en: "English original" },
  issuedAt: "2026-12-01T11:50:00Z",
  nextUpdateAt: "2026-12-01T14:00:00Z",
  onset: null,
  returnWindow: null,
  source: null,
  tambons: ["a", "b"],
  release: null,
};

describe("localized evidence UI", () => {
  it.each(["en", "th", "ms"] as const)(
    "renders valid trigger and scope language in %s",
    (locale) => {
      const r = renderWithIntl(<PublicGaugeReason alert={alert} />, locale);
      const text = r.container.textContent ?? "";
      expect(text).toContain("T.01");
      expect(text).toContain("01/12 18:45");
      expect(text).not.toContain("Generic forecast");
      expect(text).not.toContain("autoGaugeEvidence.");
      expect(text).not.toContain("????");
    },
  );
  it("shows missing latest evidence without dropping the original triggering value", () => {
    const r = renderWithIntl(
      <AutoGaugeReview alert={alert} gauges={[]} now={Date.parse("2026-12-01T15:00:00Z")} />,
      "en",
    );
    expect(r.container.querySelector('[data-auto-evidence="missing"]')).not.toBeNull();
    expect(r.container.textContent).toContain("10.25");
    expect(r.container.textContent).toContain("Next update overdue");
    expect(r.container.textContent).toContain("2 affected subdistricts");
  });
});
