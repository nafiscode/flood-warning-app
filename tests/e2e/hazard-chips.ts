import { expect, type Page } from "@playwright/test";

/**
 * Bring the hazard buttons into view before one of them is clicked.
 *
 * They are not on the page by themselves any more. On a phone and a tablet they sit behind the
 * first pill of the bar above the map, which reads "flood - all four provinces"; on a laptop
 * console they are in the hazard bar, which the owner asked on 28 Oct 2026 to have folded away
 * when the map opens so the map gets the room. Either way the button is in the DOM and
 * invisible, so a click on it waits out the whole test.
 *
 * Which of the two it is only becomes true once the page has worked out that it is on a laptop,
 * which is after the first paint: a single pass at the disclosures can run before either is
 * there and then find the chips folded away a moment later. So this keeps trying until the chip
 * itself is visible, and never touches a disclosure that is already open.
 */
export async function openHazardChips(page: Page, hazard = "fire") {
  const chip = page.locator(`[data-hazard=${hazard}]`);
  await expect(chip).toHaveCount(1);
  const open = async (locator: ReturnType<Page["locator"]>, shut: () => Promise<boolean>) => {
    if ((await locator.isVisible()) && (await shut())) await locator.click();
  };
  for (let round = 0; round < 12; round += 1) {
    if (await chip.isVisible()) return;
    const phone = page.locator("[data-phone-pill=place]");
    const fold = page.locator("[data-filters-toggle]");
    await open(phone, async () => (await phone.getAttribute("aria-expanded")) !== "true");
    await open(fold, async () => (await fold.getAttribute("data-filters-toggle")) === "shut");
    // On a phone and a tablet the hazards still to come wait behind one more button of their own
    // (the owner, 16 Oct 2026); a laptop has the room to show them all and does not have it.
    const more = page.locator("[data-more-hazards]");
    await open(more, async () => (await more.getAttribute("aria-expanded")) !== "true");
    if (await chip.isVisible()) return;
    await page.waitForTimeout(250);
  }
  await expect(chip).toBeVisible();
}
