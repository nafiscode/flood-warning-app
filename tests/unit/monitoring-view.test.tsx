import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MonitoringNow } from "@/components/monitoring/MonitoringNow";
import { MonitoringCard } from "@/components/monitoring/MonitoringCard";
import { MonitoringDetail } from "@/components/monitoring/MonitoringDetail";
import type { AlertLevel } from "@/lib/brand/tokens";
import type { Dam } from "@/lib/dam";
import type { LevelTally } from "@/lib/map-console";
import type { Monitoring, Note } from "@/lib/monitoring";
import { exampleAlert, BANA } from "@/lib/dev-examples";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

/*
 * Two promises are kept here and nowhere else:
 *   - the monitoring section can never be mistaken for a level: no alert hue, no badge, no pill
 *     and none of the five levels' icons (safety rule 2, docs/brand.md);
 *   - an absence is never drawn as "all is well": a feed that could not be read says so, and a
 *     figure nobody could read is never a nought (safety rule 10).
 */

const AT = "2026-11-20T06:00:00.000Z";

const note = (over: Partial<Note> & Pick<Note, "kind">): Note =>
  ({
    say: "quiet",
    weight: 0,
    scope: "fourProvinces",
    at: AT,
    ageMin: 30,
    over: 0,
    near: 0,
    rising: 0,
    risingNamed: [],
    risingWeek: 0,
    weekJudged: 4,
    weekUnjudged: 0,
    reporting: 4,
    silent: 0,
    total: 4,
    damCode: "banglang",
    attention: "none",
    percentFull: 60,
    outflowCms: 20,
    spilledCms: null,
    pastNormal: false,
    stale: false,
    onMyRiver: false,
    reports: 0,
    people: 0,
    tambons: 0,
    confirmed: 0,
    here: 0,
    group: "clear",
    rainMm: 0,
    wet: false,
    ...over,
  }) as unknown as Note;

const summary = (notes: Note[]): Monitoring => ({
  notes,
  anyUnknown: notes.some((n) => n.say === "unknown"),
  allUnknown: notes.length > 0 && notes.every((n) => n.say === "unknown"),
  newestAt: notes.reduce<string | null>(
    (best, n) => (n.at && (!best || n.at > best) ? n.at : best),
    null,
  ),
});

function section(notes: Note[], locale: "th" | "en" = "th") {
  return renderWithIntl(
    <MonitoringNow
      summary={summary(notes)}
      scopeWords={{ province: "ปัตตานี", myPlace: "บานา" }}
      damName="เขื่อนบางลาง"
      damTambon="บานา"
      rainPlace="บานา"
      time={() => "13:00"}
      place="home"
    />,
    locale,
  ).container;
}

const ALL_KINDS: Note["kind"][] = ["gauges", "dam", "reports", "rain"];

describe("the monitoring section can never look like a level", () => {
  const every = ALL_KINDS.map((kind) => note({ kind }));

  for (const say of ["active", "quiet", "unknown"] as const) {
    it(`wears no alert colour, badge or pill when everything says "${say}"`, () => {
      const c = section(
        ALL_KINDS.map((kind) => note({ kind, say, weight: say === "active" ? 2 : 0 })),
      );
      expect(c.querySelector("[data-monitoring]")).not.toBeNull();
      expect(c.innerHTML).not.toMatch(/alert-(normal|watch|warning|evacuate|return|stale)/);
      expect(c.querySelector("[data-level]")).toBeNull();
      expect(c.querySelector("[data-dam-chip]")).toBeNull();
      expect(c.querySelector("[data-console-level]")).toBeNull();
    });
  }

  it("draws every feed it was given, including the ones that could not be read", () => {
    const c = section(every);
    for (const kind of ALL_KINDS) {
      expect(c.querySelector(`[data-monitoring-note="${kind}"]`)).not.toBeNull();
    }
  });

  it("says who is speaking on every line", () => {
    const c = section(every);
    for (const kind of ALL_KINDS) {
      const line = c.querySelector(`[data-monitoring-note="${kind}"]`)!;
      expect(line.textContent).toContain(th.monitoring[kind].who);
    }
  });

  it("credits Open-Meteo whenever a line of it comes from the weather model", () => {
    expect(section([note({ kind: "rain" })]).innerHTML).toContain("open-meteo.com");
    // And not when no line does: a credit for data that is not shown is noise.
    expect(section([note({ kind: "gauges" })]).innerHTML).not.toContain("open-meteo.com");
  });
});

