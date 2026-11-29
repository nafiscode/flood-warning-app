import { createClient } from "@/lib/supabase/server";

/** A place the signed-in person watches, as the SOS and food-and-water screens send for it. */
export type WatchedPlace = { id: string; label: string; lat: number; lon: number };

/**
 * The watched place a request is for (`?place=<id>`, spec 4.9), read with the person's own
 * session so only their own rows can come back. A request for a watched place is sent from that
 * place's own point, not from where the person is: that is how someone away from home, or outside
 * the four provinces altogether, can still ask for help for the people they watch over there.
 * Null when not signed in, no such place, or the database cannot be reached: the screen then sends
 * a plain request instead of failing.
 */
export async function readWatchedPlace(id: unknown): Promise<WatchedPlace | null> {
  if (typeof id !== "string") return null;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("saved_places")
      .select("id, label, point")
      .eq("id", id)
      .maybeSingle();
    const point = data?.point as { coordinates: [number, number] } | null;
    if (!data || !point) return null;
    return {
      id: data.id as string,
      label: data.label as string,
      lat: point.coordinates[1],
      lon: point.coordinates[0],
    };
  } catch {
    return null;
  }
}
