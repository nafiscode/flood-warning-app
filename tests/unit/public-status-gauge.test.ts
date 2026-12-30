import { describe, expect, it } from "vitest";
import { toPublicAlert } from "@/lib/public-status";

const row = {
  alert_id: "a",
  hazard_type: "flood",
  level: "warning",
  reason: "r",
  messages: { th: "x" },
  issued_at: "2026-12-20T00:00:00Z",
  next_update_at: "2026-12-20T03:00:00Z",
  tambons: ["940101"],
};

describe("the gauge that set off an alert", () => {
  it("carries the station code of an automatic alert", () => {
    const got = toPublicAlert({ ...row, details: { kind: "auto_alarm", gauge: "X.174" } });
    expect(got?.gauge).toBe("X.174");
  });

  it.each([
    null,
    { kind: "auto_alarm" },
    { kind: "auto_alarm", gauge: "" },
    { kind: "dam_release", gauge: "X.174" },
  ])("has no gauge for %o", (details) => {
    expect(toPublicAlert({ ...row, details })?.gauge).toBeNull();
  });
});
