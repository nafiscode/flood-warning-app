"""Each river gauge's warning area: its own tambon plus the tambons its water passes through
downstream (the owner, 24 Dec 2026). Nothing beside the path, nothing upstream, no hazard raster;
anything else is added by hand as "manual" in config.yaml.

A list is a proposal. The alarm uses it only after an admin marks it reviewed; until then the
gauge's area is its whole warning zone (METHODS.md, "Each gauge's warning area").
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from ingest_thaiwater.settings import PIPELINE_DIR

from . import flow

CELL_M = 30.0
SEED_NAME = "66_gauge_tambons.sql"
MOUTH_KM = 1.0       # a path ending this close to a mouth, or to the sea, has arrived
BESIDE_CELLS = 5     # 150 m: a zone tambon this near the line, not added, is named in the report


def path_cells(pointer: np.ndarray, gauge_rc: tuple[int, int],
               end_rc: tuple[int, int]) -> list[tuple[int, int]]:
    """The cells the water follows from the gauge cell (first) down the flow pointer to `end_rc`."""
    out = []
    for r, c, _ in flow.downstream(pointer, gauge_rc[0], gauge_rc[1], CELL_M):
        out.append((r, c))
        if (r, c) == tuple(end_rc):
            return out
    raise ValueError(f"the water from {gauge_rc} never reaches {end_rc}")


def pick_area(own: str, path_km: dict[str, float], manual: dict[str, str],
              min_path_km: float) -> dict[str, str]:
    """Tambon code -> reason ('path' or 'manual'). Nothing else is ever added. A manual entry that
    repeats a path tambon leaves it 'path': a list needs a path row before it can be reviewed."""
    area = {c: "manual" for c in manual}
    area.update({c: "path" for c, km in path_km.items() if km >= min_path_km})
    area[own] = "path"
    return dict(sorted(area.items()))


def length_by_tambon(cells, grid: np.ndarray, tams: list[dict]) -> tuple[dict[str, float], float]:
    """km of the traced line inside each tambon, and km inside none. Each step between two cells
    is split half and half between them."""
    km: dict[str, float] = {}
    outside = 0.0
    for a, b in zip(cells, cells[1:]):
        half = CELL_M * math.dist(a, b) / 2000.0
        for r, c in (a, b):
            i = int(grid[r, c])
            if i:
                code = tams[i - 1]["code"]
                km[code] = km.get(code, 0.0) + half
            else:
                outside += half
    return km, outside


def own_tambon(tams: list[dict], lon: float, lat: float) -> str | None:
    """The tambon whose outline holds the gauge's point."""
    import shapely

    pt = shapely.Point(lon, lat)
    return next((t["code"] for t in tams if t["geometry"].covers(pt)), None)


def beside(cells, grid: np.ndarray, tams: list[dict]) -> set[str]:
    """Tambons with any cell within BESIDE_CELLS of the line."""
    n = BESIDE_CELLS
    near: set[int] = set()
    for r, c in cells:
        near.update(np.unique(grid[max(0, r - n):r + n + 1, max(0, c - n):c + n + 1]).tolist())
    return {tams[i - 1]["code"] for i in near if i}


def at_sea(dem: np.ndarray, grid: np.ndarray, r: int, c: int) -> bool:
    """Is there open water within MOUTH_KM: ground in no tambon, at sea level or without a height?
    A pit inland lies in a tambon, and land across the border stands above sea level."""
    n = round(MOUTH_KM * 1000 / CELL_M)
    window = (slice(max(0, r - n), r + n + 1), slice(max(0, c - n), c + n + 1))
    return bool(((grid[window] == 0) & ~(dem[window] > 0)).any())


