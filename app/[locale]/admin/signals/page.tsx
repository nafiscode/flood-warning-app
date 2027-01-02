import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ReservoirLevels } from "@/components/admin/ReservoirLevels";
import { SignalsView } from "@/components/admin/Signals";
import { isAdminHere } from "@/lib/admin-guard";
import { toReferences } from "@/lib/coastal-gate";
import { toDamLevelsList } from "@/lib/dam-levels";
import { toGaugeAreas, toHeldClears } from "@/lib/gauge-areas";
import { toSeasonNotices, toSeasonReferences, toSeasonStates } from "@/lib/season-state";
import { toSignals, withGaugeLevels, withRecession, withWettest } from "@/lib/signals";
import { createClient } from "@/lib/supabase/server";
import { toZoneFalling } from "@/lib/water-falling";
import { hint } from "@/lib/ui";
import {
  dismissAutoAlarm,
  clearGaugeSuspect,
  reviewGaugeArea,
  reviewSeasonNotice,
  setAutoAlarm,
  setAutoAlarmDam,
  setAutoLine,
  setAutoMode,
  setDamLevels,
  setGaugeLevels,
  setThreshold,
} from "./actions";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/signals">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "signals" });
  return { title: t("title") };
}

export const dynamic = "force-dynamic";

/** Gauges are fetched every 15 minutes; reading the page every 5 shows a new one within 5. */
const REFRESH_MINUTES = 5;

/**
 * The signal dashboard (spec 6.3): per warning zone, the gauges against their thresholds, the
 * rain behind and ahead, the modelled flow, the tide, and a suggested level with its reasons.
 * Advisory only. The one thing this page can change is a threshold; publishing an alert is done
 * on the alert console, by a person (safety rule 2).
 */
export default async function SignalsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/signals">) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  if (!(await isAdminHere())) return null;
  const t = await getTranslations("signals");
  const supabase = await createClient();
  const [
    { data, error },
    levels,
    wettest,
    recession,
    gates,
    dams,
    season,
    seasonRef,
    notices,
    falling,
    areas,
    heldLog,
  ] = await Promise.all([
    supabase.rpc("admin_signals"),
    supabase.rpc("admin_gauge_levels"),
    supabase.rpc("admin_signal_wettest"),
    // Missing until the migration is applied: then `data` is null and the block is simply not
    // drawn.
    supabase.rpc("admin_gauge_recession"),
    supabase.rpc("admin_coastal_gate"),
    // The reservoirs, with their two shares and the alarm's tick (27 Oct 2026).
    supabase.rpc("admin_dam_levels"),
    // Season state (Module 11, 10 Nov 2026): the live grade per zone, the monthly reference
    // behind it, and the episodes raised for an admin. All three missing until the migrations
    // are applied, and each mapper then returns nothing rather than throwing.
    supabase.rpc("admin_season_signals"),
    supabase.rpc("admin_season_state"),
    supabase.rpc("admin_season_notices", { p_days: 60 }),
    // "The water is going down" per zone (5 Dec 2026): the same figures the public map and the
    // alert card show, so the console and the reader never disagree. Missing until the
    // migration is applied, and then the mapper simply returns nothing.
    supabase.rpc("zone_water_falling"),
    // Each gauge's warning area and its review mark (24 Dec 2026).
    supabase.rpc("admin_gauge_areas"),
    // Why automatic all-clears are waiting (29 Dec 2026). Admins read the audit log under RLS.
    supabase
      .from("audit_log")
      .select("entity_id, ts, details")
      .eq("action", "auto_all_clear_held")
      .eq("entity", "alerts")
      .order("ts", { ascending: false })
      .order("id", { ascending: false })
      .limit(100),
  ]);
  if (error) return <p className={hint}>{t("noZones")}</p>;
  const signals = toSignals(data);
  const heldIds = [...new Set((heldLog.data ?? []).map((r) => String(r.entity_id)))];
  const heldAlerts =
    heldIds.length > 0
      ? await supabase
          .from("alerts")
          .select("id, level, is_drill")
          .in("id", heldIds)
          .is("cancelled_at", null)
          .is("superseded_by", null)
      : null;
  const saved = typeof query.saved === "string" ? query.saved : null;
  const autoNotice =
    query.autosaved === "1"
      ? t("auto.saved")
      : query.error === "auto"
        ? t("auto.error")
        : query.levels === "1"
          ? t("map.levels.saved")
          : query.error === "levels"
            ? t("map.levels.error")
            : query.damLevels === "1"
              ? t("reservoirs.saved")
              : query.error === "damLevels"
                ? t("reservoirs.error")
                : query.damAuto === "1"
                  ? t("reservoirs.autoSaved")
                  : query.error === "damAuto"
                    ? t("reservoirs.autoError")
                    : query.season === "1"
                      ? t("season.saved")
                      : query.error === "season"
                        ? t("season.error")
                        : query.areaSaved === "1"
                          ? t("area.saved")
                          : query.error === "area"
                            ? t("area.error")
                            : null;
  const notice =
    autoNotice ??
    (saved ? t("thresholds.saved") : query.error === "threshold" ? t("thresholds.error") : null);
  const reservoirs = toDamLevelsList(dams.data);
  // A dam is named to the reader; its code means nothing to most.
  const held = toHeldClears(heldLog.data, heldAlerts?.data, signals.now).map((h) => {
    const dam = h.kind === "dam" ? reservoirs.find((d) => d.code === h.code) : undefined;
    return dam ? { ...h, code: dam.name[locale] ?? dam.name.th ?? h.code } : h;
  });
  return (
    <SignalsView
      data={withRecession(
        withWettest(withGaugeLevels(signals, levels.data), wettest.data),
        recession.data,
      )}
      gates={toReferences(gates.data)}
      seasons={toSeasonStates(season.data)}
      seasonReferences={toSeasonReferences(seasonRef.data)}
      seasonNotices={toSeasonNotices(notices.data)}
      falling={toZoneFalling(falling.data)}
      areas={toGaugeAreas(areas.data)}
      areasFailed={!!areas.error}
      areaAction={reviewGaugeArea.bind(null, locale)}
      held={held}
      heldFailed={!!(heldLog.error || heldAlerts?.error)}
      seasonReviewAction={reviewSeasonNotice.bind(null, locale)}
      locale={locale}
      t={(key, values) => t(key as never, values as never)}
      action={setThreshold.bind(null, locale)}
      notice={notice}
      savedZone={saved}
      view={query.view === "map" ? "map" : "cards"}
      autoAction={setAutoAlarm.bind(null, locale)}
      clearSuspectAction={clearGaugeSuspect.bind(null, locale)}
      allAction={setAutoAlarm.bind(null, locale)}
      modeAction={setAutoMode.bind(null, locale)}
      lineAction={setAutoLine.bind(null, locale)}
      dismissAction={dismissAutoAlarm.bind(null, locale)}
      levelsAction={setGaugeLevels.bind(null, locale)}
      reservoirs={
        <ReservoirLevels
          dams={reservoirs}
          t={(key, values) => t(key as never, values as never)}
          locale={locale}
          levelsAction={setDamLevels.bind(null, locale)}
          autoAction={setAutoAlarmDam.bind(null, locale)}
        />
      }
      refreshMinutes={REFRESH_MINUTES}
    />
  );
}
