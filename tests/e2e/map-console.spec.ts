/**
 * The laptop console (the owner, 16 Oct 2026): on a wide screen with a mouse the live map is an
 * operations dashboard, and on every phone and tablet it is exactly the single column it always
 * was. Both halves of that promise are checked here, in one file, because it is the pair that
 * matters: a change that gains the console and costs the phone is not a win.
 */
import { expect, type Page, test } from "@playwright/test";
import { damAnswer } from "./dam-answer";
import { guideAlreadySeen } from "./guide-seen";
import { openHazardChips } from "./hazard-chips";
import th from "../../messages/th.json";

const BANA = { code: "940104", nameTh: "บานา", nameEn: "Bana" };

const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

const HAZARDS = [
  {
    code: "flood",
    status: "active",
    name: { th: "น้ำท่วม" },
    description: {},
    placeholder: {},
    hotline: "1784",
  },
  {
    code: "fire",
    status: "coming_soon",
    name: { th: "ไฟไหม้" },
    description: {},
    placeholder: { th: "ยังไม่มีการเตือนภัยนี้ ไม่ได้แปลว่าไม่มีความเสี่ยง" },
    hotline: "199",
  },
];

const AREAS = {
  provinces: [{ code: "94", nameTh: "ปัตตานี", nameEn: "Pattani", status: "active" }],
  tambons: [
    {
      code: BANA.code,
      nameTh: BANA.nameTh,
      nameEn: BANA.nameEn,
      districtCode: "9401",
      districtTh: "เมืองปัตตานี",
      districtEn: "Mueang Pattani",
      provinceCode: "94",
      lat: 6.87821,
      lon: 101.27191,
    },
  ],
};

const GAUGES = [
  {
    id: "g-over",
    name: { th: "สถานีหนึ่ง" },
    lat: 6.8,
    lon: 101.2,
    value: 9.1,
    observedAt: minutes(-20),
    status: "above_evacuate",
    bank: 8.8,
    // Its own three levels, which the details card draws the cross-section from (19 Nov 2026).
    watch: 6.5,
    warning: 7.8,
    evacuate: 8.8,
    provisionalLevels: true,
    // Its week: the eight daily lows the card counts "rose on N of 7 days" from, and draws as a
    // line (22 Nov 2026). A real riser, so the sentence and the chart both have something to say.
    roseDays: 5,
    weekChange: 0.9,
    weekFloors: [3.46, 3.47, 3.35, 3.3, 3.51, 3.94, 4.32, 4.36],
  },
  {
    id: "g-ok",
    name: { th: "สถานีสอง" },
    lat: 6.6,
    lon: 101.4,
    value: 2.1,
    observedAt: minutes(-20),
    status: "normal",
    bank: 8,
  },
];

/**
 * Four stations for the walk the home screen's "see these stations on the map" link starts
 * (the owner, 5 Dec 2026): three rivers that have risen, of different seriousness, and one that
 * has not risen but is the nearest to the reader's own area.
 */
const RISING_GAUGES = [
  {
    id: "r-watch",
    name: { th: "สถานีเฝ้าระวัง" },
    lat: 7.3,
    lon: 100.6,
    value: 6.9,
    observedAt: minutes(-15),
    status: "above_watch",
    rise3h: 0.3,
    bank: 8.8,
  },
  {
    id: "r-over",
    name: { th: "สถานีล้นตลิ่ง" },
    lat: 7.4,
    lon: 100.5,
    value: 9.2,
    observedAt: minutes(-15),
    status: "above_evacuate",
    rise3h: 0.2,
    bank: 8.8,
  },
  {
    id: "r-near",
    name: { th: "สถานีใกล้ตลิ่ง" },
    lat: 7.5,
    lon: 100.4,
    value: 8.1,
    observedAt: minutes(-15),
    status: "above_warning",
    rise3h: 0.25,
    bank: 8.8,
  },
  {
    id: "r-mine",
    name: { th: "สถานีข้างบ้าน" },
    lat: 6.81,
    lon: 101.21,
    value: 2.1,
    observedAt: minutes(-15),
    status: "normal",
    rise3h: 0,
    bank: 8,
  },
];

const ALERT = {
  id: "e2e-console",
  hazard: "flood",
  level: "warning",
  reason: "ระดับน้ำสูงขึ้น",
  messages: { th: "ข้อความทดสอบ" },
  issuedAt: minutes(-60),
  nextUpdateAt: minutes(120),
  onset: null,
  returnWindow: null,
  source: null,
  tambons: [BANA.code],
};

async function serve(page: Page) {
  await guideAlreadySeen(page);
  await page.route("**/api/public/status", (route) =>
    route.fulfill({
      json: { generatedAt: new Date().toISOString(), inService: true, alerts: [ALERT] },
    }),
  );
  await page.route("**/api/public/map", (route) =>
    route.fulfill({ json: { places: [], reports: [], gauges: GAUGES } }),
  );
  await page.route("**/api/public/gauges", (route) => route.fulfill({ json: { gauges: GAUGES } }));
  await page.route("**/api/public/places*", (route) =>
    route.fulfill({ json: { people: [], parking: [] } }),
  );
  await page.route("**/api/public/hazards", (route) =>
    route.fulfill({ json: { hazards: HAZARDS } }),
  );
  await page.route("**/api/geo/areas", (route) => route.fulfill({ json: AREAS }));
  await page.route("**/api/public/reports", (route) =>
    route.fulfill({ json: { generatedAt: new Date().toISOString(), tambons: [] } }),
  );
  await page.route("**/api/public/weather**", (route) =>
    route.fulfill({ status: 503, json: { error: "unavailable" } }),
  );
  /*
   * One reservoir that is reporting. Without this the console reads the real answer, and a
   * database built from the seed carries the five reservoirs but not one reading of them -
   * so damFigures draws no detail and no pin, which is right (it never says "all normal"
   * about reservoirs nobody has heard from, safety rule 10) and left four tests below
   * looking for a readout the app was correct to withhold (3 Dec 2026).
   */
  await page.route("**/api/public/dam", (route) => route.fulfill({ json: twoReservoirs() }));
}

/**
 * Two reservoirs, not one: the meters are a column, and a column of one proves nothing about
 * how they stack. The second is the first with its own code, name and figure - enough for the
 * console, which reads the reservoirs as a list.
 */
function twoReservoirs() {
  const answer = damAnswer("watchful");
  const first = answer.dams[0]!;
  const second = {
    ...first,
    code: "bang_nara",
    name: { th: "เขื่อนบางนรา", en: "Bang Nara Dam" },
    storageMaxMcm: 420,
    storageNormalMcm: 380,
    signal: { ...first.signal, storageMcm: 290, percentFull: 69 },
  };
  return { ...answer, dams: [first, second] };
}

/**
 * Three points off the coast, with hours either side of now, so the sea's own card has stations
 * to step through whatever the real model is doing today.
 */
async function serveSea(page: Page) {
  const hour = 3_600_000;
  const now = Date.now();
  const hours = Array.from({ length: 30 }, (_, i) => ({
    t: now - 6 * hour + i * hour,
    wave: 0.4,
    waveFrom: 45,
    wavePeriod: 6,
    wind: 12,
    windFrom: 50,
    gust: 18,
    sea: 0.2,
  }));
  await page.route("**/api/public/sea", (route) =>
    route.fulfill({
      json: {
        fetchedAt: new Date(now).toISOString(),
        points: [
          { id: "pattani", province: "94", lat: 6.98, lon: 101.35, hours },
          { id: "saiburi", province: "94", lat: 6.78, lon: 101.7, hours },
          { id: "narathiwat", province: "96", lat: 6.52, lon: 101.92, hours },
        ],
      },
    }),
  );
}

