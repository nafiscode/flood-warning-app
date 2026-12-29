import { describe, expect, it } from "vitest";
import { HomeView, type HomeViewProps } from "@/components/home/HomeView";
import {
  BANA,
  EXAMPLE_NOW,
  EXAMPLE_PLACES,
  exampleAlert,
  exampleStatus,
  homeExample,
  type HomeScenario,
} from "@/lib/dev-examples";
import type { Dam } from "@/lib/dam";
import { exampleDamSignal } from "@/lib/dev-examples";
import { toPublicAlert } from "@/lib/public-status";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

function home(scenario: HomeScenario, more: Partial<HomeViewProps> = {}) {
  const example = homeExample(scenario);
  return renderWithIntl(
    <HomeView
      ready
      status={example.status}
      checkedAt={example.status ? EXAMPLE_NOW - 60_000 : null}
      failed={example.failed}
      area={example.area}
      me={example.me}
      places={EXAMPLE_PLACES}
      placesState="ok"
      now={EXAMPLE_NOW}
      onChooseArea={() => {}}
      onRetry={() => {}}
      projectLine={null}
      {...more}
    />,
  ).container;
}

const follows = (a: Element, b: Element) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/*
 * The dam's drawing on the home screen (the owner's choice of 12 Oct). Someone on the river gets
 * the quiet notice, which carries the drawing inside it; someone else in Yala, Pattani or
 * Narathiwat gets the drawing alone, with nothing saying water is coming to them; Songkhla gets
 * neither, because the released water ends in Pattani Bay.
 */
