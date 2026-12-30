import { useTranslations } from "next-intl";
import { RID_GOLOK, type CrossBorderReview } from "@/lib/malaysia-confidence";
import { JPS_RANTAU } from "@/lib/malaysia-reference";
import { hint } from "@/lib/ui";

export function MalaysiaConfidence({
  review,
  locale,
  now,
}: {
  review: CrossBorderReview;
  locale: string;
  now: number;
}) {
  const t = useTranslations("malaysiaConfidence");
  const when = (at: number) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Bangkok",
    }).format(at);
  const thai = review.thai;
  const reading = review.malaysia?.reading;
  const thaiUsable =
    thai && !thai.suspect && thai.observedAt <= now && now - thai.observedAt <= 3_600_000;
  const malaysiaUsable =
    reading?.status === "fresh" &&
    reading.observedAt !== null &&
    reading.observedAt <= now &&
    now - reading.observedAt <= 3_600_000 &&
    reading.metres !== null;
  return (
    <section
      className="rounded-xl border border-jaga-edge p-4 flex flex-col gap-2"
      data-cross-border-review={review.status}
    >
      <h2 className="font-bold">{t("title")}</h2>
      <p className="font-bold">{t(review.status)}</p>
      {review.status !== "regionalOnly" && (
        <>
          <p>{t("pair")}</p>
          {thaiUsable && (
            <p>
              {t("thaiReading", {
                value: thai.value.toFixed(2),
                watch: thai.watch.toFixed(2),
                warning: thai.warning.toFixed(2),
                time: when(thai.observedAt),
              })}{" "}
              {t(thai.reviewed ? "reviewed" : "provisional")}
            </p>
          )}
          {malaysiaUsable && (
            <p>
              {t("malaysiaReading", {
                value: reading.metres!.toFixed(2),
                time: when(reading.observedAt!),
              })}
            </p>
          )}
          <p className={hint}>{t("noTrend")}</p>
          <p className={hint}>
            <a className="underline" href={RID_GOLOK} target="_blank" rel="noopener noreferrer">
              RID X.119A
            </a>
            {" / "}
            <a className="underline" href={JPS_RANTAU} target="_blank" rel="noopener noreferrer">
              JPS Rantau Panjang
            </a>
          </p>
        </>
      )}
      <p className={hint}>{t("guard")}</p>
    </section>
  );
}
