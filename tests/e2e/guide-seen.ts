/**
 * Open the page as somebody who has already been shown the guided tour.
 *
 * The tour opens itself once per device, and its card is fixed over the middle of the screen
 * with nothing behind it reachable. A browser test starts with empty storage every time, so the
 * card was over the laptop console in every one of these tests - and `elementFromPoint` found
 * the tour, not the readout the test had opened (3 Dec 2026). Marking every step seen is the
 * honest fixture: these tests are about the page, not about a first visit.
 */
import type { Page } from "@playwright/test";
import { GUIDE_SEEN_KEY, GUIDE_TOURS, stepKey } from "../../lib/guide-tour";

export async function guideAlreadySeen(page: Page) {
  const seen: Record<string, true> = {};
  for (const tour of GUIDE_TOURS) {
    for (const step of tour.steps) seen[stepKey(tour.id, step.id)] = true;
  }
  await page.addInitScript(
    ([key, value]: [string, string]) => window.localStorage.setItem(key, value),
    [GUIDE_SEEN_KEY, JSON.stringify(seen)] as [string, string],
  );
}
