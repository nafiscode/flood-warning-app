import { describe, it, expect } from "vitest";
import en from "@/messages/en.json";
import th from "@/messages/th.json";
import ms from "@/messages/ms.json";
import { homeMessages, mapMessages } from "@/lib/messages";
describe("gauge review provider namespaces", () => {
  for (const messages of [en, th, ms]) {
    it("ships alert and gauge model evidence to the actual page providers", () => {
      expect(homeMessages(messages)).toHaveProperty("autoGaugeEvidence.gaugeCaution");
      expect(mapMessages(messages)).toHaveProperty("autoGaugeEvidence.gaugeCaution");
      expect(mapMessages(messages)).toHaveProperty("gaugeRain.cloud");
      expect(mapMessages(messages)).toHaveProperty("gaugeRain.contributionNote");
    });
  }
});
