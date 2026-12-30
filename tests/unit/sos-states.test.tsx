/**
 * The three states a person sees after pressing SOS, each tied to the app's own signal:
 *
 *  - Not sent yet: the request is in the phone's queue (SendSOS phase "queued", and the food and
 *    water form's own "queued", which uses the same words). Nothing reached the server, so
 *    nothing may say it was sent or that anyone can see it.
 *  - Sent to Jaga: the server answered with a case (CaseStatus, status "received", no team).
 *  - Accepted by a rescue team: the case says a team holds it (team.searching false, status
 *    "assigned").
 *
 * The hotlines stay on screen in all three. Every fixture is made up: no real person, place,
 * phone or unit, and no request leaves the test. Browser notifications are switched off, and the
 * screens must never ask for them.
 */
import { fireEvent, waitFor } from "@testing-library/dom";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaseStatus } from "@/components/sos/CaseStatus";
import { SendSOS } from "@/components/sos/SendSOS";
import { SendSupplies } from "@/components/sos/SendSupplies";
import { rememberCase } from "@/lib/sos";
import type { SosTeam, SosTimeline } from "@/lib/sos";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";
import { renderWithIntl } from "./render";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

// jsdom has no IndexedDB, so the real queue could only fail. Here it keeps the request, as a
// phone's queue does; the queue itself is tested end to end in tests/e2e/sos.spec.ts.
const enqueue = vi.fn();
vi.mock("@/lib/queue", async (original) => ({
  ...(await original<typeof import("@/lib/queue")>()),
  enqueue: (...args: unknown[]) => enqueue(...args),
}));

/** Made-up values only. */
const FICTIONAL = {
  caseId: "00000000-0000-4000-8000-00000000f1c7",
  token: "f".repeat(48),
  unit: "หน่วยทดสอบสมมติ",
  point: { coords: { latitude: 6.8669, longitude: 101.2501, accuracy: 12 } },
};

const requestPermission = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  enqueue.mockReset().mockResolvedValue("fictional-queue-key");
  requestPermission.mockReset();
  // Notifications off: denied, and any attempt to ask is recorded.
  vi.stubGlobal(
    "Notification",
    Object.assign(vi.fn(), { permission: "denied", requestPermission }),
  );
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (ok: (p: unknown) => void) => ok(FICTIONAL.point),
      watchPosition: (ok: (p: unknown) => void) => {
        ok(FICTIONAL.point);
        return 1;
      },
      clearWatch: () => {},
    },
  });
});

afterEach(() => {
  expect(requestPermission).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const hotlines = () => {
  const text = document.body.textContent ?? "";
  expect(text).toContain("1784");
  expect(text).toContain("1669");
};

describe("the SOS form", () => {
  it("never promises the location goes at once, in any language", () => {
    expect(th.sos.intro).not.toMatch(/ทันที/);
    expect(ms.sos.intro).not.toMatch(/serta-merta/i);
    expect(en.sos.intro).not.toMatch(/immediately/i);
  });

  it("says a request without internet stays on the phone, and keeps the hotlines", async () => {
    await act(async () => {
      renderWithIntl(<SendSOS projectLine={null} place={null} />);
    });
    expect(document.body.textContent).toContain(th.sos.intro);
    hotlines();
  });
});

describe("not sent yet", () => {
  it("shows Not sent yet while the request waits in the queue, never Sent or Accepted", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      renderWithIntl(<SendSOS projectLine="0000000000" place={null} />);
    });
    fireEvent.click(document.querySelector("[data-sos-nophone]")!);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-sos-send]")!);
    });
    await waitFor(() =>
      expect(document.querySelector("[data-sos-state]")?.getAttribute("data-sos-state")).toBe(
        "queued",
      ),
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    const text = document.body.textContent ?? "";
    expect(text).toContain(th.sos.sent.queuedTitle);
    expect(text).toContain(th.sos.sent.queuedBody);
    expect(text).not.toContain(th.sos.status.received);
    expect(text).not.toContain(th.sos.status.accepted);
    expect(text).not.toContain(th.sos.team.accepted);
    // The way out while it waits: the hotlines, and the SMS that carries the coordinates.
    hotlines();
    expect(document.querySelector("[data-sos-sms]")).not.toBeNull();
  });

  it("shows the same Not sent yet words on the food and water form, with the hotlines", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await act(async () => {
      renderWithIntl(<SendSupplies />);
    });
    fireEvent.click(document.querySelector('[data-need="water"]')!);
    await act(async () => {
      fireEvent.click(document.querySelector("[data-supplies-send]")!);
    });
    await waitFor(() =>
      expect(
        document.querySelector("[data-supplies-state]")?.getAttribute("data-supplies-state"),
      ).toBe("queued"),
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    const text = document.body.textContent ?? "";
    expect(text).toContain(th.sos.sent.queuedTitle);
    expect(text).toContain(th.sos.sent.queuedBody);
    expect(text).not.toContain(th.sos.status.received);
    expect(text).not.toContain(th.sos.supplies.status.accepted);
    hotlines();
  });
});

