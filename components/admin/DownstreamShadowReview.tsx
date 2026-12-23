import { useTranslations } from "next-intl";
import { reviewDownstream } from "@/lib/downstream-review";
import type { PublicAlert } from "@/lib/public-status";
import type { Gauge } from "@/lib/map-data";
import { DualTime } from "@/components/admin/DualTime";

export function DownstreamShadowReview({
  alert,
  gauges,
  now,
}: {
  alert: PublicAlert;
  gauges: Gauge[];
  now: number;
}) {
  const t = useTranslations("downstreamReview");
  const evidence = useTranslations("autoGaugeEvidence");
  const r = reviewDownstream(alert, gauges, now);
  if (!r) return null;
  const n = (v: number | null) => (v === null ? "-" : v.toFixed(2));
  return (
    <section
      className="rounded-xl border border-jaga-edge p-3 text-small"
      data-downstream-shadow={r.result.status}
    >
      <h4 className="font-bold">{t("title")}</h4>
      <p className="font-bold">
        {t(r.result.status === "existing-path-unchanged" ? "bypass" : "urgent")}
      </p>
      <p>{t("notSent")}</p>
      {r.rows.length ? (
        <ul className="flex flex-col gap-2">
          {r.rows.map((row) => (
            <li key={row.code} className="border-b border-jaga-edge pb-2">
              <p className="font-bold">
                {t("candidate")}: {row.code}
              </p>
              <p>{t(row.verifiedDirect ? "verified" : "unverified")}</p>
              <p>{evidence(row.freshness)}</p>
              <p>{t("latest", { level: n(row.value), trend: n(row.trend) })}</p>
              {row.at !== null && <DualTime iso={new Date(row.at).toISOString()} />}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("none")}</p>
      )}
      <p>{t("scope", { count: r.result.retainedBaseline.length })}</p>
      <p>{t("lag")}</p>
    </section>
  );
}
