"use client";

import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { hazardSourceUrl, tilesBase, type TileManifest } from "@/lib/hazard-layer";
import { riverSourceUrl } from "@/lib/river-layer";
import type { Area, AreaDirectory } from "@/lib/area";
import { DAM_URL, DAM_ZONE_URL, type DamData, type DamZoneData } from "@/lib/dam";
import { REPORTS_NEAR_URL, type ReportsNear } from "@/lib/flood-reports";
import type { Hazard } from "@/lib/hazards";
import { MALAYSIA_LIVE_URL, MALAYSIA_POLL_MS, type MalaysiaLiveData } from "@/lib/malaysia-live";
import { readFocus, readLit } from "@/lib/map-focus";
import type { MapData } from "@/lib/map-data";
import { useOnPhone, useStored } from "@/lib/phone-store";
import { publicCoverageRows, type CoverageRow, type PublicCoverageRow } from "@/lib/coverage";
import { SEA_URL, type SeaData } from "@/lib/sea";
import { SOS_PULSE_POLL_MS, SOS_PULSE_URL, freshPulseRows, type SosPulse } from "@/lib/sos-pulse";
import { satelliteUrl, type SatelliteFlood, type SatelliteWindow } from "@/lib/satellite-flood";
import {
  useFetched,
  useLiveGauges,
  useLivePolled,
  useMyPlaces,
  useMyRole,
  useNow,
  usePublicStatus,
} from "@/lib/use-public";
import { DashboardView } from "./DashboardView";

const NO_POINTS: MalaysiaLiveData["points"] = [];

/**
 * The live map dashboard: the same public, edge-cached answers for everyone (alert status, map
 * data, hazards, area names). The one personal thing is the person's own places, asked for with
 * their session only when this browser holds one (/api/me/places, never cached, never public);
 * they are drawn on the map for them alone.
 */
