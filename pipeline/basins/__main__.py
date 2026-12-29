"""Command line: `uv run python -m basins <command>` from the pipeline folder.

Commands
  gauges            every reporting river gauge: its river, the land draining past it, where its
                    water goes and the tambons it crosses on the way. Writes gauges.csv + report.md
  one <CODE>        the same for one gauge, printed, nothing written
  basin <mouth>     the land draining to a mouth in config.yaml, and the tambons an alert there
                    should be drafted for. Writes <mouth>.geojson and prints the table
  ridge <CODE>      is the river next door really a separate basin? The highest ground between
  zone <mouth>      the SQL seed for a warning zone over that basin (printed, or --write)
  areas             each gauge's proposed warning area, its own tambon plus downstream: writes
                    supabase/seed/66_gauge_tambons.sql, basins/areas.md and out/basins/areas/.
                    Needs out/basins/zones.json (node scripts/export-gauge-zones.mjs)

Why this module exists: on 4 Dec 2026 X.73 was armed on a warning zone drawn as a district
outline. The flow network says the water at X.73 leaves that district after 1.3 km and reaches
Narathiwat city 24 km downstream, which the zone did not warn. A zone is a hydrological object and
has to be measured as one.

Nothing here publishes anything and nothing here sets a level (safety rule 2): it proposes who an
alert should be drafted for, and an admin still decides. See METHODS.md for what the method can
and cannot say - in particular that contributing area is not discharge, and that none of this
gives a travel time.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

import numpy as np
import yaml

from ingest_thaiwater.settings import PIPELINE_DIR, data_dir
from thresholds import basins as tb_basins

from . import areas as areas_mod
from . import flow, pick, report as report_mod
from . import seed as seed_mod

log = logging.getLogger("basins")
CONFIG_PATH = Path(__file__).with_name("config.yaml")
CELL_M = 30.0


def load_config(path: Path = CONFIG_PATH) -> dict:
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def output_dir(cfg: dict) -> Path:
    root = (PIPELINE_DIR / str(cfg["output_dir"])).resolve()
    if not root.is_relative_to(PIPELINE_DIR):
        raise ValueError("output_dir must be inside pipeline/.")
    root.mkdir(parents=True, exist_ok=True)
    return root


def path_of(cfg: dict, key: str) -> Path:
    return PIPELINE_DIR / str(cfg[key])


def stations(cfg: dict):
    import pandas as pd

    s = pd.read_csv(data_dir() / "stations.csv")
    g = cfg["gauges"]
    use = s[(s["wl_reporting"] == True) & (s["in_bbox"] == True)  # noqa: E712
            & s["lat"].notna() & s["lon"].notna()
            & s["province_code"].isin([int(p) for p in g["provinces"]])].copy()
    return use.sort_values("old_code")


class Grids:
    """The rasters, read once. The DEM and the tambon grid are only read when something asks."""

    def __init__(self, cfg: dict):
        self.cfg = cfg
        log.info("reading the flow grids")
        self.pointer, self.accum, self.transform, self.crs = flow.read_grids(
            path_of(cfg, "pointer"), path_of(cfg, "accumulation"))
        self.cell_km2 = flow.cell_area_km2(CELL_M)
        self._dem = None
        self._tam = None
        self._named = None

    @property
    def dem(self):
        if self._dem is None:
            log.info("reading the unburned DEM")
            self._dem = flow.read_dem(path_of(self.cfg, "dem_raw"))
        return self._dem

    @property
    def tambons(self):
        if self._tam is None:
            log.info("rasterising the tambon outlines (cached after the first run)")
            self._tam = pick.tambon_grid(self.transform, self.crs, self.pointer.shape,
                                         output_dir(self.cfg) / "tambon_grid.tif")
        return self._tam

    @property
    def named_water(self):
        """OSM's named waterways, for saying what the water at an outlet is called."""
        if self._named is None:
            import shapely
            from shapely.strtree import STRtree

            byname: dict[str, list] = {}
            for p in sorted(path_of(self.cfg, "osm_waterways").glob("waterways_*.json")):
                for e in json.load(open(p, encoding="utf-8")).get("elements", []):
                    nm = (e.get("tags") or {}).get("name")
                    g = e.get("geometry")
                    if nm and g and len(g) > 1:
                        byname.setdefault(nm, []).append(
                            shapely.LineString([(q["lon"], q["lat"]) for q in g]))
            items = [(nm, shapely.unary_union(ls)) for nm, ls in byname.items()]
            self._named = (items, STRtree([i[1] for i in items]))
        return self._named

    def water_called(self, lon: float, lat: float, within_deg: float = 0.03):
        """The nearest named waterway to a point, and how far away it is in km."""
        import shapely
        import shapely.ops
        from pyproj import Geod

        items, tree = self.named_water
        pt = shapely.Point(lon, lat)
        best, bd = None, None
        for j in tree.query(pt.buffer(within_deg)):
            d = items[j][1].distance(pt)
            if bd is None or d < bd:
                best, bd = items[j], d
        if best is None:
            return None, None
        near = shapely.ops.nearest_points(best[1], pt)[0]
        km = Geod(ellps="WGS84").inv(lon, lat, near.x, near.y)[2] / 1000.0
        return best[0], km


