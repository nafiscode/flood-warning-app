import { malaysiaLayerEnabled } from "@/lib/features";
import { readMalaysiaLive } from "@/lib/malaysia-live";

/*
 * No segment config on purpose: a GET handler is not cached by default (Next 16 route handlers
 * guide), and "force-dynamic" would also force the upstream fetch to no-store, losing the shared
 * five-minute cache that keeps us inside the source's request limit (lib/malaysia-live.ts).
 */
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Live Malaysian river points for the public map. Off unless JAGA_MALAYSIA_LIVE is "1": then it
 * answers 404 and asks nobody anything. Never cached by a browser, the edge or the service worker
 * (the path is deliberately not one of lib/offline-warm.ts's public data paths, so /api stays
 * network-only): an old river reading must not be able to reappear.
 */
export async function GET() {
  if (!malaysiaLayerEnabled()) return new Response(null, { status: 404, headers: NO_STORE });
  return Response.json(await readMalaysiaLive(), { headers: NO_STORE });
}