export function Dashboard({
  transparency,
  malaysia = false,
}: {
  transparency: boolean;
  /** The Malaysian river layer is switched on for this deployment (lib/features.ts). */
  malaysia?: boolean;
}) {
  const ready = useOnPhone();
  // Off until the person switches it on, and nothing is asked for before then.
  const [malaysiaOn, setMalaysiaOn] = useState(false);
  const foreign = useLivePolled<MalaysiaLiveData>(
    malaysia && malaysiaOn ? MALAYSIA_LIVE_URL : null,
    MALAYSIA_POLL_MS,
  );
  /*
   * "?dam=bang_lang" from the home screen's button: the map opens with that dam's whole report
   * and travels to it. Read here rather than on the server so the page stays prerendered and is
   * still served from the cache when the phone is offline (safety rule 7); the page wraps this
   * component in a Suspense boundary, which is what keeps that true.
   */
  const query = useSearchParams();
  const openDam = query.get("dam");
  /*
   * "?reports=950101&at=6.54,101.28" from the home screen's "flood reported near you": the map
   * opens on the current situation, on that tambon. The point is the tambon's own, never a
   * report's (safety rule 6). With "&near=1", from one's own report card: the map goes in close
   * on the centre of that report's hexagon and marks it.
   */
  const at = (query.get("at") ?? "").split(",").map(Number);
  const reportsTambon = query.get("reports");
  const openReports =
    reportsTambon && /^\d{6}$/.test(reportsTambon) && at.length === 2 && at.every(Number.isFinite)
      ? { tambon: reportsTambon, lat: at[0]!, lon: at[1]!, near: query.get("near") === "1" }
      : null;
  // "?focus=gauges" from a tile on the home screen: the map opens on that feature (lib/map-focus.ts).
  const openFocus = readFocus(query.get("focus"));
  /*
   * "&lit=rising" with it, from the monitoring card's "see these stations on the map": the rivers
   * that have risen in the last three hours light up, and the frame holds them and the reader's
   * own area together (the owner, 19 Nov 2026).
   */
  const openLit = readLit(query.get("lit"));
  const reports = useFetched<ReportsNear>(REPORTS_NEAR_URL);
  const { status, checkedAt, failed } = usePublicStatus();
  const hazards = useFetched<{ hazards: Hazard[] }>("/api/public/hazards");
  const directory = useFetched<AreaDirectory>("/api/geo/areas");
  const data = useFetched<MapData>("/api/public/map");
  // The river gauges, asked for again every five minutes while the map is open (A8 item 4): the
  // database reads ThaiWater every 15 minutes, so the map keeps up without a reload.
  const live = useLiveGauges("/api/public/gauges");
  const mapData = useMemo(
    () => (data.data && live.data ? { ...data.data, gauges: live.data.gauges } : data.data),
    [data.data, live.data],
  );
  // The dam, the reservoir and the path released water takes: public, edge-cached, and asked
  // for in every view because the river is always drawn (spec section 15).
  const dam = useFetched<DamData>(DAM_URL);
  // The zone's outlines are heavy, so they come in their own request and only here, on the map.
  const damZone = useFetched<DamZoneData>(DAM_ZONE_URL);
  const damsWithZones = useMemo(() => {
    const dams = dam.data?.dams ?? null;
    const zones = damZone.data?.zones ?? [];
    if (!dams || zones.length === 0) return dams;
    return dams.map((d) => ({ ...d, zones: zones.filter((z) => z.dam === d.code) }));
  }, [dam.data, damZone.data]);
  // The flood-hazard classes: the tile bucket's manifest names the current file (lib/hazard-layer.ts).
  const tiles = tilesBase();
  const manifest = useFetched<TileManifest>(tiles ? `${tiles}/manifest.json` : null);
  // Flood seen by satellite (GISTDA): asked for only once someone switches it on, and again
  // when they change how far back to look (lib/satellite-flood.ts).
  const [satelliteDays, setSatelliteDays] = useState<SatelliteWindow | null>(null);
  const satellite = useFetched<SatelliteFlood>(satelliteDays ? satelliteUrl(satelliteDays) : null);
  // The sea off the coast (lib/sea.ts): small, the same for everyone and kept at the edge for
  // half an hour, so it is asked for with the map, like the dam.
  const sea = useFetched<SeaData>(SEA_URL);
  const me = useMyPlaces();
  // The responsibility map (spec 2, 9). A verified team or an admin reads the full per-tambon
  // rows with their own tambons marked (RLS, safety rule 5). Everyone else reads the public cut -
  // covered or not, nothing more (decision 27 Nov) - which is background: it waits for the page to
  // be quiet and is never asked for unless the switch is wanted. The switch appears only once
  // either has come back, and is off to begin with.
  const role = useMyRole();
  const canSeeCoverage = role === "authority" || role === "admin" || role === "super_admin";
  const coverage = useFetched<{ rows: CoverageRow[] }>(canSeeCoverage ? "/api/geo/coverage" : null);
  const publicCoverage = useFetched<{ rows: PublicCoverageRow[] }>(
    canSeeCoverage ? null : "/api/public/team-coverage",
    { afterIdle: true },
  );
  const coverageRows = useMemo(
    () =>
      canSeeCoverage
        ? (coverage.data?.rows ?? null)
        : publicCoverage.data
          ? publicCoverageRows(publicCoverage.data.rows)
          : null,
    [canSeeCoverage, coverage.data, publicCoverage.data],
  );
  // Where the person said they are on the home screen: their saved home first, else the area
  // they chose on this phone. The map opens there (the owner's note, 9 Oct).
  const chosen = useStored<Area>("area");
  const area = me?.signedIn && me.home ? me.home : chosen;
  const now = useNow();
  // Where a request for rescue is waiting and no team has taken it (owner, 27 Nov 2026): asked
  // for again every minute while the map is open and in front. A copy older than five minutes is
  // dropped, so a signal that has probably been answered is not left lit (lib/sos-pulse.ts).
  const pulse = useLivePolled<SosPulse>(SOS_PULSE_URL, SOS_PULSE_POLL_MS);
  const sosPulse = useMemo(
    () => freshPulseRows(pulse.data, pulse.askedAt, now),
    [pulse.data, pulse.askedAt, now],
  );
  return (
    <DashboardView
      /*
       * The only map that plays the opening flight (the owner, 4 Dec 2026). This is the
       * public map at /[locale]/map; the same view is also shown in /admin/preview/[role]
       * and /dev/map, and there nine seconds of camera work only hides what is being
       * looked at. The console's own maps never come through here at all.
       */
      intro
      status={status}
      checkedAt={checkedAt}
      failed={failed}
      dataServedAt={data.servedAt}
      hazards={hazards.data?.hazards ?? null}
      hazardsState={hazards.state}
      directory={directory.data}
      directoryState={directory.state}
      data={mapData}
      gaugesAskedAt={live.askedAt}
      dataState={data.state}
      dams={damsWithZones}
      hazardTiles={hazardSourceUrl(tiles, manifest.data)}
      riverTiles={riverSourceUrl(tiles, manifest.data)}
      coverage={coverageRows}
      sosPulse={sosPulse}
      satelliteDays={satelliteDays}
      onSatelliteDays={setSatelliteDays}
      satellite={satellite.data}
      satelliteLoad={satellite.state}
      me={me}
      area={area}
      now={now}
      transparency={transparency}
      malaysia={
        malaysia
          ? {
              points: foreign.data?.points ?? NO_POINTS,
              answered: foreign.askedAt > 0,
              on: malaysiaOn,
              onToggle: setMalaysiaOn,
            }
          : undefined
      }
      openDam={openDam}
      openReports={openReports}
      openFocus={openFocus}
      openLit={openLit}
      sea={sea.data}
      seaLoad={sea.state}
      reports={reports.data?.tambons ?? null}
      userAgent={ready ? navigator.userAgent : ""}
    />
  );
}
