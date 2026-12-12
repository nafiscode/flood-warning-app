"use server";

import { redirect } from "next/navigation";
import { SOCIAL_STATUS, type SocialStatus } from "@/lib/admin-social";
import { isUuid } from "@/lib/alert-console";
import { localePath } from "@/lib/auth";
import { platformOf, SOCIAL_PROVINCES } from "@/lib/social-feed";
import { createClient } from "@/lib/supabase/server";

/**
 * The two writes of the social flood feed (A20): paste a public link, and review what the hourly
 * YouTube search found. Both go through a database function that checks the caller is an admin and
 * writes the act to the access log; this file only reads the form.
 *
 * The summary is the admin's own text in each language, as announcements are: nothing is
 * translated by a machine, and a language left empty simply shows the Thai.
 */

const words = (form: FormData, name: string, max: number) =>
  String(form.get(name) ?? "")
    .trim()
    .slice(0, max);

function summaryOf(form: FormData): Record<string, string> | null {
  const th = words(form, "th", 400);
  if (th === "") return null;
  const summary: Record<string, string> = { th };
  for (const other of ["ms", "en"] as const) {
    const value = words(form, other, 400);
    if (value !== "") summary[other] = value;
  }
  return summary;
}

const provincesOf = (form: FormData) =>
  form
    .getAll("province")
    .map(String)
    .filter((code) => SOCIAL_PROVINCES.some((p) => p === code));

export async function addSocialPost(locale: string, form: FormData) {
  const back = localePath(locale, "/admin/social");
  const url = words(form, "url", 500);
  if (platformOf(url) === null) redirect(`${back}?error=url`);
  const summary = summaryOf(form);
  if (!summary) redirect(`${back}?error=thai`);
  const provinces = provincesOf(form);
  if (provinces.length === 0) redirect(`${back}?error=province`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_social_add", {
    p_url: url,
    p_summary: summary,
    p_provinces: provinces,
    p_author: words(form, "author", 200) || null,
  });
  redirect(error ? `${back}?error=save` : `${back}?done=added`);
}

export async function reviewSocialPost(locale: string, form: FormData) {
  const id = form.get("post");
  const to = SOCIAL_STATUS.find((s) => s === form.get("to")) as SocialStatus | undefined;
  const from = SOCIAL_STATUS.find((s) => s === form.get("from")) ?? "pending";
  const back = `${localePath(locale, "/admin/social")}?status=${from}`;
  if (!isUuid(id) || !to) redirect(`${back}&error=save`);
  // Approving needs a summary written here; hiding or rejecting one needs nothing.
  const summary = to === "approved" ? summaryOf(form) : null;
  if (to === "approved" && !summary) redirect(`${back}&error=thai`);
  const provinces = provincesOf(form);
  if (to === "approved" && provinces.length === 0) redirect(`${back}&error=province`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_social_review", {
    p_id: id,
    p_status: to,
    p_summary: summary,
    p_provinces: to === "approved" ? provinces : null,
  });
  if (error) redirect(`${back}&error=save`);
  redirect(
    `${back}&done=${to === "approved" ? "approved" : to === "rejected" ? "rejected" : "hidden"}`,
  );
}
