import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exampleAlert } from "@/lib/dev-examples";
import type { AlertLevel } from "@/lib/brand/tokens";
import {
  ageMinutes,
  CONSOLE_LEVELS,
  consoleVeil,
  damTally,
  gaugeTally,
  levelTally,
  reportTally,
  VEIL_COLOR,
  veilAlpha,
} from "@/lib/map-console";
import {
  alertsAlarm,
  damAlarm,
  gaugeAlarm,
  damRun,
  damsAlarm,
  damsLit,
  damsTally,
  type DamContext,
  gaugeOfInterest,
  gaugeRun,
  gaugesLit,
  isRisingWeek,
  LIT_MAX,
  litFrame,
  reportsAlarm,
  risingWalk,
  triggeredGauges,
  ROSE_DAYS_MIN,
  weekRise,
  worthNaming,
} from "@/lib/map-console";
import { bandFor, CONSOLE_QUERY, LAPTOP_QUERY, TABLET_QUERY } from "@/lib/console-view";
import { contrastRatio } from "@/lib/brand/contrast";
import { brand, darkBrand } from "@/lib/brand/tokens";
import { SCENE_LOOKS, SCENES } from "@/lib/weather-scene";
import type { Dam } from "@/lib/dam";
import type { TambonReports } from "@/lib/flood-reports";
import type { Gauge } from "@/lib/map-data";

const gauge = (over: Partial<Gauge>): Gauge => ({
  id: "g",
  name: { th: "สถานี" },
  lat: 6.8,
  lon: 101.2,
  value: 3,
  observedAt: "2026-11-20T06:00:00.000Z",
  status: "normal",
  ...over,
});

const tambon = (over: Partial<TambonReports>): TambonReports => ({
  tambon: "940101",
  nameTh: "ตำบล",
  nameEn: "Tambon",
  district: "9401",
  districtTh: "อำเภอ",
  districtEn: "District",
  lat: 6.8,
  lon: 101.2,
  reports: 1,
  people: 1,
  deepest: null,
  worstRoad: null,
  trend: null,
  firstAt: "2026-11-20T02:00:00.000Z",
  latestAt: "2026-11-20T05:00:00.000Z",
  confirmed: false,
  ...over,
});

describe("the laptop console's readout strip", () => {
  it("counts only the levels that mean act, worst first", () => {
    expect([...CONSOLE_LEVELS]).toEqual(["evacuate", "warning", "watch"]);
  });

  it("counts each tambon once, at the most severe level in force on it", () => {
    // Newest first, as the status feed gives them: a later Warning never lowers the Evacuate
    // still in force (safety rule 3), so the tambon in both counts there and never twice.
    const tally = levelTally([
      { level: "warning", tambons: ["940101", "940102"] },
      { level: "evacuate", tambons: ["940101"] },
      { level: "watch", tambons: ["940103"] },
    ]);
    expect(tally).toEqual([
      { level: "evacuate", tambons: 1 },
      { level: "warning", tambons: 1 },
      { level: "watch", tambons: 1 },
    ]);
  });

  it("never counts normal or return as something in force", () => {
    const tally = levelTally([
      { level: "normal", tambons: ["940101"] },
      { level: "return", tambons: ["940102"] },
    ]);
    expect(tally.every((x) => x.tambons === 0)).toBe(true);
  });

  it("sorts the gauges by what they read and keeps the newest reading", () => {
    const g = gaugeTally([
      gauge({ status: "above_evacuate" }),
      gauge({ status: "above_warning" }),
      // Above its normal level, a long way below its bank: counted as reporting, not as a bank.
      gauge({ status: "above_watch" }),
      gauge({ status: "normal", observedAt: "2026-11-20T06:30:00.000Z" }),
      gauge({ status: "no_levels" }),
      gauge({ status: "no_recent_data", observedAt: "2026-11-19T06:00:00.000Z" }),
    ]);
    expect(g.over).toBe(1);
    expect(g.near).toBe(1);
    expect(g.silent).toBe(1);
    expect(g.total).toBe(6);
    // A station with no thresholds still reports; only a silent one does not.
    expect(g.reporting).toBe(5);
    expect(g.newestAt).toBe("2026-11-20T06:30:00.000Z");
  });

  /*
   * The owner, 18 Oct 2026: the rivers' readout opens a station, the way the reservoir's opens
   * its card. Which station must not wander between presses, or the card would answer a
   * different question each time.
   */
  it("opens the station that matters most, and the same one every time", () => {
    const over = gauge({ id: "over", status: "above_evacuate" });
    const near = gauge({ id: "near", status: "above_warning" });
    const high = gauge({ id: "high", status: "above_watch" });
    const quiet = gauge({ id: "quiet", status: "no_recent_data" });
    const normal = gauge({ id: "normal", status: "normal" });
    expect(gaugeOfInterest([quiet, normal, high, near, over])!.id).toBe("over");
    expect(gaugeOfInterest([quiet, normal, high, near])!.id).toBe("near");
    expect(gaugeOfInterest([quiet, normal, high])!.id).toBe("high");
    expect(gaugeOfInterest([quiet, normal])!.id).toBe("normal");
    expect(gaugeOfInterest([quiet])!.id).toBe("quiet");
    // The order they arrive in never changes the answer.
    expect(gaugeOfInterest([over, near, quiet, normal])!.id).toBe("over");
  });

  /*
   * The owner, 18 Oct: "the nearest of the user's place... if users have multiple watch places,
   * show the riskiest one first", and 20 Oct: a river at or near its bank comes first "regardless
   * they are near or not". So their own rivers are the pool below the bank, and distance only
   * breaks a tie between two stations reading the same.
   */
  it("opens one of the person's own rivers, the riskiest of them", () => {
    const home = { lat: 6.87, lon: 101.27 };
    // Far enough from home that its station is not within reach of home as well (50 km).
    const watched = { lat: 6.0, lon: 101.28 };
    const nearHome = gauge({ id: "nearHome", lat: 6.88, lon: 101.28, status: "normal" });
    const nearWatched = gauge({
      id: "nearWatched",
      lat: 6.01,
      lon: 101.29,
      status: "above_evacuate",
    });
    const farAway = gauge({ id: "far", lat: 7.6, lon: 100.1, status: "above_evacuate" });
    const all = [farAway, nearHome, nearWatched];
    // Two places, one of them with a station over its bank: that one.
    expect(gaugeOfInterest(all, [home, watched])!.id).toBe("nearWatched");
    /*
     * With only the quiet place saved, the far station over its bank is still the one that
     * opens - the readout counts all four provinces, so what it counts is what it opens. This
     * supersedes the rule of 18 Oct, where their own river came first whatever the others read.
     */
    expect(gaugeOfInterest([farAway, nearHome], [home])!.id).toBe("far");
    // Below the bank, their own river is read before everybody else's, as it always was.
    const farQuiet = gauge({ id: "farQuiet", lat: 7.6, lon: 100.1, status: "normal" });
    expect(gaugeOfInterest([farQuiet, nearHome], [home])!.id).toBe("nearHome");
    // Two over their banks: the nearer of them, which is how "all" reads here.
    expect(gaugeOfInterest(all, [home])!.id).toBe("nearWatched");
    // Reading the same, the nearer of their own wins.
    const alsoOver = gauge({ id: "alsoOver", lat: 6.2, lon: 101.3, status: "above_evacuate" });
    expect(gaugeOfInterest([alsoOver, nearWatched], [watched])!.id).toBe("nearWatched");
  });

  it("falls back to every river for somebody who has saved nowhere near one", () => {
    const far = gauge({ id: "far", lat: 7.6, lon: 100.1, status: "above_evacuate" });
    const quiet = gauge({ id: "quiet", lat: 7.4, lon: 100.2, status: "no_recent_data" });
    // Their place is hundreds of kilometres from both: they still get the riskiest.
    expect(gaugeOfInterest([quiet, far], [{ lat: 6.2, lon: 102.0 }])!.id).toBe("far");
    expect(gaugeOfInterest([quiet, far], [])!.id).toBe("far");
  });

  it("takes the newest reading among equals, and the id when even that ties", () => {
    const old = gauge({ id: "b", status: "normal", observedAt: "2026-11-20T05:00:00.000Z" });
    const fresh = gauge({ id: "c", status: "normal", observedAt: "2026-11-20T06:00:00.000Z" });
    expect(gaugeOfInterest([old, fresh])!.id).toBe("c");
    const same = { status: "normal" as const, observedAt: "2026-11-20T06:00:00.000Z" };
    expect(gaugeOfInterest([gauge({ id: "z", ...same }), gauge({ id: "a", ...same })])!.id).toBe(
      "a",
    );
    expect(gaugeOfInterest([])).toBeNull();
  });

  it("has nothing to say about gauges that have never reported", () => {
    expect(gaugeTally([gauge({ observedAt: null })]).newestAt).toBeNull();
    expect(gaugeTally([]).total).toBe(0);
  });

  /*
   * The count behind "the river near you is rising" (18 Nov 2026). It reads the same 5 cm the map
   * draws a chevron for, so a reader who opens the map cannot be shown arrows that disagree with
   * the sentence that sent them there.
   */
  it("counts a river as rising on the same 5 cm the map draws an arrow for", () => {
    expect(gaugeTally([gauge({ rise3h: 0.05 }), gauge({ rise3h: 0.3 })]).rising).toBe(2);
    expect(gaugeTally([gauge({ rise3h: 0.04 })]).rising).toBe(0);
  });

  it("never counts a falling, a steady, an unmeasured or a silent river as rising", () => {
    expect(gaugeTally([gauge({ rise3h: -0.4 })]).rising).toBe(0);
    expect(gaugeTally([gauge({ rise3h: 0 })]).rising).toBe(0);
    expect(gaugeTally([gauge({ rise3h: null })]).rising).toBe(0);
    // Six hours silent: whatever its last trend was, it is not a statement about now.
    expect(gaugeTally([gauge({ status: "no_recent_data", rise3h: 0.9 })]).rising).toBe(0);
  });

  it("adds up the standing reports and the tambons they come from", () => {
    const r = reportTally([
      tambon({ reports: 3, people: 2, confirmed: true }),
      tambon({
        tambon: "940102",
        reports: 1,
        people: 1,
        latestAt: "2026-11-20T07:00:00.000Z",
      }),
    ]);
    expect(r).toEqual({
      reports: 4,
      people: 3,
      tambons: 2,
      confirmed: 1,
      latestAt: "2026-11-20T07:00:00.000Z",
    });
  });

  it("reads the dam's own figures, and says nothing when there is no reading", () => {
    const base = { code: "bang_lang", name: { th: "เขื่อนบางลาง" } } as unknown as Dam;
    expect(damTally(undefined)).toBeNull();
    expect(damTally({ ...base, signal: null } as Dam)).toEqual({
      dam: { ...base, signal: null },
      percentFull: null,
      spilledCms: null,
      normalMark: null,
      outflowCms: null,
      inflowCms: null,
      observedAt: null,
      grade: null,
      stale: false,
    });
    const withSignal = {
      ...base,
      signal: {
        observedAt: "2026-11-20T01:00:00.000Z",
        percentFull: 62.4,
        outflowCms: 118,
        releasedCms: 90,
        inflowCms: 200,
        stale: true,
      },
    } as unknown as Dam;
    const d = damTally(withSignal)!;
    // Everything leaving the dam, not only what went through the turbines.
    expect(d.outflowCms).toBe(118);
    expect(d.percentFull).toBe(62.4);
    expect(d.stale).toBe(true);
  });

  it("falls back to the released figure when no total outflow is published", () => {
    const dam = {
      code: "x",
      name: {},
      signal: { observedAt: null, outflowCms: null, releasedCms: 42, stale: false },
    } as unknown as Dam;
    expect(damTally(dam)!.outflowCms).toBe(42);
  });

  it("gives a reading's age in whole minutes, and never a negative one", () => {
    const now = Date.parse("2026-11-20T06:30:00.000Z");
    expect(ageMinutes("2026-11-20T06:00:00.000Z", now)).toBe(30);
    expect(ageMinutes("2026-11-20T06:29:30.000Z", now)).toBe(0);
    // A station clock running ahead must not read as "-5 minutes ago".
    expect(ageMinutes("2026-11-20T06:35:00.000Z", now)).toBe(0);
    expect(ageMinutes(null, now)).toBeNull();
    expect(ageMinutes("not a time", now)).toBeNull();
  });
});