describe("the monitoring section never reads as an all-clear", () => {
  it("says only that nothing could be read when nothing could, and draws no quiet line", () => {
    const c = section(ALL_KINDS.map((kind) => note({ kind, say: "unknown" })));
    expect(c.querySelector('[data-monitoring-say="allUnknown"]')?.textContent).toBe(
      th.monitoring.allUnknown,
    );
    expect(c.querySelector('[data-monitoring-say="quiet"]')).toBeNull();
    expect(c.querySelector("[data-monitoring-note]")).toBeNull();
  });

  it("warns that the list is incomplete when only some of it could be read", () => {
    const c = section([note({ kind: "gauges" }), note({ kind: "dam", say: "unknown" })]);
    expect(c.querySelector("[data-monitoring-incomplete]")).not.toBeNull();
    expect(c.querySelector('[data-monitoring-say="allUnknown"]')).toBeNull();
  });

  it("says the rivers are not being measured, not that they are low, when all are silent", () => {
    const c = section([
      note({ kind: "gauges", say: "unknown", reporting: 0, silent: 4, total: 4 }),
      note({ kind: "dam" }),
    ]);
    const line = c.querySelector('[data-monitoring-note="gauges"]')!;
    expect(line.textContent).toContain("ไม่มีสถานีใดส่งข้อมูล");
    expect(line.textContent).not.toContain("ต่ำกว่าระดับตลิ่ง");
  });

  it("keeps a late reading's figures and adds that it is late, never hiding it", () => {
    const c = section([
      note({
        kind: "dam",
        say: "active",
        weight: 2,
        attention: "releasing",
        outflowCms: 300,
        stale: true,
      }),
    ]);
    const line = c.querySelector('[data-monitoring-note="dam"]')!;
    expect(line.textContent).toContain("300");
    expect(line.textContent).toContain(th.monitoring.dam.stale);
  });

  /*
   * A station that has published nothing for this moment is the station being quiet (the owner,
   * 18 Oct 2026); only a request that did not answer is Jaga being unable to read.
   */
  it("tells a station with nothing to publish apart from a request that failed", () => {
    const quietStation = section([
      note({ kind: "gauges" }),
      note({ kind: "dam", say: "unknown", noFigures: "reading" } as Partial<Note> & {
        kind: "dam";
      }),
    ]);
    const line = quietStation.querySelector('[data-monitoring-note="dam"]')!;
    expect(line.textContent).toContain("ยังไม่มีข้อมูลสดจาก");
    expect(line.textContent).not.toContain("Jaga อ่านได้");

    const noAnswer = section([
      note({ kind: "gauges" }),
      note({ kind: "dam", say: "unknown", noFigures: "feed" } as Partial<Note> & { kind: "dam" }),
    ]);
    expect(noAnswer.querySelector('[data-monitoring-note="dam"]')!.textContent).toContain(
      "Jaga อ่านได้",
    );
  });

  it("says nothing at all when it was given no feeds, rather than that all is quiet", () => {
    expect(section([]).querySelector("[data-monitoring]")).toBeNull();
  });
});