def trace_gauge(g: Grids, code: str, lon: float, lat: float, cfg: dict) -> dict:
    """One gauge: snap it to its channel, walk its water to the sea, and list the tambons it
    crosses in order."""
    r, c = flow.to_cell(g.transform, g.crs, lon, lat)
    s = flow.snap_gauge(g.accum, r, c, int(cfg["snap_cells"]), float(cfg["snap_main_frac"]),
                        int(cfg["snap_min_cells"]))
    sr, sc, moved = s["row"], s["col"], s["moved_cells"]
    path = flow.downstream(g.pointer, sr, sc, CELL_M)
    rows = [p[0] for p in path]
    cols = [p[1] for p in path]
    km = [p[2] for p in path]
    lo, la = flow.to_lonlat(g.transform, g.crs, rows, cols)

    grid, tams = g.tambons
    seq, first = [], {}
    for i in range(len(path)):
        idx = int(grid[rows[i], cols[i]])
        code6 = tams[idx - 1]["code"] if idx > 0 else None
        if code6 and (not seq or seq[-1] != code6):
            seq.append(code6)
        if code6 and code6 not in first:
            first[code6] = {"code": code6, "name_th": tams[idx - 1]["name_th"], "km": km[i]}
    end_name, end_km = g.water_called(lo[-1], la[-1])
    return {
        "code": code, "lon": lon, "lat": lat, "snap_m": moved * CELL_M,
        "snap_how": s["how"], "snap_doubtful": moved * CELL_M > float(cfg["snap_warn_m"]),
        "at_listed_km2": s["at_listed_cells"] * g.cell_km2,
        "row": sr, "col": sc,
        "drains_km2": float(g.accum[sr, sc]) * g.cell_km2,
        "path_km": km[-1], "cells": len(path),
        "end": (lo[-1], la[-1]),
        "end_km2": float(g.accum[rows[-1], cols[-1]]) * g.cell_km2,
        "end_water": end_name, "end_water_km": end_km,
        "tambons": first, "order": seq, "rows": rows, "cols": cols, "km": km,
    }


def basin_at(g: Grids, lon: float, lat: float, snap_cells: int) -> dict:
    """The land draining to a point: its mask, its area, its outline and its tambon shares."""
    r, c = flow.to_cell(g.transform, g.crs, lon, lat)
    sr, sc, moved = flow.snap(g.accum, r, c, snap_cells)
    mask = tb_basins.upstream(g.pointer, sr, sc)
    grid, tams = g.tambons
    return {
        "lon": lon, "lat": lat, "snap_m": moved * CELL_M,
        "cells": int(mask.sum()), "km2": int(mask.sum()) * g.cell_km2,
        "drains_km2": float(g.accum[sr, sc]) * g.cell_km2,
        "mask": mask, "shares": pick.shares(mask, grid, tams),
        "geometry": tb_basins.outline(mask, g.transform, str(g.crs)),
    }


# --------------------------------------------------------------------------- commands