def mouth_distance(mouths: dict, basin: str, lon: float, lat: float):
    """(km to the zone's configured mouth, or to the nearest one if it has none; its name; whether
    any configured mouth is within MOUTH_KM)."""
    from pyproj import Geod

    geod = Geod(ellps="WGS84")
    far = [(geod.inv(lon, lat, *m["point"])[2] / 1000.0, m) for m in mouths.values()]
    if not far:
        return None, None, False
    own = [x for x in far if x[1].get("zone") == basin]
    km, m = min(own or far, key=lambda x: x[0])
    return km, m["name"]["en"], min(x[0] for x in far) <= MOUTH_KM


def _one(g, basin: str, zone_codes: set[str], gauge: dict, manual: dict, cfg: dict) -> dict:
    from .__main__ import trace_gauge

    code, lon, lat = gauge["code"], float(gauge["lon"]), float(gauge["lat"])
    out = {"basin": basin, "code": code, "armed": bool(gauge["armed"]), "area": None, "why": None,
           "own": own_tambon(g.tambons[1], lon, lat), "path_km": {},
           "outside_km": 0.0, "snap_m": None, "doubtful": False, "line": [], "beside": [],
           "end": None, "stops_short": False}

    def no_list(why: str) -> dict:
        out["why"] = why
        return out

    r, c = flow.to_cell(g.transform, g.crs, lon, lat)
    if not (0 <= r < g.pointer.shape[0] and 0 <= c < g.pointer.shape[1]):
        return no_list("cannot be snapped: the point is outside the flow grid")
    s = flow.snap_gauge(g.accum, r, c, int(cfg["snap_cells"]), float(cfg["snap_main_frac"]),
                        int(cfg["snap_min_cells"]))
    out["snap_m"] = s["moved_cells"] * CELL_M
    out["doubtful"] = out["snap_m"] > float(cfg["snap_warn_m"])
    if s["how"] != "nearest main channel":
        return no_list("cannot be snapped: no channel in reach")
    t = trace_gauge(g, code, lon, lat, cfg)
    if t["path_km"] < float(cfg["gauges"]["min_path_km"]):
        return no_list(f"no traced path ({t['path_km']:.1f} km): coast or lagoon")
    if out["own"] is None:
        return no_list("the gauge's point is inside no tambon")

    cells = path_cells(g.pointer, (t["row"], t["col"]), (t["rows"][-1], t["cols"][-1]))
    out["path_km"], out["outside_km"] = length_by_tambon(cells, *g.tambons)
    least = float(cfg["gauge_areas"]["min_tambon_path_km"])
    out["area"] = pick_area(out["own"], out["path_km"], manual, least)
    out["beside"] = sorted((beside(cells, *g.tambons) & zone_codes)
                           - set(out["area"]) - set(out["path_km"]))
    out["end"] = t["end"]
    out["end_water"], out["end_water_km"] = t["end_water"], t["end_water_km"]
    out["mouth_km"], out["mouth"], arrived = mouth_distance(cfg.get("mouths") or {}, basin, *t["end"])
    out["stops_short"] = not (arrived or at_sea(g.dem, g.tambons[0], *cells[-1]))
    lons, lats = flow.to_lonlat(g.transform, g.crs, [c[0] for c in cells], [c[1] for c in cells])
    out["line"] = [[round(x, 6), round(y, 6)] for x, y in zip(lons, lats)]
    return out


def build(g, zones: list[dict], cfg: dict) -> list[dict]:
    """One result per gauge of zones.json. `area` is None when the gauge gets no list (`why`)."""
    if not (math.isclose(g.transform.a, CELL_M) and math.isclose(g.transform.e, -CELL_M)):
        raise SystemExit(f"the flow grid's cells are {g.transform.a} x {-g.transform.e} m, not "
                         f"{CELL_M} m: path lengths would be wrong")
    manual = cfg["gauge_areas"].get("manual") or {}
    known = {t["code"] for t in g.tambons[1]}
    gauges = {x["code"] for z in zones for x in z["gauges"]}
    bad = [c for c in manual if c not in gauges]
    bad += [f"{c}: {t}" for c, m in manual.items() for t in m if str(t) not in known]
    if bad:
        raise SystemExit(f"config.yaml gauge_areas.manual names unknown codes: {', '.join(bad)}")
    return [_one(g, z["basin"], set(z["tambons"]), x,
                 {str(t): "manual" for t in manual.get(x["code"], {})}, cfg)
            for z in zones for x in z["gauges"]]