describe("the words of the monitoring section", () => {
  it("says the same things in all three languages", () => {
    const keys = (o: object, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === "object" && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`],
      );
    const thKeys = keys(th.monitoring).sort();
    expect(keys(en.monitoring).sort()).toEqual(thKeys);
    expect(keys(ms.monitoring).sort()).toEqual(thKeys);
    // map.summary is gone: its wording moved under monitoring.detail (17 Oct).
    expect("summary" in th.map).toBe(false);
  });

  /*
   * The lines that say who is speaking, and the ones that say an absence is not safety, are the
   * whole reason this section is allowed on a home screen. A short one has lost its argument.
   */
  it("never shortens the lines that name the speaker or refuse an all-clear", () => {
    for (const [lang, m] of [
      ["th", th],
      ["en", en],
      ["ms", ms],
    ] as const) {
      expect(m.monitoring.caption.length, lang).toBeGreaterThan(80);
      expect(m.monitoring.allUnknown.length, lang).toBeGreaterThan(60);
      expect(m.monitoring.reports.quiet.length, lang).toBeGreaterThan(60);
      expect(m.monitoring.detail.noneInForce.length, lang).toBeGreaterThan(50);
      for (const kind of ALL_KINDS) expect(m.monitoring[kind].who.length, lang).toBeGreaterThan(10);
    }
  });

  it("never claims anything is fine, safe or clear", () => {
    const banned = /all[- ]clear|no risk|is safe|everything is fine/i;
    /*
     * The same words are allowed, and wanted, inside a denial: "that is not the same as no risk"
     * is the sentence that stops a quiet reading being taken for safety. So a line that carries
     * one of these phrases has to be denying it.
     */
    const denies = /not|never|bukan|tidak/i;
    const walk = (node: unknown): string[] =>
      typeof node === "string" ? [node] : Object.values(node as object).flatMap(walk);
    for (const m of [en, ms]) {
      for (const text of walk(m.monitoring)) {
        if (banned.test(text)) expect(text, text).toMatch(denies);
      }
    }
  });
});

describe("the card that is the way in", () => {
  const every = ALL_KINDS.map((kind) => note({ kind }));

  function cardOf(notes: Note[], open = false) {
    return renderWithIntl(
      <MonitoringCard
        summary={summary(notes)}
        time={() => "13:00"}
        open={open}
        onToggle={() => {}}
        detail={<p data-detail-here="true">detail</p>}
        place="home"
      />,
    ).container;
  }

  it("says the readings are in their normal range, never that the situation is", () => {
    const c = cardOf(every);
    const said = c.querySelector("[data-monitoring-status]")!;
    expect(said.getAttribute("data-monitoring-status")).toBe("inRange");
    expect(said.textContent).toBe(th.monitoring.status.inRange);
    // The owner's choice of 17 Oct: it speaks about instruments, not about safety.
    expect(said.textContent).not.toContain("สถานการณ์");
  });

  it("leads with what is happening when something is", () => {
    const c = cardOf([
      note({ kind: "gauges", say: "active", weight: 2, over: 2 }),
      note({ kind: "dam" }),
    ]);
    const said = c.querySelector("[data-monitoring-status]")!;
    expect(said.getAttribute("data-monitoring-status")).toBe("watching");
    expect(said.textContent).toContain("2");
  });

  it("says plainly when it could read nothing, and when it could read only some", () => {
    const none = cardOf(ALL_KINDS.map((kind) => note({ kind, say: "unknown" })));
    expect(
      none.querySelector("[data-monitoring-status]")!.getAttribute("data-monitoring-status"),
    ).toBe("unknown");
    const some = cardOf([note({ kind: "gauges" }), note({ kind: "dam", say: "unknown" })]);
    expect(
      some.querySelector("[data-monitoring-status]")!.getAttribute("data-monitoring-status"),
    ).toBe("incomplete");
  });

  /* The mark moves the same way in every state, so it can never read as a green light. */
  it("wears one moving mark in every state, and never an alert colour or a level icon", () => {
    for (const say of ["active", "quiet", "unknown"] as const) {
      const c = cardOf(
        ALL_KINDS.map((kind) => note({ kind, say, weight: say === "active" ? 2 : 0 })),
      );
      expect(c.querySelector("[data-monitoring-pulse]")).not.toBeNull();
      expect(c.innerHTML).not.toMatch(/alert-(normal|watch|warning|evacuate|return|stale)/);
      expect(c.querySelector("[data-level]")).toBeNull();
    }
  });

  it("says it is not an alert whether it is open or shut", () => {
    expect(cardOf(every).textContent).toContain(th.monitoring.notAnAlert);
    expect(cardOf(every, true).textContent).toContain(th.monitoring.notAnAlert);
  });

  it("keeps the detail shut until it is asked for", () => {
    expect(cardOf(every).querySelector("[data-detail-here]")).toBeNull();
    expect(cardOf(every, true).querySelector("[data-detail-here]")).not.toBeNull();
    expect(
      cardOf(every).querySelector("[data-monitoring-open]")!.getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("draws nothing at all when it was given no feeds", () => {
    expect(cardOf([]).querySelector("[data-monitoring-card]")).toBeNull();
  });
});

describe("what the opened detail holds", () => {
  const tally = (level: AlertLevel, tambons: number): LevelTally => ({ level, tambons });
  const alert = (level: "watch" | "warning") => exampleAlert(level, [BANA.code]);

  function detailOf(over: Partial<Parameters<typeof MonitoringDetail>[0]> = {}) {
    return renderWithIntl(
      <MonitoringDetail
        summary={summary(ALL_KINDS.map((kind) => note({ kind })))}
        scopeWords={{ province: "ปัตตานี", myPlace: "บานา" }}
        damName="เขื่อนบางลาง"
        damTambon="บานา"
        rainPlace="บานา"
        time={() => "13:00"}
        place="map"
        now={Date.parse("2026-11-20T07:00:00.000Z")}
        gaugeScope="ใกล้พื้นที่ของคุณ"
        area={{ hero: { kind: "alert", alert: alert("warning") }, code: BANA.code, name: "บานา" }}
        province={{
          levels: [tally("evacuate", 0), tally("warning", 2), tally("watch", 1)],
          statusKnown: true,
          inService: true,
          scope: "ปัตตานี",
        }}
        {...over}
      />,
    ).container;
  }

  it("leads with the person's own level, carrying everything a level must say", () => {
    const c = detailOf();
    const area = c.querySelector('[data-monitoring-part="area"]')!;
    expect(area.querySelector('[data-level="warning"]')).not.toBeNull();
    expect(area.textContent).toContain("บานา");
    expect(area.textContent).toContain(th.home.issuedBy);
    expect(area.textContent).toContain(th.home.nextUpdate);
  });

  it("puts the person's own level before the province and the measurements", () => {
    const c = detailOf();
    const order = [...c.querySelectorAll("[data-monitoring-part], [data-monitoring]")].map(
      (e) => e.getAttribute("data-monitoring-part") ?? "notes",
    );
    expect(order).toEqual(["area", "province", "notes"]);
  });

  it("leaves the level out on the home screen, where the hero is just above it", () => {
    const c = detailOf({ area: null, province: null, place: "home" });
    expect(c.querySelector('[data-monitoring-part="area"]')).toBeNull();
    expect(c.querySelector("[data-monitoring-noarea]")).toBeNull();
    expect(c.querySelector("[data-monitoring]")).not.toBeNull();
  });

  it("tells a visitor on the map that no area is saved, and shows them no level", () => {
    const c = detailOf({ area: null });
    expect(c.querySelector("[data-monitoring-noarea]")!.textContent).toBe(
      th.monitoring.detail.noArea,
    );
    // No level of their own. The province's counts are published levels and keep their badges.
    expect(c.querySelector('[data-monitoring-part="area"]')).toBeNull();
    expect(c.querySelector('[data-hero="alert"]')).toBeNull();
  });

  it("says the status could not be read, and draws no counts, when it could not", () => {
    const c = detailOf({
      province: {
        levels: [tally("warning", 2)],
        statusKnown: false,
        inService: true,
        scope: "ปัตตานี",
      },
    });
    expect(c.querySelector('[data-monitoring-province="unknown"]')).not.toBeNull();
    expect(c.querySelector("[data-console-level]")).toBeNull();
  });

  it("explains that no alert in force is not the same as no risk", () => {
    const c = detailOf({
      province: {
        levels: [tally("warning", 0)],
        statusKnown: true,
        inService: true,
        scope: "ปัตตานี",
      },
    });
    expect(c.querySelector('[data-monitoring-province="none"]')!.textContent).toContain(
      th.monitoring.detail.noneInForce.slice(0, 30),
    );
  });

  it("says Jaga is not in service yet rather than that no alert is in force", () => {
    const c = detailOf({
      province: {
        levels: [tally("warning", 0)],
        statusKnown: true,
        inService: false,
        scope: "ปัตตานี",
      },
    });
    expect(c.querySelector('[data-monitoring-province="notInService"]')).not.toBeNull();
    expect(c.querySelector('[data-monitoring-province="none"]')).toBeNull();
  });

  /*
   * The charts are measurements and model output, so they wear the water colour the dam's own
   * charts wear and never an alert hue, and each one carries a sentence for a screen reader.
   */
  it("draws the rivers as a count of states, saying it is not a chart over time", () => {
    const c = detailOf({
      gauges: [
        { lat: 6.9, lon: 101.3, status: "above_evacuate", observedAt: AT },
        { lat: 6.8, lon: 101.2, status: "normal", observedAt: AT },
        { lat: 6.7, lon: 101.1, status: "no_recent_data", observedAt: AT },
      ],
    });
    const chart = c.querySelector("[data-monitoring-chart]")!;
    expect(chart.querySelector('[role="img"]')!.getAttribute("aria-label")).toContain("3");
    expect(chart.textContent).toContain(th.monitoring.charts.gauges.note.slice(0, 20));
    expect(chart.innerHTML).not.toMatch(/alert-(normal|watch|warning|evacuate|return)/);
  });

  it("draws no charts at all when it was given no figures to draw", () => {
    expect(detailOf().querySelector("[data-monitoring-charts]")).toBeNull();
  });

  /*
   * The owner, 17 Oct 2026: a way out at the foot of the detail. By the time the charts have
   * drawn, the button that opened it is a screenful or two above.
   */
  it("ends with a way out, which the screen holding it is told about", () => {
    let shut = 0;
    const c = detailOf({ onHide: () => (shut += 1) });
    const out = c.querySelector("[data-monitoring-hide]")!;
    expect(out.textContent).toBe(th.monitoring.hideDetail);
    // Last, because it is the end of the reading and not a control at the top of it.
    expect(c.querySelector("[data-monitoring-detail]")!.lastElementChild).toBe(out);
    fireEvent.click(out);
    expect(shut).toBe(1);
  });

  it("draws no way out where the screen has not offered one", () => {
    expect(detailOf().querySelector("[data-monitoring-hide]")).toBeNull();
  });
});

/*
 * "Should the user worry? or it's still ok, or should follow jaga closely" (the owner, 19 Nov
 * 2026, of the line that says four rivers have risen). One sentence under the headline, in every
 * state - and two things it is never allowed to say.
 */
describe("what the monitoring means for the reader", () => {
  const every = ALL_KINDS.map((kind) => note({ kind }));
  function cardOf(notes: Note[]) {
    return renderWithIntl(
      <MonitoringCard
        summary={summary(notes)}
        time={() => "13:00"}
        open={false}
        onToggle={() => {}}
        detail={<p data-detail-here="true">detail</p>}
        place="home"
      />,
    ).container;
  }

  const states: [string, Note[]][] = [
    ["inRange", every],
    ["watching", [note({ kind: "gauges", say: "active", weight: 1, rising: 4 })]],
    ["incomplete", [note({ kind: "gauges" }), note({ kind: "dam", say: "unknown" })]],
    ["unknown", ALL_KINDS.map((kind) => note({ kind, say: "unknown" }))],
  ];

  for (const [kind, notes] of states) {
    it(`says what to do when the readings are "${kind}"`, () => {
      const said = cardOf(notes).querySelector("[data-monitoring-meaning]")!;
      expect(said.getAttribute("data-monitoring-meaning")).toBe(kind);
      expect(said.textContent).toBe(
        th.monitoring.status.meaning[kind as keyof typeof th.monitoring.status.meaning],
      );
    });
  }

  /*
   * It cannot know: the level in force comes from `areaStatus` and is drawn by the hero. A line
   * here reading "no alert in your area" would be false for every reader who is under one.
   */
  it("never says whether an alert is in force", () => {
    for (const [, notes] of states) {
      const said = cardOf(notes).querySelector("[data-monitoring-meaning]")!.textContent!;
      expect(said).not.toContain("ไม่มีประกาศ");
      expect(said).not.toMatch(/ปกติ|เฝ้าระวัง|เตือนภัย|อพยพ|กลับบ้านได้/);
    }
  });

  it("never tells a reader they are safe, and never that they may stand down", () => {
    const quiet = cardOf(every).querySelector("[data-monitoring-meaning]")!.textContent!;
    expect(quiet).not.toContain("ปลอดภัย");
    // It says in the same breath that the readings can change: not an all-clear (rule 10).
    expect(quiet).toContain("เปลี่ยนได้");
  });

  it("points a reader whose phone could read nothing at the hotline", () => {
    const none = cardOf(ALL_KINDS.map((kind) => note({ kind, say: "unknown" })));
    expect(none.querySelector("[data-monitoring-meaning]")!.textContent).toContain("1784");
  });

  for (const [loc, msgs] of [
    ["en", en],
    ["ms", ms],
  ] as const) {
    it(`has the sentence in ${loc} too`, () => {
      expect(Object.keys(msgs.monitoring.status.meaning)).toEqual(
        Object.keys(th.monitoring.status.meaning),
      );
    });
  }
});

/*
 * "If they want to know which rivers have been rising then they can click to see those river
 * gauge name" (the owner, 19 Nov 2026).
 */
describe("which rivers are rising", () => {
  /* Whatever the screen puts there: here, a stand-in the assertions can find. */
  const link = <span data-rising-link="true">map</span>;
  function nowOf(note0: Note) {
    return renderWithIntl(
      <MonitoringNow
        summary={summary([note0])}
        scopeWords={{ province: "ปัตตานี", myPlace: "บานา" }}
        damName="เขื่อนบางลาง"
        damTambon="บานา"
        rainPlace="บานา"
        time={() => "13:00"}
        place="home"
        risingLink={link}
      />,
    ).container;
  }
  const named = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `g${i}`, name: { th: `สถานี ${i + 1}` } }));

  it("names them under the sentence, and offers the way to them on the map", () => {
    const c = nowOf(
      note({ kind: "gauges", say: "active", weight: 1, rising: 2, risingNamed: named(2) }),
    );
    expect(c.querySelector("[data-monitoring-risers]")!.textContent).toContain("สถานี 1");
    expect(c.querySelector("[data-monitoring-risers]")!.textContent).toContain("สถานี 2");
    expect(c.querySelector("[data-rising-link]")).not.toBeNull();
  });

  it("says how many more there are than it can name", () => {
    const c = nowOf(
      note({ kind: "gauges", say: "active", weight: 1, rising: 9, risingNamed: named(7) }),
    );
    const said = c.querySelector("[data-monitoring-risers]")!.textContent!;
    // Five names, and the other four said as a number rather than dropped (safety rule 10).
    expect(said).toContain("สถานี 5");
    expect(said).not.toContain("สถานี 6");
    expect(said).toContain("4");
  });

  /*
   * Under a bank sentence the line above is about that river; a list of the ones merely climbing
   * would read as its own, and the button beside it lights the banks (`gaugesLit`).
   */
  it("names nothing, and offers nothing, under a bank sentence", () => {
    const over = nowOf(
      note({ kind: "gauges", say: "active", weight: 2, over: 1, rising: 3, risingNamed: named(3) }),
    );
    expect(over.querySelector("[data-monitoring-risers]")).toBeNull();
    expect(over.querySelector("[data-rising-link]")).toBeNull();
    const near = nowOf(
      note({ kind: "gauges", say: "active", weight: 1, near: 1, rising: 3, risingNamed: named(3) }),
    );
    expect(near.querySelector("[data-rising-link]")).toBeNull();
  });

  it("offers nothing when no river is rising, or when the feed could not be read", () => {
    expect(nowOf(note({ kind: "gauges" })).querySelector("[data-rising-link]")).toBeNull();
    expect(
      nowOf(
        note({ kind: "gauges", say: "unknown", rising: 2, risingNamed: named(2) }),
      ).querySelector("[data-rising-link]"),
    ).toBeNull();
  });

  it("still says how many are rising when it has no name for any of them", () => {
    const c = nowOf(note({ kind: "gauges", say: "active", weight: 1, rising: 2 }));
    expect(c.querySelector("[data-monitoring-risers]")).toBeNull();
    expect(c.querySelector('[data-monitoring-note="gauges"]')!.textContent).toContain("2");
    // The way to the map is still offered: the marks are there to be lit even unnamed here.
    expect(c.querySelector("[data-rising-link]")).not.toBeNull();
  });
});

describe("the reservoirs on the card", () => {
  const dam = (spilledCms: number | null) =>
    ({
      code: "other",
      name: { en: "Other dam" },
      storageMaxMcm: 100,
      storageNormalMcm: 90,
      signal: { observedAt: AT, percentFull: 50, spilledCms, awaiting: [], stale: false },
    }) as unknown as Dam;

  const card = (dams: Dam[]) =>
    renderWithIntl(
      <MonitoringCard
        summary={summary([note({ kind: "gauges" })])}
        time={() => "13:00"}
        open={false}
        onToggle={() => {}}
        detail={null}
        place="map"
        dams={dams}
      />,
      "en",
    ).container;

  it("says a reservoir worth watching without opening the detail, and not that all is in range", () => {
    const container = card([dam(5)]);
    const line = container.querySelector("[data-monitoring-dams]")!;
    expect(line.textContent).toContain("1 over the spillway");
    expect(line.textContent).toContain("13:00");
    expect(container.querySelector('[data-monitoring-status="inRange"]')).toBeNull();
    expect(container.querySelector('[data-monitoring-status="watching"]')!.textContent).toBe(
      en.monitoring.status.watching,
    );
  });

  it("says nothing about reservoirs when none is worth a look", () => {
    const container = card([dam(null)]);
    expect(container.querySelector("[data-monitoring-dams]")).toBeNull();
    expect(container.querySelector('[data-monitoring-status="inRange"]')).not.toBeNull();
  });
});

describe("the reservoirs in the opened detail", () => {
  const dam = (code: string, signal: Record<string, unknown> | null) =>
    ({
      code,
      name: { en: `Dam ${code}`, th: `เขื่อน ${code}` },
      storageMaxMcm: 100,
      // Normal level at full capacity, as on the irrigation reservoirs: only the rules grade it.
      storageNormalMcm: 100,
      signal: signal && {
        observedAt: AT,
        percentFull: 50,
        spilledCms: null,
        outflowCms: 12,
        awaiting: [],
        reasons: [],
        stale: false,
        ...signal,
      },
    }) as unknown as Dam;

  const detail = (dams: Dam[], locale: "th" | "en" = "en") =>
    renderWithIntl(
      <MonitoringDetail
        summary={summary([note({ kind: "gauges" })])}
        scopeWords={{ myPlace: null }}
        damName={null}
        damTambon={null}
        rainPlace={null}
        time={() => "13:00"}
        place="home"
        now={Date.parse("2026-11-20T07:00:00.000Z")}
        gaugeScope="near you"
        dams={dams}
        damLinkFor={(d) => <a data-test-dam-link={d.code}>open</a>}
      />,
      locale,
    ).container;

  it("names every reservoir the card's line counted, what it is doing and why, and when it was read", () => {
    const c = detail([
      dam("a", { grade: "watchful", reasons: ["near_full"], percentFull: 96 }),
      dam("b", { spilledCms: 30 }),
      dam("quiet", { grade: "quiet" }),
    ]);
    const items = [...c.querySelectorAll("[data-monitoring-dam-item]")].map((x) =>
      x.getAttribute("data-monitoring-dam-item"),
    );
    // The spilling one first, the quiet one not at all.
    expect(items).toEqual(["b", "a"]);
    const a = c.querySelector('[data-monitoring-dam-item="a"]')!.textContent!;
    expect(a).toContain("Dam a");
    expect(a).toContain(en.dam.grade.watchful);
    expect(a).toContain(en.dam.reason.near_full);
    expect(a).toContain("Reservoir 96%");
    expect(a).toContain("Out 12 m³/s");
    expect(a).toContain("13:00");
    expect(c.querySelector('[data-test-dam-link="a"]')).not.toBeNull();
    expect(c.querySelector('[data-monitoring-dam-item="b"]')!.textContent).toContain(
      en.map.console.dam.spillingOne,
    );
  });

  it("says 'not updated' beside an old reading", () => {
    const c = detail([dam("a", { grade: "releasing", stale: true })]);
    expect(c.querySelector('[data-monitoring-dam-item="a"]')!.textContent).toContain(
      en.map.console.dam.stale,
    );
  });

  it("draws nothing for reservoirs when none is worth a look", () => {
    const c = detail([dam("quiet", { grade: "quiet" }), dam("none", null)]);
    expect(c.querySelector('[data-monitoring-part="dams"]')).toBeNull();
  });
});