/**
 * What GISTDA saw, as Jaga's own route passes it on: two hexagons off in Narathiwat, well away
 * from the view the map opens on, so a map that does not travel to them is a map that fails.
 */
async function servedSatellite(page: Page) {
  const hexagon = (lon: number, lat: number) => ({
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [lon, lat],
          [lon + 0.01, lat],
          [lon + 0.01, lat + 0.01],
          [lon, lat + 0.01],
          [lon, lat],
        ],
      ],
    },
    properties: { m2: 120_000 },
  });
  await page.route("**/api/public/satellite-flood**", (route) =>
    route.fulfill({
      json: {
        days: 7,
        fetchedAt: new Date().toISOString(),
        cells: 2,
        km2: 0.24,
        passDays: ["2026-10-18"],
        truncated: false,
        features: [hexagon(101.79, 6.41), hexagon(101.82, 6.44)],
      },
    }),
  );
}

/** A clear day over Bana, and the area chosen on this device, so the console has a sky to draw. */
async function serveWeather(page: Page) {
  await page.addInitScript(
    (area) => window.localStorage.setItem("jaga.area", JSON.stringify(area)),
    {
      code: BANA.code,
      nameTh: BANA.nameTh,
      nameEn: BANA.nameEn,
      districtTh: "เมืองปัตตานี",
      districtEn: "Mueang Pattani",
      provinceTh: "ปัตตานี",
      provinceEn: "Pattani",
      lat: 6.87821,
      lon: 101.27191,
      from: "list",
    },
  );
  await page.route("**/api/public/weather?**", (route) =>
    route.fulfill({
      json: {
        lat: 6.87821,
        lon: 101.27191,
        timezone: "Asia/Bangkok",
        at: new Date().toISOString(),
        tempC: 28.2,
        feelsC: 34,
        humidity: 80,
        rainMm: 0,
        windKmh: 5,
        windFrom: "se",
        isDay: true,
        code: 0,
        hours: [],
        days: [],
      },
    }),
  );
}

/**
 * Where a block sits on the page, so two layouts can be compared without reading pixels by eye.
 * A block the page is not laying out - one inside a disclosure that is shut - has no box, and
 * comes back as null rather than as a corner at 0,0 that would read as a second column.
 */
const boxOf = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    return { top: Math.round(r.top + window.scrollY), left: Math.round(r.left) };
  }, selector);

const BLOCKS = [
  "#map-province",
  '[data-map-features="map"]',
  "[data-mode=risk]",
  "[data-map-frame]",
  "[data-basemap]",
  "[data-legend]",
];

/*
 * The heaviest tests in the suite: a 1,440 px console with a real MapLibre map in it, and a dozen
 * boxes measured against each other in each test. Several of them were already finishing in 29 of
 * their 30 seconds on the CI runner, where two of them share one server, and tipped over the
 * moment any of them gained a step. Nothing here is waiting on something that may never come -
 * every wait is an expect with its own short deadline - so a longer deadline for the test as a
 * whole costs nothing when it passes and reports the truth when it does not (3 Dec 2026).
 */
test.describe.configure({ timeout: 90_000 });