describe("the dam's figure on the home screen", () => {
  const DAM: Dam = {
    code: "bang_lang",
    name: { th: "เขื่อนบางลาง", en: "Bang Lang Dam" },
    river: { th: "แม่น้ำปัตตานี", en: "Pattani River" },
    operator: "EGAT",
    feed: "hourly" as const,
    point: null,
    spillwayPoint: null,
    outletPoint: null,
    reservoir: null,
    storageMaxMcm: 1589.8,
    storageNormalMcm: 1454.4,
    geometrySource: "osm",
    geometryNote: {},
    reaches: [],
    // BANA (940104) is on the river; the other example places are not.
    tambons: [{ code: BANA.code, via: "main", kmFromDam: 128 }],
    signal: exampleDamSignal("releasing"),
    daily: null,
    days: [],
    arrivals: [],
  };
  const area = (code: string) => ({ ...BANA, code, from: "list" as const });

  it("someone on the river gets the notice, with the drawing inside it and no second card", () => {
    const c = home("normal", { dams: [DAM], area: BANA });
    const notice = c.querySelector("[data-dam-notice]")!;
    expect(notice).toBeTruthy();
    expect(notice.querySelector("[data-dam-figure='section']")).toBeTruthy();
    expect(c.querySelector("[data-dam-figure-card]")).toBeNull();
  });

  /*
   * Narrowed by the owner on 14 Oct 2026, the day five more reservoirs arrived: the home screen
   * carries a reservoir only when it can really reach this person's area or one of the places
   * they watch. A province in common is not the water's way.
   */
  it("gives nothing to someone the water cannot reach, however near they live", () => {
    for (const code of ["950299", "940999", "960501", "900101"]) {
      const c = home("normal", { dams: [DAM], area: area(code) });
      expect(c.querySelector("[data-dam-figure-card]"), code).toBeNull();
      expect(c.querySelector("[data-dam-notice]"), code).toBeNull();
    }
  });

  it("reaches someone whose watched place is on the river, wherever they live themselves", () => {
    const c = home("normal", {
      dams: [{ ...DAM, signal: exampleDamSignal("quiet") }],
      area: area("900101"),
      me: {
        signedIn: true,
        home: null,
        places: [{ id: "p1", label: "สวนยาง", area: BANA, contactName: null, contactPhone: null }],
      },
    });
    expect(c.querySelector("[data-dam-figure-card]")).toBeTruthy();
  });

  /*
   * The quiet notice says nothing at all on an ordinary day (`attention` is "none"), so without
   * this someone living on the river would see **less** of their own dam than a neighbour a
   * province away. Found in a browser on 13 Oct, where the live dam is quiet.
   */
  it("someone on the river on a quiet day gets the drawing too, as the card", () => {
    const quiet = { ...DAM, signal: exampleDamSignal("quiet") };
    const c = home("normal", { dams: [quiet], area: BANA });
    expect(c.querySelector("[data-dam-notice]")).toBeNull();
    const card = c.querySelector("[data-dam-figure-card]")!;
    expect(card).toBeTruthy();
    expect(card.querySelector("[data-dam-figure='section']")).toBeTruthy();
    expect(card.textContent).toContain(
      th.dam.figure.cardWhereOnPath.replace("{river}", DAM.river.th!),
    );
  });

  /*
   * The owner asked on 13 Oct for a way into the whole report from here, so the card now carries
   * one button - and it names the dam, so the map arrives with that report already open rather
   * than leaving somebody to find a mark a few pixels wide.
   */
  it("sits at the bottom, just before Share Jaga, and opens the dam's whole report", () => {
    const c = home("normal", {
      dams: [{ ...DAM, signal: exampleDamSignal("quiet") }],
      area: BANA,
      install: <div data-install-slot="true" />,
      share: <div data-share-slot="true" />,
    });
    /*
     * The card is written twice since 16 Oct - once at the foot of the page and once in the
     * rail, where a laptop shows it instead (19 Nov; it was in the wide column before). This is
     * the one at the foot, which a phone and a tablet held upright see; the other is below.
     */
    const card = c.querySelector('[data-home-col="places"] [data-dam-figure-card]')!;
    expect(card).not.toBeNull();
    // The owner, 15 Oct: directly before Share Jaga, the last thing on the page.
    const share = c.querySelector("[data-share-slot]")!;
    expect(card.nextElementSibling).toBe(share);
    expect(share.nextElementSibling).toBeNull();
    // The install card used to sit between them; since 19 Oct it is at the top of the places
    // group, which moved into the rail on 18 Nov - so the dam now has nothing before it at all.
    const install = c.querySelector("[data-install-slot]")!;
    expect(install.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.previousElementSibling?.hasAttribute("data-install-slot") ?? false).toBe(false);
    const links = [...card.querySelectorAll("a")];
    expect(links.length).toBe(1);
    expect(links[0]!.getAttribute("href")).toContain(`dam=${DAM.code}`);
    expect(links[0]!.textContent).toContain(th.dam.legend.open.replace("{dam}", DAM.name.th!));
  });

  /**
   * The owner, 19 Nov: on a laptop the dam is the last thing in the rail, which otherwise ran
   * out around 800 px while the wide column ran on to 2,800. It was in the wide column, under
   * the flood-risk summary, from 16 Oct until then.
   */
  it("is written a second time at the foot of the rail, hidden until the screen is a laptop", () => {
    const c = home("normal", {
      dams: [{ ...DAM, signal: exampleDamSignal("quiet") }],
      area: BANA,
      share: <div data-share-slot="true" />,
    });
    const cards = c.querySelectorAll("[data-dam-figure-card]");
    expect(cards.length).toBe(2);
    const laptop = c.querySelector(
      '[data-home-col="act"] [data-home-band="side"] [data-dam-figure-card]',
    )!;
    expect(laptop).not.toBeNull();
    // Nothing of the wide column's: that is where it used to be.
    expect(c.querySelector('[data-home-col="now"] [data-dam-figure-card]')).toBeNull();
    // The last thing in the rail, under the places they watch.
    expect(laptop.parentElement!.nextElementSibling).toBeNull();
    // Out of the page entirely - for a screen reader too - until the console's own breakpoint.
    const wrapper = laptop.parentElement!;
    expect(wrapper.className).toContain("hidden");
    expect(wrapper.className).toContain("console:contents");
  });

  it("Songkhla gets neither: the dam's water never reaches it", () => {
    const c = home("normal", { dams: [DAM], area: area("900101") });
    expect(c.querySelector("[data-dam-figure-card]")).toBeNull();
    expect(c.querySelector("[data-dam-notice]")).toBeNull();
  });

  it("nothing is drawn before someone has told the app where they are", () => {
    // "choose" is the home screen of someone who has not picked an area yet.
    const c = home("choose", { dams: [DAM] });
    expect(c.querySelector("[data-dam-figure-card]")).toBeNull();
    expect(c.querySelector("[data-dam-notice]")).toBeNull();
  });
});

