"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { peopleTambons, readAreas, zoneMap } from "@/lib/admin-alerts";
import {
  alertChannels,
  areaChoice,
  chosenTambons,
  drillAudience,
  isUuid,
  updateHours,
  windowOf,
} from "@/lib/alert-console";
import { checkCorrection, CORRECTION_FIELDS } from "@/lib/alert-reason";
import { getSessionProfile, isAdminRole, localePath } from "@/lib/auth";
import { inService } from "@/lib/features";
import { lineAlert } from "@/lib/line-server";
import { pushAlert } from "@/lib/push-server";
import { createClient } from "@/lib/supabase/server";

const HOUR = 3_600_000;

/**
 * Publish an alert (spec 6.2). A person pressed the button: nothing else calls this (safety
 * rule 2). The words are built in the database from the reviewed template, so no message text
 * passes through here at all; the database also checks the caller is an admin, that the area and
 * the next-update time are there, and that Evacuate was confirmed a second time.
 *
 * Until the service is switched on at launch an alert is a drill, which the public cannot see,
 * unless the admin chose "real alert" at the review step (the owner, 13 Oct: real alerts may be
 * tested before launch). Drill is the default, so a real one is always a deliberate choice.
 *
 * A drill may also be sent (the owner, 20 Oct): the admin ticks who is to receive it, and the
 * database swaps the template's instructions for the drill message before anything leaves. The
 * ticks mean nothing on a real alert, and are dropped here as well as refused there.
 */
export async function publishAlert(locale: string, form: FormData) {
  const supersedes = isUuid(form.get("supersedes")) ? String(form.get("supersedes")) : null;
  const back = `${localePath(locale, "/admin/alerts/new")}?${supersedes ? `supersedes=${supersedes}&` : ""}error=`;

  const template = form.get("template");
  if (!isUuid(template)) redirect(`${back}template`);
  const hours = updateHours(form.get("hours"));
  if (hours === null) redirect(`${back}nextUpdate`);
  const onset = windowOf(form.get("onsetFrom"), form.get("onsetTo"));
  const returning = windowOf(form.get("returnFrom"), form.get("returnTo"));
  if (!onset.ok || !returning.ok) redirect(`${back}window`);

  const areas = await readAreas();
  const choice = areaChoice((name) => form.getAll(name));
  const tambons = chosenTambons(
    areas.tambons.map((t) => t.code),
    choice,
    zoneMap(areas),
    choice.people ? await peopleTambons() : [],
  );
  if (tambons.length === 0) redirect(`${back}area`);

  // Once the service is on, every new alert is real. Before that the admin chooses at the review
  // step, and anything but an explicit "real" is a drill. A replacement keeps the kind of the
  // alert it replaces; the database refuses a mismatch.
  const mode = form.get("mode");
  const drill = supersedes ? mode === "drill" : inService() ? false : mode !== "real";
  // Only a drill has an audience, and only a sent one has a non-empty list.
  const audience = drill ? drillAudience(form.getAll("drillAudience")) : [];
  const sent = audience.length > 0;
  /*
   * The roads it may travel. LINE is the metered one, so an admin may leave it out - the owner
   * asked for this so a drill need not spend the month's quota. The database keeps the choice
   * and refuses the road that was not ticked, so this is a form field and not a secret.
   */
  const channels = alertChannels(form.getAll("channels"));

  const supabase = await createClient();
  const { data: published, error } = await supabase.rpc("admin_publish_alert", {
    p_template: template,
    p_tambons: tambons,
    p_next_update_at: new Date(Date.now() + hours * HOUR).toISOString(),
    p_note: String(form.get("note") ?? "").trim() || null,
    p_onset_from: onset.range?.[0] ?? null,
    p_onset_to: onset.range?.[1] ?? null,
    p_return_from: returning.range?.[0] ?? null,
    p_return_to: returning.range?.[1] ?? null,
    p_supersedes: supersedes,
    p_drill: drill,
    p_confirm_evacuate: form.get("confirmEvacuate") === "yes",
    p_drill_audience: audience,
    p_channels: channels,
  });
  if (error) {
    const why =
      error.code === "P0002"
        ? "gone"
        : error.message.includes("Evacuate")
          ? "evacuate"
          : error.message.includes("replace each other")
            ? "drillMix"
            : "save";
    redirect(`${back}${why}`);
  }
  /*
   * The phones following these tambons are told (A7). After the answer has gone back to the
   * admin, so a slow push service never holds up the publishing; a silent drill is not pushed,
   * and the alert stands in the app, on the map and in the bell whether or not a notification
   * leaves. A sent drill goes down exactly this road - that is what it is for - and the
   * database narrows the addresses to the audience that was ticked.
   */
  if ((!drill || sent) && typeof published === "string") {
    after(async () => {
      // Two roads, neither waiting for the other, and only the ones that were ticked.
      await Promise.all([
        channels.includes("push") ? pushAlert(supabase, published) : null,
        channels.includes("line") ? lineAlert(supabase, published) : null,
      ]);
    });
  }
  redirect(`${localePath(locale, "/admin/alerts")}?done=published`);
}