describe("after the server has answered", () => {
  const searching: SosTeam = {
    searching: true,
    exhausted: false,
    unitName: null,
    orgName: null,
    etaBand: null,
    etaGivenAt: null,
    acceptedAt: null,
    phoneAvailable: false,
  };
  const timeline = (more: Partial<SosTimeline> = {}): SosTimeline => ({
    status: "received",
    createdAt: new Date().toISOString(),
    closedAt: null,
    hazardType: "unknown",
    lat: 6.8,
    lon: 101.2,
    hasPhone: false,
    unitName: null,
    orgName: null,
    photos: 0,
    hasVoice: false,
    events: [{ event: "received", at: new Date().toISOString(), note: null, unit: null }],
    team: searching,
    kind: "rescue",
    needs: [],
    needsNote: null,
    suppliesLeft: null,
    ...more,
  });

  async function open(answer: SosTimeline) {
    rememberCase({
      id: FICTIONAL.caseId,
      token: FICTIONAL.token,
      status: answer.status,
      createdAt: answer.createdAt,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(answer)))),
    );
    await act(async () => {
      renderWithIntl(<CaseStatus id={FICTIONAL.caseId} merged={false} />);
    });
    await waitFor(() => expect(document.querySelector("[data-case-status]")).not.toBeNull());
  }

  it("shows Sent to Jaga, and says no team has accepted yet", async () => {
    await open(timeline());
    expect(document.querySelector("[data-case-status]")!.textContent).toBe(th.sos.status.received);
    const text = document.body.textContent ?? "";
    expect(text).toContain(th.sos.sent.body);
    // The relay is offering it to teams: its own panel says nobody has accepted yet.
    expect(document.querySelector('[data-team="searching"]')!.textContent).toContain(
      th.sos.team.searchingBody,
    );
    expect(text).not.toContain(th.sos.sent.queuedTitle);
    expect(text).not.toContain(th.sos.team.accepted);
    hotlines();
  });

  it("says no team has accepted yet, and to call, where the team lookup gave nothing", async () => {
    await open(timeline({ team: null }));
    expect(document.querySelector("[data-case-status]")!.textContent).toBe(th.sos.status.received);
    const text = document.body.textContent ?? "";
    expect(text).toContain(th.sos.status.waiting);
    expect(text).not.toContain(th.sos.team.accepted);
    hotlines();
  });

  it("shows Accepted by a rescue team only once a team holds the case", async () => {
    const at = new Date().toISOString();
    await open(
      timeline({
        status: "assigned",
        unitName: FICTIONAL.unit,
        events: [
          { event: "received", at, note: null, unit: null },
          { event: "accepted", at, note: null, unit: FICTIONAL.unit },
        ],
        team: { ...searching, searching: false, unitName: FICTIONAL.unit, acceptedAt: at },
      }),
    );
    expect(document.querySelector("[data-case-status]")!.textContent).toBe(
      th.sos.status.assigned.replace("{unit}", FICTIONAL.unit),
    );
    const text = document.body.textContent ?? "";
    expect(document.querySelector('[data-team="accepted"]')!.textContent).toContain(
      th.sos.team.accepted,
    );
    expect(text).not.toContain(th.sos.status.waiting);
    expect(text).not.toContain(th.sos.sent.queuedTitle);
    hotlines();
  });
});
