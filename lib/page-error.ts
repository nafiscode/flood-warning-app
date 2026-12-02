/**
 * What the page's error screen (app/[locale]/error.tsx) needs to decide, kept apart so it can be
 * tested without a browser.
 */

/**
 * A piece of the app that could not be downloaded, rather than a fault in it. The usual cause is
 * a new deploy: a page opened (or kept by the service worker) before it still names the old
 * files, which the free Vercel plan does not keep. A fresh load fixes it, so the screen does that
 * by itself, once.
 */
export function isStaleBuild(error: { name?: string; message?: string }): boolean {
  if (error.name === "ChunkLoadError") return true;
  return /Loading (CSS )?chunk|dynamically imported module|Importing a module script failed|Failed to load chunk/i.test(
    error.message ?? "",
  );
}

/** A short code for the screen, so a person can read out or screenshot what went wrong. */
export function problemCode(error: { name?: string; message?: string; digest?: string }): string {
  if (error.digest) return error.digest;
  const text = `${error.name ?? "Error"}: ${error.message ?? ""}`.replace(/\s+/g, " ").trim();
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

const RELOAD_KEY = "jaga.page-error.reloaded";
/** Not twice inside this window, so a page that fails every time cannot reload forever. */
export const RELOAD_GUARD_MS = 60_000;

/** Whether to reload now; remembers that it did. False where storage cannot be used. */
export function reloadOnce(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (now - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}
