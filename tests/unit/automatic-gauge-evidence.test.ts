import { describe, expect, it } from "vitest";
import {
  gaugeReview,
  isAutomaticGaugeAlert,
  publicGaugeReason,
  triggerEvidence,
} from "@/lib/automatic-gauge-evidence";
import type { PublicAlert } from "@/lib/public-status";
import type { Gauge } from "@/lib/map-data";

const at = Date.parse("2026-12-01T12:00:00Z");
const alert: PublicAlert = {
  id: "fictional",
  hazard: "flood",
  level: "warning",
  auto: true,
  gauge: "T.01",
  reason: "Generic forecast T.01 10.25 m (10.10 m) 01/12 18:45",
  messages: { th: "Protective action", en: "Protective action", reason_en: "English original" },
  issuedAt: "2026-12-01T11:50:00Z",
  nextUpdateAt: "2026-12-01T14:00:00Z",
  onset: null,
  returnWindow: null,
  source: null,
  tambons: ["a", "b", "a"],
  release: null,
};
const gauge: Gauge = {
  id: "station",
  code: "T.01",
  name: { en: "Example station" },
  lat: 0,
  lon: 0,
  observedAt: "2026-12-01T11:55:00Z",
  value: 10.5,
  bank: 10.75,
  status: "above_warning",
  rise3h: 0.25,
  provisionalLevels: true,
  warning: 10.1,
  watch: 9.8,
  evacuate: 10.75,
};
const translate = (k: string) => k;
describe("auto gauge evidence", () => {
  it("reads the exact station, values and Bangkok observation, not issue time", () => {
    expect(triggerEvidence(alert)).toEqual({
      gauge: "T.01",
      value: 10.25,
      threshold: 10.1,
      observed: "01/12 18:45",
    });
    expect(publicGaugeReason(alert, "en", translate)).toBe("gaugeReason gaugeCaution");
    expect(alert.reason).toContain("Generic forecast");
    expect(alert.level).toBe("warning");
    expect(alert.messages.en).toBe("Protective action");
  });
  it.each([
    "XT.01 10.25 m (10.10 m) 01/12 18:45",
    "T.01 NaN m (10.10 m) 01/12 18:45",
    "T.01 10.25 m (10.10 m) 31/02 18:45",
    "T.01 10.25 m (10.10 m) 01/12 24:45",
    "T.01 10.00 m (10.10 m) 01/12 18:45",
    "T.01 10.25 m (10.10 m) 01/12 18:45 extra",
    "",
  ])("does not invent missing or malformed evidence: %s", (reason) => {
    const a = { ...alert, reason };
    expect(triggerEvidence(a)).toBeNull();
    expect(publicGaugeReason(a, "en", translate)).toBe("gaugeUnavailable gaugeCaution");
  });
  it.each([
    { auto: false },
    { drill: true },
    { level: "return" as const },
    { hazard: "dam" },
    { gauge: null },
    { release: { damCode: "F", gatesOpenAt: "", releaseCms: null, expectedEndAt: null } },
  ])("keeps other alert types unchanged: %j", (patch) => {
    const a = { ...alert, ...patch };
    expect(isAutomaticGaugeAlert(a)).toBe(false);
    expect(publicGaugeReason(a, "en", translate)).toBe("English original");
  });
  it("shows margin and freshness without changing the alert's status", () => {
    const r = gaugeReview(alert, [gauge], at);
    expect(r).toMatchObject({ margin: 0.25, freshness: "fresh", overdue: false, affected: 2 });
    expect(gaugeReview(alert, [gauge], at + 4 * 3600_000)).toMatchObject({
      freshness: "stale",
      overdue: true,
    });
    expect(gaugeReview(alert, [], at)).toMatchObject({ freshness: "missing", margin: null });
    expect(gaugeReview(alert, [{ ...gauge, observedAt: "bad" }], at)).toMatchObject({
      freshness: "missing",
      margin: null,
    });
    expect(alert.level).toBe("warning");
  });
});
