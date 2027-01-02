import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { RefreshEvery } from "@/components/admin/RefreshEvery";
import { SignalsMap, type MapPoint } from "@/components/admin/SignalsMap";
import { fallingForZone, metres, type ZoneFalling } from "@/lib/water-falling";
import { coastalGate, slowReturn, type Gate, type GateReference } from "@/lib/coastal-gate";
import type { GaugeArea, HeldClear } from "@/lib/gauge-areas";
import {
  FORECAST_STALE_H,
  gaugeNow,
  gaugeState,
  keyLevelsFor,
  mapLevels,
  LEVELS,
  linePath,
  rainBetween,
  rainNow,
  returnSpan,
  SIGNAL_KEYS,
  span,
  suggest,
  thresholdOf,
  type AutoEvent,
  type Feed,
  type Gauge,
  type Level,
  type Point,
  type Signals,
  type Zone,
} from "@/lib/signals";
import {
  monthsFor,
  openNoticeFor,
  seasonNote,
  type Band,
  type SeasonNotice,
  type SeasonReference,
  type SeasonState,
} from "@/lib/season-state";
import { buttonPrimary, buttonSecondary, card, hint, input, label } from "@/lib/ui";

/**
 * The signal dashboard (spec 6.3). Server-rendered and plain: charts are SVG, the only form is a
 * native one. Colour carries no meaning here. Every series is the one brand ink, reference lines
 * are grey and named in words, and the suggested level is written out in an outlined box, never
 * in an alert badge: an alert badge means a person issued that level, and nobody has.
 */

type T = (key: string, values?: Record<string, string | number>) => string;
const HOUR = 3_600_000;
const BKK = "Asia/Bangkok";

function when(locale: string, at: number): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: BKK,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(at));
}
function dayLabel(locale: string, at: number): string {
  return new Intl.DateTimeFormat(locale, { timeZone: BKK, day: "numeric", month: "short" }).format(
    new Date(at),
  );
}
/** Midnights (Bangkok) between two moments, for the day ticks. */
function midnights(from: number, to: number): number[] {
  const out: number[] = [];
  const first = Math.ceil((from + 7 * HOUR) / (24 * HOUR)) * 24 * HOUR - 7 * HOUR;
  for (let t = first; t <= to; t += 24 * HOUR) out.push(t);
  return out;
}
const fix = (v: number, digits = 2) => v.toFixed(digits);
const localName = (name: Record<string, string | null | undefined>, locale: string) =>
  name[locale] || name.th || name.en || "";

type Ref = { value: number; text: string };

