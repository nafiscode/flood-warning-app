import { describe, expect, it } from "vitest";
import { evaluateDownstreamShadow, type Input } from "@/lib/downstream-shadow";
import { AutoGaugeReview } from "@/components/admin/AutoGaugeReview";
import { reviewDownstream } from "@/lib/downstream-review";
import type { PublicAlert } from "@/lib/public-status";
import type { Gauge } from "@/lib/map-data";
import { renderWithIntl } from "./render";
const now = Date.UTC(2026, 11, 23, 8);
const levels = (rate: number) => [
  { at: now - 3600000, levelM: 10 },
  { at: now, levelM: 10 + rate },
];
const base: Input = {
  now,
  gauge: "SYN-A",
  riverId: "SYN-R",
  automatic: true,
  flood: true,
  inForce: true,
  drill: false,
  criticalAssessment: "noncritical",
  authorityWarning: false,
  manual: false,
  imminentHazard: false,
  upstreamReadings: levels(0.4),
  policy: {
    reviewed: true,
    calibrationRef: "fixture",
    riseMPerHour: 0.25,
    maxAgeMs: 1800000,
    minSpanMs: 1800000,
    maxSpanMs: 7200000,
  },
  links: [
    {
      upstream: "SYN-A",
      downstream: "SYN-B",
      riverId: "SYN-R",
      direction: "downstream",
      reviewed: true,
      evidenceRef: "fixture",
    },
  ],
  downstreamReadings: { "SYN-B": levels(0.4) },
  coverage: {
    sourceGauge: "SYN-A",
    riverId: "SYN-R",
    reviewed: true,
    geometryRef: "fixture",
    codes: ["999001"],
    unresolved: [],
  },
  baselineCodes: ["999001", "999002"],
};
const run = (p: Partial<Input> = {}) => evaluateDownstreamShadow({ ...base, ...p });
const alert: PublicAlert = {
  id: "synthetic",
  hazard: "flood",
  level: "warning",
  reason: "Fixture X.274 20.50 m (20.10 m) 23/12 13:00",
  messages: { th: "protect" },
  issuedAt: new Date(now - 3600000).toISOString(),
  nextUpdateAt: new Date(now + 60000).toISOString(),
  onset: null,
  returnWindow: null,
  source: null,
  tambons: ["999001", "999002"],
  auto: true,
  gauge: "X.274",
  release: null,
};
const gauge = (code: string, value = 20): Gauge => ({
  id: code,
  code,
  name: { en: code, th: code },
  lat: 6.5,
  lon: 101.5,
  value,
  observedAt: new Date(now - 60000).toISOString(),
  status: "above_warning",
  bank: 22,
  rise3h: 0.2,
});
describe("downstream shadow candidate", () => {
  it("only shadow eligible for reviewed synthetic geometry", () => {
    const r = run();
    expect(r.status).toBe("shadow-public-eligible");
    expect(r.reviewedCoverage).toEqual(["999001"]);
    expect(r.retainedBaseline).toEqual(base.baselineCodes);
    expect(r.residentDispatch).toBe(false);
    expect(r.adminDispatch).toBe(false);
  });
  it("isolated and fallen routine triggers prompt operator review", () => {
    expect(run({ downstreamReadings: { "SYN-B": levels(0.05) } }).status).toBe("admin-review");
    expect(run({ upstreamReadings: levels(-0.5) }).status).toBe("admin-review");
  });
  it("missing, old, future, conflicting, and mixed-fresh downstream evidence requests urgent", () => {
    for (const rows of [
      [],
      [{ at: now - 4000000, levelM: 10 }],
      [{ at: now + 100, levelM: 10 }],
      [...levels(0.4), { at: now, levelM: 13 }],
    ])
      expect(run({ downstreamReadings: { "SYN-B": rows } }).status).toBe("urgent-review");
    expect(run({ links: [...base.links, { ...base.links[0]!, downstream: "SYN-C" }] }).status).toBe(
      "urgent-review",
    );
  });
  it("bypasses critical manual authority imminent, drill and inactive", () => {
    for (const p of [
      { criticalAssessment: "critical" as const },
      { manual: true },
      { authorityWarning: true },
      { imminentHazard: true },
      { drill: true },
      { inForce: false },
      { flood: false },
    ])
      expect(run({ ...p, coverage: undefined, downstreamReadings: {} }).status).toBe(
        "existing-path-unchanged",
      );
  });
  it("unknown critical, uncalibrated policies and unverified directions never public eligible", () => {
    for (const p of [
      { criticalAssessment: "unknown" as const },
      { policy: undefined },
      { links: [] },
      { links: [{ ...base.links[0]!, riverId: "different" }] },
      { links: [{ ...base.links[0]!, reviewed: false }] },
    ])
      expect(run(p).status).toBe("urgent-review");
  });
  it("unreviewed or unresolved scope cannot narrow", () => {
    for (const coverage of [
      undefined,
      { ...base.coverage!, reviewed: false },
      { ...base.coverage!, unresolved: ["999002"] },
      { ...base.coverage!, codes: ["000001"] },
    ]) {
      const r = run({ coverage });
      expect(r.status).toBe("urgent-review");
      expect(r.reviewedCoverage).toEqual([]);
      expect(r.retainedBaseline).toEqual(base.baselineCodes);
    }
  });
  it("actual admin entry renders dated candidate readings, not-sent and preserved coverage in all locales", () => {
    for (const locale of ["en", "th", "ms"] as const) {
      const r = renderWithIntl(
        <AutoGaugeReview alert={alert} gauges={[gauge("X.274"), gauge("X.119A")]} now={now} />,
        locale,
      );
      expect(r.container.querySelector('[data-downstream-shadow="urgent-review"]')).not.toBeNull();
      expect(r.container.textContent).toContain("X.119A");
      expect(r.container.textContent).toContain("X.119");
      expect(r.container.textContent).not.toContain("downstreamReview.");
      r.unmount();
    }
  });
  it("critical bank crossing bypasses, manual alert stays unaffected, missing station cannot imply safety", () => {
    expect(reviewDownstream(alert, [gauge("X.274", 22)], now)?.result.status).toBe(
      "existing-path-unchanged",
    );
    expect(reviewDownstream({ ...alert, auto: false }, [], now)).toBeNull();
    const r = reviewDownstream(alert, [], now);
    expect(r?.result.status).toBe("urgent-review");
    expect(r?.rows.every((s) => s.freshness === "missing")).toBe(true);
  });
});