describe("the console's arrangement", () => {
  const css = readFileSync("app/globals.css", "utf8");

  /*
   * Three bands since 21 Oct 2026, exclusive and between them every screen (lib/console-view.ts
   * holds the same three). The floor moved from 1024 to 1280 because a tablet with a keyboard
   * reports a fine pointer, passed the old test, and was handed a 216-369 px map.
   */
  it("asks the same three questions for Tailwind and in plain CSS", () => {
    /*
     * The variant has to be written as a block of three `@media` rules with `@slot` in each:
     * a comma-separated list inside `@custom-variant console (...)` takes the first clause and
     * leaves the rest dangling in the selector, and the stylesheet then fails to parse (seen in
     * the dev server, 21 Oct).
     */
    const variant = css.slice(css.indexOf("@custom-variant console {"));
    const block = variant.slice(0, variant.indexOf("\n}"));
    for (const query of CONSOLE_QUERY.split(", ")) {
      expect(block).toContain(`@media ${query} {`);
      // And the plain-CSS half of the console asks exactly the same thing.
      expect(css.slice(css.indexOf(block) + block.length)).toContain(query);
    }
    expect(block.split("@slot").length - 1).toBe(3);
    // A laptop needs a pointer that can hover; a tablet held sideways does not.
    expect(CONSOLE_QUERY).toContain(LAPTOP_QUERY);
    expect(CONSOLE_QUERY).toContain(TABLET_QUERY);
  });

  it("has a tablet block that takes the three columns down to two", () => {
    // The block the tablet band is written in, which is the last thing to mention that band.
    const at = css.lastIndexOf("@media (min-width: 1024px) and (max-width: 1279.98px)");
    expect(at).toBeGreaterThan(0);
    const block = css.slice(at);
    /*
     * The two columns are written on the console while the map is NOT on its own: full screen
     * lays the same blocks out by hand, and naming the grid areas again there put the map in a
     * dashboard-sized cell with the layer switches floating over the middle of the screen (the
     * owner, on an iPad held sideways, 21 Oct). So the selector is part of the test.
     */
    const twoColumns = block.slice(block.indexOf("[data-map-console]:not([data-map-full]) {"));
    const areas = twoColumns.slice(twoColumns.indexOf("grid-template-areas:"));
    expect(areas.slice(0, areas.indexOf(";"))).toContain('"map    side"');
    expect(areas.slice(0, areas.indexOf(";"))).toContain('"rail   rail"');
    // The map's and the panel's own height is scoped the same way, for the same reason.
    expect(block).toContain('[data-map-console]:not([data-map-full]) [data-console-area="map"]');
    // No hover on a touch screen: the pin is the way a readout opens, and it is always there.
    expect(block).toMatch(/\[data-console-tile\] \[data-tile-pin\] \{\s*opacity: 1/);
    /*
     * Only the left rail stops scrolling inside itself. The answer panel beside the map keeps
     * its own height and its own scrollbar: when it did not, the legend inside it hung out of
     * the bottom of the page's box and the hotline bar, the links and the season outlook all
     * stopped about a screen early (the owner, on an iPad Air held sideways, 21 Oct).
     */
    const rail = block.slice(
      block.indexOf('[data-map-console]:not([data-map-full]) [data-console-area="rail"] {'),
    );
    expect(rail.slice(0, rail.indexOf("}"))).toContain("overflow: visible");
    expect(block).not.toMatch(/\[data-console-rail\] \{\s*overflow: visible/);

    // Thumb-sized controls, where the laptop's are sized for a pointer.
    expect(block).toMatch(
      /\[data-console-tile\] \[data-tile-card\] button \{\s*min-height: 2\.75rem/,
    );
  });

  /*
   * The owner, 23 Oct 2026: "when open the Full screen map, also bring the 5 cards that show
   * live monitoring to be on Right side of the map, align vertically".
   */
  it("stands the readouts in a column beside the full-screen map, on a laptop only", () => {
    // The laptop-only block: the last place that asks for a fine pointer on its own.
    const at = css.lastIndexOf("@media (min-width: 1280px) and (pointer: fine) {");
    expect(at).toBeGreaterThan(0);
    const rest = css.slice(at);
    // Its own block and no more: the tablet's is written straight after it.
    const block = rest.slice(0, rest.indexOf("\n@media", 1));
    const tiles = block.slice(block.indexOf("[data-map-full] [data-console-tiles] {"));
    const rule = tiles.slice(0, tiles.indexOf("}"));
    /*
     * They float over the map rather than taking a column from it (the owner, 23 Oct: "the 5
     * cards in the full screen on the right, should float on the map itself"), so the map keeps
     * the width it had before they arrived.
     */
    expect(rule).toContain("position: fixed");
    expect(rule).toContain("inset-inline-end: 1.25rem");
    expect(block).not.toContain("minmax(0, 20rem)");
    // One card above the next, and the column scrolls rather than the map moving.
    expect(rule).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rule).toContain("overflow-y: auto");
    // The map's own buttons come out from under them.
    expect(block).toContain(".maplibregl-ctrl-top-right");
    expect(block).toContain(".maplibregl-ctrl-bottom-right");
    /*
     * It comes after the block that hides everything but the map and the pickers, because that
     * list is shared with the tablet - where a third column would leave the map about 350 px.
     */
    expect(at).toBeGreaterThan(css.indexOf('> *:not([data-console-area="rail"]'));
    expect(block).not.toContain("@media (min-width: 1024px)");
    // And the console block it follows still ends where it did: the tablet reads it too.
    expect(css.slice(0, at)).toContain("[data-places-toggle] {");
  });

  /*
   * The owner, 28 Oct 2026: a place tour's control bar runs the full width of the map, so in full
   * screen its reset button sits under the floating readouts. While the tour is open the readouts
   * step down below the bar so the reset button is reachable.
   */
  it("drops the full-screen readouts below the tour bar while a tour is open", () => {
    const at = css.lastIndexOf("@media (min-width: 1280px) and (pointer: fine) {");
    const block = css.slice(at, css.indexOf("\n@media", at + 1));
    const rule = block.slice(
      block.indexOf('[data-map-full][data-map-tour="on"] [data-console-tiles] {'),
    );
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toBeTruthy();
    // Below the tour bar (a 3rem row 0.5rem from the top), clear of its reset button at the right.
    expect(body).toContain("inset-block-start: 4.75rem");
    // Still stops above the hotline bar, so its own close/scroll never runs under the numbers.
    expect(body).toContain("var(--jaga-hotlines");
    // Only while touring: the plain readout column stays at the top otherwise.
    expect(block).toContain("inset-block-start: 1.25rem");
  });

  /*
   * The owner, 28 Oct 2026: "Always show the summary cards but hide the province and Hazards
   * button", then "move the button for hazard and province up ... so we will have more space for
   * map". The fold switch sits on the head row, so folded the whole hazard bar is hidden and the
   * map row - the 1fr - takes the line back. The summary strip keeps its own row and always shows.
   */
  it("folds the whole hazard bar away, and keeps the summary strip", () => {
    // Folded, outside Malay the hazard bar (the switch is up on the head row) is hidden whole.
    expect(css).toMatch(
      /\[data-map-console\]:not\(:lang\(ms\)\)\[data-filters="shut"\] \[data-console-area="hazard"\] \{\s*display: none/,
    );
    // The summary strip is never the thing that folds: no rule hides it by a fold flag.
    expect(css).not.toContain('[data-tiles="shut"]');
    expect(css).not.toMatch(/data-filters="shut"\] \[data-console-tiles\]/);
    // The hazard bar still sits above the strip, which sits above the map rail.
    const areas = css.slice(
      css.indexOf("grid-template-areas:", css.indexOf("[data-map-console] {")),
    );
    const list = areas.slice(0, areas.indexOf(";"));
    expect(list).not.toContain("tilesbar");
    expect(list.indexOf('"hazard')).toBeLessThan(list.indexOf('"tiles'));
    expect(list.indexOf('"tiles')).toBeLessThan(list.indexOf('"rail'));
  });

  /*
   * The owner, 28 Oct 2026: "for Malay language bring the button to the left and when clicked, the
   * hidden buttons appear on the same row, so no space reduced for the Map". Malay runs wider than
   * the head row can hold, so its fold switch sits at the left of the hazard bar; folded, only the
   * pickers hide and the bar stays holding the switch, so unfolding opens them on the same row.
   */
  it("in Malay keeps the hazard bar for the switch and folds only the pickers", () => {
    expect(css).toMatch(
      /\[data-map-console\]:lang\(ms\)\[data-filters="shut"\] \[data-hazard-fields\] \{\s*display: none/,
    );
    // The whole-bar fold is held off Malay, so Malay's switch (which lives in the bar) survives.
    expect(css).toContain(':not(:lang(ms))[data-filters="shut"] [data-console-area="hazard"]');
  });

  /*
   * The owner, 9 Nov 2026: in the light theme the map strip's sky "is not clear ... while the
   * weather card ... appear good". The strip now wears the card's recipe - the sky veiled by the
   * scene's scrim (not bleached toward the theme ink) and the loose text in the sky's own ink. So
   * the map sky's veil must read --sky-scrim, and both ink directions must be set, keyed on the
   * ink the scene carries. The war room's bar (data-sky-bar) keeps the theme veil and is excluded.
   */
  it("gives the map sky the weather card's scene scrim and ink", () => {
    const veil = css.slice(
      css.indexOf("[data-map-console] [data-console-sky]:not([data-sky-bar]) [data-console-veil]"),
    );
    expect(veil.slice(0, veil.indexOf("}"))).toContain("var(--sky-scrim");

    // White ink on the dark skies, dark slate on the bright ones, each on its own sky-ink value.
    expect(css).toContain('[data-console-sky][data-console-sky-ink="light"]');
    expect(css).toContain('[data-console-sky][data-console-sky-ink="dark"]');
    expect(css).toMatch(
      /\[data-console-sky-ink="light"\]\)\s*:is\([^)]*\[data-console-weather\][^)]*\)\s*\{\s*color: #ffffff/,
    );
    expect(css).toMatch(
      /\[data-console-sky-ink="dark"\]\)\s*:is\([^)]*\[data-console-weather\][^)]*\)\s*\{\s*color: #13293a/,
    );
  });

  /*
   * The owner, 23 Oct 2026: "the card background is having transparency but not losing the text
   * reading ability". The share is the thing being tested, not the look: a card floating over a
   * basemap can have anything behind it, so the arithmetic is done against the two extremes.
   */
  it("keeps the floating cards readable over the blackest and whitest basemap", () => {
    const share =
      Number(/color-mix\(in srgb, var\(--jaga-surface\) (\d+)%, transparent\)/.exec(css)?.[1]) /
      100;
    expect(share).toBeGreaterThan(0);

    const over = (surface: string, under: string): string => {
      const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      const [s, u] = [parts(surface), parts(under)];
      return `#${s
        .map((v, i) => Math.round(v * share + u[i]! * (1 - share)))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
    };
    for (const palette of [brand, darkBrand]) {
      // A basemap can be a night satellite photograph or a bare salt flat, so both ends.
      for (const under of ["#000000", "#FFFFFF"]) {
        const bg = over(palette["jaga-surface"], under);
        for (const ink of [palette["jaga-ink"], palette["jaga-text-2"]]) {
          expect(contrastRatio(ink, bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // And where a browser cannot blur, the card is solid rather than thinner than it should be.
    expect(css).toMatch(
      /@supports not \(backdrop-filter[\s\S]{0,200}background: var\(--jaga-surface\)/,
    );
  });

  /*
   * The owner, 23 Oct 2026: the meters "should show the same location where the detail info of
   * dams opened up (most left of the map). Align vertically".
   */
  it("floats the reservoir meters where a reservoir's card opens, and moves the card aside", () => {
    // The card's own rule is the first of its name (the laptop block only raises its z-index).
    const rule = (selector: string, first = false) => {
      const at = first ? css.indexOf(selector + " {") : css.lastIndexOf(selector + " {");
      expect(at).toBeGreaterThan(0);
      return css.slice(at, css.indexOf("}", at));
    };
    const meters = rule("[data-map-full] [data-dam-meters-host]");
    const card = rule("[data-map-full] [data-selected-panel]", true);
    // The same left edge and the same top as the card they share the spot with.
    const left = (r: string) => /inset-inline-start: ([^;]+);/.exec(r)?.[1];
    const top = (r: string) => /inset-block-start: ([^;]+);/.exec(r)?.[1];
    expect(meters).toContain("position: fixed");
    expect(left(meters)).toBeDefined();
    expect(top(meters)).toBe(top(card));
    // It scrolls inside itself rather than running under the hotline bar.
    expect(meters).toContain("overflow-y: auto");
    expect(meters).toContain("var(--jaga-hotlines");
    // The card steps beside a pinned column instead of covering it, by the column's own width.
    const shifted = rule('[data-map-full][data-meters="on"] [data-selected-panel]');
    expect(shifted).toContain("inset-inline-start: calc(0.75rem + 21rem + 1rem + 20rem + 0.75rem)");
    expect(meters).toContain("width: 20rem");
    // Full screen's list of what stays in the map's column names the meters, or they vanish.
    expect(css).toContain("> *:not([data-map-frame], [data-dam-meters-host])");
  });

  it("keeps the readout's own controls above the cover that opens the card", () => {
    const at = css.indexOf("[data-tile-card] [data-tile-head],");
    expect(at).toBeGreaterThan(0);
    expect(css.slice(at, css.indexOf("}", at))).toContain("z-index: 3");
    // The cover itself is below them.
    const cover = css.indexOf("[data-tile-toggle] {");
    expect(css.slice(cover, css.indexOf("}", cover))).toContain("z-index: 2");
  });

  it("puts every screen in exactly one band", () => {
    const band = (width: number, height: number, pointer: "fine" | "coarse") =>
      bandFor({ width, height, pointer });
    // The six tablet sizes measured on the live site on 21 Oct.
    expect(band(744, 1133, "coarse")).toBe("phone");
    expect(band(1133, 744, "coarse")).toBe("tablet");
    expect(band(820, 1180, "coarse")).toBe("phone");
    expect(band(1180, 820, "coarse")).toBe("tablet");
    // Upright, even an iPad Pro: 1024 px cannot hold two columns and a map worth looking at.
    expect(band(1024, 1366, "coarse")).toBe("phone");
    expect(band(1366, 1024, "coarse")).toBe("tablet");
    /*
     * A tablet with a keyboard: at 1,366 px the three columns measured well (a 525 px map) and
     * the pointer can hover, so it gets the laptop console. Upright it is the phone's, and
     * between 1,024 and 1,280 it is the tablet's - which is the case the floor was raised for.
     */
    expect(band(1366, 1024, "fine")).toBe("laptop");
    expect(band(1024, 1366, "fine")).toBe("phone");
    expect(band(1180, 820, "fine")).toBe("tablet");
    // Phones, and a laptop.
    expect(band(360, 640, "coarse")).toBe("phone");
    expect(band(1440, 900, "fine")).toBe("laptop");
    // A laptop window pulled in narrower gets the tablet arrangement, not the phone's.
    expect(band(1100, 800, "fine")).toBe("tablet");
  });

  it("reads left rail, then the map, then the right rail - the page's own order of blocks", () => {
    const areas = css.slice(css.indexOf("grid-template-areas:"));
    expect(areas.slice(0, areas.indexOf(";"))).toContain('"rail   map    side"');
  });

  it("keeps the figures lined up without reaching for a font that cannot write Thai", () => {
    expect(css).toContain("font-variant-numeric: tabular-nums");
    expect(css).not.toMatch(/\[data-console-readout\][^}]*font-family/);
  });
});

/** What a veil of `alpha` leaves behind, which is what the console's words sit on. */
function behind(veil: string, alpha: number, sky: string): string {
  const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [vr, vg, vb] = parts(veil);
  const [sr, sg, sb] = parts(sky);
  const mix = (a: number, b: number) => Math.round(a * alpha + b * (1 - alpha));
  return `#${[mix(vr!, sr!), mix(vg!, sg!), mix(vb!, sb!)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

describe("the weather behind the console", () => {
  it("keeps the weakest text readable on every sky, in both themes", () => {
    for (const scene of SCENES) {
      const sky = SCENE_LOOKS[scene].sky;
      const veil = consoleVeil(sky);
      for (const colour of sky) {
        // The secondary grey is the weakest thing written on the sky; if it passes, all do.
        expect(
          contrastRatio(brand["jaga-text-2"], behind(VEIL_COLOR.light, veil.light, colour)),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(darkBrand["jaga-text-2"], behind(VEIL_COLOR.dark, veil.dark, colour)),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("lets a clear day through and holds a storm back", () => {
    // The point of working it out per sky: a blue sky is a blue sky, and a dark one is not
    // allowed to swallow the words on it.
    expect(consoleVeil(SCENE_LOOKS.clearDay.sky).light).toBeLessThan(
      consoleVeil(SCENE_LOOKS.thunder.sky).light,
    );
    expect(consoleVeil(SCENE_LOOKS.clearDay.sky).light).toBeLessThan(0.5);
  });

  it("never asks for more veil than it needs", () => {
    // One step lighter than what it chose must fail, give or take the margin it adds.
    const sky = SCENE_LOOKS.overcast.sky;
    const alpha = veilAlpha(sky, brand["jaga-text-2"], VEIL_COLOR.light);
    const lighter = Math.round((alpha - 0.06) * 100) / 100;
    expect(
      sky.every(
        (c) => contrastRatio(brand["jaga-text-2"], behind(VEIL_COLOR.light, lighter, c)) >= 4.5,
      ),
    ).toBe(false);
  });

  it("falls back to a readable veil rather than none when a sky is impossible", () => {
    expect(veilAlpha(["#4A5E68"], brand["jaga-text-2"], VEIL_COLOR.light)).toBeGreaterThan(0.5);
  });
});

describe("the readouts that ask for an admin's eye", () => {
  const dam = (over: Record<string, unknown>) =>
    ({
      dam: {} as never,
      percentFull: null,
      spilledCms: null,
      normalMark: null,
      outflowCms: null,
      inflowCms: null,
      observedAt: null,
      grade: null,
      stale: false,
      ...over,
    }) as Parameters<typeof damAlarm>[0];

  it("blinks the alerts card at the worst level in force, and never at Watch", () => {
    expect(alertsAlarm(levelTally([{ level: "evacuate", tambons: ["940101"] }]))).toBe("evacuate");
    expect(alertsAlarm(levelTally([{ level: "warning", tambons: ["940101"] }]))).toBe("warning");
    // A watch is not a thing to act on at a glance; it would blink for most of a wet week.
    expect(alertsAlarm(levelTally([{ level: "watch", tambons: ["940101"] }]))).toBeNull();
    expect(alertsAlarm([])).toBeNull();
    // The worst wins when two are in force.
    const both = levelTally([
      { level: "warning", tambons: ["940101"] },
      { level: "evacuate", tambons: ["940102"] },
    ]);
    expect(alertsAlarm(both)).toBe("evacuate");
  });

  it("never dresses a measurement or a resident's report as a level (safety rules 2 and 3)", () => {
    // Everything but the alerts card asks in the page's own ink, never in the alert palette.
    expect(gaugeAlarm({ over: 2 })).toBe("attention");
    expect(damAlarm(dam({ spilledCms: 40 }))).toBe("attention");
    expect(reportsAlarm({ confirmed: 1 })).toBe("attention");
  });

  it("asks only when it is worth asking", () => {
    // A river near its bank is not over it.
    expect(gaugeAlarm({ over: 0 })).toBeNull();
    expect(reportsAlarm({ confirmed: 0 })).toBeNull();
    expect(damAlarm(null)).toBeNull();
    expect(damAlarm(dam({ spilledCms: 0, percentFull: 47, normalMark: 0.8 }))).toBeNull();
  });

  it("blinks the dam when the reservoir is past the level it is normally held at", () => {
    expect(damAlarm(dam({ percentFull: 85, normalMark: 0.8 }))).toBe("attention");
    expect(damAlarm(dam({ percentFull: 75, normalMark: 0.8 }))).toBeNull();
    // Nothing published about the normal level is not a reason to blink.
    expect(damAlarm(dam({ percentFull: 99, normalMark: null }))).toBeNull();
  });

  /*
   * The five irrigation reservoirs are held at their full capacity, so `normalMark` is 1 and the
   * test above can only fire above 100%. Their own rules live in the grade, and the state that
   * rings every admin's phone has to be the state that lights the tile (27 Oct 2026).
   */
  it("blinks the dam when Jaga's own rules have something to say, however full it is", () => {
    expect(damAlarm(dam({ percentFull: 96, normalMark: 1, grade: "releasing" }))).toBe("attention");
    expect(damAlarm(dam({ percentFull: 84, normalMark: 1, grade: "watchful" }))).toBe("attention");
    // Quiet is quiet, even at the top of the range: nothing of Jaga's is asking to be looked at.
    expect(damAlarm(dam({ percentFull: 96, normalMark: 1, grade: "quiet" }))).toBeNull();
  });

  it("pulses slowly enough to be safe, and stops when less motion is asked for", () => {
    const css = readFileSync("app/globals.css", "utf8");
    // Three flashes a second can harm a photosensitive reader; this is about one every two.
    const rule = css.slice(css.indexOf("[data-console-alarm] {"));
    const seconds = Number(/animation: jaga-console-alarm ([\d.]+)s/.exec(rule)?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\[data-console-alarm\]/);
  });
});

/*
 * The owner, 20 Oct 2026: a press on either readout opens the worst of what it counts, and the
 * card then walks through the rest. Both runs are total orders, so Next cannot wander and a
 * second press cannot land somewhere else.
 */
describe("the run a readout opens, and the marks it lights", () => {
  /** The least a reservoir needs for the order to be worked out. */
  const dam = (over: Partial<Dam>): Dam =>
    ({ code: "d", name: {}, signal: null, reaches: [], ...over }) as unknown as Dam;
  const over = gauge({ id: "over", lat: 7.5, lon: 100.1, status: "above_evacuate" });
  const near1 = gauge({ id: "near1", lat: 6.3, lon: 101.1, status: "above_warning" });
  const near2 = gauge({ id: "near2", lat: 6.9, lon: 101.6, status: "above_warning" });
  const near3 = gauge({ id: "near3", lat: 6.1, lon: 101.9, status: "above_warning" });
  const calm = gauge({ id: "calm", lat: 6.8, lon: 101.2, status: "normal" });

  it("puts every river at or near its bank first, however far away it is", () => {
    const home = [{ lat: 6.8, lon: 101.2 }];
    const run = gaugeRun([calm, near1, over], home);
    expect(run.map((g) => g.id)).toEqual(["over", "near1", "calm"]);
    // Their own quiet river still comes before a stranger's quiet river.
    const farCalm = gauge({ id: "farCalm", lat: 7.5, lon: 100.2, status: "normal" });
    expect(gaugeRun([farCalm, calm], home).map((g) => g.id)).toEqual(["calm", "farCalm"]);
  });

  it("lights at most three, and never a river that is nowhere near its bank", () => {
    const lit = gaugesLit(gaugeRun([calm, near1, near2, near3, over]));
    expect(lit.map((g) => g.id)).toEqual(["over", "near1", "near2"].slice(0, LIT_MAX));
    expect(lit).toHaveLength(LIT_MAX);
    expect(lit.some((g) => g.id === "calm")).toBe(false);
    // With no river near its bank, the one station the card opens on - never nothing.
    expect(gaugesLit(gaugeRun([calm])).map((g) => g.id)).toEqual(["calm"]);
    expect(gaugesLit([])).toEqual([]);
  });

  /** A reservoir past the level it is normally held at, by `over` of its whole capacity. */
  const past = (code: string, over: number, size = 100) =>
    dam({
      code,
      signal: { percentFull: (0.8 + over) * 100 } as Dam["signal"],
      storageMaxMcm: size,
      storageNormalMcm: size * 0.8,
    });

  it("puts a spilling reservoir before a full one, and the worst of each first", () => {
    const quiet = dam({ code: "quiet" });
    const full = past("full", 0.17);
    const spilling = dam({ code: "spilling", signal: { spilledCms: 40 } as Dam["signal"] });
    const run = damRun([quiet, full, spilling]);
    expect(run.map((d) => d.code)).toEqual(["spilling", "full", "quiet"]);
    expect(damsLit(run).map((d) => d.code)).toEqual(["spilling", "full"]);
    // Within each half, criticality: more water over the spillway, and further past normal.
    const trickle = dam({ code: "trickle", signal: { spilledCms: 2 } as Dam["signal"] });
    expect(damRun([trickle, spilling]).map((d) => d.code)).toEqual(["spilling", "trickle"]);
    expect(damRun([past("a", 0.02), past("b", 0.12)]).map((d) => d.code)).toEqual(["b", "a"]);
    expect(damsLit([])).toEqual([]);
  });

  it("opens the largest reservoir first when all of them are normal", () => {
    // The owner, 23 Oct 2026: "for the normal situation for all, it should bring the largest
    // capacity first, sort by that" - not the dam the chips happen to mean.
    const small = dam({ code: "small", storageMaxMcm: 100 });
    const big = dam({ code: "big", storageMaxMcm: 1420 });
    const mid = dam({ code: "mid", storageMaxMcm: 400 });
    expect(damRun([small, big, mid]).map((d) => d.code)).toEqual(["big", "mid", "small"]);
    // And only that one is lit, because there is nothing to point at.
    expect(damsLit(damRun([small, big, mid])).map((d) => d.code)).toEqual(["big"]);
  });

  /*
   * The owner, 23 Oct 2026: "at the reservoir card why still says Bang Lang dam when I select my
   * area in Hat Yai ... remove Bang lang dam on the card, just say the situation now, but if any
   * dam that relevant to the area selected then should have a warning blinking with the name of
   * that dam".
   */
  const spilling = dam({
    code: "spilling",
    signal: { spilledCms: 40, observedAt: "2026-10-23T01:00:00Z", stale: false } as Dam["signal"],
  });
  const mineOnly = (...codes: string[]): DamContext => ({ onPath: new Set(codes), places: [] });

  it("counts every reservoir for the dam readout, and blinks when any of them is doing something", () => {
    const quiet = dam({ code: "quiet", storageMaxMcm: 1420 });
    const calm = damsTally([quiet]);
    expect(calm).toMatchObject({ spilling: 0, aboveNormal: 0, watch: 0, total: 1 });
    expect(damsAlarm(calm)).toBeNull();

    const busy = damsTally([quiet, spilling, past("full", 0.1)]);
    expect(busy).toMatchObject({ spilling: 1, aboveNormal: 1, watch: 2, total: 3 });
    expect(damsAlarm(busy)).toBe("attention");
  });

  it("names a reservoir only when it is on the person's river and doing something", () => {
    const quiet = dam({ code: "quiet", storageMaxMcm: 1420 });
    // Nobody's river: the card counts and names none, however bad one of them is.
    const stranger = damsTally([quiet, spilling]);
    expect(stranger.watch).toBe(1);
    expect(stranger.mine).toBeNull();
    // Theirs, and normal: nothing to name either - "if it's normal, no need to state any dam".
    expect(damsTally([quiet, spilling], mineOnly("quiet")).mine).toBeNull();
    // Theirs, and spilling: named, and the rest are counted beside it.
    const named = damsTally([quiet, spilling, past("full", 0.1)], mineOnly("spilling"));
    expect(named.mine?.dam.code).toBe("spilling");
    expect(named.others).toBe(1);
    // Two of theirs doing something: the worse one is the name on the card.
    const both = damsTally([past("a", 0.02), past("b", 0.12)], mineOnly("a", "b"));
    expect(both.mine?.dam.code).toBe("b");
  });

  it("opens theirs first when something is wrong, and the nearest first when nothing is", () => {
    // Something wrong, on their river: that one first, even though another is worse elsewhere.
    const trickle = dam({ code: "trickle", signal: { spilledCms: 2 } as Dam["signal"] });
    expect(damRun([spilling, trickle], mineOnly("trickle")).map((d) => d.code)).toEqual([
      "trickle",
      "spilling",
    ]);
    // And with nobody's river involved, the worst is first as before.
    expect(damRun([trickle, spilling]).map((d) => d.code)).toEqual(["spilling", "trickle"]);

    // Everything normal: the list is by relevance - on their river, then nearest...
    const at = (code: string, lat: number, lon: number, size: number) =>
      dam({
        code,
        storageMaxMcm: size,
        point: { type: "Point", coordinates: [lon, lat] } as unknown as Dam["point"],
      });
    const bangLang = at("bang_lang", 6.0, 101.3, 1420);
    const rajjaprabha = at("rajjaprabha", 8.9, 98.8, 5000);
    const near = at("near", 7.1, 100.5, 50);
    const hatYai = [{ lat: 7.0, lon: 100.47 }];
    expect(
      damRun([rajjaprabha, bangLang, near], { onPath: new Set(), places: hatYai }).map(
        (d) => d.code,
      ),
    ).toEqual(["near", "bang_lang", "rajjaprabha"]);
    expect(
      damRun([rajjaprabha, bangLang, near], { onPath: new Set(["bang_lang"]), places: hatYai }).map(
        (d) => d.code,
      ),
    ).toEqual(["bang_lang", "near", "rajjaprabha"]);
    // ...and with no place chosen, the largest capacity first.
    expect(damRun([bangLang, near, rajjaprabha]).map((d) => d.code)).toEqual([
      "rajjaprabha",
      "bang_lang",
      "near",
    ]);
  });

  it("never says a reservoir is normal when none of them has reported", () => {
    const none = damsTally([dam({ code: "a" }), dam({ code: "b" })]);
    expect(none.reporting).toBe(0);
    expect(none.watch).toBe(0);
  });

  it("ties the dot to the reservoir the card names, or to any that is reporting", () => {
    const sending = dam({
      code: "sending",
      storageMaxMcm: 2000,
      signal: {
        percentFull: 40,
        observedAt: "2026-10-23T01:00:00Z",
        stale: false,
      } as Dam["signal"],
    });
    const stopped = dam({
      code: "stopped",
      storageMaxMcm: 3000,
      signal: { percentFull: 40, observedAt: "2026-10-01T01:00:00Z", stale: true } as Dam["signal"],
    });
    // About all of them, nobody's named: one reporting is enough.
    expect(damsTally([stopped, sending]).live).toBe(true);
    expect(damsTally([stopped]).live).toBe(false);
    // Named: that reservoir's own clock, whatever the others are sending.
    const staleSpill = dam({
      code: "staleSpill",
      signal: { spilledCms: 9, observedAt: "2026-10-01T01:00:00Z", stale: true } as Dam["signal"],
    });
    expect(damsTally([staleSpill, sending], mineOnly("staleSpill")).live).toBe(false);
  });
});

/**
 * The tablet held sideways, 28 Oct 2026 (the owner: the layers panel "is in the middle, not
 * looking good, make it align left side", and "the map looks too small, make it extend the length
 * vertical"). The rail under the map flowed its blocks in order, so the one-line "my places"
 * switch took the first cell and pushed the 506 px layers panel into the middle column; and the
 * map was sized to fit the first screen, which made it 356 px tall on an iPad 11.
 */
describe("the tablet's rail and map height", () => {
  const sheet = readFileSync("app/globals.css", "utf8");
  const rule = (selector: string) => {
    const at = sheet.indexOf(selector);
    expect(at, selector).toBeGreaterThan(0);
    return sheet.slice(at, sheet.indexOf("}", at));
  };
  const RAIL = '[data-map-console]:not([data-map-full]) [data-console-area="rail"]';

  it("puts the layers panel in the first column, under my places, spanning the rows beside it", () => {
    const chips = rule(`${RAIL} > [data-map-features]`);
    expect(chips).toMatch(/grid-column:\s*1;/);
    expect(chips).toMatch(/grid-row:\s*2 \/ span 3;/);
    const mine = rule(`${RAIL} > [data-mine-toggle]`);
    expect(mine).toMatch(/grid-column:\s*1;/);
    expect(mine).toMatch(/grid-row:\s*1;/);
  });

  it("stands the satellite switch, the view row and the method card to its right", () => {
    for (const name of ["data-satellite", "data-mode-row", "data-map-method"]) {
      expect(rule(`${RAIL} > [${name}]`), name).toMatch(/grid-column:\s*[23];/);
    }
    // The last row is flexible, so a tall layers panel stretches nothing beside it.
    expect(rule(`${RAIL} {`)).toContain("grid-template-rows: auto auto auto 1fr");
  });

  it("makes the map and the answer panel the height of the window's own band", () => {
    const at = sheet.indexOf("height: calc(100dvh - var(--jaga-header");
    expect(at).toBeGreaterThan(0);
    const declaration = sheet.slice(at, sheet.indexOf(";", at));
    expect(declaration).toContain("var(--jaga-hotlines");
    // Not the old figure that fitted the whole map into the first screen.
    expect(sheet).not.toContain("height: calc(100dvh - 29rem)");
  });

  /*
   * The owner, 10 Nov 2026: the rivers' card should say how many rivers have been rising for a
   * week, and a press should open those first. The whole point of these is that an unmeasured
   * week is never counted as a steady one.
   */
  describe("the week behind the rivers", () => {
    it("counts only the rivers the week was measured for", () => {
      const w = weekRise([
        gauge({ id: "a", roseDays: 6 }),
        gauge({ id: "b", roseDays: ROSE_DAYS_MIN }),
        gauge({ id: "c", roseDays: 4 }),
        gauge({ id: "d", roseDays: 0 }),
        // Tidal, or a gap in the eight days: the database judged nothing, and nor do we.
        gauge({ id: "e", roseDays: null }),
        gauge({ id: "f" }),
      ]);
      expect(w.rising).toBe(2);
      expect(w.judged).toBe(4);
      expect(w.unjudged).toBe(2);
    });

    it("says nothing was judged rather than nothing was rising", () => {
      const w = weekRise([gauge({ id: "a" }), gauge({ id: "b", roseDays: null })]);
      expect(w.judged).toBe(0);
      expect(w.rising).toBe(0);
      // The card reads these two apart: 0 of 0 judged is not "every river is steady".
      expect(w.unjudged).toBe(2);
    });

    it("needs the whole rule, not most of it", () => {
      expect(isRisingWeek(gauge({ roseDays: ROSE_DAYS_MIN }))).toBe(true);
      expect(isRisingWeek(gauge({ roseDays: ROSE_DAYS_MIN - 1 }))).toBe(false);
      expect(isRisingWeek(gauge({ roseDays: null }))).toBe(false);
      expect(isRisingWeek(gauge({}))).toBe(false);
    });

    it("opens a river that has been rising before anybody's quiet one", () => {
      const rising = gauge({ id: "rising", status: "normal", roseDays: 6 });
      const mineNormal = gauge({ id: "mine", status: "normal", lat: 6.8, lon: 101.2 });
      const far = gauge({ id: "far", status: "normal", lat: 9.5, lon: 99.5, roseDays: 6 });
      // Their own place is right beside `mine`, and the rising river is 300 km away.
      const here = [{ lat: 6.8, lon: 101.2 }];
      expect(gaugeOfInterest([mineNormal, far], here)!.id).toBe("far");
      // Among the risen ones, their own comes first - that is the owner's second rule.
      expect(gaugeRun([far, rising], here).map((g) => g.id)).toEqual(["rising", "far"]);
    });

    it("never lets a week of rising outrank a bank", () => {
      const over = gauge({ id: "over", status: "above_evacuate" });
      const near = gauge({ id: "near", status: "above_warning" });
      const rising = gauge({ id: "rising", status: "normal", roseDays: 7 });
      expect(gaugeRun([rising, near, over]).map((g) => g.id)).toEqual(["over", "near", "rising"]);
    });

    it("lights the rising rivers when no river is near its bank", () => {
      const rising = [1, 2, 3, 4].map((n) =>
        gauge({ id: `r${n}`, status: "normal", roseDays: 7, lon: 101 + n / 10 }),
      );
      const calm = gauge({ id: "calm", status: "normal", roseDays: 1 });
      const lit = gaugesLit(gaugeRun([...rising, calm]));
      expect(lit).toHaveLength(LIT_MAX);
      expect(lit.every((g) => g.id.startsWith("r"))).toBe(true);
      // A bank still wins: then the rising ones are not what a press frames.
      const near = gauge({ id: "near", status: "above_warning" });
      expect(gaugesLit(gaugeRun([...rising, near])).map((g) => g.id)).toEqual(["near"]);
    });

    it("still lights one station when there is nothing to report at all", () => {
      const calm = gauge({ id: "calm", status: "normal", roseDays: 0 });
      expect(gaugesLit(gaugeRun([calm])).map((g) => g.id)).toEqual(["calm"]);
    });
  });
});

/*
 * "Which rivers have been rising?" (the owner, 19 Nov 2026): the press that answers it, and the
 * frame it leaves the reader looking at - which has to hold their own area, or the answer says
 * which rivers and not how far away they are.
 */
describe("the rivers that have risen in the last three hours", () => {
  const up = (over: Partial<Gauge>) => gauge({ status: "normal", rise3h: 0.2, ...over });

  it("lights them when no river is at or near its bank", () => {
    const risers = [1, 2, 3].map((n) => up({ id: `up${n}`, lon: 101 + n / 10 }));
    const flat = gauge({ id: "flat", rise3h: 0.01 });
    const lit = gaugesLit(gaugeRun([...risers, flat]));
    expect(lit.map((g) => g.id).sort()).toEqual(["up1", "up2", "up3"]);
    // Five centimetres in three hours is the threshold the map's chevrons use, and no other.
    expect(gaugesLit(gaugeRun([flat])).map((g) => g.id)).toEqual(["flat"]);
  });

  it("gives way to a bank, and takes precedence over the week", () => {
    const hours = up({ id: "hours" });
    const week = gauge({ id: "week", status: "normal", roseDays: 7 });
    const near = gauge({ id: "near", status: "above_warning" });
    // The words say "rising" only once nothing is at a bank, so a press lights the bank first.
    expect(gaugesLit(gaugeRun([hours, near])).map((g) => g.id)).toEqual(["near"]);
    // And the three hours are what the sentence says before the week, so they light first.
    expect(gaugesLit(gaugeRun([week, hours])).map((g) => g.id)).toEqual(["hours"]);
  });

  it("is never a river nobody is measuring", () => {
    // A silent station's rise is history, not a rise: it must not be lit as if it were climbing.
    expect(gaugesLit(gaugeRun([up({ id: "silent", status: "no_recent_data" })])).length).toBe(1);
    expect(worthNaming(up({ id: "silent", status: "no_recent_data" }))).toBe(false);
  });

  it("names only the stations a sentence can be about", () => {
    expect(worthNaming(up({}))).toBe(true);
    expect(worthNaming(gauge({ status: "above_evacuate" }))).toBe(true);
    expect(worthNaming(gauge({ status: "above_warning" }))).toBe(true);
    // Everything else stays nameless in the small feed, which is the whole point of it.
    expect(worthNaming(gauge({ status: "above_watch" }))).toBe(false);
    expect(worthNaming(gauge({ status: "normal", rise3h: 0.04 }))).toBe(false);
    expect(worthNaming(gauge({ status: "no_levels", rise3h: null }))).toBe(false);
  });

  describe("the frame a press leaves", () => {
    const home = { lat: 6.8, lon: 101.2 };

    it("holds the reader's own place beside the marks", () => {
      const near = up({ id: "near", lat: 6.9, lon: 101.3 });
      const points = litFrame([near], [home]);
      expect(points).toHaveLength(2);
      expect(points).toContainEqual({ lon: home.lon, lat: home.lat });
      expect(points).toContainEqual({ lon: near.lon, lat: near.lat });
    });

    it("leaves a far-off station out of the frame, and keeps the nearest of them in it", () => {
      const close = up({ id: "close", lat: 6.9, lon: 101.3 });
      const far = up({ id: "far", lat: 9.5, lon: 99.5 });
      expect(litFrame([close, far], [home])).toEqual([
        { lon: home.lon, lat: home.lat },
        { lon: close.lon, lat: close.lat },
      ]);
      // Every one of them far away: their place and the nearest, so the distance is still seen.
      const alsoFar = up({ id: "alsoFar", lat: 10.5, lon: 99.1 });
      expect(litFrame([alsoFar, far], [home])).toEqual([
        { lon: home.lon, lat: home.lat },
        { lon: far.lon, lat: far.lat },
      ]);
    });

    it("picks the one of their places the rivers are nearest to", () => {
      const river = up({ id: "river", lat: 6.9, lon: 101.3 });
      const away = { lat: 7.9, lon: 100.0 };
      expect(litFrame([river], [away, home])[0]).toEqual({ lon: home.lon, lat: home.lat });
    });

    it("frames the marks alone for somebody who has saved no place", () => {
      const river = up({ id: "river", lat: 6.9, lon: 101.3 });
      expect(litFrame([river], [])).toEqual([{ lon: river.lon, lat: river.lat }]);
      expect(litFrame([], [home])).toEqual([]);
    });
  });
});

describe("the walk through the rivers that are rising", () => {
  // Far enough apart that distance can never be a tie-break in the tests that are about rank.
  const rising = (over: Partial<Gauge>) => gauge({ rise3h: 0.1, ...over });
  const home = [{ lat: 6.8, lon: 101.2 }];

  it("opens on the most serious one, whatever the rest are doing", () => {
    const walk = risingWalk([
      rising({ id: "high", status: "above_watch" }),
      rising({ id: "over", status: "above_evacuate" }),
      rising({ id: "near", status: "above_warning" }),
      rising({ id: "normal", status: "normal" }),
    ]);
    expect(walk.map((g) => g.id)).toEqual(["over", "near", "high", "normal"]);
  });

  it("between two reading alike, the one coming up fastest", () => {
    const walk = risingWalk([
      rising({ id: "slow", status: "above_watch", rise3h: 0.08 }),
      rising({ id: "fast", status: "above_watch", rise3h: 0.4 }),
    ]);
    expect(walk.map((g) => g.id)).toEqual(["fast", "slow"]);
  });

  it("holds only the rivers that have risen", () => {
    const walk = risingWalk([
      rising({ id: "up", status: "above_warning" }),
      gauge({ id: "flat", status: "above_evacuate", rise3h: 0 }),
      gauge({ id: "down", status: "above_evacuate", rise3h: -0.3 }),
    ]);
    expect(walk.map((g) => g.id)).toEqual(["up"]);
  });

  it("ends at the station nearest the reader when that one is not rising", () => {
    const walk = risingWalk(
      [
        rising({ id: "far", lat: 7.6, lon: 100.1, status: "above_evacuate" }),
        gauge({ id: "mine", lat: 6.81, lon: 101.21, status: "normal", rise3h: 0 }),
        gauge({ id: "alsoFar", lat: 7.5, lon: 100.2, status: "normal", rise3h: 0 }),
      ],
      home,
    );
    expect(walk.map((g) => g.id)).toEqual(["far", "mine"]);
  });

  it("adds nobody when the nearest station is already one of the rising ones", () => {
    const walk = risingWalk(
      [
        rising({ id: "mine", lat: 6.81, lon: 101.21, status: "above_warning" }),
        rising({ id: "far", lat: 7.6, lon: 100.1, status: "above_evacuate" }),
      ],
      home,
    );
    expect(walk.map((g) => g.id)).toEqual(["far", "mine"]);
  });

  it("passes over a silent station for one that is reporting", () => {
    const walk = risingWalk(
      [
        rising({ id: "far", lat: 7.6, lon: 100.1, status: "above_warning" }),
        gauge({ id: "silent", lat: 6.81, lon: 101.21, status: "no_recent_data", rise3h: null }),
        gauge({ id: "speaking", lat: 6.9, lon: 101.3, status: "normal", rise3h: 0 }),
      ],
      home,
    );
    expect(walk.map((g) => g.id)).toEqual(["far", "speaking"]);
  });

  it("is the rising rivers alone for a reader who has saved no place", () => {
    const walk = risingWalk([
      rising({ id: "up", status: "above_warning" }),
      gauge({ id: "flat", status: "normal", rise3h: 0 }),
    ]);
    expect(walk.map((g) => g.id)).toEqual(["up"]);
  });

  it("is the same every time, down to the last tie", () => {
    const pool = [
      rising({ id: "b", status: "above_watch" }),
      rising({ id: "a", status: "above_watch" }),
      rising({ id: "c", status: "above_watch" }),
    ];
    expect(risingWalk(pool).map((g) => g.id)).toEqual(["a", "b", "c"]);
    expect(risingWalk([...pool].reverse()).map((g) => g.id)).toEqual(["a", "b", "c"]);
  });
});

describe("which gauges set off the alerts in force", () => {
  const gauges = [
    { id: "a", code: "A" },
    { id: "b", code: "B" },
    { id: "c", code: "C" },
  ];
  const set = (level: AlertLevel, gauge: string | null, tambon = "940101", minutesAgo = 60) =>
    exampleAlert(level, [tambon], {
      id: `${level}-${gauge}-${tambon}`,
      gauge,
      issuedAt: new Date(Date.UTC(2026, 11, 20, 12) - minutesAgo * 60_000).toISOString(),
    });
  const ids = (got: { gaugeId: string }[]) => got.map((x) => x.gaugeId);

  it("puts the most severe first", () => {
    const got = triggeredGauges(
      [set("watch", "A"), set("evacuate", "B"), set("warning", "C")],
      gauges,
      "",
      [],
    );
    expect(ids(got)).toEqual(["b", "c", "a"]);
  });

  it("puts a real alert's gauge before a drill's, whatever their levels", () => {
    const alerts = [{ ...set("evacuate", "A"), drill: true }, set("watch", "B")];
    expect(ids(triggeredGauges(alerts, gauges, "", ["940101"]))).toEqual(["b", "a"]);
  });

  it("at one level takes my own area first, else the newest", () => {
    const alerts = [set("warning", "A", "940101", 90), set("warning", "B", "940102", 30)];
    expect(ids(triggeredGauges(alerts, gauges, "", ["940101"]))).toEqual(["a", "b"]);
    expect(ids(triggeredGauges(alerts, gauges, "", []))).toEqual(["b", "a"]);
  });

  it("leaves out what has no gauge to open", () => {
    const alerts = [
      set("return", "A"),
      set("warning", null),
      set("warning", "NOPE"),
      set("warning", "B", "950101"),
    ];
    expect(triggeredGauges(alerts, gauges, "94", [])).toEqual([]);
  });

  it("names a gauge once, at its higher level", () => {
    const got = triggeredGauges(
      [set("watch", "A", "940101"), set("evacuate", "A", "940102")],
      gauges,
      "",
      [],
    );
    expect(got.map((x) => x.alert.level)).toEqual(["evacuate"]);
  });
});
