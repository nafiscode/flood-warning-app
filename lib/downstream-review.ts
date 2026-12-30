import type { Gauge } from "@/lib/map-data";
import type { PublicAlert } from "@/lib/public-status";
import { isAutomaticGaugeAlert } from "@/lib/automatic-gauge-evidence";
import { evaluateDownstreamShadow } from "@/lib/downstream-shadow";

/** Research candidates, not an operational topology. Only the direct X.274 -> X.119A
 * direction has been checked against RID material; other chains remain provisional.
 * No site-specific calibrated rate or approved scope exists for this review.
 */
const CANDIDATES: Record<string, { code: string; verifiedDirect: boolean }[]> = {
  SKN003: [
    { code: "X.184", verifiedDirect: false },
    { code: "X.199", verifiedDirect: false },
    { code: "X.273", verifiedDirect: false },
  ],
  "X.274": [
    { code: "X.119A", verifiedDirect: true },
    { code: "X.119", verifiedDirect: false },
  ],
};
const reading = (g: Gauge | undefined, now: number) => {
  const at = Date.parse(g?.observedAt ?? "");
  const valid =
    !!g &&
    typeof g.value === "number" &&
    Number.isFinite(g.value) &&
    Number.isFinite(at) &&
    at <= now;
  return {
    at: valid ? at : null,
    value: valid ? g.value : null,
    trend: valid && typeof g.rise3h === "number" && Number.isFinite(g.rise3h) ? g.rise3h : null,
    freshness: !valid ? "missing" : now - at > 3 * 3600_000 ? "stale" : "fresh",
  } as const;
};
export function reviewDownstream(a: PublicAlert, gauges: Gauge[], now: number) {
  if (!isAutomaticGaugeAlert(a)) return null;
  const code = a.gauge!;
  const trigger = gauges.find((g) => g.code === code);
  const up = reading(trigger, now);
  // The currently published alert is not enough to establish non-critical status. An evacuate
  // or measured bank/evacuation crossing preserves the critical path; every other one remains
  // unknown until independent safety review. Never infer a noncritical state from missing data.
  const critical =
    a.level === "evacuate" ||
    (up.freshness === "fresh" &&
      up.value !== null &&
      ((typeof trigger?.bank === "number" && up.value >= trigger.bank) ||
        (typeof trigger?.evacuate === "number" && up.value >= trigger.evacuate)));
  const result = evaluateDownstreamShadow({
    now,
    gauge: code,
    riverId: "unreviewed",
    automatic: true,
    flood: true,
    inForce: true,
    drill: false,
    criticalAssessment: critical ? "critical" : "unknown",
    authorityWarning: false,
    manual: false,
    imminentHazard: false,
    upstreamReadings: up.at !== null && up.value !== null ? [{ at: up.at, levelM: up.value }] : [],
    links: [],
    downstreamReadings: {},
    baselineCodes: a.tambons,
  });
  return {
    result,
    rows: (CANDIDATES[code] ?? []).map((c) => ({
      ...c,
      ...reading(
        gauges.find((g) => g.code === c.code),
        now,
      ),
    })),
  };
}
