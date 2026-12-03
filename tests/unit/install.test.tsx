import { act, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HomeView } from "@/components/home/HomeView";
import { InstallBannerView } from "@/components/InstallBanner";
import { InstallCardView, type InstallCardViewProps } from "@/components/InstallCard";
import { DEMO_STEP_MS, demoFrames, InstallDemo } from "@/components/InstallDemo";
import { EXAMPLE_NOW, EXAMPLE_PLACES, homeExample, type HomeScenario } from "@/lib/dev-examples";
import {
  INSTALL_LATER_MS,
  installDevice,
  installGuide,
  installReason,
  installSnoozed,
  type InstallGuide,
  type InstallReason,
} from "@/lib/install";
import { mapMessages } from "@/lib/messages";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1",
  iphoneMessenger:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/465.0.0;FBBV/1]",
  androidLine:
    "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 Line/14.9.0/IAB",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  windowsEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0",
  windowsFirefox:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0",
};

describe("which steps a browser is shown", () => {
  it("names the right guide for each browser", () => {
    expect(installGuide(UA.iphoneSafari, 5)).toBe("iosSafari");
    expect(installGuide(UA.iphoneChrome, 5)).toBe("iosOther");
    expect(installGuide(UA.androidChrome, 5)).toBe("android");
    expect(installGuide(UA.macSafari)).toBe("macSafari");
    expect(installGuide(UA.macChrome)).toBe("desktop");
    expect(installGuide(UA.windowsEdge)).toBe("desktop");
    expect(installGuide(UA.windowsFirefox)).toBe("desktop");
  });

  it("an in-app browser is told to leave it first, whatever the phone", () => {
    expect(installGuide(UA.iphoneMessenger, 5)).toBe("inApp");
    expect(installGuide(UA.androidLine, 5)).toBe("inApp");
  });

  it("an iPad that calls itself a Mac is still an iPad", () => {
    expect(installGuide(UA.macSafari, 5)).toBe("iosSafari");
    expect(installDevice(UA.macSafari, 5)).toBe("phone");
    expect(installDevice(UA.macSafari, 0)).toBe("computer");
  });

  it("says home screen on a phone and computer on a laptop", () => {
    expect(installDevice(UA.androidChrome, 5)).toBe("phone");
    expect(installDevice(UA.iphoneSafari, 5)).toBe("phone");
    expect(installDevice(UA.windowsEdge)).toBe("computer");
  });

  it("'Not now' is honoured for three weeks and then forgotten", () => {
    const now = 1_800_000_000_000;
    expect(installSnoozed(null, now)).toBe(false);
    expect(installSnoozed(now - 1000, now)).toBe(true);
    expect(installSnoozed(now - INSTALL_LATER_MS - 1, now)).toBe(false);
  });
});

function view(more: Partial<InstallCardViewProps> = {}) {
  const props: InstallCardViewProps = {
    device: "phone",
    guide: "iosSafari",
    canAsk: false,
    onInstall: vi.fn(async () => "accepted" as const),
    ...more,
  };
  return { props, c: renderWithIntl(<InstallCardView {...props} />).container };
}

describe("the install card", () => {
  it("opens the browser's own dialog where there is one, and shows no steps", async () => {
    const { props, c } = view({ canAsk: true, guide: "android" });
    fireEvent.click(c.querySelector("[data-install-button]")!);
    await waitFor(() => expect(props.onInstall).toHaveBeenCalledTimes(1));
    expect(c.querySelector("[data-install-guide]")).toBeNull();
  });

  it("on an iPhone the button shows the three steps instead", () => {
    const { props, c } = view();
    fireEvent.click(c.querySelector("[data-install-button]")!);
    const steps = c.querySelectorAll('[data-install-guide="iosSafari"] li');
    expect(steps).toHaveLength(3);
    expect(steps[1]!.textContent).toContain(th.install.guide.iosSafari.s2);
    expect(steps[1]!.querySelector("svg")).not.toBeNull();
    expect(props.onInstall).not.toHaveBeenCalled();
  });

  it("falls back to the steps when the dialog could not be opened", async () => {
    const { c } = view({
      canAsk: true,
      guide: "android",
      onInstall: async () => "unavailable",
    });
    fireEvent.click(c.querySelector("[data-install-button]")!);
    await waitFor(() => expect(c.querySelector('[data-install-guide="android"]')).not.toBeNull());
  });

  it("'Not now' is offered only where it is given", () => {
    expect(view().c.querySelector("[data-install-later]")).toBeNull();
    const onLater = vi.fn();
    const { c } = view({ onLater });
    fireEvent.click(c.querySelector("[data-install-later]")!);
    expect(onLater).toHaveBeenCalled();
  });

  it("says why it is worth doing, with a picture for each reason, in all three languages", () => {
    for (const device of ["phone", "computer"] as const) {
      const { c } = view({ device });
      const reasons = c.querySelectorAll(`[data-install-why="${device}"] li`);
      expect(reasons).toHaveLength(3);
      for (const reason of reasons) expect(reason.querySelector("svg")).not.toBeNull();
      expect(reasons[1]!.textContent).toBe(th.install.why[device].s2);
      for (const messages of [th, ms, en]) {
        expect(Object.keys(messages.install.why[device])).toHaveLength(3);
        // No empty line hiding in a translation.
        for (const line of Object.values(messages.install.why[device]))
          expect(line.length).toBeGreaterThan(10);
      }
    }
  });

  it("every guide has a text for each of its pictures, in all three languages", () => {
    const guides: InstallGuide[] = [
      "inApp",
      "iosSafari",
      "iosOther",
      "android",
      "macSafari",
      "desktop",
    ];
    for (const guide of guides) {
      const { c } = view({ guide });
      fireEvent.click(c.querySelector("[data-install-button]")!);
      const count = c.querySelectorAll("[data-install-guide] li").length;
      for (const messages of [th, ms, en]) {
        expect(Object.keys(messages.install.guide[guide])).toHaveLength(count);
      }
    }
  });
});

