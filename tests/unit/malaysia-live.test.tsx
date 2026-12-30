// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/malaysia/stations/route";
import { MalaysiaCard, MalaysiaSwitch } from "@/components/map/MalaysiaReferenceLayer";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";
import { malaysiaLayerEnabled } from "@/lib/features";
import { candidateEvidence } from "@/lib/malaysia-candidate-evidence";
import type { ThaiGolok } from "@/lib/malaysia-confidence";
import {
  createMalaysiaSource,
  malaysiaObservations,
  malaysiaPoints,
  stillLive,
} from "@/lib/malaysia-live";
import { isPublicData } from "@/lib/offline-warm";

/* Every row here is SYNTHETIC test data, never a live reading. */
const now = Date.parse("2026-12-30T08:00:00Z");
const row = {
  station_id: "_DPMS0003",
  station_code: "DPMS0003",
  main_basin: "Sungai Golok",
  state: "KELANTAN",
  station_status: "ON",
  water_level_status: "ON",
  water_level_current: 8.47,
  water_level_alert_level: 7,
  water_level_warning_level: 8,
  water_level_danger_level: 9,
  water_level_update_datetime: "2026-12-30 15:00:00", // 07:00 UTC, one hour old
  latitude: 6.02289,
  longitude: 101.9764,
};
const points = (raw: unknown, at = now) =>
  malaysiaPoints(malaysiaObservations(raw, at, "kelantan"));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("live points", () => {
  it("uses the source row's own coordinates and reading", () => {
    expect(points([row])).toEqual([
      {
        id: "_DPMS0003",
        region: "kelantan",
        name: "Rantau Panjang",
        lat: 6.02289,
        lon: 101.9764,
        metres: 8.47,
        observedAt: Date.parse("2026-12-30T07:00:00Z"),
      },
    ]);
  });

  it.each([
    ["more than an hour old", { water_level_update_datetime: "2026-12-30 14:59:59" }],
    ["from the future", { water_level_update_datetime: "2026-12-30 16:00:01" }],
    ["without a time", { water_level_update_datetime: undefined }],
    ["offline station", { station_status: "OFF" }],
    ["offline sensor", { water_level_status: "OFF" }],
    ["a sentinel value", { water_level_current: -9999 }],
    ["a text value", { water_level_current: "8.47" }],
    ["without a latitude", { latitude: undefined }],
    ["a swapped pair", { latitude: 101.9764, longitude: 6.02289 }],
    ["a zero placeholder", { latitude: 0, longitude: 0 }],
  ])("draws nothing for a row %s", (_name, change) => {
    expect(points([{ ...row, ...change }])).toEqual([]);
  });

  it("draws nothing for a duplicated station or a broken answer", () => {
    expect(points([row, row])).toEqual([]);
    expect(points(null)).toEqual([]);
    expect(points({ error: "down" })).toEqual([]);
  });

  it("leaves the dam reservoir out: river gauges only", () => {
    const reservoir = { ...row, station_id: "6502011_", state: "PERLIS" };
    expect(malaysiaObservations([reservoir], now, "perlis")).toEqual([]);
  });

  it("drops a point on the open map as it turns an hour old, never late", () => {
    const [point] = points([row]);
    expect(stillLive([point!], point!.observedAt + 59.5 * 60_000)).toHaveLength(1);
    expect(stillLive([point!], point!.observedAt + 59.5 * 60_000 + 1)).toEqual([]);
    expect(stillLive([point!], 0)).toEqual([]);
    expect(stillLive([{ ...point!, observedAt: now + 1 }], now)).toEqual([]);
  });
});