function Chart({
  series,
  bars = false,
  refs = [],
  from,
  to,
  now,
  locale,
  nowText,
  height = "h-40",
  emptyText,
  gapH = 4,
}: {
  series: Point[];
  bars?: boolean;
  refs?: Ref[];
  from: number;
  to: number;
  now: number;
  locale: string;
  nowText: string;
  height?: string;
  emptyText: string;
  /** Readings further apart than this many hours are not joined by the line. */
  gapH?: number;
}) {
  const inside = series.filter(([t]) => t >= from && t <= to);
  if (inside.length === 0) return <p className={hint}>{emptyText}</p>;
  const [lo, hi] = bars
    ? [0, Math.max(1, ...inside.map((p) => p[1])) * 1.1]
    : span([...inside.map((p) => p[1]), ...refs.map((r) => r.value)]);
  const x = (t: number) => ((t - from) / (to - from)) * 100;
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100;
  const width = (100 / ((to - from) / HOUR)) * 0.8;
  const days = midnights(from, to);
  return (
    <div className="flex flex-col gap-1">
      <div className={`relative ${height} rounded-lg border border-jaga-line bg-jaga-ground`}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
          aria-hidden="true"
        >
          {days.map((t) => (
            <line
              key={t}
              x1={x(t)}
              x2={x(t)}
              y1="0"
              y2="100"
              className="stroke-jaga-line"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {bars ? (
            inside.map(([t, v]) => (
              <rect
                key={t}
                x={x(t) - width}
                width={width}
                y={y(v)}
                height={100 - y(v)}
                className="fill-jaga-teal-ink"
                opacity={t > now ? 0.4 : 1}
              />
            ))
          ) : (
            <path
              d={linePath(inside, x, y, gapH)}
              fill="none"
              className="stroke-jaga-teal-ink"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {refs.map((r) => (
            <line
              key={r.text}
              x1="0"
              x2="100"
              y1={y(r.value)}
              y2={y(r.value)}
              className="stroke-jaga-text-2"
              strokeWidth="1"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {now > from && now < to && (
            <line
              x1={x(now)}
              x2={x(now)}
              y1="0"
              y2="100"
              className="stroke-jaga-ink"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {refs.map((r) => (
          <span
            key={r.text}
            className="absolute end-1 -translate-y-full rounded bg-jaga-surface/85 px-1 text-[11px] leading-4 text-jaga-text-2"
            style={{ top: `${y(r.value)}%` }}
          >
            {r.text}
          </span>
        ))}
        {now > from && now < to && (
          <span
            className="absolute bottom-0 rounded bg-jaga-surface/85 px-1 text-[11px] leading-4 text-jaga-ink"
            style={
              x(now) > 80
                ? { insetInlineEnd: `${100 - x(now)}%` }
                : { insetInlineStart: `${x(now)}%` }
            }
          >
            {nowText}
          </span>
        )}
      </div>
      <div className="relative h-4 text-[11px] text-jaga-text-2" aria-hidden="true">
        {days
          .filter((_, i) => i % Math.ceil(days.length / 4) === 0)
          .map((t) => (
            <span
              key={t}
              className="absolute whitespace-nowrap"
              style={{ insetInlineStart: `${x(t)}%` }}
            >
              {dayLabel(locale, t)}
            </span>
          ))}
      </div>
    </div>
  );
}

function Figure({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className={hint}>{name}</dt>
      <dd className="font-bold text-jaga-ink">{children}</dd>
    </div>
  );
}

/** What the zone cards need to show and review each gauge's warning area. */
type Areas = { list: GaugeArea[]; action?: (form: FormData) => void };

/**
 * Who this gauge's automated alarm warns (24 Dec 2026). Until a person has read the list and
 * marked it, that is the whole warning zone, and it says so. The form sends back exactly the
 * codes shown, so a list that changed in the meantime is not marked.
 */
function AreaBox({
  gauge,
  areas,
  locale,
  t,
}: {
  gauge: Gauge;
  areas?: Areas;
  locale: string;
  t: T;
}) {
  const area = areas?.list.find((a) => a.stationId === gauge.id);
  if (!area) return null;
  const count = area.tambons.length;
  const reviewed = !area.zoneWide;
  // The database refuses a list with nothing on the gauge's own path, so the button says so first.
  const canMark = area.tambons.some((x) => x.reason === "path");
  const form = areas?.action ? (
    <form action={areas.action}>
      <input type="hidden" name="station" value={area.stationId} />
      {reviewed ? null : <input type="hidden" name="reviewed" value="on" />}
      {area.tambons.map((x) => (
        <input key={x.code} type="hidden" name="tambon" value={x.code} />
      ))}
      <button type="submit" className={buttonSecondary} disabled={!reviewed && !canMark}>
        {t(reviewed ? "area.unmark" : "area.mark")}
      </button>
    </form>
  ) : null;
  return (
    <div
      id={`area-${area.stationId}`}
      className="flex flex-col gap-2 rounded-xl border border-jaga-line p-2"
      data-signal-area={gauge.code}
      data-area-reviewed={reviewed}
    >
      <p className="font-medium text-jaga-ink">
        {reviewed ? t("area.reviewed", { count }) : t("area.zoneWide")}
      </p>
      {reviewed && area.reviewedAt ? (
        <p className={hint}>
          {t("area.reviewedAt", { time: when(locale, Date.parse(area.reviewedAt)) })}
        </p>
      ) : null}
      {count > 0 ? (
        <details>
          <summary className="min-h-tap cursor-pointer font-bold text-jaga-ink">
            {t(reviewed ? "area.list" : "area.proposed", { count })}
          </summary>
          <ul className="list-disc ps-5">
            {area.tambons.map((x) => (
              <li key={x.code}>
                {locale === "th" ? x.nameTh : x.nameEn}{" "}
                <span className={hint}>({t(`area.reason.${x.reason}`)})</span>
              </li>
            ))}
          </ul>
          {/* The mark is inside, so the names are on the screen when it is tapped. */}
          {reviewed ? null : form}
        </details>
      ) : (
        <p className={hint}>{t("area.none")}</p>
      )}
      {form && (reviewed || count === 0) ? form : null}
    </div>
  );
}

function GaugeBlock({
  gauge,
  role,
  zone,
  now,
  locale,
  t,
  autoAction,
  clearSuspectAction,
  areas,
}: {
  gauge: Gauge;
  role: "key" | "upstream";
  zone: Zone;
  now: number;
  locale: string;
  t: T;
  autoAction?: (form: FormData) => void;
  clearSuspectAction?: (form: FormData) => void;
  areas?: Areas;
}) {
  const state = gaugeNow(gauge, now);
  const refs: Ref[] = [];
  if (gauge.bank !== null)
    refs.push({ value: gauge.bank, text: t("ref.bank", { value: fix(gauge.bank) }) });
  const warning =
    role === "key" ? thresholdOf(zone, "key_level_m", "warning") : (gauge.levels?.warning ?? null);
  if (warning !== null && warning !== gauge.bank)
    refs.push({ value: warning, text: t("ref.warning", { value: fix(warning) }) });
  const watch =
    role === "key" ? thresholdOf(zone, "key_level_m", "watch") : (gauge.levels?.watch ?? null);
  if (watch !== null) refs.push({ value: watch, text: t("ref.watch", { value: fix(watch) }) });
  return (
    <section className="flex flex-col gap-2" data-signal-gauge={gauge.code}>
      <h3 className="font-bold text-jaga-ink">
        {t(`gauge.${role}`)}: {gauge.code} {localName(gauge.name, locale)}
        {gauge.agency ? <span className={`${hint} ms-2 font-normal`}>{gauge.agency}</span> : null}
      </h3>
      {state ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Figure name={t("gauge.level")}>
            {t("gauge.levelValue", { value: fix(state.value) })}
          </Figure>
          <Figure name={t("gauge.measured")}>
            {when(locale, state.at)}
            {state.stale ? (
              <span
                className="ms-2 rounded border border-jaga-edge px-1 text-small font-normal"
                data-signal-stale
              >
                {t("gauge.stale", { hours: Math.round(state.ageH) })}
              </span>
            ) : null}
          </Figure>
          <Figure name={t("gauge.rise")}>
            {state.riseM === null
              ? t("unknown")
              : t("gauge.riseValue", {
                  value: `${state.riseM >= 0 ? "+" : ""}${fix(state.riseM)}`,
                })}
          </Figure>
          <Figure name={t("gauge.toBank")}>
            {state.belowBankM === null
              ? t("unknown")
              : state.belowBankM > 0
                ? t("gauge.below", { value: fix(state.belowBankM) })
                : t("gauge.over", { value: fix(-state.belowBankM) })}
          </Figure>
        </dl>
      ) : (
        <p className={hint}>{t("gauge.none")}</p>
      )}
      <Chart
        series={gauge.series}
        refs={refs}
        from={now - 96 * HOUR}
        to={now + 2 * HOUR}
        now={now}
        locale={locale}
        nowText={t("now")}
        emptyText={t("gauge.noSeries")}
      />
      {gauge.series.length > 0 && gauge.series.length < 3 ? (
        <p className={hint}>{t("gauge.few", { count: gauge.series.length })}</p>
      ) : null}
      {gauge.id ? (
        <AutoTick gauge={gauge} t={t} action={autoAction} clearAction={clearSuspectAction} />
      ) : null}
      <AreaBox gauge={gauge} areas={areas} locale={locale} t={t} />
    </section>
  );
}

function FeedLine({
  name,
  feed,
  now,
  locale,
  t,
}: {
  name: string;
  feed: Feed;
  now: number;
  locale: string;
  t: T;
}) {
  if (!feed) return <li>{t("feed.never", { name })}</li>;
  const hours = (now - feed.at) / HOUR;
  return (
    <li>
      {t(feed.ok ? "feed.ok" : "feed.failed", { name, time: when(locale, feed.at) })}
      {hours > FORECAST_STALE_H ? ` ${t("feed.old", { hours: Math.round(hours) })}` : ""}
      {feed.error ? <span className={hint}> {feed.error}</span> : null}
    </li>
  );
}

/**
 * The readings behind a suggestion, as the alert's note. The note is shown as typed in every
 * language, so it is figures and gauge codes only: "X.40A 16.20 m (+0.94 m / 6 h) 26/11 09:00 ·
 * rain 72 h 240 mm".
 */
export function draftNote(zone: Zone, now: number, locale: string): string {
  const parts: string[] = [];
  const stamp = (at: number) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: BKK,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(new Date(at))
      .replace(",", "");
  for (const gauge of [zone.key, zone.upstream]) {
    const st = gaugeNow(gauge, now);
    if (!gauge || !st || st.stale) continue;
    const rise = st.riseM === null ? "" : ` (${st.riseM >= 0 ? "+" : ""}${fix(st.riseM)} m / 6 h)`;
    parts.push(`${gauge.code} ${fix(st.value)} m${rise} ${stamp(st.at)}`);
  }
  const rain = rainNow(zone.rain, now);
  if (rain.hasPast) parts.push(`rain 72 h ${fix(rain.past72, 0)} mm`);
  void locale;
  return parts.join(" · ").slice(0, 400);
}

function ZoneCard({
  zone,
  gate,
  season,
  seasonNotice,
  seasonReferences,
  seasonReviewAction,
  falling,
  now,
  locale,
  t,
  action,
  autoAction,
  clearSuspectAction,
  levelsAction,
  saved,
  areas,
}: {
  zone: Zone;
  gate: Gate | null;
  season: SeasonState | null;
  seasonNotice: SeasonNotice | null;
  seasonReferences: SeasonReference[];
  seasonReviewAction?: (form: FormData) => void;
  falling?: ZoneFalling | null;
  now: number;
  locale: string;
  t: T;
  action?: (form: FormData) => void;
  autoAction?: (form: FormData) => void;
  clearSuspectAction?: (form: FormData) => void;
  levelsAction?: (form: FormData) => void;
  saved: boolean;
  areas?: Areas;
}) {
  const s = suggest(zone, now);
  const rain = rainNow(zone.rain, now);
  const rainRefs = (signal: "rain_72h_mm" | "rain_24h_mm") =>
    LEVELS.flatMap((l) => {
      const v = thresholdOf(zone, signal, l);
      return v === null ? [] : [`${t(`level.${l}`)} ${v} mm`];
    }).join(", ");
  const discharge = zone.discharge;
  const tide = zone.tide;
  return (
    <article className={card} data-signal-zone={zone.basin} data-suggested={s.level ?? "none"}>
      <header className="flex flex-col gap-2">
        <h2 className="text-h3 font-bold text-jaga-ink">{localName(zone.name, locale)}</h2>
        {/*
          The water is going down (5 Dec 2026). Grey, like the public marker: it is a measurement
          beside a level, not a level, and it never means the alert may be dropped.
        */}
        {falling ? (
          <div
            className="flex flex-col gap-1 rounded-xl border-2 border-alert-stale p-3"
            data-signal-falling={falling.gauge}
          >
            <p className="font-bold text-jaga-ink">{t("falling.title")}</p>
            <p>
              {t("falling.line", {
                gauge: falling.gauge,
                drop: metres(falling.drop),
                since: when(locale, Date.parse(falling.since)),
                level: metres(falling.value),
                time: when(locale, Date.parse(falling.observedAt)),
              })}
            </p>
            <p className={hint}>{t("falling.note")}</p>
          </div>
        ) : null}
        <div
          className="flex flex-col gap-2 rounded-xl border-2 border-jaga-edge p-3"
          data-signal-suggestion
        >
          <p className={hint}>{t("suggestion.title")}</p>
          <p className="text-h3 font-bold text-jaga-ink">
            {s.level ? t(`level.${s.level}`) : t("suggestion.none")}
          </p>
          {s.reasons.length > 0 && (
            <ul className="list-disc ps-5">
              {s.reasons.map((r) => (
                <li key={r.kind}>
                  {t(`reason.${r.kind}`, {
                    value: fix(r.value, r.kind.startsWith("rain") ? 0 : 2),
                    threshold: fix(r.threshold, r.kind.startsWith("rain") ? 0 : 2),
                    level: t(`level.${r.level}`),
                    time: r.at ? when(locale, r.at) : "",
                  })}
                </li>
              ))}
            </ul>
          )}
          {s.blind.length > 0 && (
            <ul className={`${hint} list-disc ps-5`} data-signal-blind>
              {s.blind.map((b) => (
                <li key={b}>{t(`blind.${b}`)}</li>
              ))}
            </ul>
          )}
          <p className={hint}>{t("suggestion.onlyAdvice")}</p>
          <Link
            href={{
              pathname: "/admin/alerts/new",
              query: {
                zone: zone.id,
                ...(s.level ? { level: s.level } : {}),
                note: draftNote(zone, now, locale),
              },
            }}
            className={`${buttonSecondary} self-start`}
            data-draft-alert
          >
            {t("suggestion.toAlerts")}
          </Link>
        </div>
      </header>

      {zone.key ? (
        <GaugeBlock
          gauge={zone.key}
          role="key"
          zone={zone}
          now={now}
          locale={locale}
          t={t}
          autoAction={autoAction}
          clearSuspectAction={clearSuspectAction}
          areas={areas}
        />
      ) : (
        <p className={hint}>{t("gauge.noKey")}</p>
      )}
      {zone.upstream ? (
        <GaugeBlock
          gauge={zone.upstream}
          role="upstream"
          zone={zone}
          now={now}
          locale={locale}
          t={t}
          autoAction={autoAction}
          clearSuspectAction={clearSuspectAction}
          areas={areas}
        />
      ) : null}
      {zone.others.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="font-bold text-jaga-ink">{t("gauge.others")}</h3>
          <ul className="flex flex-col gap-1">
            {zone.others.map((g) => {
              const st = gaugeNow(g, now);
              return (
                <li key={g.code}>
                  {g.code} {localName(g.name, locale)}:{" "}
                  {st
                    ? `${t("gauge.levelValue", { value: fix(st.value) })}, ${when(locale, st.at)}${
                        st.belowBankM === null
                          ? ""
                          : `, ${st.belowBankM > 0 ? t("gauge.below", { value: fix(st.belowBankM) }) : t("gauge.over", { value: fix(-st.belowBankM) })}`
                      }${st.stale ? `, ${t("gauge.stale", { hours: Math.round(st.ageH) })}` : ""}`
                    : t("gauge.none")}
                  <AreaBox gauge={g} areas={areas} locale={locale} t={t} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2" data-signal-rain>
        <h3 className="font-bold text-jaga-ink">{t("rain.title")}</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Figure name={t("rain.past24")}>{t("mm", { value: fix(rain.past24, 0) })}</Figure>
          <Figure name={t("rain.past72")}>{t("mm", { value: fix(rain.past72, 0) })}</Figure>
          <Figure name={t("rain.next24")}>{t("mm", { value: fix(rain.next24, 0) })}</Figure>
          {zone.rainWettest && zone.rainWettest.length > 0 ? (
            <Figure name={t("rain.nextWettest")}>
              {t("mm", {
                value: fix(rainBetween(zone.rainWettest, now, now + 72 * HOUR), 0),
              })}
            </Figure>
          ) : null}
          <Figure name={t("rain.peak72")}>
            {t("mm", { value: fix(rain.peak72, 0) })}
            {rain.peak72At ? (
              <span className={`${hint} ms-1 font-normal`}>
                {t("rain.by", { time: when(locale, rain.peak72At) })}
              </span>
            ) : null}
          </Figure>
        </dl>
        <Chart
          series={zone.rain}
          bars
          from={now - 72 * HOUR}
          to={now + 120 * HOUR}
          now={now}
          locale={locale}
          nowText={t("now")}
          height="h-28"
          emptyText={t("rain.none")}
        />
        <p className={hint}>
          {t("rain.thresholds", {
            r72: rainRefs("rain_72h_mm") || t("thresholds.unset"),
            r24: rainRefs("rain_24h_mm") || t("thresholds.unset"),
          })}
        </p>
        <p className={hint}>{t("rain.caveat")}</p>
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="flex flex-col gap-2">
          <h3 className="font-bold text-jaga-ink">{t("discharge.title")}</h3>
          <Chart
            series={discharge}
            gapH={36}
            from={now - 7 * 24 * HOUR}
            to={now + 7 * 24 * HOUR}
            now={now}
            locale={locale}
            nowText={t("now")}
            height="h-24"
            emptyText={t("discharge.none")}
          />
          <p className={hint}>{t("discharge.caveat")}</p>
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="font-bold text-jaga-ink">{t("tide.title")}</h3>
          <Chart
            series={tide}
            from={now - 24 * HOUR}
            to={now + 72 * HOUR}
            now={now}
            locale={locale}
            nowText={t("now")}
            height="h-24"
            emptyText={t("tide.none")}
          />
          <p className={hint}>{t("tide.caveat")}</p>
          <GatePanel gate={gate} locale={locale} t={t} />
        </section>
      </div>
      {zone.forecastIssuedAt ? (
        <p className={hint}>{t("forecastAt", { time: when(locale, zone.forecastIssuedAt) })}</p>
      ) : null}

      <RecessionBlock zone={zone} gate={gate} t={t} />

      <SeasonPanel
        zone={zone}
        state={season}
        notice={seasonNotice}
        references={seasonReferences}
        locale={locale}
        t={t}
        reviewAction={seasonReviewAction}
      />

      <details
        className="rounded-xl border border-jaga-line p-3"
        data-signal-thresholds
        open={saved}
      >
        <summary className="min-h-tap cursor-pointer font-bold text-jaga-ink">
          {t("thresholds.title")}
        </summary>
        <div className="flex flex-col gap-4 pt-2">
          <p className={hint}>{t("thresholds.intro")}</p>
          {SIGNAL_KEYS.filter((k) => k.startsWith("rain")).map((signal) => {
            const th = zone.thresholds.find((x) => x.signal === signal);
            return (
              <form
                key={signal}
                action={action}
                className="flex flex-col gap-2 border-t border-jaga-line pt-3"
                data-threshold-form={signal}
              >
                <input type="hidden" name="zone" value={zone.id} />
                <input type="hidden" name="signal" value={signal} />
                <p className="font-bold">
                  {t(`signal.${signal}`)}{" "}
                  <span className={`${hint} font-normal`}>
                    {th
                      ? th.provisional
                        ? t("thresholds.provisional")
                        : t("thresholds.byHand", {
                            time: th.updatedAt ? when(locale, th.updatedAt) : "",
                          })
                      : t("thresholds.unset")}
                  </span>
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(signal === "rain_72h_forecast_mm" ? (["watch"] as const) : LEVELS).map(
                    (level) => (
                      <label key={level} className="flex flex-col gap-1">
                        <span className={label}>{t(`level.${level}`)}</span>
                        <input
                          className={input}
                          name={level}
                          inputMode="decimal"
                          defaultValue={th?.levels[level] ?? ""}
                        />
                      </label>
                    ),
                  )}
                </div>
                {action ? (
                  <button type="submit" className={`${buttonPrimary} self-start`}>
                    {t("thresholds.save")}
                  </button>
                ) : null}
              </form>
            );
          })}
          <p className="border-t border-jaga-line pt-3 font-bold text-jaga-ink">
            {t("thresholds.gauges")}
          </p>
          <p className={hint}>{t("thresholds.gaugesIntro")}</p>
          {(
            [
              ...(zone.key ? [[zone.key, "key"] as const] : []),
              ...(zone.upstream ? [[zone.upstream, "upstream"] as const] : []),
              ...zone.others.map((g) => [g, "other"] as const),
            ] as const
          ).map(([gauge, role]) => (
            <GaugeLevelsBox
              key={gauge.code}
              gauge={gauge}
              role={role}
              zone={zone}
              locale={locale}
              t={t}
              action={levelsAction}
            />
          ))}
        </div>
      </details>
    </article>
  );
}

/**
 * One gauge's Watch, Warning and Evacuate, prefilled with what is stored (the pipeline's suggestion
 * or an admin's own figure). For the key and upstream gauge these are the zone's own level
 * thresholds: saving here changes both, so there is one value, not two.
 */
function spanText(t: T, low: number, high: number): string {
  const a = returnSpan(low, "low");
  const b = returnSpan(high, "high");
  if (a.unit === b.unit) return t(`recession.${a.unit}Range`, { from: a.value, to: b.value });
  return t("recession.mixedRange", {
    from: t(`recession.${a.unit}`, { n: a.value }),
    to: t(`recession.${b.unit}`, { n: b.value }),
  });
}

function median(t: T, hours: number): string {
  const m = returnSpan(hours);
  return t(`recession.${m.unit}`, { n: m.value });
}

/**
 * How fast past floods fell back at the zone's gauges (science plan Module 5): the record an admin
 * reads before writing a Return alert's window. Never a forecast, so no colour and no level.
 */
/**
 * The coastal gate (science plan Module 10): what the sea's low water is doing to this river's way
 * out. Written out in words beside the tide chart, never as a level and never in an alert colour -
 * it cannot raise anything and it cannot publish (safety rule 2). A state of `open` is still shown,
 * because "the sea is letting the river out" is worth knowing when deciding a return window.
 */
function GatePanel({ gate, locale, t }: { gate: Gate | null; locale: string; t: T }) {
  if (!gate) return <p className={hint}>{t("gate.none")}</p>;
  const { state, days, shutRun, shutFrom, reference } = gate;
  const line = reference.llw.p90;
  const metre = (v: number) => v.toFixed(2);
  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-jaga-line p-3"
      data-signal-gate={state}
      data-signal-gate-mouth={reference.id}
    >
      <h4 className="font-bold text-jaga-ink">{t("gate.title")}</h4>
      <p className="font-bold" data-gate-state>
        {t(`gate.state.${state}`)}
      </p>
      <p className={hint}>
        {state === "shut" && shutFrom !== null
          ? t("gate.shutRun", { days: shutRun, from: dayLabel(locale, shutFrom) })
          : state === "narrowing"
            ? t("gate.narrowingLine")
            : state === "open"
              ? t("gate.openLine")
              : t("gate.unknownLine")}
      </p>
      <p className={hint}>{t("gate.meaning")}</p>
      {days.length > 0 ? (
        <>
          <p className={hint}>{t("gate.days")}</p>
          <ul className="list-disc ps-5">
            {days.map((d) => (
              <li key={d.at} data-gate-day={d.shut ? "shut" : "open"}>
                {t("gate.day", {
                  day: dayLabel(locale, d.at),
                  low: metre(d.low),
                  high: metre(d.high),
                })}
                {d.shut ? <span className={`${hint} ps-1`}>({t("gate.dayShut")})</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {line !== null ? (
        <p className={hint}>{t("gate.line", { line: metre(line), days: reference.seasonDays })}</p>
      ) : null}
      <p className={hint}>{t("gate.intro")}</p>
      <p className={hint}>{t("gate.caveat")}</p>
    </div>
  );
}

function RecessionBlock({ zone, gate, t }: { zone: Zone; gate: Gate | null; t: T }) {
  const gauges = [
    ...(zone.key ? [[zone.key, "key"] as const] : []),
    ...(zone.upstream ? [[zone.upstream, "upstream"] as const] : []),
    ...zone.others.map((g) => [g, "other"] as const),
  ].filter(([g]) => g.recession && g.recession.events > 0);
  if (gauges.length === 0) return null;
  return (
    <details className="rounded-xl border border-jaga-line p-3" data-signal-recession>
      <summary className="min-h-tap cursor-pointer font-bold text-jaga-ink">
        {t("recession.title")}
      </summary>
      <div className="flex flex-col gap-3 pt-2">
        <p className={hint}>{t("recession.intro")}</p>
        <ul className="flex flex-col gap-3">
          {gauges.map(([g, role]) => {
            const r = g.recession!;
            const notes = [
              r.tidal ? t("recession.tidal") : null,
              // Only where the tide reaches the gauge: above its reach the sea adds nothing.
              slowReturn(gate, r.tidal) ? t("recession.slowReturn") : null,
              r.lake ? t("recession.lake") : null,
              r.bankSuspect ? t("recession.bankSuspect") : null,
              r.censored > 0 ? t("recession.censored", { count: r.censored }) : null,
            ].filter(Boolean);
            return (
              <li
                key={g.code}
                className="flex flex-col gap-1 border-t border-jaga-line pt-2"
                data-recession-gauge={g.code}
              >
                <p className="font-bold">
                  {g.code} · {g.name.th ?? g.name.en ?? ""}{" "}
                  <span className={`${hint} font-normal`}>{t(`recession.role.${role}`)}</span>
                </p>
                <p className={hint}>
                  {t("recession.events", {
                    count: r.events,
                    overBank: r.overBank,
                    from: r.firstSeason ?? "",
                    to: r.lastSeason ?? "",
                  })}
                </p>
                {r.toBank ? (
                  <p data-recession="bank">
                    {t("recession.toBank", {
                      median: median(t, r.toBank.p50),
                      range: spanText(t, r.toBank.p25, r.toBank.p75),
                    })}
                  </p>
                ) : null}
                {r.toWarningOverBank ? (
                  <p data-recession="warning">
                    {t("recession.toWarning", {
                      median: median(t, r.toWarningOverBank.p50),
                      range: spanText(t, r.toWarningOverBank.p25, r.toWarningOverBank.p75),
                    })}
                  </p>
                ) : null}
                {!r.toBank && !r.toWarningOverBank ? (
                  <p className={hint}>{t("recession.tooFew")}</p>
                ) : null}
                {notes.length > 0 || !r.usable ? (
                  <p className={hint}>
                    {[...notes, !r.usable ? t("recession.notUsable") : null]
                      .filter(Boolean)
                      .join(" ")}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}

/**
 * How wet this catchment already is, and whether its river has been rising for a week (science
 * plan Module 11; the owner asked for it on 9 November 2026).
 *
 * Written out in words beside the rest of the zone, never as a level and never in an alert colour:
 * it cannot raise anything and it cannot publish (safety rule 2). Every state is shown, the quiet
 * one included, and a figure the rule cannot judge says so rather than reading as calm (safety
 * rule 10). It is a record, not a forecast, and it is not early: in November 2025 at X.40A the
 * rule's days were the 23rd to the 27th and the bank was crossed on the 24th. The copy says that.
 */
function SeasonPanel({
  zone,
  state,
  notice,
  references,
  locale,
  t,
  reviewAction,
}: {
  zone: Zone;
  state: SeasonState | null;
  notice: SeasonNotice | null;
  references: SeasonReference[];
  locale: string;
  t: T;
  reviewAction?: (form: FormData) => void;
}) {
  if (!state) return null;
  const f = state.figures;
  const months = monthsFor(references, "gauge", f?.gauge ?? "");
  const rainMonths = monthsFor(references, "zone", zone.basin);
  const third = (b: Band) => t(`season.band.${b}`);
  const mm = (v: number | null) => (v === null ? t("unknown") : t("mm", { value: fix(v, 0) }));
  const metres = (v: number | null) => (v === null ? t("unknown") : `${fix(v)} m`);
  const signed = (v: number | null) =>
    v === null ? t("unknown") : `${v >= 0 ? "+" : ""}${fix(v)} m`;

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-jaga-line p-3"
      data-signal-season={state.grade}
      data-signal-season-zone={zone.id}
    >
      <h4 className="font-bold text-jaga-ink">{t("season.title")}</h4>
      <p className="font-bold" data-season-grade>
        {t(`season.grade.${state.grade}`)}
      </p>
      <p className={hint}>{t("season.intro")}</p>

      {f ? (
        <ul className="flex flex-col gap-1">
          <li data-season="floor">
            {f.gauge ? (
              <>
                {t("season.floor", {
                  gauge: f.gauge,
                  value: metres(f.floor.m),
                  rose: f.floor.roseDays ?? t("unknown"),
                  window: 7,
                  change: signed(f.floor.change7dM),
                })}{" "}
                <span className={hint}>{third(f.floor.band)}</span>
              </>
            ) : (
              t("season.floorNone")
            )}
          </li>
          {/*
           * Below or above the month's median. Context, deliberately not a condition: at X.40A the
           * floor sat in the bottom third of its November record through 5-22 November 2025 and the
           * river went over its bank on the 24th (owner's decision, 10 November 2026).
           */}
          {f.floor.vsNormalM !== null && f.floor.reference ? (
            <li className={hint} data-season="normal">
              {t("season.vsNormal", {
                value: signed(f.floor.vsNormalM),
                median: metres(f.floor.reference.p50),
                seasons: f.floor.reference.seasons ?? 0,
              })}
            </li>
          ) : null}
          <li data-season="rain15">
            {t("season.rain15", { value: mm(f.rain.d15Mm) })}{" "}
            <span className={hint}>{third(f.rain.d15Band)}</span>
          </li>
          <li className={hint} data-season="rain30">
            {t("season.rain30", { value: mm(f.rain.d30Mm) })}
          </li>
          <li data-season="season">
            {t("season.sinceOctober", { value: mm(f.rain.seasonMm) })}{" "}
            <span className={hint}>{third(f.rain.seasonBand)}</span>
          </li>
        </ul>
      ) : null}

      {f && f.blind.length > 0 ? (
        <p className={hint} data-season-blind={f.blind.join(" ")}>
          {t("season.blind", { reasons: f.blind.map((b) => t(`season.why.${b}`)).join("; ") })}
        </p>
      ) : null}
      {state.stale ? (
        <p className={hint} data-season-stale>
          {t("season.stale")}
        </p>
      ) : null}
      {f?.rain.at ? (
        <p className={hint}>{t("season.rainAt", { time: when(locale, f.rain.at) })}</p>
      ) : null}
      <p className={hint}>{t("season.caveat")}</p>

      {notice ? (
        <div
          className="flex flex-col gap-2 rounded-xl border-2 border-jaga-edge p-2"
          data-season-notice={notice.id}
        >
          <p className="font-bold">{t("season.notice.title")}</p>
          <p className={hint}>
            {t("season.notice.raised", {
              time: notice.raisedAt === null ? t("unknown") : when(locale, notice.raisedAt),
              reasons: notice.reasons.map((r) => t(`season.reason.${r}`)).join("; "),
            })}
          </p>
          <p className={hint}>{t("season.notice.yours")}</p>
          <p>
            <Link
              href={{
                pathname: "/admin/alerts/new",
                query: { zone: zone.id, level: "watch", note: seasonNote(state) },
              }}
              className={`${buttonPrimary} inline-flex`}
              data-season-draft
            >
              {t("season.notice.draft")}
            </Link>
          </p>
          {reviewAction ? (
            <form action={reviewAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="notice" value={notice.id} />
              <label className="flex flex-1 flex-col gap-1">
                <span className={label}>{t("season.notice.note")}</span>
                <input name="note" className={input} maxLength={300} />
              </label>
              <button name="status" value="sent" className={buttonSecondary} type="submit">
                {t("season.notice.markSent")}
              </button>
              <button name="status" value="dismissed" className={buttonSecondary} type="submit">
                {t("season.notice.dismiss")}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {months.length > 0 || rainMonths.length > 0 ? (
        <details data-season-months>
          <summary className="min-h-tap cursor-pointer font-bold text-jaga-ink">
            {t("season.months.title")}
          </summary>
          <div className="flex flex-col gap-2 pt-2">
            <p className={hint}>{t("season.months.intro")}</p>
            {months.map((m) => (
              <p key={`g${m.month}`} className={hint} data-season-month={m.month}>
                {t("season.months.floor", {
                  month: t(`season.month.${m.month}`),
                  low: metres(m.floor?.p33 ?? null),
                  median: metres(m.floor?.p50 ?? null),
                  high: metres(m.floor?.p67 ?? null),
                  seasons: m.seasons,
                })}
              </p>
            ))}
            {rainMonths.map((m) => (
              <p key={`z${m.month}`} className={hint} data-season-rain-month={m.month}>
                {t("season.months.rain", {
                  month: t(`season.month.${m.month}`),
                  low: mm(m.d15?.p33 ?? null),
                  median: mm(m.d15?.p50 ?? null),
                  high: mm(m.d15?.p67 ?? null),
                  seasons: m.seasons,
                })}
              </p>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function GaugeLevelsBox({
  gauge,
  role,
  zone,
  locale,
  t,
  action,
}: {
  gauge: Gauge;
  role: "key" | "upstream" | "other";
  zone: Zone;
  locale: string;
  t: T;
  action?: (form: FormData) => void;
}) {
  const signal = role === "key" ? "key_level_m" : role === "upstream" ? "upstream_level_m" : null;
  const th = signal ? zone.thresholds.find((x) => x.signal === signal) : undefined;
  const value = (level: Level) =>
    (signal ? thresholdOf(zone, signal, level) : null) ?? gauge.levels?.[level] ?? null;
  const provisional = th ? th.provisional : (gauge.levels?.provisional ?? true);
  const stored = LEVELS.some((l) => value(l) !== null);
  return (
    <form
      action={action}
      className="flex flex-col gap-2 border-t border-jaga-line pt-3"
      data-gauge-levels-box={gauge.code}
    >
      <input type="hidden" name="station" value={gauge.id ?? ""} />
      <input type="hidden" name="zone" value={zone.id} />
      <p className="font-bold">
        {t(`thresholds.role.${role}`, { code: gauge.code, name: localName(gauge.name, locale) })}{" "}
        <span className={`${hint} font-normal`}>
          {!stored
            ? t("thresholds.unset")
            : provisional
              ? t("thresholds.suggested")
              : t("thresholds.byHand", {
                  time: th?.updatedAt ? when(locale, th.updatedAt) : "",
                })}
        </span>
      </p>
      {gauge.levels?.bankSuspect ? (
        <p className={`${hint} font-bold`}>{t("thresholds.bankSuspect")}</p>
      ) : null}
      <div className="grid grid-cols-3 gap-2">
        {LEVELS.map((level) => (
          <label key={level} className="flex flex-col gap-1">
            <span className={label}>{t(`level.${level}`)}</span>
            <input
              className={input}
              name={level}
              inputMode="decimal"
              defaultValue={value(level) === null ? "" : fix(value(level)!)}
              data-level={level}
            />
          </label>
        ))}
      </div>
      {action && gauge.id ? (
        <button type="submit" className={`${buttonPrimary} self-start`}>
          {t("thresholds.saveGauge")}
        </button>
      ) : null}
    </form>
  );
}

function AutoTick({
  gauge,
  t,
  action,
  clearAction,
}: {
  gauge: Gauge;
  t: T;
  action?: (form: FormData) => void;
  clearAction?: (form: FormData) => void;
}) {
  return (
    <div className="grid gap-2">
      <form
        action={action}
        className="flex flex-wrap items-center gap-3 rounded-xl border border-jaga-line p-2"
        data-signal-auto={gauge.code}
      >
        <input type="hidden" name="station" value={gauge.id} />
        <label className="flex min-h-tap items-center gap-2">
          <input type="checkbox" name="enabled" defaultChecked={gauge.auto} className="h-6 w-6" />
          <span className="font-medium">{t("auto.gauge")}</span>
        </label>
        {action ? (
          <button type="submit" className={`${buttonSecondary} w-auto px-4`}>
            {t("auto.save")}
          </button>
        ) : null}
      </form>
      {/*
       * A gauge the alarm could not believe (9 Nov 2026). It is said in words as well as by the
       * border, never by colour alone, and it carries the way to clear it: until an admin does,
       * every crossing here waits the grace time instead of publishing at once.
       */}
      {gauge.suspectSince ? (
        <div
          className="grid gap-2 rounded-xl border-2 border-jaga-edge p-2"
          data-signal-suspect={gauge.code}
        >
          <p className="font-medium text-jaga-ink">
            {t("suspect.badge")}
            {" · "}
            <span className="font-normal text-jaga-text-2">
              {t("suspect.since", {
                time: new Date(gauge.suspectSince).toLocaleString("en-GB", {
                  timeZone: "Asia/Bangkok",
                  day: "2-digit",
                  month: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              })}
            </span>
          </p>
          {gauge.suspectNote ? <p className={hint}>{gauge.suspectNote}</p> : null}
          {clearAction ? (
            <form action={clearAction}>
              <input type="hidden" name="station" value={gauge.id} />
              <button type="submit" className={`${buttonSecondary} w-auto px-4`}>
                {t("suspect.clear")}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function AutoPanel({
  data,
  locale,
  t,
  allAction,
  modeAction,
  lineAction,
  dismissAction,
  held = [],
  heldFailed = false,
}: {
  data: Signals;
  locale: string;
  t: T;
  allAction?: (form: FormData) => void;
  modeAction?: (form: FormData) => void;
  lineAction?: (form: FormData) => void;
  dismissAction?: (form: FormData) => void;
  held?: HeldClear[];
  heldFailed?: boolean;
}) {
  const auto = data.auto ?? {
    graceMinutes: 20,
    maxAgeH: 3,
    mode: "drill" as const,
    line: true,
  };
  const inZones = (data.allGauges ?? []).filter((g) => g.zoneId);
  const on = inZones.filter((g) => g.auto).length;
  const events = data.events ?? [];
  const pending = events.filter((e) => e.status === "pending");
  const zoneName = (id: string) =>
    localName(data.zones.find((z) => z.id === id)?.name ?? {}, locale);
  const draftHref = (e: AutoEvent) => ({
    pathname: "/admin/alerts/new" as const,
    query: {
      zone: e.zoneId,
      level: e.level,
      note: `${e.gauge ?? ""} ${fix(e.value)} m (${fix(e.threshold)} m)`,
    },
  });
  return (
    <section className={`${card} border-2 border-jaga-edge`} data-signals-auto={auto.mode}>
      <h2 className="text-h3 font-bold text-jaga-ink">{t("auto.title")}</h2>
      <p>{t("auto.rule", { age: auto.maxAgeH, grace: auto.graceMinutes })}</p>
      <p className="font-bold" data-signals-auto-mode>
        {auto.mode === "real" ? t("auto.modeReal") : t("auto.modeDrill")}
      </p>
      <p className={hint}>{t("auto.count", { on, all: inZones.length })}</p>
      {/*
       * Which roads an automatic alert travels. Web push and the app always; LINE unless an admin
       * turns it off (the owner, 22 Nov 2026). Said in words, because an alert that claims a road
       * it does not travel is worse than one that claims none.
       */}
      <p className={hint} data-signals-auto-line={auto.line ? "on" : "off"}>
        {auto.line ? t("auto.lineOn") : t("auto.lineOff")}
      </p>
      {allAction || modeAction || lineAction ? (
        <div className="flex flex-wrap gap-2">
          {allAction ? (
            <>
              <form action={allAction}>
                <input type="hidden" name="station" value="all" />
                <input type="hidden" name="enabled" value="on" />
                <button
                  type="submit"
                  className={`${buttonPrimary} w-auto px-4`}
                  data-signals-all-on
                >
                  {t("auto.allOn")}
                </button>
              </form>
              <form action={allAction}>
                <input type="hidden" name="station" value="all" />
                <button
                  type="submit"
                  className={`${buttonSecondary} w-auto px-4`}
                  data-signals-all-off
                >
                  {t("auto.allOff")}
                </button>
              </form>
            </>
          ) : null}
          {modeAction ? (
            <form action={modeAction}>
              <input type="hidden" name="mode" value={auto.mode === "real" ? "drill" : "real"} />
              <button type="submit" className={`${buttonSecondary} w-auto px-4`}>
                {auto.mode === "real" ? t("auto.toDrill") : t("auto.toReal")}
              </button>
            </form>
          ) : null}
          {lineAction ? (
            <form action={lineAction}>
              {!auto.line && <input type="hidden" name="line" value="on" />}
              <button
                type="submit"
                className={`${buttonSecondary} w-auto px-4`}
                data-signals-line-toggle={auto.line ? "off" : "on"}
              >
                {auto.line ? t("auto.lineToOff") : t("auto.lineToOn")}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
      {/*
       * What the sweep leaves alone (22 Nov 2026). "Arm every gauge" reaches only the gauges whose
       * reading is the river: a station the tide or a dam's turbines move would publish from a high
       * tide, which is why SLA005 was left unarmed on the same day. Any single gauge can still be
       * armed by hand, which is a judgement; sweeping thirty is not the place to make one.
       */}
      {allAction ? <p className={hint}>{t("auto.allOnNote")}</p> : null}
      {pending.length > 0 && (
        <div className="flex flex-col gap-2" data-signals-pending={pending.length}>
          <h3 className="font-bold text-jaga-ink">{t("auto.pending")}</h3>
          {pending.map((e) => (
            <div
              key={e.id}
              className="flex flex-col gap-2 rounded-xl border-2 border-jaga-edge p-3"
            >
              <p>
                {t("auto.pendingLine", {
                  level: t(`level.${e.level}`),
                  zone: zoneName(e.zoneId),
                  gauge: e.gauge ?? "",
                  value: fix(e.value),
                  threshold: fix(e.threshold),
                  time: e.deadline ? when(locale, e.deadline) : "",
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Link href={draftHref(e)} className={`${buttonPrimary} w-auto px-4`}>
                  {t("auto.openDraft")}
                </Link>
                {dismissAction ? (
                  <form action={dismissAction} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="event" value={e.id} />
                    <label className="flex flex-col gap-1">
                      <span className={hint}>{t("auto.dismissNote")}</span>
                      <input name="note" maxLength={300} className={input} />
                    </label>
                    <button type="submit" className={`${buttonSecondary} w-auto px-4`}>
                      {t("auto.dismiss")}
                    </button>
                  </form>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
      {heldFailed ? <p className="font-bold">{t("held.failed")}</p> : null}
      {held.length > 0 && (
        <div className="flex flex-col gap-2" data-signals-held={held.length}>
          <h3 className="font-bold text-jaga-ink">{t("held.title")}</h3>
          <ul className="list-disc ps-5">
            {held.map((h) => (
              <li key={h.alertId} data-held-reason={h.kind}>
                {[
                  h.drill ? t("held.drill") : "",
                  t(`level.${h.level}`),
                  h.zoneId ? zoneName(h.zoneId) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                : {t(`held.${h.kind}`, { code: h.code ?? "" })}{" "}
                <span className={hint}>{t("held.at", { time: when(locale, h.at) })}</span>
              </li>
            ))}
          </ul>
          <p className={hint}>{t("held.note")}</p>
        </div>
      )}
      {events.some((e) => e.status !== "pending") && (
        <details>
          <summary className="min-h-tap cursor-pointer font-bold text-jaga-ink">
            {t("auto.recent")}
          </summary>
          <ul className="list-disc ps-5">
            {events
              .filter((e) => e.status !== "pending")
              .map((e) => (
                <li key={e.id}>
                  {e.createdAt ? when(locale, e.createdAt) : ""} · {t(`level.${e.level}`)} ·{" "}
                  {zoneName(e.zoneId)} · {e.gauge} {fix(e.value)} m · {t(`auto.status.${e.status}`)}
                </li>
              ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** The map view's marks, built on the server from the same read as the cards. */
function mapPoints(data: Signals, locale: string): MapPoint[] {
  return (data.allGauges ?? []).map((g) => {
    const levels = mapLevels(g, data.zones);
    const st = gaugeNow(g, data.now);
    return {
      id: g.id ?? null,
      code: g.code,
      name: localName(g.name, locale),
      agency: g.agency,
      zone: g.zoneId
        ? localName(data.zones.find((z) => z.id === g.zoneId)?.name ?? {}, locale)
        : null,
      lon: g.lon,
      lat: g.lat,
      state: gaugeState(g, data.now, levels),
      value: st ? st.value : null,
      at: st ? when(locale, st.at) : null,
      ageH: st ? st.ageH : null,
      rise: st ? st.riseM : null,
      bank: g.bank,
      warning: levels.warning ?? null,
      levels: {
        watch: levels.watch ?? null,
        warning: levels.warning ?? null,
        evacuate: levels.evacuate ?? null,
        provisional: g.levels?.provisional ?? true,
        how: g.levels?.how ?? null,
        floods: g.levels?.floods ?? null,
        bankSuspect: g.levels?.bankSuspect ?? false,
        neverReachedBank: g.levels?.neverReachedBank ?? false,
        isKey: keyLevelsFor(g, data.zones) !== undefined,
      },
      auto: g.auto === true,
      canAuto: g.zoneId !== null,
      series: g.series,
    };
  });
}

export function SignalsView({
  data,
  gates = [],
  seasons = {},
  seasonNotices = [],
  seasonReferences = [],
  seasonReviewAction,
  locale,
  t,
  action,
  notice,
  savedZone,
  view = "cards",
  autoAction,
  clearSuspectAction,
  allAction,
  modeAction,
  lineAction,
  dismissAction,
  levelsAction,
  reservoirs,
  refreshMinutes,
  falling = [],
  areas = [],
  areasFailed = false,
  areaAction,
  held = [],
  heldFailed = false,
}: {
  data: Signals;
  /** One row per river mouth (`coastal_gate_reference`); empty until the migration is applied. */
  gates?: GateReference[];
  /**
   * Season state (Module 11), all three empty until the migrations are applied: the live grade per
   * zone, the episodes raised for an admin, and the monthly reference behind both.
   */
  seasons?: Record<string, SeasonState>;
  seasonNotices?: SeasonNotice[];
  seasonReferences?: SeasonReference[];
  seasonReviewAction?: (form: FormData) => void;
  /**
   * "The water is going down" per zone (5 Dec 2026), the same rows the public map and the alert
   * card read, so the console cannot disagree with what a reader sees. Empty until the migration
   * is applied.
   */
  falling?: ZoneFalling[];
  /** Each gauge's warning area (24 Dec 2026); empty until the migration is applied. */
  areas?: GaugeArea[];
  areasFailed?: boolean;
  areaAction?: (form: FormData) => void;
  /** Automatic all-clears that are waiting, and why. */
  held?: HeldClear[];
  heldFailed?: boolean;
  locale: string;
  t: T;
  action?: (form: FormData) => void;
  notice?: string | null;
  savedZone?: string | null;
  view?: "cards" | "map";
  autoAction?: (form: FormData) => void;
  clearSuspectAction?: (form: FormData) => void;
  allAction?: (form: FormData) => void;
  modeAction?: (form: FormData) => void;
  lineAction?: (form: FormData) => void;
  dismissAction?: (form: FormData) => void;
  levelsAction?: (form: FormData) => void;
  /**
   * The reservoirs' own panel (components/admin/ReservoirLevels.tsx), passed in rather than read
   * here so this view stays the pure thing the dev examples render: the page that fetches builds
   * it. Under the gauges, because a reservoir is read after the river it feeds.
   */
  reservoirs?: ReactNode;
  /** Read the page again this often while it is open (the live page; never the example). */
  refreshMinutes?: number;
}) {
  return (
    <div className="flex flex-col gap-5" data-signals={data.zones.length} data-signals-view={view}>
      <h1 className="text-h3 font-bold text-jaga-ink">{t("title")}</h1>
      <p className={hint}>{t("intro")}</p>
      <nav aria-label={t("view.label")} className="flex gap-2">
        {(["cards", "map"] as const).map((v) => (
          <Link
            key={v}
            href={{ pathname: "/admin/signals", query: v === "map" ? { view: "map" } : {} }}
            aria-current={view === v ? "page" : undefined}
            className={`${view === v ? buttonPrimary : buttonSecondary} w-auto px-4`}
            data-signals-switch={v}
          >
            {t(`view.${v}`)}
          </Link>
        ))}
      </nav>
      {notice ? (
        <p
          role="status"
          className="rounded-xl border-2 border-jaga-edge p-3 font-bold"
          data-signals-notice
        >
          {notice}
        </p>
      ) : null}
      <section className={card} data-signal-feeds>
        <h2 className="font-bold text-jaga-ink">{t("feed.title")}</h2>
        <ul className="list-disc ps-5">
          <FeedLine
            name={t("feed.gauges")}
            feed={data.feeds.gauges}
            now={data.now}
            locale={locale}
            t={t}
          />
          <FeedLine
            name={t("feed.forecasts")}
            feed={data.feeds.signals}
            now={data.now}
            locale={locale}
            t={t}
          />
        </ul>
        <p className={hint}>{t("feed.lag")}</p>
        {refreshMinutes ? (
          <p className={hint} data-signals-refresh={refreshMinutes}>
            {t("feed.refresh", { minutes: refreshMinutes })}
          </p>
        ) : null}
        {refreshMinutes ? <RefreshEvery minutes={refreshMinutes} /> : null}
      </section>
      <AutoPanel
        data={data}
        locale={locale}
        t={t}
        allAction={allAction}
        modeAction={modeAction}
        lineAction={lineAction}
        dismissAction={dismissAction}
        held={held}
        heldFailed={heldFailed}
      />
      {areasFailed ? <p className="font-bold">{t("area.failed")}</p> : null}
      {view === "map" ? (
        <SignalsMap
          points={mapPoints(data, locale)}
          zones={{
            type: "FeatureCollection",
            features: data.zones
              .filter((z) => z.outline)
              .map((z) => ({
                type: "Feature",
                geometry: z.outline!,
                properties: { name: localName(z.name, locale) },
              })),
          }}
          action={autoAction}
          levelsAction={levelsAction}
          words={{
            title: t("map.title"),
            hint: t("map.hint"),
            states: {
              evacuate: t("map.state.evacuate"),
              warning: t("map.state.warning"),
              near: t("map.state.near"),
              normal: t("map.state.normal"),
              stale: t("map.state.stale"),
              nolevels: t("map.state.nolevels"),
            },
            close: t("map.close"),
            zone: t("map.zone", { zone: "{zone}" }),
            noZone: t("map.noZone"),
            autoOn: t("map.auto"),
            autoLabel: t("auto.gauge"),
            autoHint: t("auto.gaugeHint"),
            save: t("auto.save"),
            level: t("gauge.level"),
            measured: t("gauge.measured"),
            rise: t("gauge.rise"),
            bank: t("gauge.toBank"),
            warning: t("level.warning"),
            unknown: t("unknown"),
            notIssued: t("suggestion.onlyAdvice"),
            levels: {
              title: t("map.levels.title"),
              none: t("map.levels.none"),
              watch: t("level.watch"),
              warning: t("level.warning"),
              evacuate: t("level.evacuate"),
              provisional: t("map.levels.provisional"),
              set: t("map.levels.set"),
              fromFloods: t("map.levels.fromFloods"),
              fromRise: t("map.levels.fromRise"),
              key: t("map.levels.key"),
              bankSuspect: t("map.levels.bankSuspect"),
              neverReached: t("map.levels.neverReached"),
              note: t("map.levels.note"),
              save: t("map.levels.save"),
              hint: t("map.levels.hint"),
            },
          }}
        />
      ) : null}
      {view === "map" ? null : data.zones.length === 0 ? <p>{t("noZones")}</p> : null}
      {(view === "map" ? [] : data.zones).map((zone) => (
        <ZoneCard
          key={zone.id}
          zone={zone}
          gate={gateFor(gates, zone, data.now)}
          season={seasons[zone.id] ?? null}
          seasonNotice={openNoticeFor(seasonNotices, zone.id)}
          seasonReferences={seasonReferences}
          seasonReviewAction={seasonReviewAction}
          falling={fallingForZone(falling, zone.id)}
          now={data.now}
          locale={locale}
          t={t}
          action={action}
          autoAction={autoAction}
          clearSuspectAction={clearSuspectAction}
          levelsAction={levelsAction}
          saved={savedZone === zone.id}
          areas={{ list: areas, action: areaAction }}
        />
      ))}
      {view === "map" ? null : <MouthsWithoutZone gates={gates} locale={locale} t={t} />}
      {view === "map" ? null : reservoirs}
    </div>
  );
}

/** The gate for one zone, when a reference for its mouth exists. */
function gateFor(gates: GateReference[], zone: Zone, now: number): Gate | null {
  const reference = gates.find((g) => g.basin === zone.basin);
  return reference ? coastalGate(zone.tide, reference, now) : null;
}

/**
 * Mouths with a reference and no warning zone, so no live forecast is stored for them. Today that
 * is the Bang Nara: no zone covers Mueang Narathiwat, which is the gap the owner's question of
 * 16 Oct 2026 turned up. Named here so it is not quietly missing from the dashboard.
 */
function MouthsWithoutZone({ gates, locale, t }: { gates: GateReference[]; locale: string; t: T }) {
  const orphans = gates.filter((g) => g.basin === null);
  if (orphans.length === 0) return null;
  return (
    <section className={card} data-signal-gate-nozone>
      <h2 className="font-bold text-jaga-ink">{t("gate.noZoneTitle")}</h2>
      <ul className="list-disc ps-5">
        {orphans.map((g) => (
          <li key={g.id} className={hint}>
            {t("gate.noZone", { name: localName(g.name, locale) })}
          </li>
        ))}
      </ul>
    </section>
  );
}
