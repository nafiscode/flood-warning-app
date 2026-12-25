import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { thaiTime, ThaiClock } from "@/components/ThaiClock";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import th from "@/messages/th.json";

describe("Thailand's time in the header (owner, 13 Oct)", () => {
  it("is Bangkok's clock, whatever zone the device is in", () => {
    // 19:05 UTC is 02:05 the next day in Thailand (UTC+7).
    expect(thaiTime(Date.UTC(2026, 9, 12, 19, 5))).toBe("02:05");
    expect(thaiTime(Date.UTC(2026, 9, 13, 7, 0))).toBe("14:00");
  });

  it("shows the number alone, at both sizes; the word is only for a screen reader", () => {
    for (const size of ["wide", "small"] as const) {
      const { container } = render(<ThaiClock size={size} label="Time" />);
      const clock = container.querySelector(`[data-clock='${size}']`)!;
      expect(clock.querySelector(".sr-only")!.textContent).toBe("Time ");
      clock.querySelector(".sr-only")!.remove();
      expect(clock.textContent).toMatch(/^\d\d:\d\d$/);
    }
  });

  const named = /thailand time|bangkok|เวลาไทย|เวลาประเทศไทย|กรุงเทพ|waktu thai/i;
  /*
   * Not the app's clock: these four quote when a source measured or recorded something, in
   * evidence that admins review and that is read across borders, so the zone stays on them.
   * Listed one by one, so any other gauge or alert string is still held to the rule.
   */
  const MEASUREMENT_TIMES = [
    ".gaugeRain.thaiWaterRow",
    ".gaugeRain.amount",
    ".gaugeRain.stationRow",
    ".autoGaugeEvidence.gaugeReason",
  ];

  it("keeps the time zone on measurement timestamps, in every language", () => {
    for (const [messages, zone] of [
      [th, "(เวลาประเทศไทย)"],
      [ms, "(waktu Thailand)"],
      [en, "(Thailand time)"],
    ] as const) {
      for (const path of MEASUREMENT_TIMES) {
        const [namespace, key] = path.slice(1).split(".") as [string, string];
        const text = (messages as unknown as Record<string, Record<string, string>>)[namespace]?.[
          key
        ];
        expect(text, path).toContain(zone);
      }
    }
  });

  it("nowhere else in the app says whose time it is: the users are in Thailand", () => {
    for (const messages of [th, ms, en]) {
      const found: string[] = [];
      /*
       * "Who built Jaga" is the one page where a city is a fact about a person rather than a
       * label on a clock: two of the founder's jobs were in Bangkok, and saying so is most of
       * what makes a Thai reader trust the page. It carries no clock and no time label, so the
       * blunt city-name scan is lifted there and nowhere else.
       */
      /*
       * A situation report is the other: a unit prints it, files it and forwards it (A18), so it
       * carries a stated period, and a period on a document that leaves the app with no zone on
       * it is a real ambiguity rather than noise. The rule the owner asked for on 13 Oct is
       * about the app's own clock and its time labels, which is everywhere else.
       */
      const walk = (node: unknown, path: string) => {
        if (path === ".about" || path === ".sitrep" || MEASUREMENT_TIMES.includes(path)) return;
        if (typeof node === "string") {
          if (named.test(node)) found.push(path);
        } else if (node && typeof node === "object") {
          for (const [key, value] of Object.entries(node)) walk(value, `${path}.${key}`);
        }
      };
      walk(messages, "");
      expect(found).toEqual([]);
    }
  });
});
