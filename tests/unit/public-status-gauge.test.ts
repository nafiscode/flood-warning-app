import { describe, expect, it } from "vitest";
import { alertForTambon, damReleaseAt, toPublicAlert } from "@/lib/public-status";

const row = {
  alert_id: "a",
  hazard_type: "flood",
  level: "warning",
  reason: "r",
  messages: { th: "x" },
  issued_at: "2026-12-20T00:00:00Z",
  next_update_at: "2026-12-20T03:00:00Z",
  tambons: ["940101"],
};

describe("the gauge that set off an alert", () => {
  it("carries the station code of an automatic alert", () => {
    const got = toPublicAlert({ ...row, details: { kind: "auto_alarm", gauge: "X.174" } });
    expect(got?.gauge).toBe("X.174");
  });

  it.each([
    null,
    { kind: "auto_alarm" },
    { kind: "auto_alarm", gauge: "" },
    { kind: "dam_release", gauge: "X.174" },
  ])("has no gauge for %o", (details) => {
    expect(toPublicAlert({ ...row, details })?.gauge).toBeNull();
  });
});

describe("the alert a tambon shows", () => {
  const alert = (id: string, level: string, over: Record<string, unknown> = {}) =>
    toPublicAlert({ ...row, alert_id: id, level, ...over })!;
  const shown = (...alerts: ReturnType<typeof alert>[]) =>
    alertForTambon({ generatedAt: "", inService: true, alerts }, "940101")?.id;

  it("is the most severe in force, not the newest: a level is never lowered by a later alert", () => {
    expect(shown(alert("new", "watch"), alert("old", "warning"))).toBe("old");
    expect(shown(alert("new", "return"), alert("old", "watch"))).toBe("old");
    expect(shown(alert("new", "evacuate"), alert("old", "warning"))).toBe("new");
  });

  it("is the newest of two at one level", () => {
    expect(shown(alert("new", "warning"), alert("old", "warning"))).toBe("new");
  });

  it("does not change because the more severe one is past its next update", () => {
    const stale = alert("old", "warning", { next_update_at: "2026-12-01T00:00:00Z" });
    expect(shown(alert("new", "watch"), stale)).toBe("old");
  });

  it("is a real alert before any drill, whatever their levels and times", () => {
    const drill = (id: string, level: string) => alert(id, level, { drill: true });
    expect(shown(drill("drill", "watch"), alert("real", "evacuate"))).toBe("real");
    expect(shown(drill("drill", "return"), alert("real", "warning"))).toBe("real");
    expect(shown(drill("drill", "evacuate"), alert("real", "watch"))).toBe("real");
    expect(shown(alert("real", "watch"), drill("drill", "evacuate"))).toBe("real");
  });

  it("among drills, the most severe", () => {
    const drill = { drill: true };
    expect(shown(alert("new", "watch", drill), alert("old", "warning", drill))).toBe("old");
  });
});

describe("the release a tambon's arrival time is counted from", () => {
  const release = (id: string, gatesOpenAt: string, drill = false) =>
    toPublicAlert({
      ...row,
      alert_id: id,
      drill,
      details: { kind: "dam_release", damCode: "D", gatesOpenAt },
    })!;
  const real = release("real", "2026-12-20T01:00:00Z");
  const drill = release("drill", "2026-12-20T05:00:00Z", true);
  const at = (...alerts: (typeof real)[]) =>
    damReleaseAt({ generatedAt: "", inService: true, alerts }, "D", "940101");

  it("is the real one, however new a drill beside it is", () => {
    expect(at(drill, real)).toBe(real.release!.gatesOpenAt);
  });

  it("is a drill's only when there is no real one, and nothing without either", () => {
    expect(at(drill)).toBe(drill.release!.gatesOpenAt);
    expect(at()).toBeNull();
  });
});