def _q(s: str) -> str:
    return "'" + str(s).replace("'", "''") + "'"


def seed_sql(results: list[dict]) -> str:
    """supabase/seed/66_gauge_tambons.sql. Never truncates and never touches a manual row, and an
    unchanged list changes no row, so the review mark (dropped by row triggers) survives."""
    lines = [
        "-- Generated by pipeline/basins (`areas`). Do not edit by hand.",
        "-- Each river gauge's proposed warning area: its own tambon plus the tambons its water",
        "-- passes through downstream. Nothing uses a list until an admin marks it reviewed.",
        "-- A re-run with an unchanged list changes nothing; 'manual' rows are never deleted.",
    ]
    for r in sorted(results, key=lambda r: r["code"]):
        area = r["area"] or {}
        station = f"s.source = 'thaiwater' and s.code = {_q(r['code'])}"
        keep = f"\n   and t.tambon_code not in ({', '.join(_q(c) for c in area)})" if area else ""
        lines += ["", f"-- {r['code']}" + ("" if area else ": no list, the whole zone"),
                  "delete from public.gauge_tambons t using public.stations s",
                  f" where t.station_id = s.id and {station}",
                  f"   and t.reason <> 'manual'{keep};"]
        if not area:
            continue
        values = ",\n".join(f"    ({_q(c)}, {_q(why)})" for c, why in area.items())
        lines += ["insert into public.gauge_tambons (station_id, tambon_code, reason)",
                  "select s.id, v.tambon_code, v.reason from public.stations s",
                  "  cross join (values", values, "  ) as v (tambon_code, reason)",
                  f" where {station}",
                  "on conflict (station_id, tambon_code) do nothing;"]
    return "\n".join(lines) + "\n"