test.describe("the live map on a laptop", () => {
  test.use({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
  });

  test("is a dashboard: a rail, the map and a rail, edge to edge", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    const shell = page.locator("[data-map-console]");
    await expect(shell).toHaveCSS("display", "grid");
    // The page runs the full width of the screen: no empty margins beside the console.
    expect(
      await page.evaluate(() => getComputedStyle(document.querySelector("#main")!).maxWidth),
    ).toBe("none");

    // Three columns: the rail, the map and the rail, left to right.
    const [rail, map, side] = await Promise.all([
      boxOf(page, '[data-console-area="rail"]'),
      boxOf(page, '[data-console-area="map"]'),
      boxOf(page, '[data-console-area="side"]'),
    ]);
    expect(rail!.left).toBeLessThan(map!.left);
    expect(map!.left).toBeLessThan(side!.left);

    // Each rail scrolls by itself, so the map never leaves the screen while a card is read.
    for (const area of ["rail", "side"]) {
      await expect(page.locator(`[data-console-area="${area}"]`)).toHaveCSS("overflow-y", "auto");
    }

    // The map is given real height, not a strip.
    const frame = await page.locator("[data-map-frame]").boundingBox();
    expect(frame!.height).toBeGreaterThan(280);
  });

  test("reads out the four figures, and says the level in words, not by colour", async ({
    page,
  }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-console-tiles]")).toBeVisible();

    for (const tile of ["alerts", "gauges", "dam", "reports"]) {
      await expect(page.locator(`[data-console-tile="${tile}"]`)).toBeVisible();
    }
    /*
     * One tambon at Warning: the badge carries the word, and the count is beside it. Scoped to
     * the alerts tile, because the summary above the map counts the same levels with the same
     * component (17 Oct) - which is the point of sharing it, and makes a page-wide locator two.
     */
    const warning = page.locator('[data-console-tile="alerts"] [data-console-level="warning"]');
    await expect(warning).toContainText(th.alert.level.warning);
    await expect(warning).toContainText("1");
    // A measurement is never dressed as an alert level (safety rule 2).
    await expect(page.locator('[data-console-tile="gauges"] [data-level]')).toHaveCount(0);
    await expect(page.locator('[data-console-tile="gauges"]')).toContainText(
      th.map.console.gauges.over.replace("{count}", "1"),
    );
    // Every tile says how far it reaches and how old it is.
    await expect(page.locator('[data-console-tile="gauges"]')).toContainText(
      th.map.console.scope.all,
    );
  });

  test("the readouts never blink for anyone but an admin", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-console-tiles]")).toBeVisible();
    /*
     * This visitor is signed out, and a warning is in force with a gauge over its bank - the very
     * state that makes an admin's console ask for a look. For everyone else the figures are the
     * same and the screen is still (the owner, 16 Oct: these only appear for an admin).
     */
    await expect(page.locator('[data-console-tile="alerts"]')).toContainText(
      th.alert.level.warning,
    );
    await expect(page.locator("[data-console-tile][data-console-alarm]")).toHaveCount(0);
  });

  /*
   * The owner, 20 Oct 2026: switching on the flood a satellite saw takes the risk classes off,
   * brings the map to the hexagons and blinks them, and closing it puts all of that back.
   *
   * What the map itself does with the frame and the blinking needs WebGL, which this browser
   * does not give the test; those are held by tests/unit/map.test.tsx, where MapView is a stub
   * that reports the box and the blink it was asked for. What is checked here is the real page
   * and the real route: that the switch, the answer and the close button carry the layers with
   * them.
   */
  test("what the satellite saw takes the risk classes off, and closing puts them back", async ({
    page,
  }) => {
    await serve(page);
    await servedSatellite(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    const risk = page.locator('[data-map-features="map"] [data-map-chip="risk"]');
    await expect(risk).toHaveAttribute("aria-pressed", "true");

    await page.locator("[data-satellite-toggle] input").check();
    await expect(page.locator("[data-satellite-status]")).toHaveAttribute(
      "data-satellite-status",
      "some",
    );
    await expect(risk).toHaveAttribute("aria-pressed", "false");

    // Closing it from under its own detail, which is where the reader has just been reading.
    await page.locator("[data-satellite-close]").click();
    await expect(risk).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-satellite-close]")).toHaveCount(0);
    await expect(page.locator("[data-satellite]")).toHaveAttribute("data-satellite", "off");
  });

  /*
   * The owner, 23 Oct 2026, on an iPad: in full screen, opening the satellite's panel "shows the
   * description but I can't scroll down to see the rest".
   *
   * The rail had `overflow: visible` from the day full screen was built, when it held only the
   * way out and the six chips. The satellite's panel moved into it on 22 Oct and opens to about
   * 300 px more, and because the full-screen console is `position: fixed` there is no page
   * behind it to scroll either - so the end of the panel could not be reached at all.
   *
   * The assertion is the reader's own question: can I get to the bottom of what I opened. It is
   * put to the rail rather than to a pixel height, so it holds whatever the panel grows into.
   */
  test("in full screen the layer rail scrolls, so the end of a panel can be reached", async ({
    page,
  }) => {
    await serve(page);
    await servedSatellite(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    await page.locator('[data-map-full-toggle="open"]').click();
    await expect(page.locator("[data-map-full]")).toHaveCount(1);

    // Switched on from inside full screen, which is where the owner was.
    await page.locator("[data-satellite-toggle] input").check();
    await expect(page.locator("[data-satellite-status]")).toHaveAttribute(
      "data-satellite-status",
      "some",
    );

    const rail = page.locator('[data-console-area="rail"]');
    const close = page.locator("[data-satellite-close]");
    await expect(close).toHaveCount(1);

    // The panel is longer than the rail - that is the whole situation - and the rail must say so.
    const scroll = await rail.evaluate((el) => ({
      overflowY: getComputedStyle(el).overflowY,
      over: el.scrollHeight > el.clientHeight + 2,
    }));
    expect(scroll.overflowY).toBe("auto");
    expect(scroll.over).toBe(true);

    // And scrolling it brings the end of the panel into the rail, and onto the screen.
    await rail.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const reached = await close.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const box = el.closest('[data-console-area="rail"]')!.getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.bottom <= window.innerHeight;
    });
    expect(reached).toBe(true);
  });

  /** The owner, 20 Oct 2026: one button back to the map as it opens. */
  test("resets to the layers the map opens with", async ({ page }) => {
    await serve(page);
    await servedSatellite(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    const gauges = page.locator('[data-map-features="map"] [data-map-chip="gauges"]');
    await gauges.click();
    await expect(gauges).toHaveAttribute("aria-pressed", "false");
    await page.locator("[data-satellite-toggle] input").check();
    await expect(page.locator("[data-satellite-status]")).toBeVisible();

    await page.locator("[data-map-reset]").click();
    await expect(gauges).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-map-features="map"] [data-map-chip="risk"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator("[data-satellite]")).toHaveAttribute("data-satellite", "off");
  });

  /** The owner, 18 Oct: the map on its own, with only the layer pickers beside it. */
  test("opens the map on its own, keeping the layer pickers and the hotlines", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    const before = (await page.locator("[data-map-frame]").boundingBox())!;

    await page.locator('[data-map-full-toggle="open"]').click();
    await expect(page.locator("[data-map-full]")).toHaveCount(1);

    // The dashboard goes: no weather bar, no legend.
    await expect(page.locator("[data-console-sky]")).toBeHidden();
    await expect(page.locator("[data-legend]")).toBeHidden();

    /*
     * The five readouts stay, in a column on the right (the owner, 23 Oct 2026: "also bring the
     * 5 cards that show live monitoring to be on Right side of the map, align vertically"). The
     * strip used to go with the rest of the dashboard, and then the reservoirs' and the rivers'
     * figures could not be reached in full screen at all.
     */
    await expect(page.locator("[data-console-tiles]")).toBeVisible();
    const cards = page.locator("[data-console-tile] [data-tile-card]");
    await expect(cards).toHaveCount(5);
    const boxes = [];
    for (let i = 0; i < 5; i += 1) boxes.push((await cards.nth(i).boundingBox())!);
    /*
     * They float ON the map, at its right-hand edge (the owner, 23 Oct: "should float on the map
     * itself"), so the map keeps all the width it had and the cards sit inside it.
     */
    const mapBox = (await page.locator("[data-map-frame]").boundingBox())!;
    for (const box of boxes) {
      expect(box.x).toBeGreaterThan(mapBox.x + mapBox.width / 2);
      expect(box.x + box.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + 1);
    }
    // Translucent, and yet not thin: the card keeps most of its surface so its words stay readable.
    const alpha = await cards.first().evaluate((el) => {
      const m = /\/\s*([\d.]+)\)/.exec(getComputedStyle(el).backgroundColor);
      return m ? Number(m[1]) : 1;
    });
    expect(alpha).toBeLessThan(1);
    expect(alpha).toBeGreaterThanOrEqual(0.85);
    // One above the next, all in the same column: a ladder, not a row.
    expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1);
    const tops = boxes.map((b) => Math.round(b.y));
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    // And open, not folded: the dam card says how all the reservoirs stand without being hovered.
    await expect(page.locator('[data-console-tile="dam"] [data-tile-more]').first()).toBeVisible();

    // What is left beside the map is what decides what the map draws - including the two the
    // owner asked to bring over, the satellite's flood and the safe places.
    await expect(page.locator('[data-map-features="map"]')).toBeVisible();
    await expect(page.locator("[data-satellite]")).toBeVisible();
    await expect(page.locator("[data-map-layers]")).toHaveCount(1);
    // The basemap is no longer a panel in the rail; it is a button on the map itself.
    await expect(page.locator("[data-basemap] legend")).toBeHidden();
    await expect(page.locator("[data-map-basemap-picker]")).toBeVisible();
    await page.locator("[data-basemap-open]").click();
    // The same buttons as the panel's, drawn on the map; the panel's own copy stays hidden.
    await expect(
      page.locator('[data-map-basemap-picker] [data-basemap-choice="terrain"]'),
    ).toBeVisible();

    // The map is bigger than it was, and the way out is beside it.
    const after = (await page.locator("[data-map-frame]").boundingBox())!;
    expect(after.height).toBeGreaterThan(before.height);
    await expect(page.locator("[data-map-full-exit]")).toBeVisible();

    /*
     * Safety rule 4: the hotlines are one tap away, always. The bar keeps its place at the foot
     * of the screen and the map stops above it, so neither hides the other.
     */
    const hotlines = (await page.locator("footer").boundingBox())!;
    await expect(page.locator("footer")).toBeVisible();
    expect(after.y + after.height).toBeLessThanOrEqual(hotlines.y + 1);

    // Escape comes back out, as it does from anything that fills the screen.
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-map-full]")).toHaveCount(0);
    await expect(page.locator("[data-console-tiles]")).toBeVisible();
  });

  /*
   * The war room (the owner, 23 Oct 2026): in full screen, "See how the reservoirs stand" asks
   * how to look - as meters, or in full - and the meters float where a reservoir's card opens.
   */
  test("full screen offers the reservoirs as meters, in a column where the card opens, and can pin them", async ({
    page,
  }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    await page.locator('[data-map-full-toggle="open"]').click();

    // Two ways to look, asked rather than assumed.
    await page.locator("[data-open-dams]").click();
    const choice = page.locator("[data-dam-choice] button");
    await expect(choice).toHaveCount(2);
    await page.locator("[data-dam-choice-meters]").click();

    // A meter for every reservoir, one above the next, with the reading in words as well.
    const meters = page.locator("[data-dam-meter]");
    await expect(meters.first()).toBeVisible();
    const count = await meters.count();
    expect(count).toBeGreaterThan(1);
    const column = (await page.locator("[data-dam-meters-host]").boundingBox())!;
    const first = (await meters.first().boundingBox())!;
    const second = (await meters.nth(1).boundingBox())!;
    expect(Math.round(second.x)).toBe(Math.round(first.x));
    expect(second.y).toBeGreaterThan(first.y);
    await expect(meters.first().locator("[data-dam-dial]")).toBeVisible();
    expect(await meters.first().getAttribute("aria-label")).toMatch(/\d+%|-%/);

    // Where the card opens: the map's own left edge, beside the pickers, over the map.
    const mapBox = (await page.locator("[data-map-frame]").boundingBox())!;
    expect(column.x).toBeGreaterThanOrEqual(mapBox.x - 8);
    expect(column.x + column.width).toBeLessThan(mapBox.x + mapBox.width / 2);

    // Pinned, they stay while a reservoir's own card opens beside them, and the card is
    // beside them rather than on top: its left edge is past the meters' right edge.
    await page.locator("[data-dam-meters-pin]").click();
    await meters.first().click();
    const card = page.locator("[data-selected-panel]");
    await expect(card).toBeVisible();
    await expect(page.locator("[data-dam-meters]")).toBeVisible();
    const cardBox = (await card.boundingBox())!;
    expect(cardBox.x).toBeGreaterThanOrEqual(column.x + column.width - 1);

    // The hotlines stay below it all (safety rule 4).
    const hotlines = (await page.locator("footer").boundingBox())!;
    expect(column.y + column.height).toBeLessThanOrEqual(hotlines.y + 1);

    // And a pin is remembered: leave full screen and come back, and they are up already.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-map-full]")).toHaveCount(0);
    await page.locator('[data-map-full-toggle="open"]').click();
    await expect(page.locator("[data-dam-meters]")).toBeVisible();
  });

  /*
   * The map's own buttons stay reachable (the owner, 23 Oct 2026: with the meters open, "All 4
   * provinces" and reset were under them, and the same went for a reservoir's card). The panels
   * start below the tools and stop above the 2D/3D switch and the basemap button.
   */
  test("the meters and a card leave the map's own buttons uncovered", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    await page.locator('[data-map-full-toggle="open"]').click();

    // True when the point at the middle of the element is the element itself, not a panel above.
    const reachable = (selector: string) =>
      page.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return false;
        const box = el.getBoundingClientRect();
        if (box.width === 0) return false;
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top === el || el.contains(top);
      }, selector);
    const controls = [
      "[data-zoom-all]",
      "[data-map-reset]",
      "[data-scene-switch]",
      "[data-basemap-open]",
    ];
    const allReachable = async () => Promise.all(controls.map(reachable));

    await page.locator("[data-open-dams]").click();
    await page.locator("[data-dam-choice-meters]").click();
    await expect(page.locator("[data-dam-meter]").first()).toBeVisible();
    expect(await allReachable()).toEqual([true, true, true, true]);

    // Pinned, with a reservoir's own card open beside them: still nothing covered.
    await page.locator("[data-dam-meters-pin]").click();
    await page.locator("[data-dam-meter]").first().click();
    await expect(page.locator("[data-selected-panel]")).toBeVisible();
    await expect(page.locator("[data-dam-meters]")).toBeVisible();
    expect(await allReachable()).toEqual([true, true, true, true]);

    // The panels sit between the tools and the controls at the foot, and above the hotlines.
    const tools = (await page.locator("[data-map-tools]").boundingBox())!;
    const foot = (await page.locator("[data-scene-switch]").boundingBox())!;
    for (const panel of ["[data-dam-meters-host]", "[data-selected-panel]"]) {
      const box = (await page.locator(panel).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(tools.y + tools.height);
      expect(box.y + box.height).toBeLessThanOrEqual(foot.y);
    }

    // The basemap list rises over the same ground, so the panels step aside while it is open and
    // come back, as they were, when it shuts.
    await page.locator("[data-basemap-open]").click();
    await expect(
      page.locator("[data-map-basemap-picker] [data-basemap-choice]").first(),
    ).toBeVisible();
    expect(await reachable("[data-map-basemap-picker] [data-basemap-choice]")).toBe(true);
    await expect(page.locator("[data-dam-meters-host]")).toBeHidden();
    await page.locator("[data-basemap-open]").click();
    await expect(page.locator("[data-dam-meters-host]")).toBeVisible();
    await expect(page.locator("[data-selected-panel]")).toBeVisible();
  });

  test("a hazard still to come is a placeholder, never an empty console", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await openHazardChips(page);
    await page.locator("[data-hazard=fire]").click();
    // Safety rule 10: no data layer, no all-clear, and no dashboard dressing either.
    await expect(page.locator("[data-map-console]")).toHaveCount(0);
    await expect(page.locator("[data-console-tiles]")).toHaveCount(0);
    await expect(page.locator("[data-map-frame]")).toHaveCount(0);
  });

  test("carries the weather behind it, and says what it is, under a veil that keeps the words readable", async ({
    page,
  }) => {
    await serve(page);
    await serveWeather(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    // The same sky the weather page and the header's pill draw, for the weather where they are.
    const sky = page.locator("[data-console-sky]");
    // Clear weather; whether that is a day sky or a night one is the clock's business, and this
    // test must pass after sunset as well as before it.
    // The sky is drawn from the weather answer, so it arrives after the first paint: on the CI
    // runner that took longer than an expect's own five seconds.
    await expect(sky).toHaveAttribute("data-console-sky", /^clear(Day|Night)$/, {
      timeout: 20_000,
    });
    await expect(sky.locator("[data-weather-scene]")).toHaveCount(1);
    // It is decoration and says so.
    await expect(sky).toHaveAttribute("aria-hidden", "true");
    // The grid of lines it replaced is gone (the owner, 16 Oct).
    await expect(page.locator("[data-map-console]")).toHaveCSS("background-image", "none");

    /*
     * It is a bar across the top and no further (the owner, 16 Oct): the title, the weather and
     * the hazard buttons sit on it, and the readouts and the rails below it do not. It runs the
     * full width of the screen.
     *
     * The hazard bar is folded away when the map opens (the owner, 28 Oct 2026), so it is opened
     * first: folded it has no box at all, and there would be nothing to measure the sky against.
     */
    await openHazardChips(page);
    const box = async (selector: string) => await page.locator(selector).boundingBox();
    const [bar, chips, tiles, rail] = await Promise.all([
      box("[data-console-sky]"),
      box('[data-console-area="hazard"]'),
      box("[data-console-tiles]"),
      box('[data-console-area="rail"]'),
    ]);
    expect(bar!.x).toBe(0);
    expect(Math.round(bar!.width)).toBe(page.viewportSize()!.width);
    // It reaches past the hazard buttons, and stops before the readouts and the rails.
    expect(bar!.y + bar!.height).toBeGreaterThan(chips!.y + chips!.height);
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(tiles!.y);
    expect(bar!.y + bar!.height).toBeLessThan(rail!.y);

    // The province list rides in the bar with the hazard buttons (the owner, 16 Oct), not at the
    // top of the left rail, and the note that explains it stays beside it (safety rule 10).
    const prov = await box("[data-console-province]");
    expect(prov!.y).toBeGreaterThanOrEqual(bar!.y);
    expect(prov!.y + prov!.height).toBeLessThanOrEqual(bar!.y + bar!.height + 2);
    expect(prov!.y).toBeLessThan(rail!.y);
    await expect(page.locator("[data-console-province] [data-not-covered-note]")).toBeVisible();

    // The weather in words, in the empty half of the first line.
    const readout = page.locator("[data-console-weather]");
    await expect(readout).toBeVisible();
    await expect(readout).toContainText("28");
    await expect(readout).toContainText(th.weather.codes.clear);
  });

  /*
   * The owner, 18 Oct: the readouts small by default, opening on hover, pinned if the reader
   * wants one kept - "the idea is to have more visible on Map part".
   */
  test("the readouts are small until asked for, and a pinned one stays open", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-console-tiles]")).toBeVisible();

    const strip = page.locator("[data-console-tiles]");
    // Small, every card still answers its own question: the figure is never what is held back.
    await expect(page.locator('[data-console-tile="gauges"]')).toContainText(
      th.map.console.gauges.over.replace("{count}", "1"),
    );
    const more = page.locator('[data-console-tile="gauges"] [data-tile-more]');
    await expect(more).toBeHidden();
    /*
     * The live pulse is on the folded card, without resting a pointer on anything (the owner,
     * 20 Oct): it is the glance the card is there for. The reservoir's card carries it on the
     * same rule, checked in the unit tests - its figures come from the real feed, and whether
     * that feed is current today is not something this test may depend on.
     */
    await expect(
      page.locator('[data-console-tile="gauges"] [data-tile-brief] [data-live-dot]'),
    ).toBeVisible();

    /*
     * The two heights the rest of this test holds the page to, measured only now: the strip is
     * the height of the words in it, and until the readouts have their figures those words are
     * not the ones that will be there. Measured before them it was the height of a card still
     * filling in, and the strip then "shrank" when nothing had opened or closed (3 Dec 2026).
     */
    const small = (await strip.boundingBox())!.height;
    const map = (await page.locator("[data-map-frame]").boundingBox())!.height;

    // Resting the pointer on one opens it over the map, and the map does not move under it.
    await page.locator('[data-console-tile="gauges"]').hover();
    await expect(more).toBeVisible();
    /*
     * Over the map, not behind it (the owner, 18 Oct: "it's behind the map, so the expanded
     * details can't be read"). The strip and the columns below it all sit at the same height in
     * the page, so what the browser paints at the foot of an opened card is the test.
     */
    const card = page.locator('[data-console-tile="gauges"] [data-tile-card]');
    const box = (await card.boundingBox())!;
    const onTop = await page.evaluate(
      (at: { x: number; y: number }) =>
        document
          .elementFromPoint(at.x, at.y)
          ?.closest("[data-console-tile]")
          ?.getAttribute("data-console-tile") ?? null,
      { x: box.x + box.width / 2, y: box.y + box.height - 6 },
    );
    expect(onTop).toBe("gauges");
    expect((await strip.boundingBox())!.height).toBe(small);
    expect((await page.locator("[data-map-frame]").boundingBox())!.height).toBe(map);

    // Pinned, it keeps its room in the strip and stays open with the pointer elsewhere.
    await page.locator('[data-console-tile="gauges"] [data-tile-pin]').click();
    await page.mouse.move(700, 800);
    await expect(more).toBeVisible();
    expect((await strip.boundingBox())!.height).toBeGreaterThan(small);
    // Unpinned, it is small again - once the pin itself no longer holds the keyboard, which
    // keeps a card open on purpose for anyone reading it without a mouse.
    const pin = page.locator('[data-console-tile="gauges"] [data-tile-pin]');
    await pin.click();
    await pin.blur();
    await page.mouse.move(700, 800);
    await expect(more).toBeHidden();
  });

  /*
   * The owner, 19 Nov 2026: the gauge's DETAILS card draws the river across its channel, with the
   * station's three levels as lines - "and not within the map view itself. Keep the same animated
   * icon in the map view". So this checks both halves: the drawing is in the card, each level is
   * named in words beside it, and neither the map's mark nor its pop-up gained a drawing.
   */
  test("a gauge's details draw the river against its three levels", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await page.locator('[data-console-tile="gauges"] [data-tile-open="true"]').click();

    const card = page.locator('[data-selected="gauge"]');
    await expect(card).toBeVisible();
    const section = card.locator("[data-gauge-section]");
    await expect(section).toBeVisible();
    // The three lines, lowest first in the drawing; named highest first beneath it.
    await expect(section.locator("[data-section-line]")).toHaveCount(3);
    for (const key of ["watch", "warning", "evacuate"] as const) {
      await expect(section.locator(`[data-section-line="${key}"]`)).toHaveCount(1);
      await expect(section).toContainText(th.map.gauge.section.level[key]);
    }
    // The water is drawn live, and the picture never passes itself off as a survey.
    await expect(section.locator('[data-section-now="live"]')).toHaveCount(1);
    await expect(section).toContainText(th.map.gauge.section.drawing.slice(0, 24));
    // This river is over its bank, which the words say as well as the picture.
    await expect(section).toContainText(th.map.gauge.section.overBank);

    // The map itself is untouched: its marks are the drawn glasses, and the pop-up stays compact.
    await expect(page.locator("[data-map-frame] [data-gauge-section]")).toHaveCount(0);
  });

  /**
   * The owner, 22 Nov 2026: "instead of just word we should have a minimal graph to support the
   * wording as well, trend graphs". The sentence stays and the line joins it; neither replaces
   * the other, and the chart carries no alert level (safety rules 2 and 8).
   */
  test("a gauge's week is drawn as a line beside the sentence that counts it", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await page.locator('[data-console-tile="gauges"] [data-tile-open="true"]').click();

    const card = page.locator('[data-selected="gauge"]');
    await expect(card).toBeVisible();
    // The words are still there and still first: the chart supports them.
    await expect(card.locator("[data-gauge-week]")).toContainText(
      th.map.gauge.week.days.replace("{count}", "5"),
    );
    const chart = card.locator("[data-gauge-week-chart]");
    await expect(chart).toBeVisible();
    // Eight days, eight dots, and the range the box covers printed under it.
    await expect(chart.locator("[data-week-point]")).toHaveCount(8);
    await expect(chart).toContainText(th.map.gauge.week.axis);
    // Every figure is in the label, so nothing the line says needs to be seen to be read.
    const label = await chart.locator("svg").getAttribute("aria-label");
    expect(label).toContain("4.36");
    expect(label).toContain("3.30");

    // No level is drawn across the week: a daily low below Watch says nothing about that day's
    // peak, so the thresholds stay on the cross-section above it.
    await expect(chart.locator("[data-section-line]")).toHaveCount(0);
    // And the chart stays out of the map's own pop-up, like the cross-section.
    await expect(page.locator("[data-map-frame] [data-gauge-week-chart]")).toHaveCount(0);
  });

  /** The owner, 18 Oct: the right panel folds away so the map has the room. */
  test("the side panel folds away, peeks on hover, and comes back on a tap", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    const wide = (await page.locator("[data-map-frame]").boundingBox())!.width;
    /*
     * What the panel being open or shut is read from: its own words. The basemap picker used to
     * be the witness here, but on 28 Oct 2026 it moved onto the map itself and its copy in this
     * rail is hidden on every console (app/globals.css), so it had become a witness that could
     * never appear again whatever the fold did.
     */
    const side = page.locator('[data-console-area="side"]');
    const words = side.getByText(th.map.tapHint);

    await page.locator("[data-side-toggle]").click();
    await expect(page.locator("[data-map-console]")).toHaveAttribute("data-side", "closed");
    /*
     * Folded, it is folded at once: the button that folds it is itself the strip, so the panel
     * must not stand open under the pointer that has just pressed it. The peek waits until the
     * pointer has left (data-side-peek).
     */
    await expect(words).toBeHidden();
    await page.mouse.move(700, 800);
    expect((await page.locator("[data-map-frame]").boundingBox())!.width).toBeGreaterThan(wide);

    // The pointer on the folded strip brings the panel back over the map for as long as wanted.
    await side.hover();
    await expect(words).toBeVisible();

    // The way back is never hidden, so the panel can always be opened again.
    await page.locator("[data-side-toggle]").click();
    await expect(page.locator("[data-map-console]")).toHaveAttribute("data-side", "open");
    await expect(words).toBeVisible();
  });

  /*
   * The owner, 18 Oct: pressing the rivers' or the reservoir's readout "should bring to detail
   * the same like Dam button". The other two stay readouts, which is what the whole strip was.
   */
  test("the rivers' and the reservoir's readouts open what they are about", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-console-tiles]")).toBeVisible();

    // The rivers: the station that matters most - here the one over its bank - with its card.
    await page.locator('[data-console-tile="gauges"] [data-tile-open]').click();
    const panel = page.locator("[data-selected-panel]");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(th.map.gauge.above_evacuate);
    // And the map says which one it means, for a moment: here the one river at its bank.
    const frame = page.locator("[data-map-frame] [data-map-lit]");
    await expect(frame).toHaveAttribute("data-map-lit", "g-over", { timeout: 4000 });
    await expect(frame).toHaveAttribute("data-map-lit", "", { timeout: 8000 });

    /*
     * The card walks on to the other stations (the owner, 20 Oct: "I want them to be able to
     * click next to see different one as well in the detail section").
     */
    await panel.locator('[data-card-step="next"]').click();
    await expect(panel).toContainText(GAUGES[1]!.name.th);
    await expect(frame).toHaveAttribute("data-map-lit", "g-ok", { timeout: 4000 });

    // The reservoir: the same card its own button opens.
    await page.locator('[data-console-tile="dam"] [data-tile-open]').click();
    await expect(panel).toBeVisible();
    await expect(frame).toHaveAttribute("data-map-lit", /.+/, { timeout: 4000 });

    /*
     * The other two open nothing on the map - they are readouts. Since the tablet console
     * (21 Oct) a press on them opens the card itself and keeps it open, because a finger
     * cannot rest on a card; that is the pin, under a bigger target.
     */
    for (const tile of ["alerts", "reports"]) {
      const card = page.locator(`[data-console-tile="${tile}"]`);
      await expect(card.locator("[data-tile-open]")).toHaveCount(0);
      await card.locator("[data-tile-toggle]").click();
      await expect(card).toHaveAttribute("data-tile-pinned", "true");
      await expect(card.locator("[data-tile-more]")).toBeVisible();
      await card.locator("[data-tile-toggle]").click();
      await expect(card).toHaveAttribute("data-tile-pinned", "false");
    }
  });

  /*
   * The owner, 5 Dec 2026: coming from the home screen's "see these stations on the map", the
   * card "should show the most critical risen gauge first, then go next until the last one of
   * the risen river, then go to the nearest one of the user's location".
   */
  test("the rising rivers open worst first and end at the reader's own", async ({ page }) => {
    await serve(page);
    // Their own area, so the walk has a "nearest to the reader" to end at.
    await page.addInitScript(
      (area) => window.localStorage.setItem("jaga.area", JSON.stringify(area)),
      {
        code: BANA.code,
        nameTh: BANA.nameTh,
        nameEn: BANA.nameEn,
        districtTh: "เมืองปัตตานี",
        districtEn: "Mueang Pattani",
        provinceTh: "ปัตตานี",
        provinceEn: "Pattani",
        lat: 6.87821,
        lon: 101.27191,
        from: "list",
      },
    );
    const rising = (route: import("@playwright/test").Route) =>
      route.fulfill({ json: { places: [], reports: [], gauges: RISING_GAUGES } });
    await page.route("**/api/public/map", rising);
    await page.route("**/api/public/gauges", (route) =>
      route.fulfill({ json: { gauges: RISING_GAUGES } }),
    );
    await page.goto("/th/map?focus=gauges&lit=rising");
    const panel = page.locator("[data-selected-panel]");
    // Worst first: over its bank, though two others have risen faster or sit nearer.
    await expect(panel).toContainText("สถานีล้นตลิ่ง", { timeout: 15000 });
    // Then down through the rising ones in order of how serious each river's reading is.
    await panel.locator('[data-card-step="next"]').click();
    await expect(panel).toContainText("สถานีใกล้ตลิ่ง");
    await panel.locator('[data-card-step="next"]').click();
    await expect(panel).toContainText("สถานีเฝ้าระวัง");
    /*
     * And then the station nearest the reader, which has not risen: the answer to "and what
     * about mine?" at the end of the walk rather than a list of every station to find it in.
     */
    await panel.locator('[data-card-step="next"]').click();
    await expect(panel).toContainText("สถานีข้างบ้าน");
  });

  test("pinning a readout that opens does not open it", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-console-tiles]")).toBeVisible();
    const tile = page.locator('[data-console-tile="dam"]');
    await tile.hover();
    await tile.locator("[data-tile-pin]").click();
    await expect(tile).toHaveAttribute("data-tile-pinned", "true");
    await expect(page.locator("[data-selected-panel]")).toHaveCount(0);
  });

  /*
   * The owner, 18 Oct: in the full-screen map the sea's button "does not open anything when
   * clicked... it should open a dialog box with the details... within the map but at the left
   * edge", and a reader in the details should be able to step to the next station.
   */
  test("on its own, the map answers a tap in a dialog beside the pickers", async ({ page }) => {
    await serve(page);
    await serveSea(page);
    await page.goto("/en/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    await page.locator('[data-map-full-toggle="open"]').click();
    await expect(page.locator("[data-map-full]")).toBeVisible();

    await page.locator("[data-open-sea]:visible").first().click();
    const dialog = page.locator("[data-selected-panel]");
    await expect(dialog).toBeVisible();
    /*
     * The map lights the point being read (the owner, 18 Oct: it "should highlight the points of
     * the tide measurement"). Checked first of all, because the lighting is three pulses and
     * then over - a check made after a page full of measurements would be racing it.
     */
    const lit = page.locator("[data-map-frame] [data-map-lit]");
    await expect(lit).toHaveAttribute("data-map-lit", "pattani", { timeout: 4000 });
    // Inside the map and beside the left panel, not off in the hidden right rail.
    const panel = (await page.locator('[data-console-area="rail"]').boundingBox())!;
    const box = (await dialog.boundingBox())!;
    const map = (await page.locator("[data-map-frame]").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(panel.x + panel.width - 1);
    expect(box.x).toBeLessThan(map.x + map.width / 2);

    // One station at a time, in order along the coast, each lit as it is chosen.
    const chosen = page.locator("[data-sea-point][aria-pressed=true]");
    await expect(chosen).toContainText("Pattani");
    await page.locator('[data-sea-step="next"]').click();
    await expect(lit).toHaveAttribute("data-map-lit", "saiburi", { timeout: 4000 });
    await expect(chosen).toContainText("Sai Buri");
    await page.locator('[data-sea-step="previous"]').click();
    await expect(chosen).toContainText("Pattani");

    // Its own way out, reachable without scrolling to the end of the report, and Escape shuts
    // the dialog before it leaves the full screen.
    const close = dialog.locator("button").last();
    await expect(close).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("[data-map-full]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-map-full]")).toHaveCount(0);
  });

  /*
   * The owner, 18 Oct: a dam's button should bring the map to the reservoir itself, closer than
   * the dam's own view and with the lake in the middle, and light it three times.
   */
  test("a reservoir's button brings the map to the lake and lights it", async ({ page }) => {
    await serve(page);
    await page.goto("/en/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    const button = page.locator("[data-open-dam]:visible").first();
    await button.scrollIntoViewIfNeeded();
    await button.click();
    // It lights, and it stops lighting: three pulses and then dark again (lib/dam-map.ts).
    const frame = page.locator("[data-map-frame] [data-map-lit]");
    await expect(frame).toHaveAttribute("data-map-lit", /.+/, { timeout: 4000 });
    await expect(frame).toHaveAttribute("data-map-lit", "", { timeout: 8000 });
  });

  /*
   * The owner, 20 Oct: the 19 Oct downlink strip took the whole width of the head, so it is a small
   * turning Earth with a satellite at its shoulder now. It is decoration, so what is checked is that
   * it says nothing, stays small, and costs the map nothing.
   */
  test("the turning globe at the head says nothing and takes no room from the map", async ({
    page,
  }) => {
    await serve(page);
    await page.goto("/th/map");
    const globe = page.locator("[data-orbit-globe]");
    await expect(globe).toBeVisible();
    await expect(globe).toHaveAttribute("aria-hidden", "true");
    // Not one character: a figure here would be a figure nobody could source (safety rule 8).
    expect((await globe.innerText()).trim()).toBe("");
    // It turns while it is on screen.
    await expect(globe).toHaveAttribute("data-spinning", "on");
    // Small, beside the heading, and the head stays a single line.
    const head = (await page.locator('[data-console-area="head"]').boundingBox())!;
    const box = (await globe.boundingBox())!;
    expect(box.width).toBeLessThan(96);
    expect(head.height).toBeLessThan(60);
    expect(box.y).toBeLessThan(head.y + 8);
  });

  test("the frozen chip row stays off: the rail already keeps the switches in view", async ({
    page,
  }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(300);
    const float = page.locator("[data-map-chips-float]");
    if ((await float.count()) > 0) await expect(float).toBeHidden();
  });
});