/** "Nothing has changed; we will look again in ...": moves only the next-update time. */
/**
 * The admin's own tick (owner, 15 Oct): hear every alert Jaga sends, anywhere, as a real alert
 * with its sound - or (unticked, the default) only those for their own home and watched places.
 */
export async function setAllAlerts(locale: string, form: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_all_alerts", { p_on: form.get("all") === "yes" });
  redirect(`${localePath(locale, "/admin/alerts")}?${error ? "error=save" : "done=bell"}`);
}

export async function extendAlert(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/alerts");
  const id = form.get("alert");
  const hours = updateHours(form.get("hours"));
  if (!isUuid(id) || hours === null) redirect(`${back}?error=save`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_extend_alert", {
    p_alert: id,
    p_next_update_at: new Date(Date.now() + hours * HOUR).toISOString(),
    p_note: String(form.get("note") ?? "").trim() || null,
  });
  if (error) redirect(`${back}?error=${error.code === "P0002" ? "gone" : "save"}`);
  redirect(`${back}?done=extended`);
}

/**
 * Correct the reason of a flood Watch in force: the three languages' reason text and nothing
 * else. **Nothing is sent** - no push, no LINE, no new alert - and this action must stay that way.
 * The database checks the caller, the alert, the text and that the screen was not out of date,
 * and writes the old and new words to the audit log.
 */
export async function correctAlertReason(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/alerts");
  const session = await getSessionProfile();
  if (!session || !isAdminRole(session.role)) redirect(`${back}?error=save`);
  const id = form.get("alert");
  const checked = checkCorrection(
    Object.fromEntries(CORRECTION_FIELDS.map((f) => [f, form.get(f)])),
  );
  if (!isUuid(id) || !checked.ok || form.get("confirm") !== "yes") {
    redirect(`${back}?error=correction`);
  }
  // A form sends line breaks as CR LF; the stored words are compared without the CR.
  const expected = (name: string) => String(form.get(name) ?? "").replace(/\r/g, "");
  const { value } = checked;

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_correct_alert_reason", {
    p_alert: id,
    p_expected_th: expected("expectedTh"),
    p_expected_ms: expected("expectedMs"),
    p_expected_en: expected("expectedEn"),
    p_reason_th: value.reasonTh,
    p_reason_ms: value.reasonMs,
    p_reason_en: value.reasonEn,
    p_source_name: value.sourceName,
    p_source_url: value.sourceUrl,
    p_justification: value.justification,
  });
  if (error) {
    const why =
      error.code === "P0002"
        ? "gone"
        : error.code === "55000"
          ? "stale"
          : error.code === "0A000"
            ? "blocked"
            : "save";
    redirect(`${back}?error=${why}`);
  }
  redirect(`${back}?done=corrected`);
}

/** Withdraw an alert. A reason is required: it is the only record of why people were un-warned. */
export async function cancelAlert(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/alerts");
  const id = form.get("alert");
  const note = String(form.get("note") ?? "")
    .trim()
    .slice(0, 400);
  if (!isUuid(id)) redirect(`${back}?error=save`);
  if (note === "") redirect(`${back}?error=reason`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_cancel_alert", { p_alert: id, p_note: note });
  if (error) redirect(`${back}?error=${error.code === "P0002" ? "gone" : "save"}`);
  redirect(`${back}?done=cancelled`);
}