describe("home hero (safety rule 3)", () => {
  it("shows level, area, issuer, issue time, reason and next update", () => {
    const c = home("warning");
    const hero = c.querySelector('[data-hero="alert"]')!;
    expect(hero.querySelector('[data-level="warning"]')).not.toBeNull();
    expect(hero.querySelector(`[data-area="${BANA.code}"]`)?.textContent).toContain("บานา");
    for (const label of [th.home.reason, th.home.issuedBy, th.home.issued, th.home.nextUpdate]) {
      expect(hero.textContent).toContain(label);
    }
    expect(hero.textContent).toContain(th.home.issuer);
    // Expected windows are ranges with the "estimate" label (safety rule 8).
    expect(hero.querySelector("[data-estimate]")?.textContent).toContain(th.home.estimate);
  });

  it("a stale alert keeps its level badge and adds the 'not updated since' marker", () => {
    const c = home("stale");
    const badge = c.querySelector('[data-hero="alert"] [data-level="warning"]');
    const marker = c.querySelector('[data-hero="alert"] [data-stale]');
    expect(badge?.textContent).toBe(th.alert.level.warning);
    expect(marker?.textContent).toContain("14:00");
    expect(follows(badge!, marker!)).toBe(true);
    // Still the warning checklist: nothing is downgraded.
    expect(c.querySelector('[data-checklist="warning"]')).not.toBeNull();
  });

  it("at Evacuate the SOS button comes directly under the hero, above the checklist", () => {
    const c = home("evacuate");
    const sos = c.querySelector('a[href="/sos"]')!;
    const checklist = c.querySelector("[data-checklist]")!;
    expect(follows(c.querySelector("[data-hero]")!, sos)).toBe(true);
    expect(follows(sos, checklist)).toBe(true);
    const other = home("watch");
    expect(
      follows(other.querySelector("[data-checklist]")!, other.querySelector('a[href="/sos"]')!),
    ).toBe(true);
  });
});

describe("a quiet area still sees that alerts are in force elsewhere (the owner, 24 Nov)", () => {
  it("shows a line, linking to the map, when another area has an alert and mine is quiet", () => {
    const c = home("normal", {
      status: exampleStatus([exampleAlert("warning", ["900101"])]),
    });
    const line = c.querySelector("[data-alerts-elsewhere]")!;
    expect(line).not.toBeNull();
    expect(line.getAttribute("data-alerts-elsewhere")).toBe("1");
    expect(line.getAttribute("href")).toBe("/map");
    // It never carries a level or an alert colour: the hero stays the only thing that says a level.
    expect(line.querySelector("[data-level]")).toBeNull();
    expect(c.querySelector('[data-hero="normal"] [data-level="normal"]')).not.toBeNull();
  });

  it("does not count the reader's own areas", () => {
    const c = home("watch", {
      status: exampleStatus([
        exampleAlert("watch", [BANA.code]),
        exampleAlert("warning", ["900101"]),
      ]),
    });
    // Mine (BANA) is left out; only the other area counts.
    expect(c.querySelector("[data-alerts-elsewhere]")?.getAttribute("data-alerts-elsewhere")).toBe(
      "1",
    );
  });

  it("is gone while a place of mine is at Warning or Evacuate: the screen is the alert's", () => {
    const c = home("warning", {
      status: exampleStatus([
        exampleAlert("warning", [BANA.code]),
        exampleAlert("watch", ["900101"]),
      ]),
    });
    expect(c.querySelector("[data-alerts-elsewhere]")).toBeNull();
  });

  it("the all-clear alone does not raise it (it means the emergency is over)", () => {
    const c = home("normal", { status: exampleStatus([exampleAlert("return", ["900101"])]) });
    expect(c.querySelector("[data-alerts-elsewhere]")).toBeNull();
  });
});