test.describe("the live map on a phone is untouched", () => {
  // The project's own 360x640 Android, which is what this must not change.
  test.use({ serviceWorkers: "block" });

  test("has no console: one column, in the order it has always been in", async ({ page }) => {
    await serve(page);
    await page.goto("/th/map");
    await expect(page.locator("[data-map-frame]")).toBeVisible();

    // The readout strip and the weather sky are a laptop's; a 360 px screen never pays a pixel
    // for either, and the sky is display:none so it is not even animated there.
    await expect(page.locator("[data-console-tiles]")).toBeHidden();
    const sky = page.locator("[data-console-sky]");
    if ((await sky.count()) > 0) await expect(sky).toBeHidden();
    /*
     * The full-screen map was the console's until 20 Oct, when the owner asked for scrolling
     * past the map to work: in the page the map now leaves one-finger drags to the browser, so
     * a phone needs somewhere the map takes them back. It is a drawing here, with its words
     * read out, and it leads to a map that stops short of the hotlines.
     */
    const toFull = page.locator('[data-map-full-toggle="open"]');
    await expect(toFull).toBeVisible();
    await toFull.click();
    const full = (await page.locator("[data-map]").boundingBox())!;
    const dialled = page.locator('a[href="tel:1784"]');
    const hotlines = (await dialled.boundingBox())!;
    expect(full.height).toBeGreaterThan(400);
    expect(full.y + full.height).toBeLessThanOrEqual(hotlines.y + 1);
    await expect(dialled).toBeVisible();
    await page.locator('[data-map-full-toggle="close"]').click();
    await expect(page.locator('[data-map-full-toggle="open"]')).toBeVisible();
    // The turning globe is the one piece of the console's head a phone does get, at the end of
    // the title's line and no taller than the title (the owner, 20 Oct: "if for phone can fit").
    const globe = page.locator("[data-orbit-globe]");
    await expect(globe).toBeVisible();
    const title = (await page.locator('[data-console-area="head"] h1').boundingBox())!;
    const row = (await globe.locator("xpath=..").boundingBox())!;
    const g = (await globe.boundingBox())!;
    expect(row.height).toBeLessThanOrEqual(title.height + 1);
    expect(Math.abs(g.y + g.height / 2 - (title.y + title.height / 2))).toBeLessThan(6);
    const readout = page.locator("[data-console-weather]");
    if ((await readout.count()) > 0) await expect(readout).toBeHidden();
    // The wrappers that make the console vanish entirely here.
    for (const area of ["rail", "map", "side"]) {
      await expect(page.locator(`[data-console-area="${area}"]`)).toHaveCSS("display", "contents");
    }

    /*
     * One column, in the order it has always been in. Three of the six blocks are behind the two
     * pills above the map now, and the pills hold one panel open at a time, so the page is read
     * three times: once as it opens, and once with each pill open. Within a reading the blocks
     * laid out run straight down the page; across all three they share one left edge. Comparing
     * tops between readings would prove nothing, because opening a pill moves the map down.
     */
    const lefts = new Set<number>();
    let seen = 0;
    for (const pill of [null, "place", "layers"]) {
      // One panel is open at a time, so opening the next closes the last: no shutting needed,
      // and two fewer clicks to wait on. This test took 90 s on the runner with four of them.
      if (pill) {
        const button = page.locator(`[data-phone-pill=${pill}]`);
        await button.click();
        await expect(button).toHaveAttribute("aria-expanded", "true");
      }
      const tops: number[] = [];
      for (const selector of BLOCKS) {
        const box = await boxOf(page, selector);
        if (!box) continue;
        tops.push(box.top);
        lefts.add(box.left);
        seen += 1;
      }
      expect(tops.length, `blocks laid out with ${pill ?? "nothing"} open`).toBeGreaterThan(2);
      expect(
        [...tops].sort((a, b) => a - b),
        `in page order, ${pill ?? "nothing"} open`,
      ).toEqual(tops);
    }
    expect(seen).toBeGreaterThan(4);
    expect([...lefts]).toHaveLength(1);
  });
});

