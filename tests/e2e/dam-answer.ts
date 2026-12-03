/**
 * The public dam answer the browser tests hand to the app, so no test depends on what a
 * database happens to hold.
 *
 * It lived in dam.spec.ts until 3 Dec 2026, when map-console.spec.ts needed it too. CI builds
 * its database from the seed, and the seed carries the five reservoirs but not one reading of
 * them - so `damFigures` quite rightly drew no detail at all (it never says 'all normal' about
 * reservoirs nobody has heard from, safety rule 10) and four console tests were looking for a
 * readout the app was right to withhold.
 *
 * A spec cannot import another spec - that would register its tests a second time - so the
 * answer lives in a module of its own.
 */

/** The tambon the dam's arrivals are measured to: Bana, 128 river km below Bang Lang. */
export const BANA = {
  code: "940104",
  nameTh: "บานา",
  nameEn: "Bana",
  districtCode: "9401",
  districtNameTh: "เมืองปัตตานี",
  districtNameEn: "Mueang Pattani",
  provinceCode: "94",
  provinceNameTh: "ปัตตานี",
  provinceNameEn: "Pattani",
  lat: 6.87821,
  lon: 101.27191,
  from: "list",
};

const line = (coords: number[][]) => ({ type: "LineString", coordinates: coords });

/**
 * A fortnight behind the figures, for the charts. A releasing one rises for a week and then puts
 * water over the spillway; a quiet one sits where the real dam sat.
 */
function fortnight(grade: "quiet" | "watchful" | "releasing") {
  const shape =
    grade === "releasing"
      ? [46, 47, 61, 78, 103, 131, 149, 157, 344, 563, 788]
      : [46, 47, 46, 44, 45, 46, 46, 47, 46, 47, 46];
  const spill =
    grade === "releasing" ? [0, 0, 0, 0, 0, 0, 0, 0, 198, 421, 648] : shape.map(() => 0);
  const start = Date.now() - (shape.length - 1) * 86_400_000;
  return shape.map((cms, i) => ({
    day: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    hours: 24,
    releasedMeanCms: cms - spill[i]!,
    spilledMeanCms: spill[i],
    outflowMeanCms: cms,
    outflowMcm: Math.round(((cms * 86400) / 1_000_000) * 100) / 100,
    spilledMcm: Math.round(((spill[i]! * 86400) / 1_000_000) * 100) / 100,
    // The reservoir behind those releases: flat on a quiet fortnight, filling before a spill.
    storageEndMcm: grade === "quiet" ? 745 : 1180 + i * 28,
    levelEndM: null,
  }));
}

export function damAnswer(grade: "quiet" | "watchful" | "releasing") {
  return {
    dams: [
      {
        code: "bang_lang",
        name: { th: "เขื่อนบางลาง", en: "Bang Lang Dam" },
        river: { th: "แม่น้ำปัตตานี", en: "Pattani River" },
        operator: "EGAT",
        // EGAT publishes hourly; the RID's five reservoirs (14 Oct 2026) publish once a day.
        feed: "hourly",
        point: { type: "Point", coordinates: [101.2721, 6.1551] },
        spillwayPoint: { type: "Point", coordinates: [101.2764, 6.1501] },
        outletPoint: { type: "Point", coordinates: [101.273, 6.1536] },
        reservoir: null,
        storageMaxMcm: 1589.8,
        storageNormalMcm: 1454.4,
        geometrySource: "osm",
        geometryNote: { source: "osm", spillway_channel_mapped: false, mapped_tributaries: 10 },
        reaches: [
          {
            kind: "main",
            seq: 0,
            name: {},
            kmFromDam: 0,
            lengthKm: 134.3,
            line: line([
              [101.27, 6.15],
              [101.24, 6.9],
            ]),
          },
        ],
        tambons: [{ code: "940104", via: "main", kmFromDam: 128 }],
        signal: {
          observedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
          fetchedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
          storageMcm: grade === "quiet" ? 745 : 1504,
          percentFull: grade === "quiet" ? 46.9 : 94.6,
          levelM: 99.5,
          inflowCms: 100,
          releasedCms: grade === "releasing" ? 140 : 100,
          spilledCms: grade === "releasing" ? 648 : 0,
          outflowCms: grade === "releasing" ? 788 : 100,
          riseMcmPerH: 0,
          riseWindowH: 6,
          grade,
          reasons: grade === "releasing" ? ["spilling", "above_turbines"] : [],
          awaiting: [],
          readings: 10,
          stale: false,
          confirmedOver: 2,
        },
        /*
         * The day behind that hour. A releasing day passes about 69 million m3 downstream; a
         * quiet one about 4, which is the day that was really there on 11 Oct 2026.
         */
        days: fortnight(grade),
        /*
         * The arrival ranges S7 measured at the gauges (12 Oct 2026): hours after the gates open,
         * never a time. Bana is 128 river km down, which is half a day to two days of water.
         */
        arrivals: [
          {
            tambon: BANA.code,
            via: "main",
            kmFromDam: 128,
            warnFromH: 12.8,
            earliestH: 16,
            latestH: 44,
            peakEarliestH: 45,
            peakLatestH: 90,
            source: "gauges-2026-10",
          },
        ],
        daily: {
          windowH: 24,
          until: new Date(Date.now() - 3 * 3_600_000).toISOString(),
          inflowHours: 24,
          inflowMeanCms: grade === "releasing" ? 742 : 51.5,
          inflowMcm: grade === "releasing" ? 64.1 : 4.45,
          outflowHours: 24,
          outflowMeanCms: grade === "releasing" ? 799 : 46.1,
          outflowMcm: grade === "releasing" ? 69.0 : 3.98,
          spilledMcm: grade === "releasing" ? 56.1 : 0,
        },
      },
    ],
  };
}
