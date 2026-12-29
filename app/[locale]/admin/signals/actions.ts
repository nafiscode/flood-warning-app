"use server";

import { redirect } from "next/navigation";
import { localePath } from "@/lib/auth";
import { LEVELS, SIGNAL_KEYS } from "@/lib/signals";
import { createClient } from "@/lib/supabase/server";

/**
 * An admin sets a threshold by hand (spec 6.3; A8). The database function checks the caller is an
 * admin, refuses anything that is not a number above nought, marks the threshold as no longer
 * provisional and writes the change to the access log. Changing a threshold publishes nothing: it
 * only moves the line a suggestion is measured against.
 */
export async function setThreshold(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/signals");
  const zone = String(form.get("zone") ?? "");
  const signal = SIGNAL_KEYS.find((k) => k === form.get("signal"));
  const levels: Record<string, number> = {};
  for (const level of LEVELS) {
    const text = String(form.get(level) ?? "")
      .trim()
      .replace(",", ".");
    if (text === "") continue;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0) redirect(`${back}?error=threshold`);
    levels[level] = value;
  }
  if (!/^[0-9a-f-]{36}$/i.test(zone) || !signal || Object.keys(levels).length === 0)
    redirect(`${back}?error=threshold`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_threshold", {
    p_zone: zone,
    p_signal: signal,
    p_levels: levels,
  });
  redirect(error ? `${back}?error=threshold` : `${back}?saved=${zone}`);
}

const backTo = (locale: string, form: FormData) =>
  localPath(locale, form.get("view") === "map" ? "/admin/signals?view=map" : "/admin/signals");
const localPath = (locale: string, path: string) => localePath(locale, path);

/**
 * The automated alarm for one gauge, or ("all") for every gauge in a warning zone (the owner's
 * decision of 14 Oct 2026). The database checks the caller is an admin and logs the change.
 */
export async function setAutoAlarm(locale: string, form: FormData) {
  const station = String(form.get("station") ?? "");
  const enabled = form.get("enabled") === "on";
  const all = station === "all";
  if (!all && !/^[0-9a-f-]{36}$/i.test(station))
    redirect(`${localePath(locale, "/admin/signals")}?error=auto`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_auto_alarm", {
    p_station: all ? null : station,
    p_enabled: enabled,
  });
  const back = backTo(locale, form);
  redirect(`${back}${back.includes("?") ? "&" : "?"}${error ? "error=auto" : "autosaved=1"}`);
}

/**
 * An admin marks a gauge's warning area as read, or takes the mark off (24 Dec 2026). The page
 * sends back the codes it showed, and the database refuses the mark when the list has changed
 * since. It checks the caller is an admin and logs the change.
 */
export async function reviewGaugeArea(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/signals");
  const station = String(form.get("station") ?? "");
  const reviewed = form.get("reviewed") === "on";
  if (!/^[0-9a-f-]{36}$/i.test(station)) redirect(`${back}?error=area`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_review_gauge_area", {
    p_station: station,
    p_reviewed: reviewed,
    p_tambons: form.getAll("tambon").map(String),
  });
  redirect(error ? `${back}?error=area` : `${back}?areaSaved=1#area-${station}`);
}

/**
 * An admin says a gauge may be believed again (9 Nov 2026). While a gauge is marked, every
 * crossing on it is held for the grace time instead of publishing at once, so clearing the mark
 * is what puts it back on the fast path. The database checks the caller is an admin and logs it.
 */
export async function clearGaugeSuspect(locale: string, form: FormData) {
  const station = String(form.get("station") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(station))
    redirect(`${localePath(locale, "/admin/signals")}?error=auto`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_clear_gauge_suspect", {
    p_station: station,
    p_note: null,
  });
  const back = backTo(locale, form);
  redirect(`${back}${back.includes("?") ? "&" : "?"}${error ? "error=auto" : "autosaved=1"}`);
}

/** Drill or real for what the automated alarm publishes. */
export async function setAutoMode(locale: string, form: FormData) {
  const mode = form.get("mode") === "real" ? "real" : "drill";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_auto_alarm_mode", { p_mode: mode });
  redirect(`${localePath(locale, "/admin/signals")}?${error ? "error=auto" : "autosaved=1"}`);
}

/**
 * Whether an alert the automated alarm publishes also travels LINE (the owner, 22 Nov 2026:
 * "add in the Alert, that I can switch on or off, as of now make it on as default, but I can
 * switch off anytime"). It changes the roads of alerts still to come, never one already sent, and
 * it cannot make the alarm speak or stay silent. The database checks the caller is an admin and
 * logs who turned it which way.
 */
export async function setAutoLine(locale: string, form: FormData) {
  const on = form.get("line") === "on";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_auto_alarm_line", { p_on: on });
  redirect(`${localePath(locale, "/admin/signals")}?${error ? "error=auto" : "autosaved=1"}`);
}