describe("home never implies 'no risk' (safety rule 10)", () => {
  it("before launch a tambon without an alert shows no level, only the grey notice", () => {
    const c = home("notInService");
    expect(c.querySelector("[data-level]")).toBeNull();
    expect(c.querySelector('[data-hero="notInService"]')?.textContent).toContain(
      th.home.notInService.title,
    );
    expect(c.querySelector("[data-checklist]")).toBeNull();
  });

  it("with no area chosen it asks for one and shows no level", () => {
    const c = home("choose");
    expect(c.querySelector("[data-level]")).toBeNull();
    expect(c.querySelector("[data-area-chooser]")).not.toBeNull();
  });

  it("when the status can't be loaded it says so and shows no level", () => {
    const c = home("unavailable");
    expect(c.querySelector("[data-level]")).toBeNull();
    expect(c.querySelector('[data-hero="unknown"]')).not.toBeNull();
  });

  it("Normal is shown from a fresh status, and not from a copy that is hours old", () => {
    expect(
      home("normal").querySelector('[data-hero="normal"] [data-level="normal"]'),
    ).not.toBeNull();
    const old = home("normal", { checkedAt: EXAMPLE_NOW - 3 * 3_600_000, failed: true });
    expect(old.querySelector("[data-level]")).toBeNull();
    expect(old.querySelector('[data-hero="unknown"]')).not.toBeNull();
    expect(old.querySelector('[data-checked="old"]')).not.toBeNull();
  });

  it("an alert from an old copy is still shown, with the time it was received", () => {
    const c = home("evacuate", { checkedAt: EXAMPLE_NOW - 3 * 3_600_000, failed: true });
    expect(c.querySelector('[data-level="evacuate"]')).not.toBeNull();
    expect(c.querySelector('[data-checked="old"]')).not.toBeNull();
  });

  it("the SOS and Report buttons are there in every state, without signing in", () => {
    for (const scenario of ["choose", "notInService", "unavailable", "evacuate"] as const) {
      const c = home(scenario);
      expect(c.querySelector('a[href="/sos"]')?.textContent).toContain("SOS");
      expect(c.querySelector('a[href="/report"]')).not.toBeNull();
    }
    const loading = home("warning", { ready: false });
    expect(loading.querySelector('[data-hero="loading"]')).not.toBeNull();
    expect(loading.querySelector('a[href="/sos"]')).not.toBeNull();
  });
});

describe("watched places (spec 4.1, 4.9)", () => {
  it("a place worse than home comes first, with Call and SOS for that place", () => {
    const c = home("watched");
    const banner = c.querySelector('[data-worse-place="w1"]')!;
    expect(follows(banner, c.querySelector("[data-hero]")!)).toBe(true);
    expect(banner.querySelector('[data-level="evacuate"]')).not.toBeNull();
    expect(banner.querySelector('a[href="tel:0800000000"]')?.textContent).toContain("แม่");
    expect(banner.querySelector('a[href="/sos?place=w1"]')?.textContent).toContain("บ้านแม่");
    // The home hero stays directly below with its own level.
    expect(c.querySelector('[data-hero="alert"] [data-level="watch"]')).not.toBeNull();
    // The other watched place has no alert: Normal, since the service is running here.
    expect(c.querySelectorAll("[data-watched] > ul > li")).toHaveLength(2);
  });

  it("a drill at a watched place never goes above a real alert at home", () => {
    const drill = exampleAlert("evacuate", ["940111"], { drill: true });
    const real = exampleAlert("watch", [BANA.code]);
    const both = home("watched", { status: exampleStatus([drill, real]) });
    expect(both.querySelector("[data-worse-place]")).toBeNull();
    const only = home("watched", { status: exampleStatus([drill]) });
    expect(only.querySelector('[data-worse-place="w1"]')).not.toBeNull();
  });

  it("an alert for a watched place can be opened to read all of it", () => {
    const c = home("watched");
    const banner = c.querySelector('[data-worse-place="w1"]')!;
    const details = banner.querySelector<HTMLDetailsElement>("details[data-place-alert]")!;
    // Closed to start with, so Call and SOS stay near the top; one tap opens it.
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe(th.home.watched.details);
    // Everything safety rule 3 asks of an alert is in there, not only the badge.
    const text = details.textContent ?? "";
    for (const term of [th.home.reason, th.home.issuedBy, th.home.issued, th.home.nextUpdate]) {
      expect(text).toContain(term);
    }
    expect(text).toContain(th.alert.summary.evacuate);
    // And what to do at that level, as on the home area's own alert.
    expect(details.querySelector('[data-place-checklist="evacuate"]')).not.toBeNull();
    expect(text).toContain(th.alert.checklist.flood.evacuate.a);
    // A place with no alert has nothing to open.
    expect(c.querySelectorAll("[data-watched] details[data-place-alert]").length).toBeLessThan(2);
  });

  it("before launch a watched place without an alert shows words, not a level", () => {
    const example = homeExample("watched");
    const c = home("watched", {
      status: exampleStatus([exampleAlert("evacuate", ["940111"])], false),
      me: example.me,
    });
    const quiet = c.querySelectorAll("[data-watched] > ul > li")[1]!;
    expect(quiet.querySelector("[data-level]")).toBeNull();
    expect(quiet.querySelector('[data-no-level="notInService"]')).not.toBeNull();
  });
});

