import { describe, expect, it } from "vitest";
import th from "@/messages/th.json";
import { homeMessages } from "@/lib/messages";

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
});
