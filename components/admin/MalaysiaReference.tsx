import { useTranslations } from "next-intl";
import {
  jpsLinks,
  type MalaysiaRegion,
  type RainReference,
  MET_DOCS,
  OPEN_DATA_LICENSE,
  type WaterReference,
  type WeatherReference,
} from "@/lib/malaysia-reference";
import { buttonSecondary, card, hint } from "@/lib/ui";

export function MalaysiaReference({
  water,
  rain,
  region = "kelantan",
  weather,
  checkedAt,
  locale,
}: {
  water: WaterReference[];
  rain: RainReference[];
  region?: MalaysiaRegion;
  weather: WeatherReference[] | null;
  checkedAt: number;
  locale: string;
}) {
  const t = useTranslations("malaysiaReference");
  const when = (at: number) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(at);
  return (
    <section className={`${card} flex flex-col gap-4`} aria-labelledby="malaysia-reference-title">
      <h1 id="malaysia-reference-title" className="text-xl font-bold">
        {t("title")}
      </h1>
      <p>{t("purpose")}</p>
      <p className={hint}>{t("checked", { time: when(checkedAt) })}</p>
      <h2 className="font-bold">
        {t("waterTitle")} · {t(region)}
      </h2>
      <p className={hint}>{t("waterNote")}</p>
      <ul className="grid gap-2 sm:grid-cols-3">
        {water.map((row) => (
          <li key={row.id} className="rounded-xl border border-jaga-edge p-3">
            <p className="font-bold">{row.name}</p>
            <p>{t(row.status)}</p>
            {row.status === "fresh" && row.metres !== null && (
              <p className="text-xl font-bold">{row.metres.toFixed(2)} m</p>
            )}
            {row.observedAt !== null && (
              <p className={hint}>{t("observed", { time: when(row.observedAt) })}</p>
            )}
          </li>
        ))}
      </ul>
      <h2 className="font-bold">{t("rainTitle")}</h2>
      <p className={hint}>{t("rainNote")}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {rain.map((row) => (
          <li key={row.id} className="rounded-xl border border-jaga-edge p-3">
            <p className="font-bold">{row.name}</p>
            <p>{t(row.status)}</p>
            {row.status === "fresh" && row.millimetres !== null && (
              <p className="text-xl font-bold">{row.millimetres.toFixed(1)} mm</p>
            )}
            {row.observedAt !== null && (
              <p className={hint}>{t("observed", { time: when(row.observedAt) })}</p>
            )}
          </li>
        ))}
      </ul>

      <p className={hint}>{t("manual")}</p>
      <div className="flex flex-wrap gap-2">
        {jpsLinks(region).map(([url, key]) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonSecondary}
          >
            {t(key)}
          </a>
        ))}
      </div>
      <h2 className="font-bold">{t("weatherTitle")}</h2>
      <p className={hint}>{t("weatherNote")}</p>
      {weather === null ? (
        <p>{t("unavailable")}</p>
      ) : weather.length === 0 ? (
        <p>{t("noWeather")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {weather.map((warning) => (
            <li
              key={`${warning.issuedAt}-${warning.heading}-${warning.detail}`}
              className="rounded-xl border border-jaga-edge p-3"
            >
              <h3 lang={warning.language} className="font-bold">
                {warning.heading}
              </h3>
              <p className={hint}>{t("issued", { time: when(warning.issuedAt) })}</p>
              <p className={hint}>
                {t("valid", { from: when(warning.startsAt), to: when(warning.endsAt) })}
              </p>
              <details className="mt-2">
                <summary className="min-h-tap cursor-pointer">{t("details")}</summary>
                <p lang={warning.language} className="break-words">
                  {warning.detail}
                </p>
              </details>
            </li>
          ))}
        </ul>
      )}
      <p className={hint}>
        {t("attribution")}{" "}
        <a className="underline" href={MET_DOCS} target="_blank" rel="noopener noreferrer">
          MET Malaysia
        </a>{" "}
        /{" "}
        <a className="underline" href={OPEN_DATA_LICENSE} target="_blank" rel="noopener noreferrer">
          data.gov.my (CC BY 4.0)
        </a>
        .
      </p>
    </section>
  );
}
