/**
 * A short memory for the public map's safe places (29 Nov 2026).
 *
 * The places barely change, but they cost the database about a second of work to assemble, and
 * every edge cache miss paid it again. This keeps the last answer in the running server for a few
 * minutes. It is a per-instance memory, not a shared cache: a freshly started instance still asks
 * the database once. The effect is fewer database calls, never a different answer.
 *
 * Staleness is bounded in both directions. Fresh enough to reuse: `ttlMs`. If the database cannot
 * answer, an older copy is served for up to `staleMs` rather than an error, so the map keeps its
 * places during a hiccup. After that the error is passed on, and the map's own guard decides.
 * A place that is closed or reopened by an admin reaches the map within `ttlMs`.
 */
export type Loaded<T> = { data: T | null; error: unknown };

export function createPlacesCache<T>(ttlMs: number, staleMs: number, now: () => number = Date.now) {
  let entry: { at: number; value: T } | null = null;
  let inflight: Promise<Loaded<T>> | null = null;

  return async function get(load: () => Promise<Loaded<T>>): Promise<Loaded<T>> {
    if (entry && now() - entry.at < ttlMs) return { data: entry.value, error: null };
    // Two visitors arriving together share one question to the database.
    inflight ??= load()
      .catch((error: unknown): Loaded<T> => ({ data: null, error }))
      .finally(() => {
        inflight = null;
      });
    const answer = await inflight;
    if (!answer.error && answer.data) {
      entry = { at: now(), value: answer.data };
      return answer;
    }
    if (entry && now() - entry.at < staleMs) return { data: entry.value, error: null };
    return answer;
  };
}