/**
 * One reservoir's two shares of capacity (the owner, 27 Oct 2026). An empty box takes that rule
 * off the reservoir, which is why null is sent rather than refused: the database then grades it on
 * release, inflow and rise alone, as every dam was graded before 26 October.
 */
export async function setDamLevels(locale: string, form: FormData) {
  const back = backTo(locale, form);
  const join = back.includes("?") ? "&" : "?";
  const dam = String(form.get("dam") ?? "");
  const read = (name: string): number | null | "bad" => {
    const text = String(form.get(name) ?? "")
      .trim()
      .replace(",", ".")
      .replace("%", "");
    if (text === "") return null;
    const value = Number(text);
    return Number.isFinite(value) && value > 0 && value <= 150 ? value : "bad";
  };
  const [nearFull, full] = [read("nearFull"), read("full")];
  if (!/^[a-z0-9_]{2,40}$/.test(dam) || [nearFull, full].includes("bad"))
    redirect(`${back}${join}error=damLevels`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_dam_levels", {
    p_dam: dam,
    p_near_full_pct: nearFull,
    p_full_pct: full,
    p_note: null,
  });
  redirect(`${back}${join}${error ? "error=damLevels" : "damLevels=1"}#reservoirs`);
}

/** The automatic alarm for one reservoir, armed or disarmed. */
export async function setAutoAlarmDam(locale: string, form: FormData) {
  const back = backTo(locale, form);
  const join = back.includes("?") ? "&" : "?";
  const dam = String(form.get("dam") ?? "");
  const enabled = form.get("enabled") === "on";
  if (!/^[a-z0-9_]{2,40}$/.test(dam)) redirect(`${back}${join}error=damAuto`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_auto_alarm_dam", {
    p_dam: dam,
    p_enabled: enabled,
  });
  redirect(`${back}${join}${error ? "error=damAuto" : "damAuto=1"}#reservoirs`);
}

/** Stop a waiting draft from being published by itself. */
export async function dismissAutoAlarm(locale: string, form: FormData) {
  const event = String(form.get("event") ?? "");
  const note = String(form.get("note") ?? "").trim();
  const supabase = await createClient();
  const { error } = /^[0-9a-f-]{36}$/i.test(event)
    ? await supabase.rpc("admin_dismiss_auto_alarm", { p_event: event, p_note: note || null })
    : { error: true };
  redirect(`${localePath(locale, "/admin/signals")}?${error ? "error=auto" : "autosaved=1"}`);
}

/**
 * One gauge's Watch, Warning and Evacuate (the owner, 14 Oct 2026). The database checks the
 * caller is an admin, that the levels rise in that order, and logs the change; a zone's key gauge
 * moves its zone's threshold with it. Levels are metres above mean sea level and may be below
 * nought near the sea.
 */
export async function setGaugeLevels(locale: string, form: FormData) {
  const back = backTo(locale, form);
  const join = back.includes("?") ? "&" : "?";
  const station = String(form.get("station") ?? "");
  const read = (name: string): number | null | "bad" => {
    const text = String(form.get(name) ?? "")
      .trim()
      .replace(",", ".");
    if (text === "") return null;
    const value = Number(text);
    return Number.isFinite(value) && Math.abs(value) < 10000 ? value : "bad";
  };
  const [watch, warning, evacuate] = [read("watch"), read("warning"), read("evacuate")];
  if (!/^[0-9a-f-]{36}$/i.test(station) || [watch, warning, evacuate].includes("bad"))
    redirect(`${back}${join}error=levels`);
  const note = String(form.get("note") ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_gauge_levels", {
    p_station: station,
    p_watch: watch,
    p_warning: warning,
    p_evacuate: evacuate,
    p_note: note || null,
  });
  // From a zone's threshold boxes: open that zone's boxes again on return.
  const zone = String(form.get("zone") ?? "");
  const again = /^[0-9a-f-]{36}$/i.test(zone) ? `&saved=${zone}` : "";
  redirect(`${back}${join}${error ? "error=levels" : `levels=1${again}`}`);
}

/**
 * What an admin decided about a season notice (science plan Module 11, 10 Nov 2026): marked as
 * acted on, or dismissed. It records the judgement and nothing else - sending a Watch is the alert
 * console's job, from a reviewed template, by a person (safety rule 2).
 */
export async function reviewSeasonNotice(locale: string, form: FormData) {
  const notice = String(form.get("notice") ?? "");
  const status = form.get("status") === "sent" ? "sent" : "dismissed";
  const note = String(form.get("note") ?? "").slice(0, 300) || null;
  const back = backTo(locale, form);
  const join = back.includes("?") ? "&" : "?";
  if (!/^[0-9a-f-]{36}$/i.test(notice)) redirect(`${back}${join}error=season`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_season_notice_review", {
    p_notice: notice,
    p_status: status,
    p_note: note,
  });
  redirect(`${back}${join}${error ? "error=season" : "season=1"}`);
}