def thresholds_points() -> dict[str, dict]:
    """The hand-checked gauge points thresholds/config.yaml carries, for the gauges it names.

    They are not always ThaiWater's: X.77's config point is 21 km from the position ThaiWater
    lists for station 1095877. The zones built in October used these, so a disagreement is worth
    reporting rather than silently taking a side on.
    """
    with open(PIPELINE_DIR / "thresholds" / "config.yaml", encoding="utf-8") as f:
        tc = yaml.safe_load(f)
    out = {}
    for z in (tc.get("zones") or {}).values():
        for slot in ("key", "upstream"):
            d = z.get(slot)
            if isinstance(d, dict) and d.get("point") and d.get("code"):
                out[d["code"]] = {"point": d["point"], "place": d.get("place", "")}
    return out


def cmd_gauges(cfg: dict) -> int:
    from pyproj import Geod

    g = Grids(cfg)
    out = output_dir(cfg)
    rows = []
    st = stations(cfg)
    cpts = thresholds_points()
    geod = Geod(ellps="WGS84")
    for s in st.itertuples():
        t = trace_gauge(g, s.old_code, float(s.lon), float(s.lat), cfg)
        t["river_name"] = None if not isinstance(s.river_name, str) else s.river_name
        t["amphoe"] = s.amphoe_en
        t["province"] = s.province_en
        cp = cpts.get(s.old_code)
        if cp:
            t["config_point"] = cp["point"]
            t["config_place"] = cp["place"]
            t["config_km"] = geod.inv(float(s.lon), float(s.lat),
                                      cp["point"][0], cp["point"][1])[2] / 1000.0
        else:
            t["config_point"] = t["config_place"] = t["config_km"] = None
        rows.append(t)
        log.info("%-9s %7.0f km2  %6.1f km  -> %s", s.old_code, t["drains_km2"], t["path_km"],
                 t["end_water"] or "(unnamed)")
    report_mod.write_gauges(rows, cfg, out)
    print(f"\n{len(rows)} gauges -> {out / 'gauges.csv'} and {out / 'report.md'}")
    return 0


def cmd_one(cfg: dict, code: str) -> int:
    g = Grids(cfg)
    st = stations(cfg)
    row = st[st.old_code == code]
    if row.empty:
        print(f"{code}: not a reporting river gauge in stations.csv")
        return 1
    row = row.iloc[0]
    t = trace_gauge(g, code, float(row.lon), float(row.lat), cfg)
    print(report_mod.one_gauge(t, row))
    return 0


