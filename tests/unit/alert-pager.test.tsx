import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AlertPager, sortPaged } from "@/components/map/AlertPager";
import { BANA, EXAMPLE_NOW, exampleAlert } from "@/lib/dev-examples";
import { renderWithIntl } from "./render";

const names = (code: string) => (code === BANA.code ? "บานา" : code);
const paged = (...a: ReturnType<typeof exampleAlert>[]) =>
  a.map((alert) => ({ alert, tambons: alert.tambons }));

describe("the alerts under the map, one at a time", () => {
  it("puts the most severe alert first, then the newest", () => {
    const watch = exampleAlert("watch", ["900101"]);
    const evacuate = exampleAlert("evacuate", ["940101"]);
    const warning = exampleAlert("warning", ["950101"]);
    expect(sortPaged(paged(watch, evacuate, warning)).map((p) => p.alert.level)).toEqual([
      "evacuate",
      "warning",
      "watch",
    ]);
  });

  it("puts every real alert before any drill", () => {
    const drill = exampleAlert("evacuate", ["940101"], { drill: true });
    const real = exampleAlert("watch", ["900101"]);
    expect(sortPaged(paged(drill, real)).map((p) => p.alert.level)).toEqual(["watch", "evacuate"]);
  });

  it("one alert: no pager buttons, but everything rule 3 asks for", () => {
    const { container, getByText } = renderWithIntl(
      <AlertPager
        alerts={paged(exampleAlert("watch", [BANA.code]))}
        tambonName={names}
        now={EXAMPLE_NOW}
      />,
    );
    expect(container.querySelector("[data-alert-next]")).toBeNull();
    expect(container.querySelector('[data-level="watch"]')).not.toBeNull();
    // reason, issuer, issued, next update, and the area
    expect(container.querySelector("dl")?.textContent).toContain("ระดับน้ำแม่น้ำปัตตานี");
    expect(getByText("บานา")).toBeTruthy();
  });

  it("several alerts: '1 of x', next and previous go round, a late one keeps its level", () => {
    const late = exampleAlert("warning", ["940101"], {
      nextUpdateAt: new Date(EXAMPLE_NOW - 60_000).toISOString(),
    });
    const { container } = renderWithIntl(
      <AlertPager
        alerts={paged(exampleAlert("watch", [BANA.code]), late)}
        tambonName={names}
        now={EXAMPLE_NOW}
      />,
    );
    const at = () => container.querySelector("[data-alert-position]")!.textContent;
    expect(at()).toBe("ประกาศที่ 1 จาก 2");
    // the more severe one is first, and its lateness is a marker beside the level
    expect(container.querySelector('[data-level="warning"]')).not.toBeNull();
    expect(container.querySelector("[data-stale]")).not.toBeNull();
    fireEvent.click(container.querySelector("[data-alert-next]")!);
    expect(at()).toBe("ประกาศที่ 2 จาก 2");
    expect(container.querySelector('[data-level="watch"]')).not.toBeNull();
    fireEvent.click(container.querySelector("[data-alert-next]")!);
    expect(at()).toBe("ประกาศที่ 1 จาก 2");
    fireEvent.click(container.querySelector("[data-alert-prev]")!);
    expect(at()).toBe("ประกาศที่ 2 จาก 2");
  });
});