describe("safe places (spec 4.3)", () => {
  it("lists three places and car parking separately, each with Navigate", () => {
    const c = home("watch");
    const cards = [...c.querySelectorAll("[data-safe-place]")];
    expect(cards).toHaveLength(4);
    for (const card of cards) {
      expect(card.querySelector("a")?.getAttribute("href")).toMatch(
        /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=6\.\d+,101\.\d+$/,
      );
    }
    expect(c.textContent).toContain(th.places.parkingTitle);
  });

  it("is folded under its own button, which says how many places there are", () => {
    const c = home("watch");
    const fold = c.querySelector<HTMLDetailsElement>("details[data-safe-places]")!;
    // Closed until the person asks: the home screen stays short (owner, 12 Oct).
    expect(fold.open).toBe(false);
    const button = fold.querySelector("summary")!;
    expect(button.textContent).toContain(th.places.title);
    expect(button.textContent).toContain("4");
    // The places are inside the fold, not somewhere else on the page.
    expect(c.querySelectorAll("[data-safe-place]").length).toBe(
      fold.querySelectorAll("[data-safe-place]").length,
    );
  });

  it("sits below the map button, which comes straight after the places the person watches", () => {
    const c = home("watch", { me: homeExample("watched").me });
    const watched = c.querySelector("[data-watched]")!;
    const map = c.querySelector("[data-map-link]")!;
    const fold = c.querySelector("[data-safe-places]")!;
    expect(watched.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(map.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says on the button when nothing is listed, so an empty list is not hidden behind a tap", () => {
    const c = home("watch", { places: { people: [], parking: [] } });
    expect(c.querySelector("details[data-safe-places] summary")?.textContent).toContain("0");
  });

  it("an empty list says where to ask, never that none is needed", () => {
    const c = home("watch", { places: { people: [], parking: [] } });
    expect(c.querySelector("[data-safe-places]")?.textContent).toContain(th.places.none);
  });
});

describe("toPublicAlert", () => {
  const row = {
    alert_id: "a",
    hazard_type: "flood",
    level: "watch",
    reason: "why",
    messages: { th: "ข้อความ" },
    issued_at: "2026-11-20T08:00:00+00:00",
    next_update_at: "2026-11-20T12:00:00+00:00",
    onset_from: null,
    onset_to: null,
    return_from: null,
    return_to: null,
    source: null,
    tambons: ["940104"],
    issued_by: "someone",
  };
  it("keeps what the public may see and nothing else", () => {
    const alert = toPublicAlert(row)!;
    expect(alert.level).toBe("watch");
    expect(JSON.stringify(alert)).not.toContain("someone");
  });
  it("leaves out an alert that lacks a required part", () => {
    expect(toPublicAlert({ ...row, next_update_at: null })).toBeNull();
    expect(toPublicAlert({ ...row, level: "green" })).toBeNull();
    expect(toPublicAlert({ ...row, messages: { en: "only English" } })).toBeNull();
  });
});

/*
 * "What the monitoring shows now" (the owner, 17 Oct). Two things are tested here and nowhere
 * else: that it never comes between a person and what to do, and that it is never drawn before
 * the screen knows whose area it is talking about.
 */
describe("where the live measurements sit on the home screen", () => {
  const monitoringNow = () => <section data-monitoring="home">measurements</section>;
  const screen = (scenario: HomeScenario) => home(scenario, { monitoringNow });
  const at = (c: Element, selector: string) => c.querySelector(selector)!;

  it("sits under the hero on an ordinary day, before what the neighbours said", () => {
    const c = screen("normal");
    const section = at(c, "[data-monitoring]");
    expect(section).not.toBeNull();
    expect(follows(at(c, "[data-hero]"), section)).toBe(true);
    expect(follows(section, at(c, "[data-checklist]"))).toBe(true);
  });

  it("still sits under the hero at Watch: a go-bag is not an emergency", () => {
    const c = screen("watch");
    expect(follows(at(c, "[data-hero]"), at(c, "[data-monitoring]"))).toBe(true);
    expect(follows(at(c, "[data-monitoring]"), at(c, "[data-checklist]"))).toBe(true);
  });

  /*
   * The rule the owner asked for: at Warning and Evacuate the measurements wait. A reader at
   * Evacuate must meet the level, the SOS button and the checklist before anything else.
   */
  it("waits until after the checklist at Warning", () => {
    const c = screen("warning");
    expect(follows(at(c, "[data-checklist]"), at(c, "[data-monitoring]"))).toBe(true);
  });

  it("waits until after both the SOS button and the checklist at Evacuate", () => {
    const c = screen("evacuate");
    const section = at(c, "[data-monitoring]");
    expect(follows(at(c, 'a[href="/sos"]'), section)).toBe(true);
    expect(follows(at(c, "[data-checklist]"), section)).toBe(true);
  });

  it("is not drawn while the screen is still waking, or while it asks for an area", () => {
    const waking = home("normal", { monitoringNow, ready: false });
    expect(waking.querySelector("[data-monitoring]")).toBeNull();
    // Nobody has said where they are yet: there is no area for the measurements to be about.
    expect(screen("choose").querySelector("[data-monitoring]")).toBeNull();
  });
});

/*
 * The two ways in under the hero (the owner, 18 Oct): a rescue unit's and a resident's. What the
 * tambon's level is stays the first thing on the screen; this is the second. It goes once a place
 * of theirs is at Warning or Evacuate, where the screen is for getting out and not for joining.
 */
describe("the two ways in on the home screen", () => {
  const joinJaga = <div data-join-jaga="cards">join</div>;
  const screen = (scenario: HomeScenario, more = {}) => home(scenario, { joinJaga, ...more });
  const at = (c: Element, selector: string) => c.querySelector(selector)!;

  it("sits under the hero, before what the neighbours said", () => {
    const c = screen("normal");
    const join = at(c, "[data-join-jaga]");
    expect(follows(at(c, "[data-hero]"), join)).toBe(true);
    expect(follows(join, at(c, "[data-checklist]"))).toBe(true);
  });

  it("puts the laptop copy of the unit card under the person's own requests", () => {
    const c = screen("normal", {
      myReports: <a data-requests-link="0">requests</a>,
      unitCard: <div data-join-jaga-act="card">unit</div>,
    });
    expect(follows(at(c, "[data-requests-link]"), at(c, "[data-join-jaga-act]"))).toBe(true);
    expect(at(c, "[data-join-jaga-act]").closest("[data-home-col=act]")).not.toBeNull();
    const tense = screen("warning", { unitCard: <div data-join-jaga-act="card">unit</div> });
    expect(tense.querySelector("[data-join-jaga-act]")).toBeNull();
  });

  it("is left out when a place of theirs is at Warning or Evacuate", () => {
    expect(screen("warning").querySelector("[data-join-jaga]")).toBeNull();
    expect(screen("evacuate").querySelector("[data-join-jaga]")).toBeNull();
  });

  // Watch is a go-bag, not an emergency: the invitation stays.
  it("stays at Watch", () => {
    expect(screen("watch").querySelector("[data-join-jaga]")).not.toBeNull();
  });

  /*
   * This is the one that matters most. The home route is the same static HTML for everyone, so if
   * this block were also gated on the screen being awake or on an area being chosen, the people it
   * exists for - someone opening a link on a slow phone, who has never chosen an area - would
   * never see it at all.
   */
  it("is there before the screen is awake and before anyone has chosen an area", () => {
    expect(screen("normal", { ready: false }).querySelector("[data-join-jaga]")).not.toBeNull();
    expect(screen("choose").querySelector("[data-join-jaga]")).not.toBeNull();
  });

  it("does not come between the hero and the SOS button at Evacuate", () => {
    const c = screen("evacuate");
    const sos = at(c, 'a[href="/sos"]');
    expect(follows(at(c, "[data-hero]"), sos)).toBe(true);
    expect(follows(sos, at(c, "[data-checklist]"))).toBe(true);
  });
});
