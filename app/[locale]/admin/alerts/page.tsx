import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AllAlertsTick, AutoAlarmLog } from "@/components/admin/AutoAlarmLog";
import { ReasonCorrection } from "@/components/admin/ReasonCorrection";
import { PublicGaugeReason } from "@/components/alerts/PublicGaugeReason";
import { canCorrectReason, residentsSeeGeneratedReason } from "@/lib/alert-reason";
import { previewNow as requestNow } from "@/lib/role-preview";
import { DualTime } from "@/components/admin/DualTime";
import { LineQuota } from "@/components/admin/LineQuota";
import { AlertBadge } from "@/components/alerts/AlertBadge";
import { AlertStatus } from "@/components/alerts/AlertStatus";
import { Link } from "@/i18n/navigation";
import { readAlerts, readAreas } from "@/lib/admin-alerts";
import {
  alertState,
  NEXT_UPDATE_HOURS,
  reasonFixMessages,
  type AdminAlert,
} from "@/lib/alert-console";
import { getSessionProfile, isAdminRole } from "@/lib/auth";
import { toAutoAlarm, type AutoAlarm } from "@/lib/notices";
import { createClient } from "@/lib/supabase/server";
import { inService } from "@/lib/features";
import { reasonFor, toPublicAlert, type PublicAlert } from "@/lib/public-status";
import { toGauge } from "@/lib/map-data";
import { AutoGaugeReview } from "@/components/admin/AutoGaugeReview";
import {
  buttonPrimary,
  buttonSecondary,
  card,
  errorNotice,
  hint,
  input,
  label,
  notice,
} from "@/lib/ui";
import { cancelAlert, correctAlertReason, extendAlert, setAllAlerts } from "./actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/alerts">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "alertConsole" });
  return { title: t("title") };
}

export const dynamic = "force-dynamic";

const DONE = ["published", "extended", "cancelled", "bell", "corrected"] as const;
const ERRORS = ["save", "gone", "reason", "correction", "stale", "blocked"] as const;
const EVENTS = [
  "alert_published",
  "alert_reason_corrected",
  "alert_extended",
  "alert_superseded",
  "alert_cancelled",
  "dam_release_sent",
] as const;
const NAMES_SHOWN = 4;

/**
 * The alert console's front page (spec 6.2): what is in force, what an admin can do to each
 * alert - say it still stands, replace it, withdraw it - and everything that came before, with
 * who did what and when. Drills are listed with real alerts and marked; the public sees neither
 * the mark nor the drill.
 *
 * The admin layout has turned away everyone who is not an admin, and the database functions
 * check again.
 */