def report_md(zones: list[dict], results: list[dict], names: dict[str, str]) -> str:
    """areas.md: what the owner reads before marking a list reviewed."""
    by_code = {r["code"]: r for r in results}

    def named(c: str) -> str:
        return f"{c} {names.get(c, '')}".strip()

    def from_mouth(r: dict) -> str:
        if r.get("mouth_km") is None:
            return "no mouth is configured to measure from"
        return f"{r['mouth_km']:.1f} km from the {r['mouth']} mouth"

    ordered = sorted(results, key=lambda r: (r["basin"], r["code"]))
    zone_of = {z["basin"]: set(z["tambons"]) for z in zones}

    lines = ["# Each river gauge's proposed warning area", "",
             "Generated by `python -m basins areas`. A proposal: a gauge's area stays its whole zone",
             "until an admin marks its list reviewed. `path` = own tambon, or the traced water",
             "passes through it downstream; `manual` = added by hand. Traced on a 30 m model, not",
             "surveyed: read every list against what is known on the ground.",
             "Rows added or removed in the admin console are not shown here."]
    short = [r for r in ordered if r.get("stops_short")]
    if short:
        lines += ["", "**PATH STOPS SHORT** for these gauges: the traced water ends at neither a mouth"
                  " nor the sea, so their lists may be too short.", ""]
        lines += [f"- {r['code']}: {from_mouth(r)}" for r in short]
    for r in ordered:
        flag = "PATH STOPS SHORT: " if r.get("stops_short") else ""
        lines += ["", f"## {flag}{r['code']} ({r['basin']}, "
                      f"{'armed' if r['armed'] else 'not armed'})", ""]
        if r["area"] is None:
            lines.append(f"No list, stays zone-wide: {r['why']}.")
            continue
        for c, why in r["area"].items():
            km = r["path_km"].get(c)
            own = ", the gauge's own" if c == r["own"] else ""
            along = f", {km:.1f} km of path" if km is not None else ""
            outside = "" if c in zone_of.get(r["basin"], ()) else ", outside the zone"
            lines.append(f"- {named(c)}: {why}{own}{along}{outside}")
        if r["doubtful"]:
            lines.append(f"- **Doubtful:** the gauge was moved {r['snap_m']:.0f} m to its channel.")
        if r.get("end"):
            water = (f"{r['end_water']} ({r['end_water_km']:.2f} km away)" if r["end_water"]
                     else "none within 3 km")
            lines.append(f"- Path ends at {r['end'][1]:.5f}, {r['end'][0]:.5f}; water named there:"
                         f" {water}; {from_mouth(r)}.")
        slivers = {c: km for c, km in r["path_km"].items() if c not in r["area"]}
        if slivers:
            lines.append("- The path crossed, NOT added (under the cut-off): "
                         + "; ".join(f"{named(c)} {km:.1f} km" for c, km in slivers.items()))
        if r.get("beside"):
            lines.append(f"- Zone tambons beside the path, NOT added (within"
                         f" {BESIDE_CELLS * CELL_M:.0f} m): " + "; ".join(map(named, r["beside"])))
        if r["outside_km"] >= 0.1:
            lines.append(f"- {r['outside_km']:.1f} km of the path lies inside no tambon (border or"
                         " sea): a riverbank tambon beside it may be missing.")

    for z in zones:
        armed = [x["code"] for x in z["gauges"] if x["armed"]]
        area = {c: (by_code[c]["area"] if by_code[c]["area"] is not None else set(z["tambons"]))
                for c in (x["code"] for x in z["gauges"])}
        rows = sorted(set(z["tambons"]).union(*(area[c] for c in armed)))
        table = []
        for t in rows:
            before = ", ".join(c for c in armed if t in z["tambons"])
            after = ", ".join(c for c in armed if t in area[c])
            table.append((bool(after), t, before or "**none**", after or "**none**"))
        lines += ["", f"## Zone {z['basin']}: armed gauges of this zone warning each tambon", "",
                  "Before: the whole zone. After: these lists, once reviewed.", "",
                  "| tambon | name | before | after |", "|---|---|---|---|"]
        lines += [f"| {t} | {names.get(t, '')} | {b} | {a} |" for _, t, b, a in sorted(table)]
    return "\n".join(lines) + "\n"


def geojson(r: dict, tams: list[dict]) -> dict:
    import shapely

    feats = [{"type": "Feature", "geometry": shapely.geometry.mapping(t["geometry"]),
              "properties": {"code": t["code"], "name_th": t["name_th"], "reason": r["area"][t["code"]]}}
             for t in tams if t["code"] in r["area"]]
    feats.append({"type": "Feature", "geometry": {"type": "LineString", "coordinates": r["line"]},
                  "properties": {"gauge": r["code"], "what": "traced path"}})
    return {"type": "FeatureCollection", "features": feats}


def missing_input(cfg: dict, zones_path: Path) -> Path | None:
    """The first file this command cannot do without that is not on disk."""
    for p in [*(PIPELINE_DIR / str(cfg[k]) for k in ("pointer", "accumulation", "dem_raw")),
              zones_path]:
        if not p.exists():
            return p
    return None


def write(zones, results, tams, out: Path, seed_path: Path, report_path: Path) -> None:
    folder = out / "areas"
    folder.mkdir(parents=True, exist_ok=True)
    for r in results:
        f = folder / f"{r['code']}.geojson"
        if r["area"] is None:
            f.unlink(missing_ok=True)
        else:
            f.write_text(json.dumps(geojson(r, tams), ensure_ascii=False), encoding="utf-8")
    seed_path.write_text(seed_sql(results), encoding="utf-8", newline="\n")
    names = {t["code"]: t["name_th"] for t in tams}
    report_path.write_text(report_md(zones, results, names), encoding="utf-8", newline="\n")