/*
 * The overview summary above the map (the owner, 17 Oct 2026). Its whole reason for existing is
 * the phone: until now a 360 px screen saw no overall status on this page at all until it tapped
 * a subdistrict. So it is checked on a phone first, and then on a laptop for agreement with the
 * readout strip beside it.
 */

/*
 * The live monitoring (the owner, 17 Oct 2026). It is one card, and it is drawn in a different
 * place on each kind of screen: the console's fifth readout with a band under the dashboard, and
 * a card under the map legend on a phone and a tablet. Both halves are checked here, because the
 * pair is the promise - a change that gains the console and costs the phone is not a win.
 */
test.describe("the live monitoring card", () => {
  test.use({ serviceWorkers: "block" });

  test("sits under the map legend on a phone, with the dam buttons beneath it", async ({
    page,
  }) => {
    await serve(page);
    await serveWeather(page);
    await page.goto("/th/map");
    const card = page.locator('[data-monitoring-card="map"]');
    await expect(card).toBeVisible();

    // Under the legend, and the way into each reservoir under that (the owner's two placements).
    const legend = await page.locator("[data-legend]").boundingBox();
    const box = await card.boundingBox();
    expect(box!.y).toBeGreaterThan(legend!.y);
    const dams = page.locator("[data-dam-legend]");
    if ((await dams.count()) > 0) {
      const damBox = await dams.boundingBox();
      expect(damBox!.y).toBeGreaterThan(box!.y);
    }

    // The status in a line, with a mark that moves, and no level anywhere on it.
    await expect(card.locator("[data-monitoring-status]")).toBeVisible();
    await expect(card.locator("[data-monitoring-pulse]")).toBeVisible();
    await expect(card.locator("[data-level]")).toHaveCount(0);
    await expect(card).toContainText(th.monitoring.notAnAlert);
    await noSidewaysScrollOnMap(page);
  });

  test("keeps its detail shut until it is asked for, then shows the whole of it", async ({
    page,
  }) => {
    await serve(page);
    await serveWeather(page);
    await page.goto("/th/map");
    const card = page.locator('[data-monitoring-card="map"]');
    await expect(card).toBeVisible();
    await expect(card.locator("[data-monitoring-detail]")).toHaveCount(0);

    await card.locator("[data-monitoring-open]").click();
    const detail = card.locator("[data-monitoring-detail]");
    await expect(detail).toBeVisible();
    // Opening it has to bring the reader to it (the owner, 17 Oct), not just put it in the page.
    await expect(detail).toBeInViewport();
    // Their own level first, then the province, then the measurements, then the charts.
    await expect(
      detail.locator('[data-monitoring-part="area"] [data-level="warning"]'),
    ).toBeVisible();
    await expect(detail.locator('[data-console-level="warning"]')).toContainText("1");
    await expect(detail.locator('[data-monitoring-note="gauges"]')).toContainText(
      th.monitoring.gauges.who,
    );
    await expect(detail.locator("[data-monitoring-chart]").first()).toBeVisible();

    /*
     * And it shuts from its own foot, which puts the reader back at the top of the dashboard
     * (the owner, 17 Oct). The way in is a long way up by the time the charts have drawn.
     */
    await detail.locator("[data-monitoring-hide]").click();
    await expect(card.locator("[data-monitoring-detail]")).toHaveCount(0);
    await expect(page.locator("[data-map-console]")).toBeInViewport();
    await expect(card.locator("[data-monitoring-open]")).toBeFocused();
  });

  test("tells a visitor with no area saved, and shows them no level of their own", async ({
    page,
  }) => {
    await serve(page);
    await page.goto("/th/map");
    const card = page.locator('[data-monitoring-card="map"]');
    await expect(card).toBeVisible();
    await card.locator("[data-monitoring-open]").click();
    await expect(card.locator("[data-monitoring-noarea]")).toContainText(
      th.monitoring.detail.noArea.slice(0, 25),
    );
    await expect(card.locator('[data-monitoring-part="area"]')).toHaveCount(0);
  });

  /*
   * The rule the whole feature rests on: a feed that could not be read must say so. A reader
   * told "no resident report stands" when the request failed has an all-clear nobody wrote
   * (safety rule 10).
   */
  test("says a feed could not be read, never that there is nothing to report", async ({ page }) => {
    await serve(page);
    await serveWeather(page);
    await page.route("**/api/public/reports", (route) =>
      route.fulfill({ status: 503, json: { error: "unavailable" } }),
    );
    await page.goto("/th/map");
    const card = page.locator('[data-monitoring-card="map"]');
    await expect(card).toBeVisible();
    await card.locator("[data-monitoring-open]").click();
    const reports = card.locator('[data-monitoring-note="reports"]');
    await expect(reports).toHaveAttribute("data-monitoring-say", "unknown");
    await expect(reports).toContainText(th.monitoring.reports.unknown);
    await expect(card).not.toContainText(th.monitoring.reports.quiet.slice(0, 30));
    await expect(card.locator("[data-monitoring-incomplete]")).toBeVisible();
  });

  test.describe("on a laptop", () => {
    test.use({
      viewport: { width: 1440, height: 900 },
      isMobile: false,
      hasTouch: false,
      deviceScaleFactor: 1,
    });

    test("is the fifth readout, and its detail opens under the dashboard", async ({ page }) => {
      await serve(page);
      await serveWeather(page);
      await page.goto("/th/map");

      // Five readouts across the top, and the card itself is not drawn in either rail.
      const tile = page.locator('[data-console-tile="monitoring"]');
      await expect(tile).toBeVisible();
      await expect(page.locator("[data-console-tiles]")).toHaveAttribute("data-console-count", "5");
      await expect(page.locator('[data-monitoring-card="map"]')).toBeHidden();
      await expect(page.locator('[data-console-area="rail"] [data-monitoring-card]')).toHaveCount(
        0,
      );

      // The band is shut, the map has its height, and nothing is below the rails.
      await expect(page.locator('[data-console-area="detail"]')).toHaveCount(0);
      // Waited for, not measured on sight: the console's map row has its height straight away,
      // and the frame inside it is still nothing until the map is mounted in it.
      await expect(page.locator("[data-map-frame]")).toBeVisible();
      const frame = await page.locator("[data-map-frame]").boundingBox();
      expect(frame!.height).toBeGreaterThan(280);

      /*
       * The press has to reach the button. The card-wide cover that opens a readout on a touch
       * screen sits over the whole card, and for a day it took this press and merely pinned the
       * card instead (the owner, 21 Oct: "it doesn't open or bring me to see the details").
       */
      const underPointer = await page.evaluate(() => {
        const el = document.querySelector("[data-monitoring-open]")!;
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit === el || el.contains(hit!);
      });
      expect(underPointer).toBe(true);

      // Opened from the tile, it is a band under the three columns.
      await tile.locator("[data-monitoring-open]").click();
      const band = page.locator('[data-console-area="detail"]');
      await expect(band).toBeVisible();
      /*
       * And the page goes to it. The band opens below the three columns, so without this the
       * click looks as though it did nothing - the trap the reservoir's card fell into on
       * 14 Oct, and the reason both share lib/reveal.ts.
       */
      await expect(band).toBeInViewport();
      const [bandBox, mapBox] = await Promise.all([
        band.boundingBox(),
        page.locator('[data-console-area="map"]').boundingBox(),
      ]);
      expect(bandBox!.y).toBeGreaterThan(mapBox!.y);
      await expect(
        band.locator('[data-monitoring-part="area"] [data-level="warning"]'),
      ).toBeVisible();
      await expect(band.locator("[data-monitoring-chart]").first()).toBeVisible();

      // Shut from the foot of the band: the band goes, and the dashboard is back at the top.
      await band.locator("[data-monitoring-hide]").click();
      await expect(page.locator('[data-console-area="detail"]')).toHaveCount(0);
      await expect(page.locator("[data-console-tiles]")).toBeInViewport();
      await expect(tile.locator("[data-monitoring-open]")).toBeFocused();
    });

    test("agrees with the readout strip beside it", async ({ page }) => {
      await serve(page);
      await serveWeather(page);
      await page.goto("/th/map");
      await page.locator('[data-console-tile="monitoring"] [data-monitoring-open]').click();
      // Both count the same warning, because both count it with the same function.
      await expect(
        page.locator('[data-console-area="detail"] [data-console-level="warning"]'),
      ).toContainText("1");
      await expect(
        page.locator('[data-console-tile="alerts"] [data-console-level="warning"]'),
      ).toContainText("1");
    });
  });
});