export default async function AdminAlerts({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/alerts">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  // The layout turns a visitor away, but a page is rendered alongside its layout: read nothing
  // for someone who is not an admin, rather than ask the database and be refused.
  const session = await getSessionProfile();
  if (!session || !isAdminRole(session.role)) return null;
  const t = await getTranslations("alertConsole");
  const fixMessages = reasonFixMessages(await getMessages());
  const tEvidence = await getTranslations("autoGaugeEvidence");
  const supabase = await createClient();
  const [alerts, areas, autoRead, feedRead, publicRead, gaugeRead] = await Promise.all([
    readAlerts(100),
    readAreas(),
    supabase.rpc("admin_auto_alarms", { p_days: 30 }),
    supabase.rpc("admin_notice_feed"),
    supabase.rpc("public_alert_status"),
    supabase.rpc("station_status"),
  ]);
  const publicAlerts = new Map(
    (!publicRead.error && Array.isArray(publicRead.data)
      ? (publicRead.data as Record<string, unknown>[])
      : []
    )
      .map(toPublicAlert)
      .filter((a): a is PublicAlert => a !== null)
      .map((a) => [a.id, a] as const),
  );
  const gauges = (
    !gaugeRead.error && Array.isArray(gaugeRead.data)
      ? (gaugeRead.data as Record<string, unknown>[])
      : []
  ).map(toGauge);
  // The request's own time, read by the helper the preview page uses, so the render stays pure.
  const now = requestNow();
  const autoAlarms = (
    Array.isArray(autoRead.data) ? (autoRead.data as Record<string, unknown>[]) : []
  )
    .map(toAutoAlarm)
    .filter((a): a is AutoAlarm => a !== null);
  const allAlerts =
    !feedRead.error && (feedRead.data as { allAlerts?: unknown } | null)?.allAlerts === true;
  const names = new Map(
    areas.tambons.map((tb) => [tb.code, locale === "th" || !tb.name_en ? tb.name_th : tb.name_en]),
  );
  const inForce = alerts.filter((a) => alertState(a) === "inForce");
  const ended = alerts.filter((a) => alertState(a) !== "inForce");
  const done = DONE.find((d) => d === query.done);
  const error = ERRORS.find((e) => e === query.error);

  const areaText = (a: AdminAlert) => {
    const shown = a.tambons.slice(0, NAMES_SHOWN).map((code) => names.get(code) ?? code);
    const more = a.tambons.length - shown.length;
    return more > 0
      ? t("card.areaMore", { names: shown.join(", "), more })
      : t("card.area", { names: shown.join(", ") });
  };

  const body = (a: AdminAlert) => (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {alertState(a) === "inForce" ? (
          <AlertStatus level={a.level} nextUpdateAt={new Date(a.nextUpdateAt)} />
        ) : (
          <AlertBadge level={a.level} />
        )}
        {a.drill && (
          <span
            className="inline-flex min-h-tap items-center rounded-full border-2 border-jaga-edge px-3 font-bold"
            data-drill="true"
          >
            {t("drillTag")}
          </span>
        )}
        {alertState(a) !== "inForce" && (
          <span className="font-bold text-jaga-text-2">{t(`state.${alertState(a)}`)}</span>
        )}
      </div>
      <p className="font-bold text-jaga-ink">
        {t("card.tambons", { count: a.tambons.length })}
        <span className={`block font-normal ${hint}`}>{areaText(a)}</span>
      </p>
      <p>
        <span className={`block ${hint}`}>{t("card.reason")}</span>
        {reasonFor(a, locale)}
      </p>
      {alertState(a) === "inForce" && publicAlerts.has(a.id) && (
        <AutoGaugeReview alert={publicAlerts.get(a.id)!} gauges={gauges} now={now} />
      )}
      <p lang={a.messages[locale] ? locale : "th"}>{a.messages[locale] ?? a.messages.th}</p>
      <p className={hint}>
        {t("card.issued", { name: a.issuedBy ?? "–" })} <DualTime iso={a.issuedAt} />
      </p>
      {alertState(a) === "inForce" ? (
        <p className="font-medium">
          {t("card.nextUpdate")} <DualTime iso={a.nextUpdateAt} />
        </p>
      ) : (
        a.endedAt && (
          <p className={hint}>
            {t("card.ended")} <DualTime iso={a.endedAt} />
          </p>
        )
      )}
      {a.onset && (
        <p className={hint}>
          {t("card.onset")} <DualTime iso={a.onset[0]} /> – <DualTime iso={a.onset[1]} />
        </p>
      )}
      {a.returnWindow && (
        <p className={hint}>
          {t("card.returnWindow")} <DualTime iso={a.returnWindow[0]} /> –{" "}
          <DualTime iso={a.returnWindow[1]} />
        </p>
      )}
      <details>
        <summary className="flex min-h-tap cursor-pointer items-center underline">
          {t("card.history", { count: a.events.length })}
        </summary>
        <ol className="flex flex-col gap-2 pt-1" data-history={a.events.length}>
          {a.events.map((e, i) => {
            const said = e.details.note ?? e.details.justification;
            const note = typeof said === "string" ? said : "";
            const known = EVENTS.find((k) => k === e.action);
            return (
              <li key={i} className={hint} data-event={e.action}>
                <span className="font-medium text-jaga-text">
                  {known ? t(`event.${known}`) : e.action}
                </span>
                {" · "}
                {e.by ?? "–"}
                {" · "}
                <DualTime iso={e.at} />
                {note && <span className="block">{note}</span>}
              </li>
            );
          })}
        </ol>
      </details>
    </>
  );

  return (
    <div className="flex flex-col gap-5" data-alert-console={inForce.length}>
      <h1 className="text-h3 font-bold text-jaga-ink">{t("title")}</h1>
      <p className={hint}>{t("intro")}</p>
      {/* What LINE has left this month, before anyone sends (A7; warned from 70%). */}
      <LineQuota />
      {!inService() && (
        <p className={errorNotice} data-drill-mode="true">
          {t("drillMode")}
        </p>
      )}
      {done && (
        <p role="status" className={notice}>
          {t(`done.${done}`)}
        </p>
      )}
      {error && (
        <p role="alert" className={errorNotice}>
          {t(`error.${error}`)}
        </p>
      )}
      <Link href="/admin/alerts/new" className={buttonPrimary} data-new-alert="true">
        {t("new")}
      </Link>

      <h2 className="text-body font-bold text-jaga-ink">
        {t("inForce.title", { count: inForce.length })}
      </h2>
      {publicRead.error && inForce.length > 0 && <p className={hint}>{tEvidence("unavailable")}</p>}
      {inForce.length === 0 && <p className="font-medium">{t("inForce.none")}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        {inForce.map((a) => (
          <article key={a.id} className={card} data-alert={a.id} data-level={a.level}>
            {body(a)}
            <details>
              <summary className="flex min-h-tap cursor-pointer items-center font-medium underline">
                {t("extend.summary")}
              </summary>
              <form action={extendAlert.bind(null, locale)} className="flex flex-col gap-3 pt-2">
                <input type="hidden" name="alert" value={a.id} />
                <label htmlFor={`hours-${a.id}`} className={label}>
                  {t("extend.hours")}
                </label>
                <select id={`hours-${a.id}`} name="hours" defaultValue="3" className={input}>
                  {NEXT_UPDATE_HOURS.map((hours) => (
                    <option key={hours} value={hours}>
                      {t("hours", { hours })}
                    </option>
                  ))}
                </select>
                <label htmlFor={`extend-note-${a.id}`} className={label}>
                  {t("extend.note")}
                </label>
                <input id={`extend-note-${a.id}`} name="note" maxLength={400} className={input} />
                <p className={hint}>{t("extend.hint")}</p>
                <button type="submit" className={buttonSecondary} data-extend="true">
                  {t("extend.send")}
                </button>
              </form>
            </details>
            {canCorrectReason(a) && (
              <details>
                <summary className="flex min-h-tap cursor-pointer items-center font-medium underline">
                  {t("reasonFix.summary")}
                </summary>
                <NextIntlClientProvider messages={fixMessages}>
                  <ReasonCorrection
                    // A changed reason starts the form again, so no stale draft survives it.
                    key={JSON.stringify([a.reason, a.messages.reason_ms, a.messages.reason_en])}
                    alertId={a.id}
                    current={{
                      th: a.reason,
                      ms: a.messages.reason_ms ?? "",
                      en: a.messages.reason_en ?? "",
                    }}
                    generated={residentsSeeGeneratedReason(a, publicAlerts.get(a.id))}
                    publicNow={
                      publicAlerts.has(a.id) && (
                        <PublicGaugeReason alert={publicAlerts.get(a.id)!} />
                      )
                    }
                    action={correctAlertReason.bind(null, locale)}
                  />
                </NextIntlClientProvider>
              </details>
            )}
            {a.kind === "dam_release" ? (
              <p className={hint}>{t("damNote")}</p>
            ) : (
              <Link
                href={`/admin/alerts/new?supersedes=${a.id}`}
                className={buttonSecondary}
                data-replace="true"
              >
                {t("replace")}
              </Link>
            )}
            <details>
              <summary className="flex min-h-tap cursor-pointer items-center font-medium underline">
                {t("cancel.summary")}
              </summary>
              <form action={cancelAlert.bind(null, locale)} className="flex flex-col gap-3 pt-2">
                <input type="hidden" name="alert" value={a.id} />
                <label htmlFor={`cancel-note-${a.id}`} className={label}>
                  {t("cancel.reason")}
                </label>
                <input
                  id={`cancel-note-${a.id}`}
                  name="note"
                  required
                  maxLength={400}
                  className={input}
                />
                <p className={hint}>{t("cancel.hint")}</p>
                <button type="submit" className={buttonSecondary} data-cancel="true">
                  {t("cancel.send")}
                </button>
              </form>
            </details>
          </article>
        ))}
      </div>

      {/* What the automatic alarm did, and how much of all this rings in this admin's bell. */}
      <AutoAlarmLog alarms={autoAlarms} t={t} locale={locale} />
      <AllAlertsTick on={allAlerts} action={setAllAlerts.bind(null, locale)} t={t} />

      <h2 className="text-body font-bold text-jaga-ink">{t("ended.title")}</h2>
      {ended.length === 0 && <p className={hint}>{t("ended.none")}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        {ended.map((a) => (
          <article key={a.id} className={card} data-ended={a.id}>
            {body(a)}
          </article>
        ))}
      </div>
    </div>
  );
}
