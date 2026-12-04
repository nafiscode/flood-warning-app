import { inService } from "@/lib/features";
import { toPublicAlert, type PublicAlert, type PublicStatus } from "@/lib/public-status";
import { toZoneFalling } from "@/lib/water-falling";
import { supabaseConfigured } from "@/lib/supabase/env";
import { CACHE_60S, createPublicClient, unavailable } from "@/lib/supabase/public";

/**
 * Every alert in force, for the home screen and the map: one address for everyone, kept at the
 * edge for 60 s. It carries no issuer identity and nothing about reports or SOS (safety rule 6).
 * A failure is an error, never an empty list: "no alerts" must not be shown by mistake.
 *
 * It carries the falling-water markers too (5 Dec 2026). Those are decoration beside a level, so
 * they are treated the other way round from the alerts: if that one query fails the alerts still
 * go out, without markers. An alert must never be lost for want of an ornament.
 */
export async function GET() {
  if (!supabaseConfigured()) return unavailable();
  const supabase = createPublicClient();
  const [{ data, error }, falling] = await Promise.all([
    supabase.rpc("public_alert_status"),
    supabase.rpc("zone_water_falling"),
  ]);
  if (error || !Array.isArray(data)) return unavailable();
  const body: PublicStatus = {
    generatedAt: new Date().toISOString(),
    inService: inService(),
    alerts: (data as Record<string, unknown>[])
      .map(toPublicAlert)
      .filter((a): a is PublicAlert => a !== null),
    falling: falling.error ? [] : toZoneFalling(falling.data),
  };
  return Response.json(body, { headers: { "Cache-Control": CACHE_60S } });
}