describe("source", () => {
  const answer = (body: unknown) => vi.fn<typeof fetch>(async () => Response.json(body));

  it("shares one fetch per state every five minutes, refusing redirects", async () => {
    let at = now;
    const fetcher = answer([row]);
    const read = createMalaysiaSource(fetcher, () => at);
    await Promise.all([read(), read()]);
    at += 299_000;
    await read();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining("api.data.gov.my"),
      expect.objectContaining({ redirect: "error", next: { revalidate: 300 } }),
    );
    at += 1_000;
    await read();
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it("judges age when answering, not when fetching", async () => {
    let at = now;
    const read = createMalaysiaSource(answer([row]), () => at);
    expect((await read()).points).toHaveLength(1);
    at += 1_000;
    expect((await read()).points).toEqual([]);
  });

  it("answers with nothing when the source fails", async () => {
    const down = vi.fn<typeof fetch>(async () => {
      throw new Error("down");
    });
    const read = createMalaysiaSource(down, () => now);
    expect(await read()).toEqual({ points: [] });
  });
});

describe("gate", () => {
  it("is off by default, answers 404 and asks nobody", async () => {
    vi.stubEnv("JAGA_MALAYSIA_LIVE", "");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(malaysiaLayerEnabled()).toBe(false);
    const response = await GET();
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("is never kept by the service worker's public data cache", () => {
    expect(isPublicData("/api/malaysia/stations")).toBe(false);
  });
});

describe("shadow candidate evidence", () => {
  const thai: ThaiGolok = {
    zoneId: "kolok-zone",
    observedAt: now - 30 * 60_000,
    value: 8,
    bank: 9,
    watch: 7,
    warning: 8,
    reviewed: true,
    suspect: false,
  };
  const candidate = { gaugeCode: "X.119A", zoneId: "kolok-zone", eligible: true };
  const observation = malaysiaObservations([row], now, "kelantan")[0]!;

  it("is positive only for the exact eligible gauge and zone", () => {
    expect(candidateEvidence(candidate, thai, observation, now)).toBe("positive");
  });

  it.each([
    ["not eligible on Thai readings", { ...candidate, eligible: false }],
    ["another gauge", { ...candidate, gaugeCode: "X.274" }],
    ["another zone", { ...candidate, zoneId: "other" }],
  ])("is neutral when %s", (_name, other) => {
    expect(candidateEvidence(other, thai, observation, now)).toBe("neutral");
  });

  it("is neutral, never a veto, when Malaysia is missing, low or inconsistent", () => {
    expect(candidateEvidence(candidate, thai, null, now)).toBe("neutral");
    expect(candidateEvidence(candidate, thai, { ...observation, metres: 7.5 }, now)).toBe(
      "neutral",
    );
    expect(
      candidateEvidence(candidate, thai, { ...observation, thresholdsMatch: false }, now),
    ).toBe("neutral");
    expect(candidateEvidence(candidate, thai, observation, now + 2 * 3_600_000)).toBe("neutral");
  });
});

describe("switch and card", () => {
  const show = (locale: string, messages: typeof en, node: React.ReactNode) =>
    render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
        {node}
      </NextIntlClientProvider>,
    );

  it.each([
    ["th", th],
    ["ms", ms],
    ["en", en],
  ])("says so in %s when nothing is live, with official links", (locale, messages) => {
    const toggle = vi.fn();
    show(
      locale,
      messages as typeof en,
      <MalaysiaSwitch on count={0} onToggle={toggle} chipClass="" />,
    );
    const words = (messages as typeof en).map.malaysia;
    expect(screen.getByText(words.unavailable)).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button"));
    expect(toggle).toHaveBeenCalledWith(false);
  });

  it("says nothing about data while off", () => {
    show("en", en, <MalaysiaSwitch on={false} count={0} onToggle={() => {}} chipClass="" />);
    expect(screen.queryByText(en.map.malaysia.unavailable)).toBeNull();
  });

  it("does not call the data unavailable while the first answer is still on its way", () => {
    vi.useFakeTimers();
    show(
      "en",
      en,
      <MalaysiaSwitch on answered={false} count={0} onToggle={() => {}} chipClass="" />,
    );
    expect(screen.queryByText(en.map.malaysia.unavailable)).toBeNull();
    // No answer at all (offline, a failed request): it says so after the wait, not never.
    act(() => void vi.advanceTimersByTime(8_000));
    expect(screen.getByText(en.map.malaysia.unavailable)).toBeTruthy();
    vi.useRealTimers();
  });

  it("names the station, the state and the source on its card", () => {
    show("en", en, <MalaysiaCard point={points([row])[0]!} />);
    expect(screen.getByRole("heading").textContent).toContain("Rantau Panjang");
    expect(screen.getByText("Kelantan, Malaysia")).toBeTruthy();
    expect(screen.getByText(en.map.malaysia.source)).toBeTruthy();
  });
});
