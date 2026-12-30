/**
 * SHADOW ONLY. Nothing in production imports this, and it changes no rule, no SQL and no dispatch.
 *
 * It says what a Malaysian observation would add to a Thai automatic candidate that is ALREADY
 * eligible on Thai readings alone: "positive" or "neutral". There is no third answer by design.
 * It cannot make a candidate eligible, lower a threshold, raise a level, widen an area, delay,
 * hold, cancel or return anything, and a missing Malaysian reading is just "neutral".
 *
 * The acceptance gate for any real use is in docs/malaysia-live-map-friday-handoff.md.
 */
import { crossBorderReview, type ThaiGolok } from "@/lib/malaysia-confidence";
import type { MalaysiaObservation } from "@/lib/malaysia-live";

/** A candidate the existing Thai rule has produced by itself. */
export type EligibleGolokCandidate = {
  gaugeCode: string;
  zoneId: string;
  eligible: boolean;
};

export type CandidateEvidence = "positive" | "neutral";

export function candidateEvidence(
  candidate: EligibleGolokCandidate,
  thai: ThaiGolok | null,
  observation: MalaysiaObservation | null,
  now: number,
): CandidateEvidence {
  // Exact gauge and zone only. Perlis and Kedah have no verified matching catchment.
  if (
    candidate.eligible !== true ||
    candidate.gaugeCode !== "X.119A" ||
    !thai ||
    candidate.zoneId !== thai.zoneId ||
    !observation ||
    observation.region !== "kelantan"
  )
    return "neutral";
  const review = crossBorderReview(
    "kelantan",
    thai,
    { reading: observation, thresholdsMatch: observation.thresholdsMatch },
    now,
  );
  return review.status === "supportsReview" ? "positive" : "neutral";
}