/** No sideways scroll at 360 px, which every block above the map has to keep. */
async function noSidewaysScrollOnMap(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
}

/**
 * The gauge that set off an alert opens by itself (the owner, 20 Dec 2026), on a laptop and on a
 * phone. The alert names the station by its code, as public_alert_status() does.
 */
async function serveTriggered(page: Page) {
  await serve(page);
  const gauges = GAUGES.map((g, i) => ({ ...g, code: `X.${i + 1}` }));
  await page.route("**/api/public/status", (route) =>
    route.fulfill({
      json: {
        generatedAt: new Date().toISOString(),
        inService: true,
        alerts: [{ ...ALERT, id: "e2e-trigger", gauge: "X.1" }],
      },
    }),
  );
  await page.route("**/api/public/map", (route) =>
    route.fulfill({ json: { places: [], reports: [], gauges } }),
  );
  await page.route("**/api/public/gauges", (route) => route.fulfill({ json: { gauges } }));
}

test.describe("an alert's own gauge, on a laptop", () => {
  test.use({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
  });

  test("is open in the panel when the map arrives", async ({ page }) => {
    await serveTriggered(page);
    await page.goto("/th/map");
    const card = page.locator('[data-selected="gauge"]');
    await expect(card.locator('[data-gauge-trigger="e2e-trigger"]')).toBeInViewport();
    await expect(card).toContainText(th.map.gauge.setOff);
  });
});

test.describe("an alert's own gauge, on a phone", () => {
  test.use({ serviceWorkers: "block" });

  test("is open under the map, and the page moves once", async ({ page }) => {
    await serveTriggered(page);
    await page.goto("/th/map");
    await expect(page.locator('[data-gauge-trigger="e2e-trigger"]')).toBeVisible();
    await expect(page.locator("[data-map-frame]")).toBeInViewport();
    // reveal() holds its place for a few seconds (lib/reveal.ts); after that the page is still.
    await page.waitForTimeout(4000);
    const at = await page.evaluate(() => window.scrollY);
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => window.scrollY)).toBe(at);
    await noSidewaysScrollOnMap(page);
  });
});
