import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { MalaysiaConfidence } from "@/components/admin/MalaysiaConfidence";
import type { ThaiGolok } from "@/lib/malaysia-confidence";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import ms from "@/messages/ms.json";

const now = Date.parse("2026-12-30T09:00:00Z");
const thai: ThaiGolok = {
  zoneId: "kolok",
  observedAt: now - 3600000,
  value: 8.2,
  bank: 9.3,
  watch: 7.8,
  warning: 8.8,
  reviewed: false,
  suspect: false,
};

describe("Malaysia confidence review UI", () => {
  it("keeps stale evidence unavailable and local reading provisional across all languages", () => {
    for (const [locale, messages] of [
      ["en", en],
      ["th", th],
      ["ms", ms],
    ] as const) {
      const ui = render(
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Bangkok">
          <MalaysiaConfidence
            locale={locale}
            now={now}
            review={{
              status: "malaysiaStale",
              thai,
              malaysia: {
                thresholdsMatch: false,
                reading: {
                  id: "_DPMS0003",
                  name: "Rantau Panjang",
                  status: "stale",
                  observedAt: Date.parse("2024-02-23T06:45:00Z"),
                  metres: null,
                },
              },
            }}
          />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText(messages.malaysiaConfidence.malaysiaStale)).toBeTruthy();
      expect(screen.getByText(messages.malaysiaConfidence.guard)).toBeTruthy();
      expect(screen.getByRole("link", { name: "JPS Rantau Panjang" })).toBeTruthy();
      expect(screen.queryByText(/4\.27/)).toBeNull();
      ui.unmount();
    }
  });
  it("does not imply confidence or show Thai gauge readings for an unvalidated region", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <MalaysiaConfidence
          locale="en"
          now={now}
          review={{ status: "regionalOnly", thai: null, malaysia: null }}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(en.malaysiaConfidence.regionalOnly)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "JPS Rantau Panjang" })).toBeNull();
  });
});
