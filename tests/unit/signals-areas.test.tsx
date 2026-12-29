import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SignalsView } from "@/components/admin/Signals";
import { EXAMPLE_SIGNALS } from "@/lib/signals-examples";

vi.mock("@/i18n/navigation", () => ({ Link: () => null }));

const gauge = EXAMPLE_SIGNALS.zones[0]!.key!;
const area = {
  stationId: gauge.id!,
  code: gauge.code,
  armed: true,
  reviewedAt: null,
  zoneWide: true,
  tambons: [{ code: "961001", nameTh: "ก", nameEn: "A", reason: "path" }],
};
const held = {
  alertId: "a",
  level: "warning",
  zoneId: null,
  at: EXAMPLE_SIGNALS.now,
  kind: "rain" as const,
  code: null,
  drill: true,
};
const view = (props: Partial<Parameters<typeof SignalsView>[0]>) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(
    <SignalsView data={EXAMPLE_SIGNALS} locale="en" t={(key) => key} {...props} />,
  );
  return el;
};

describe("the warning areas and held all-clears on the signals page", () => {
  it("puts the mark button with the names, and the unmark button outside them", () => {
    const form = (el: Element) => el.querySelector("[data-signal-area] form")!;
    const unread = view({ areas: [area], areaAction: () => {} });
    expect(form(unread).closest("details")).not.toBeNull();
    const read = view({ areas: [{ ...area, zoneWide: false }], areaAction: () => {} });
    expect(form(read).closest("details")).toBeNull();
  });

  it("cannot mark a list with nothing of the gauge's own path in it", () => {
    const button = (list: typeof area.tambons) =>
      view({
        areas: [{ ...area, tambons: list }],
        areaAction: () => {},
      }).querySelector<HTMLButtonElement>("[data-signal-area] form button")!;
    expect(button(area.tambons).disabled).toBe(false);
    expect(button([{ ...area.tambons[0]!, reason: "manual" }]).disabled).toBe(true);
    expect(button([]).disabled).toBe(true);
  });

  it("marks a drill and leaves no separator without a zone name", () => {
    const line = view({ held: [held] }).querySelector("[data-held-reason]")!.textContent!;
    expect(line).toContain("held.drill · level.warning:");
    expect(line).not.toContain("· :");
  });

  it("says so when the areas or the held reasons could not be loaded", () => {
    const failed = view({ areasFailed: true, heldFailed: true });
    expect(failed.textContent).toContain("area.failed");
    expect(failed.textContent).toContain("held.failed");
    expect(view({}).textContent).not.toContain(".failed");
  });
});