describe("the install card on the home screen", () => {
  function home(scenario: HomeScenario) {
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
        install={<div data-install-slot="true" />}
        installBanner={<div data-install-banner-slot="true" />}
      />,
    ).container;
  }

  it("is above the map, the safe places and the dam, and below SOS", () => {
    const c = home("normal");
    const slot = c.querySelector("[data-install-slot]")!;
    expect(slot).not.toBeNull();
    const before = (el: Element) =>
      !!(slot.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    // It was the last thing on the page and nobody found it (the owner, 19 Oct).
    for (const sel of [
      '[data-map-features="home"]',
      "[data-safe-places]",
      "[data-dam-figure-card]",
    ]) {
      for (const el of c.querySelectorAll(sel)) expect(before(el)).toBe(true);
    }
    // Nothing is allowed above the way to ask for help, or above the tambon's own level.
    expect(before(c.querySelector('a[href$="/sos"]')!)).toBe(false);
    expect(before(c.querySelector("[data-hero]")!)).toBe(false);
  });

  it("is asked for by a banner under the hero, which comes before the card itself", () => {
    const c = home("normal");
    const banner = c.querySelector("[data-install-banner-slot]")!;
    const slot = c.querySelector("[data-install-slot]")!;
    expect(banner).not.toBeNull();
    // Under the hero, never above it: the tambon's own level is the first thing on this screen.
    expect(
      c.querySelector("[data-hero]")!.compareDocumentPosition(banner) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Above the card, which on a phone is 56% down the page (measured, 19 Oct).
    expect(banner.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is not shown while the tambon is at Warning or Evacuate", () => {
    for (const scenario of ["warning", "evacuate"] as const) {
      const c = home(scenario);
      expect(c.querySelector("[data-install-slot]")).toBeNull();
      expect(c.querySelector("[data-install-banner-slot]")).toBeNull();
    }
  });
});

describe("the moving guide", () => {
  const guides: InstallGuide[] = [
    "inApp",
    "iosSafari",
    "iosOther",
    "android",
    "macSafari",
    "desktop",
  ];

  it("has a picture for every written step, and an ending where an icon arrives", () => {
    for (const guide of guides) {
      const steps = Object.keys(th.install.guide[guide]).length;
      expect(demoFrames(guide)).toBe(steps + (guide === "inApp" ? 0 : 1));
      for (let frame = 0; frame < demoFrames(guide); frame++) {
        const c = renderWithIntl(<InstallDemo guide={guide} frame={frame} />).container;
        const demo = c.querySelector(`[data-install-demo="${guide}"]`)!;
        // A drawing, not content: the written steps say the same to a screen reader.
        expect(demo.getAttribute("aria-hidden")).toBe("true");
        const last = guide !== "inApp" && frame === demoFrames(guide) - 1;
        expect(!!demo.querySelector("[data-demo-result]")).toBe(last);
        // Every step points at one thing to tap; leaving an in-app browser is its menu and an entry.
        if (!last && !(guide === "inApp" && frame === 0)) {
          expect(demo.querySelectorAll("[data-demo-target]")).toHaveLength(
            guide === "inApp" ? 2 : 1,
          );
        }
      }
    }
  });

  it("the menu entry is written as the phone writes it, in the reader's language", () => {
    const c = renderWithIntl(<InstallDemo guide="iosSafari" frame={1} />).container;
    expect(c.querySelector("[data-demo-target]")?.textContent).toBe(th.install.demo.addHome);
  });

  it("plays through the pictures by itself and comes round again", () => {
    vi.useFakeTimers();
    try {
      const { c } = view({ startOpen: true });
      const frame = () => c.querySelector("[data-install-demo]")!.getAttribute("data-frame");
      expect(frame()).toBe("0");
      act(() => void vi.advanceTimersByTime(DEMO_STEP_MS + 50));
      expect(frame()).toBe("1");
      act(() => void vi.advanceTimersByTime(DEMO_STEP_MS * 3));
      expect(frame()).toBe("0");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tapping a step shows its picture and holds it", () => {
    vi.useFakeTimers();
    try {
      const { c } = view({ startOpen: true });
      const steps = c.querySelectorAll("[data-install-guide] li button");
      fireEvent.click(steps[2]!);
      const demo = c.querySelector("[data-install-demo]")!;
      expect(demo.getAttribute("data-frame")).toBe("2");
      expect(steps[2]!.getAttribute("aria-current")).toBe("step");
      act(() => void vi.advanceTimersByTime(DEMO_STEP_MS * 2));
      expect(demo.getAttribute("data-frame")).toBe("2");
      expect(c.querySelector('[data-install-play="off"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  /*
   * The card is on the map's panel too since 23 Oct, where the owner wants installing Jaga
   * promoted. Without the words travelling with it, that page throws at runtime while the types
   * stay green.
   */
  it("travels to the map, where the panel now carries it", () => {
    expect(mapMessages(th)).toHaveProperty("install");
    expect((mapMessages(th) as { map: { join: unknown } }).map.join).toBeTruthy();
  });

  it("where the browser installs by itself, the guide is still one tap away", () => {
    const { props, c } = view({ canAsk: true, guide: "android" });
    fireEvent.click(c.querySelector("[data-install-how]")!);
    expect(c.querySelector('[data-install-demo="android"]')).not.toBeNull();
    expect(props.onInstall).not.toHaveBeenCalled();
  });
});

describe("which wording the banner uses", () => {
  const facts = { pushOn: false, savedPlaces: 0, visits: 1 };

  it("asks a first-time visitor plainly", () => {
    expect(installReason(facts)).toBe("first");
  });

  it("says so to someone who has been here before", () => {
    expect(installReason({ ...facts, visits: 2 })).toBe("again");
  });

  it("speaks of their own places once they have any, however many visits", () => {
    expect(installReason({ ...facts, savedPlaces: 1 })).toBe("place");
    expect(installReason({ ...facts, savedPlaces: 3, visits: 9 })).toBe("place");
  });

  it("speaks of the bell first of all, because that is what installing makes surer", () => {
    expect(installReason({ pushOn: true, savedPlaces: 2, visits: 5 })).toBe("push");
  });

  it("has all three languages for every reason and both devices", () => {
    const reasons: InstallReason[] = ["push", "place", "again", "first"];
    for (const messages of [th, ms, en]) {
      for (const reason of reasons) {
        for (const device of ["phone", "computer"] as const) {
          expect(messages.install.banner.why[reason][device].length).toBeGreaterThan(10);
        }
      }
      for (const key of ["do", "how", "later"] as const) {
        expect(messages.install.banner[key].length).toBeGreaterThan(1);
      }
    }
  });
});

describe("the install banner", () => {
  function banner(props: Partial<Parameters<typeof InstallBannerView>[0]> = {}) {
    const calls = { install: 0, how: 0, later: 0 };
    const { container } = renderWithIntl(
      <InstallBannerView
        reason="first"
        device="phone"
        canAsk
        onInstall={async () => {
          calls.install += 1;
          return "accepted";
        }}
        onShowHow={() => {
          calls.how += 1;
        }}
        onLater={() => {
          calls.later += 1;
        }}
        {...props}
      />,
    );
    return { c: container, calls };
  }

  it("opens the browser's own dialog where there is one", async () => {
    const { c, calls } = banner();
    fireEvent.click(c.querySelector("[data-install-banner-button]")!);
    await waitFor(() => expect(calls.install).toBe(1));
    expect(calls.how).toBe(0);
  });

  it("sends an iPhone to the steps instead, because no page can add the icon itself", async () => {
    const { c, calls } = banner({ canAsk: false });
    fireEvent.click(c.querySelector("[data-install-banner-button]")!);
    await waitFor(() => expect(calls.how).toBe(1));
    expect(calls.install).toBe(0);
  });

  it("falls back to the steps when the browser's dialog cannot be opened after all", async () => {
    const { c, calls } = banner({ onInstall: async () => "unavailable" });
    fireEvent.click(c.querySelector("[data-install-banner-button]")!);
    await waitFor(() => expect(calls.how).toBe(1));
  });

  it("can be put off, and says which reason it was showing", () => {
    const { c, calls } = banner({ reason: "place" });
    expect(c.querySelector("[data-install-banner]")!.getAttribute("data-install-banner")).toBe(
      "place",
    );
    fireEvent.click(c.querySelector("[data-install-banner-later]")!);
    expect(calls.later).toBe(1);
  });

  it('says "this computer", not "home screen", on a laptop', () => {
    const { c } = banner({ device: "computer" });
    // Thai is what renderWithIntl draws, and Thai is the source of truth for the copy.
    expect(c.textContent).toContain(th.install.banner.title.computer);
    expect(c.textContent).not.toContain(th.install.banner.title.phone);
  });
});
