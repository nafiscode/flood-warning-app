import type { Gauge } from "@/lib/map-data";
import { reasonFor, type PublicAlert } from "@/lib/public-status";

export function isAutomaticGaugeAlert(a: PublicAlert): boolean {
  return (
    a.auto === true &&
    !a.drill &&
    !a.release &&
    a.hazard === "flood" &&
    ["watch", "warning", "evacuate"].includes(a.level) &&
    !!a.gauge
  );
}

/** Only accept the exact station code at the end of the stored publication reason.
 * The timestamp is the original observation's Bangkok clock, not the issue time.
 */
export function triggerEvidence(a: PublicAlert) {
  if (!isAutomaticGaugeAlert(a)) return null;
  const match =
    /(?:^|\s)([A-Za-z0-9._-]+) (-?\d+(?:\.\d+)?) m \((-?\d+(?:\.\d+)?) m\) (\d{2})\/(\d{2}) (\d{2}):(\d{2})$/.exec(
      // A corrected reason no longer ends with the record, which is then kept beside it.
      a.messages.reason_trigger ?? a.reason,
    );
  if (!match || !match[1] || match[1] !== a.gauge) return null;
  const [, gauge, measured, limit, day, month, hour, minute] = match;
  const value = Number(measured),
    threshold = Number(limit);
  const d = Number(day),
    m = Number(month),
    h = Number(hour),
    min = Number(minute);
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(threshold) ||
    value < threshold ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > new Date(Date.UTC(2000, m, 0)).getUTCDate() ||
    h > 23 ||
    min > 59
  )
    return null;
  return { gauge: gauge!, value, threshold, observed: `${day}/${month} ${hour}:${minute}` };
}

export function publicGaugeReason(
  a: PublicAlert,
  locale: string,
  t: (
    key: "gaugeReason" | "gaugeUnavailable" | "gaugeCaution",
    values?: Record<string, string | number>,
  ) => string,
): string {
  // A reason an admin has corrected is shown as written, in place of the generated sentence.
  if (!isAutomaticGaugeAlert(a) || a.messages.reason_corrected_at) return reasonFor(a, locale);
  const evidence = triggerEvidence(a);
  return (evidence ? t("gaugeReason", evidence) : t("gaugeUnavailable")) + " " + t("gaugeCaution");
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
export function gaugeReview(a: PublicAlert, gauges: Gauge[], now: number) {
  if (!isAutomaticGaugeAlert(a)) return null;
  const gauge = gauges.find((g) => g.code === a.gauge);
  const at = gauge?.observedAt ? Date.parse(gauge.observedAt) : NaN;
  const value = gauge?.value;
  const available = finite(value) && Number.isFinite(at) && at <= now;
  const freshness = !available ? "missing" : now - at > 3 * 3600_000 ? "stale" : "fresh";
  const margin =
    available && finite(gauge?.bank) ? Math.round((gauge.bank - value) * 100) / 100 : null;
  return {
    trigger: triggerEvidence(a),
    gauge,
    freshness,
    margin,
    overdue: now > Date.parse(a.nextUpdateAt),
    affected: new Set(a.tambons).size,
  } as const;
}
