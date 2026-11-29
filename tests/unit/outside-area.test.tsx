/**
 * Outside the four provinces (owner, 29 Nov 2026): the SOS, food-and-water and flood-report
 * screens give way to 1784 and 1669 instead of offering to send. What is guarded here is both
 * halves of that - the button really goes for a place that is clearly outside, and it really stays
 * for everyone else: inside the area, near its edge, and with no fix at all (safety rule 1).
 */
import { fireEvent } from "@testing-library/dom";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportForm } from "@/components/report/ReportForm";
import { SendSOS } from "@/components/sos/SendSOS";
import { SendSupplies } from "@/components/sos/SendSupplies";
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
// The real map needs WebGL; here it only offers a way to pick a place.
vi.mock("@/components/sos/PinOnMap", () => ({
  PinOnMap: ({ onPick }: { onPick: (p: { lat: number; lon: number }) => void }) => (
    <button
      type="button"
      data-pick-pattani
      onClick={() => onPick({ lat: 6.8696, lon: 101.2501 })}
    />
  ),
}));

const BANGKOK = { coords: { latitude: 13.87, longitude: 100.85, accuracy: 14 } };
const PATTANI = { coords: { latitude: 6.8696, longitude: 101.2501, accuracy: 12 } };
const KOTA_BHARU_BAD_FIX = { coords: { latitude: 6.1254, longitude: 102.2381, accuracy: 30_000 } };

function at(
  position: { coords: { latitude: number; longitude: number; accuracy: number } } | null,
) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (ok: (p: unknown) => void, fail: () => void) =>
        position ? ok(position) : fail(),
      watchPosition: (ok: (p: unknown) => void, fail: () => void) => {
        if (position) ok(position);
        else fail();
        return 1;
      },
      clearWatch: () => {},
    },
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sos = async () => {
  await act(async () => void renderWithIntl(<SendSOS projectLine={null} place={null} />));
};
const supplies = async () => {
  await act(async () => void renderWithIntl(<SendSupplies />));
};
/** The report form asks for a place only when it is told to. */
const report = async () => {
  await act(async () => void renderWithIntl(<ReportForm />));
  const gps = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(th.report.useGps),
  )!;
  await act(async () => void fireEvent.click(gps));
};

describe("a request sent from outside the four provinces", () => {
  it("has no send button on the SOS screen: it shows 1784 and 1669 and says why", async () => {
    at(BANGKOK);
    await sos();
    expect(document.querySelector("[data-sos-send]")).toBeNull();
    expect(document.querySelector("[data-outside-area='sos']")).toBeTruthy();
    expect(document.body.textContent).toContain(th.sos.outside.sos.title);
    expect(document.body.textContent).toContain(th.sos.outside.body);
    const calls = [...document.querySelectorAll("a[href^='tel:']")].map((a) =>
      a.getAttribute("href"),
    );
    expect(calls).toEqual(expect.arrayContaining(["tel:1784", "tel:1669"]));
  });

  it("has no send button on the food-and-water screen", async () => {
    at(BANGKOK);
    await supplies();
    expect(document.querySelector("[data-supplies-send]")).toBeNull();
    expect(document.querySelector("[data-outside-area='supplies']")).toBeTruthy();
    expect(document.body.textContent).toContain(th.sos.outside.supplies.title);
  });

  it("has no send button on the flood report", async () => {
    at(BANGKOK);
    await report();
    expect(document.querySelector("[data-report-send]")).toBeNull();
    expect(document.querySelector("[data-outside-area='report']")).toBeTruthy();
    expect(document.body.textContent).toContain(th.sos.outside.report.title);
  });
});

describe("a person in the area is never turned away", () => {
  it("keeps the send button when the phone puts them inside", async () => {
    at(PATTANI);
    await sos();
    expect(document.querySelector("[data-sos-send]")).toBeTruthy();
    expect(document.querySelector("[data-outside-area]")).toBeNull();
  });

  it("keeps the send button when there is no fix at all", async () => {
    at(null);
    await sos();
    expect(document.querySelector("[data-sos-send]")).toBeTruthy();
    expect(document.querySelector("[data-outside-area]")).toBeNull();
  });

  it("keeps the send button when the fix is so loose it could be anywhere nearby", async () => {
    at(KOTA_BHARU_BAD_FIX);
    await sos();
    expect(document.querySelector("[data-sos-send]")).toBeTruthy();
  });

  it("brings the send button back when someone whose fix is wrong picks their own place", async () => {
    at(BANGKOK);
    await sos();
    expect(document.querySelector("[data-sos-send]")).toBeNull();
    await act(async () => void fireEvent.click(document.querySelector("[data-outside-choose]")!));
    await act(async () => void fireEvent.click(document.querySelector("[data-pick-pattani]")!));
    expect(document.querySelector("[data-sos-send]")).toBeTruthy();
    expect(document.querySelector("[data-outside-area]")).toBeNull();
  });
});

describe("the words", () => {
  it("exist in all three languages for every screen", () => {
    for (const m of [th, ms, en]) {
      expect(m.sos.outside.body.length).toBeGreaterThan(20);
      expect(m.sos.outside.choose.length).toBeGreaterThan(5);
      for (const kind of ["sos", "supplies", "report"] as const) {
        expect(m.sos.outside[kind].title.length).toBeGreaterThan(5);
      }
    }
  });
});
