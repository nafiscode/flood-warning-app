import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { MonitoringDetail } from "@/components/monitoring/MonitoringDetail";
import type { Dam } from "@/lib/dam";
import { homeMessages } from "@/lib/messages";
import type { Monitoring } from "@/lib/monitoring";
import th from "@/messages/th.json";

type Tree = Record<string, unknown>;

describe("homeMessages", () => {
  it("carries the dam readout words the monitoring card's reservoir line reads", () => {
    const home = homeMessages(th) as Tree;
    const dam = ((home.map as Tree).console as Tree).dam as Tree;
    for (const key of [
      "label",
      "graded",
      "gradedOne",
      "full",
      "spilling",
      "aboveNormal",
      "others",
      "noReading",
      "stale",
    ]) {
      expect(dam[key], key).toBeTypeOf("string");
    }
    // The province list still goes with it.
    expect((home.map as Tree).province).toBeDefined();
  });

  it("carries every word the opened detail's reservoir list reads (no raw keys on a phone)", () => {
    const reservoir = {
      code: "x",
      name: { th: "เขื่อนทดลอง" },
      storageMaxMcm: 100,
      storageNormalMcm: 90,
      signal: {
        observedAt: "2026-12-08T03:00:00Z",
        percentFull: 96,
        spilledCms: null,
        outflowCms: 10,
        grade: "watchful",
        reasons: ["near_full", "rising_fast"],
        awaiting: [],
        stale: true,
      },
    } as unknown as Dam;
    const summary = { notes: [] } as unknown as Monitoring;
    const { container } = render(
      <NextIntlClientProvider locale="th" messages={homeMessages(th)} timeZone="Asia/Bangkok">
        <MonitoringDetail
          summary={summary}
          scopeWords={{ myPlace: null }}
          damName={null}
          damTambon={null}
          rainPlace={null}
          time={() => "10:00"}
          place="home"
          now={Date.parse("2026-12-08T04:00:00Z")}
          gaugeScope=""
          dams={[reservoir]}
        />
      </NextIntlClientProvider>,
    );
    const text = container.querySelector('[data-monitoring-part="dams"]')!.textContent!;
    expect(text).toContain(th.dam.reason.near_full);
    expect(text).not.toMatch(/\b(dam|map|monitoring)\.[a-zA-Z]/);
  });
});
