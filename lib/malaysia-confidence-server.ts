import { createClient } from "@/lib/supabase/server";
import { thaiGolokReference } from "@/lib/malaysia-confidence";

/** Caller must check admin role. Both RPCs are the existing admin-only read paths. */
export async function readThaiGolok() {
  try {
    const db = await createClient();
    const [signals, levels] = await Promise.all([
      db.rpc("admin_signals"),
      db.rpc("admin_gauge_levels"),
    ]);
    if (signals.error || levels.error) return null;
    return thaiGolokReference(signals.data, levels.data);
  } catch {
    return null;
  }
}
