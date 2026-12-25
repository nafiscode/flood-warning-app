import { useLocale, useTranslations } from "next-intl";
import { gaugeReview } from "@/lib/automatic-gauge-evidence";
import type { Gauge } from "@/lib/map-data";
import type { PublicAlert } from "@/lib/public-status";
import { PublicGaugeReason } from "@/components/alerts/PublicGaugeReason";
import { DownstreamShadowReview } from "@/components/admin/DownstreamShadowReview";
import { DualTime } from "@/components/admin/DualTime";

export function AutoGaugeReview({
  alert,
  gauges,
  now,
}: {
  alert: PublicAlert;
  gauges: Gauge[];
  now: number;
}) {
  const t = useTranslations("autoGaugeEvidence");
  const locale = useLocale();
  const review = gaugeReview(alert, gauges, now);
  if (!review) return null;
  const gauge = review.gauge;
  const n = (v: number | null | undefined) =>
    typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "—";
  return (
    <section
      className="rounded-xl border border-jaga-edge p-3 text-small"
      data-auto-evidence={review.freshness}
    >
      <h3 className="font-bold">{t("title")}</h3>
      <p>
        <PublicGaugeReason alert={alert} />
      </p>
      {alert.messages.reason_corrected_at && review.trigger && (
        <p data-original-trigger="true">{t("gaugeReason", review.trigger)}</p>
      )}
      <p>{t("scope", { count: review.affected })}</p>
      <p className="font-medium">
        {t(review.freshness)} / {t(review.overdue ? "overdue" : "due")}
      </p>
      {gauge && (
        <>
          <p>{t("latest", { name: gauge.name[locale] || gauge.name.th || alert.gauge || "—" })}</p>
          <p>{t("reading", { value: n(gauge.value) })}</p>
          {gauge.observedAt && Number.isFinite(Date.parse(gauge.observedAt)) && (
            <p>
              {t("observed")} <DualTime iso={gauge.observedAt} />
            </p>
          )}
          <p>{t("margin", { value: n(review.margin) })}</p>
          <p>
            {t("levels", {
              watch: n(gauge.watch),
              warning: n(gauge.warning),
              evacuate: n(gauge.evacuate),
            })}
          </p>
          <p>{t(gauge.provisionalLevels === false ? "reviewed" : "provisional")}</p>
          <p>{t("trend", { value: n(gauge.rise3h) })}</p>
        </>
      )}
      <DownstreamShadowReview alert={alert} gauges={gauges} now={now} />
    </section>
  );
}