def cmd_basin(cfg: dict, key: str) -> int:
    m = cfg["mouths"].get(key)
    if not m:
        print(f"unknown mouth '{key}'. config.yaml has: {', '.join(cfg['mouths'])}")
        return 1
    g = Grids(cfg)
    out = output_dir(cfg)
    b = basin_at(g, m["point"][0], m["point"][1], int(cfg["mouth_snap_cells"]))

    on_path: set[str] = set()
    for code in m.get("gauges") or []:
        st = stations(cfg)
        row = st[st.old_code == code]
        if row.empty:
            continue
        row = row.iloc[0]
        t = trace_gauge(g, code, float(row.lon), float(row.lat), cfg)
        on_path |= set(t["tambons"])

    a = cfg["alert_tambons"]
    prone = pick.flood_prone(path_of(cfg, "hazard_csv"))
    chosen = pick.choose(b["shares"], prone, on_path if a.get("include_on_path") else set(),
                         float(a["min_share"]), float(a["min_flood_prone_km2"]))
    print(report_mod.basin_table(key, m, b, chosen))

    geo = out / f"{key}.geojson"
    geo.write_text(json.dumps({"type": "FeatureCollection", "features": [{
        "type": "Feature", "geometry": b["geometry"],
        "properties": {"mouth": key, "km2": round(b["km2"]),
                       "tambons": sorted(c for c, v in chosen.items() if v["keep"])}}]}),
        encoding="utf-8")
    (out / f"{key}_tambons.json").write_text(json.dumps(
        {c: {k: v for k, v in d.items() if k != "cells"} for c, d in sorted(chosen.items())},
        ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\noutline -> {geo}\ntambons -> {out / (key + '_tambons.json')}")
    return 0


def cmd_ridge(cfg: dict, code: str) -> int:
    pair = next((d for d in cfg.get("divides") or [] if d["gauge"] == code), None)
    if not pair:
        print(f"no divide pair for {code} in config.yaml `divides`")
        return 1
    g = Grids(cfg)
    st = stations(cfg)
    row = st[st.old_code == code].iloc[0]
    t = trace_gauge(g, code, float(row.lon), float(row.lat), cfg)
    z = flow.valley_floor(g.dem, t["rows"], t["cols"])
    climb, where = flow.worst_climb(z)
    ridge = flow.ridge_between(g.dem, g.transform, g.crs, (t["lon"], t["lat"]),
                               tuple(pair["against"]))
    print(report_mod.ridge_text(code, pair, t, z, climb, t["km"][where], ridge))
    return 0


def cmd_zone(cfg: dict, key: str, write: bool) -> int:
    m = cfg["mouths"].get(key)
    if not m:
        print(f"unknown mouth '{key}'")
        return 1
    g = Grids(cfg)
    b = basin_at(g, m["point"][0], m["point"][1], int(cfg["mouth_snap_cells"]))
    on_path: set[str] = set()
    st = stations(cfg)
    for code in m.get("gauges") or []:
        row = st[st.old_code == code]
        if row.empty:
            continue
        row = row.iloc[0]
        t = trace_gauge(g, code, float(row.lon), float(row.lat), cfg)
        on_path |= set(t["tambons"])
    a = cfg["alert_tambons"]
    prone = pick.flood_prone(path_of(cfg, "hazard_csv"))
    chosen = pick.choose(b["shares"], prone, on_path if a.get("include_on_path") else set(),
                         float(a["min_share"]), float(a["min_flood_prone_km2"]))
    sql = seed_mod.zone_sql(key, m, b, chosen, cfg)
    if write:
        dst = PIPELINE_DIR.parent / "supabase" / "seed" / f"{seed_mod.SEED_NO[key]}_{key}_zone.sql"
        dst.write_text(sql, encoding="utf-8")
        print(f"written to {dst}")
    else:
        print(sql)
    return 0


def cmd_areas(cfg: dict) -> int:
    out = output_dir(cfg)
    zones_path = out / "zones.json"
    missing = areas_mod.missing_input(cfg, zones_path)
    if missing:
        print(f"missing {missing.name} ({missing}). Nothing written.")
        return 1
    zones = json.load(open(zones_path, encoding="utf-8"))
    g = Grids(cfg)
    results = areas_mod.build(g, zones, cfg)
    seed_path = PIPELINE_DIR.parent / "supabase" / "seed" / areas_mod.SEED_NAME
    report_path = Path(__file__).with_name("areas.md")
    areas_mod.write(zones, results, g.tambons[1], out, seed_path, report_path)
    for r in results:
        print(f"{r['code']:9s} " + (f"{len(r['area'])} tambons" if r["area"] else f"no list: {r['why']}"))
    print(f"\n{seed_path}\n{report_path}")
    return 0


def main(argv=None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    p = argparse.ArgumentParser(prog="basins", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("gauges")
    one = sub.add_parser("one"); one.add_argument("code")
    bas = sub.add_parser("basin"); bas.add_argument("mouth")
    rid = sub.add_parser("ridge"); rid.add_argument("code")
    zon = sub.add_parser("zone"); zon.add_argument("mouth"); zon.add_argument("--write", action="store_true")
    sub.add_parser("areas")
    args = p.parse_args(argv)
    cfg = load_config()
    if args.cmd == "gauges":
        return cmd_gauges(cfg)
    if args.cmd == "one":
        return cmd_one(cfg, args.code)
    if args.cmd == "basin":
        return cmd_basin(cfg, args.mouth)
    if args.cmd == "ridge":
        return cmd_ridge(cfg, args.code)
    if args.cmd == "zone":
        return cmd_zone(cfg, args.mouth, args.write)
    if args.cmd == "areas":
        return cmd_areas(cfg)
    return 1


if __name__ == "__main__":
    sys.exit(main())
