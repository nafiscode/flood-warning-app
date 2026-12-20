import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardView, type DashboardViewProps } from "@/components/map/DashboardView";
import {
  BANA,
  EXAMPLE_DIRECTORY,
  EXAMPLE_HAZARDS,
  EXAMPLE_MAP,
  EXAMPLE_ME,
  EXAMPLE_NOW,
  exampleAlert,
  exampleStatus,
} from "@/lib/dev-examples";
import th from "@/messages/th.json";

// The real map needs WebGL.
vi.mock("@/components/map/MapView", () => ({
  MapView: ({
    mine = [],
    onSelect,
  }: {
    mine?: { id: string }[];
    onSelect?: (s: { kind: "mine"; id: string }) => void;
  }) => (
    <div data-map="true">
      {mine[0] && (
        <button
          type="button"
          data-select-mine="true"
          onClick={() => onSelect?.({ kind: "mine", id: mine[0]!.id })}
        />
      )}
    </div>
  ),
}));

const MAP = {
  ...EXAMPLE_MAP,
  gauges: EXAMPLE_MAP.gauges.map((g, i) => ({ ...g, code: `X.${i + 1}` })),
};
const [ONE, TWO] = MAP.gauges;
const warning = exampleAlert("warning", [BANA.code], { id: "w1", gauge: "X.1" });
const evacuate = exampleAlert("evacuate", [BANA.code], { id: "e1", gauge: "X.2" });
const fresh = EXAMPLE_NOW - 60_000;

const view = (more: Partial<DashboardViewProps> = {}) => (
  <DashboardView
    status={exampleStatus([warning])}
    checkedAt={fresh}
    failed={false}
    hazards={EXAMPLE_HAZARDS}
    hazardsState="ok"
    directory={EXAMPLE_DIRECTORY}
    directoryState="ok"
    data={MAP}
    dataState="ok"
    now={EXAMPLE_NOW}
    transparency={false}
    {...more}
  />
);

function open(more: Partial<DashboardViewProps> = {}) {
  const got = render(view(more), {
    wrapper: ({ children }) => (
      <NextIntlClientProvider locale="th" messages={th} timeZone="Asia/Bangkok">
        {children}
      </NextIntlClientProvider>
    ),
  });
  const $ = (q: string) => got.container.querySelector<HTMLElement>(q);
  return {
    ...got,
    $,
    card: () => $('[data-selected="gauge"]'),
    again: (next: Partial<DashboardViewProps> = {}) => got.rerender(view(next)),
  };
}

const scrollTo = vi.fn();
// Everything this file changes on the window is put back: the suite shares one with --no-isolate.
const realScrollTo = window.scrollTo;
const realScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  window.scrollTo = realScrollTo;
  if (realScrollY) Object.defineProperty(window, "scrollY", realScrollY);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
beforeEach(() => {
  // reveal() scrolls on a timer (lib/reveal.ts).
  vi.useFakeTimers();
  scrollTo.mockClear();
  window.scrollTo = scrollTo;
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
});
/** Long enough for reveal() to scroll and to stop holding its place. */
const settle = () => act(() => void vi.advanceTimersByTime(5000));
const scrolledDown = () =>
  Object.defineProperty(window, "scrollY", { value: 300, configurable: true });

describe("the map opens the gauge that set off an alert", () => {
  it("opens it with no tap, saying which level it set off", () => {
    const { card } = open();
    expect(card()?.textContent).toContain(ONE!.name.th);
    const note = card()!.querySelector('[data-gauge-trigger="w1"]')!;
    expect(note.querySelector('[data-level="warning"]')).not.toBeNull();
    expect(note.textContent).toContain(th.map.gauge.setOff);
    settle();
    expect(scrollTo).toHaveBeenCalled();
  });

  it("opens nothing on a stale status", () => {
    expect(open({ checkedAt: EXAMPLE_NOW - 3_600_000 }).card()).toBeNull();
  });

  it("opens nothing when the link asked for something else", () => {
    expect(open({ openFocus: "places" }).card()).toBeNull();
  });

  it.each(["pointerDown", "keyDown", "wheel", "touchMove"] as const)(
    "leaves a reader alone who has acted before the status arrived (%s)",
    (event) => {
      const { card, again, $ } = open({ status: null, checkedAt: null });
      fireEvent[event]($("[data-map]")!);
      again();
      expect(card()).toBeNull();
    },
  );

  it("leaves a reader alone who has scrolled", () => {
    const { card, again } = open({ status: null, checkedAt: null });
    scrolledDown();
    again();
    expect(card()).toBeNull();
  });

  it("does not spring open an old alert when the province changes", () => {
    const area = { ...BANA, code: "950101" };
    const status = exampleStatus([warning]);
    const { card, again } = open({ area, status });
    expect(card()).toBeNull();
    again({ area: BANA, status });
    expect(card()).toBeNull();
  });

  it("waits for the gauges", () => {
    const { card, again } = open({ data: { ...MAP, gauges: [] } });
    expect(card()).toBeNull();
    again();
    expect(card()).not.toBeNull();
  });

  it("stays closed once the reader has chosen something else", () => {
    const { card, again, $ } = open({ me: EXAMPLE_ME });
    expect(card()).not.toBeNull();
    fireEvent.click($("[data-select-mine]")!);
    again({ me: EXAMPLE_ME });
    expect(card()).toBeNull();
  });

  it("opens again for a new alert, without moving a reader who has scrolled", () => {
    const { card, again } = open();
    settle();
    scrolledDown();
    scrollTo.mockClear();
    again({ status: exampleStatus([warning, evacuate]) });
    settle();
    expect(card()?.textContent).toContain(TWO!.name.th);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("shows the most severe of two, and steps to the other", () => {
    const { card, $ } = open({ status: exampleStatus([warning, evacuate]) });
    expect(card()?.querySelector('[data-gauge-trigger="e1"]')).not.toBeNull();
    fireEvent.click($('[data-card-step="next"]')!);
    expect(card()?.querySelector('[data-gauge-trigger="w1"]')).not.toBeNull();
  });

  it("marks a drill as a drill", () => {
    const { card } = open({ status: exampleStatus([{ ...warning, drill: true }]) });
    expect(card()?.querySelector("[data-drill-mark]")).not.toBeNull();
  });
});
